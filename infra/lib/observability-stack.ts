import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cloudwatchActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as schedulerTargets from 'aws-cdk-lib/aws-scheduler-targets';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import { FoundationStack } from './foundation-stack';
import { PipelineStack } from './pipeline-stack';

export interface ObservabilityStackProps extends cdk.StackProps {
  foundation: FoundationStack;
  pipeline: PipelineStack;
  reporterOrigin?: string;
}

/** Phase 6 scheduled operations, cost metric dashboard and DLQ alarms. */
export class ObservabilityStack extends cdk.Stack {
  public readonly gbifRefreshFunction: lambda.Function;
  public readonly staleReminderFunction: lambda.Function;
  public readonly dashboard: cloudwatch.Dashboard;

  constructor(scope: Construct, id: string, props: ObservabilityStackProps) {
    super(scope, id, props);
    cdk.Tags.of(this).add('Project', 'InvasiveTraceMangaluru');
    cdk.Tags.of(this).add('ManagedBy', 'AWS CDK');

    const backendRoot = path.resolve(process.cwd(), '../backend');
    const skipBundling = String(this.node.tryGetContext('skipLambdaBundling') ?? '').toLowerCase() === 'true';
    const lambdaCode = skipBundling
      ? lambda.Code.fromAsset(backendRoot, { exclude: ['tests/**', '**/__pycache__/**', '**/*.pyc'] })
      : lambda.Code.fromAsset(backendRoot, {
        exclude: ['tests/**', '**/__pycache__/**', '**/*.pyc'],
        bundling: {
          image: lambda.Runtime.PYTHON_3_12.bundlingImage,
          command: [
            'bash', '-c',
            'pip install --disable-pip-version-check -r /asset-input/requirements-lambda.txt -t /asset-output && cp -R /asset-input/common /asset-output/common && cp -R /asset-input/lambdas /asset-output/lambdas && find /asset-output -type d -name __pycache__ -prune -exec rm -rf {} +',
          ],
        },
      });

    this.gbifRefreshFunction = new lambda.Function(this, 'GbifRefreshFunction', {
      runtime: lambda.Runtime.PYTHON_3_12,
      architecture: lambda.Architecture.X86_64,
      handler: 'lambdas.scheduler.handler.gbif_refresh',
      code: lambdaCode,
      memorySize: 512,
      timeout: cdk.Duration.minutes(2),
      tracing: lambda.Tracing.ACTIVE,
      environment: {
        SPECIES_TABLE: props.foundation.speciesTable.tableName,
        SIGHTINGS_TABLE: props.foundation.sightingsTable.tableName,
        GBIF_LIMIT_PER_SPECIES: '30',
      },
    });
    this.staleReminderFunction = new lambda.Function(this, 'StaleReminderFunction', {
      runtime: lambda.Runtime.PYTHON_3_12,
      architecture: lambda.Architecture.X86_64,
      handler: 'lambdas.scheduler.handler.stale_reminder',
      code: lambdaCode,
      memorySize: 256,
      timeout: cdk.Duration.seconds(30),
      tracing: lambda.Tracing.ACTIVE,
      environment: {
        SPECIES_TABLE: props.foundation.speciesTable.tableName,
        SIGHTINGS_TABLE: props.foundation.sightingsTable.tableName,
        REVIEW_TOPIC_ARN: props.foundation.reviewAlerts.topicArn,
        REPORTER_ORIGIN: props.reporterOrigin ?? 'http://localhost:3000',
        STALE_HOURS: '24',
      },
    });

    props.foundation.speciesTable.grantReadData(this.gbifRefreshFunction);
    props.foundation.sightingsTable.grantWriteData(this.gbifRefreshFunction);
    props.foundation.sightingsTable.grantReadData(this.staleReminderFunction);
    props.foundation.reviewAlerts.grantPublish(this.staleReminderFunction);

    const schedulerDlq = new sqs.Queue(this, 'SchedulerDlq', {
      queueName: 'invasivetrace-scheduler-dlq',
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      retentionPeriod: cdk.Duration.days(14),
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    new scheduler.Schedule(this, 'NightlyGbifRefreshSchedule', {
      scheduleName: 'invasivetrace-nightly-gbif-refresh',
      description: 'Refresh licensed GBIF occurrence seeds for invasive corpus species nightly.',
      schedule: scheduler.ScheduleExpression.cron({
        minute: '0',
        hour: '2',
        timeZone: cdk.TimeZone.ASIA_KOLKATA,
      }),
      target: new schedulerTargets.LambdaInvoke(this.gbifRefreshFunction, {
        input: scheduler.ScheduleTargetInput.fromObject({ limitPerSpecies: 30 }),
        deadLetterQueue: schedulerDlq,
        retryAttempts: 2,
        maxEventAge: cdk.Duration.hours(2),
      }),
    });

    new scheduler.Schedule(this, 'DailyStaleReviewReminderSchedule', {
      scheduleName: 'invasivetrace-stale-review-reminder',
      description: 'Email one SNS reminder for pending field reports older than 24 hours.',
      schedule: scheduler.ScheduleExpression.cron({
        minute: '0',
        hour: '9',
        timeZone: cdk.TimeZone.ASIA_KOLKATA,
      }),
      target: new schedulerTargets.LambdaInvoke(this.staleReminderFunction, {
        input: scheduler.ScheduleTargetInput.fromObject({ hours: 24 }),
        deadLetterQueue: schedulerDlq,
        retryAttempts: 2,
        maxEventAge: cdk.Duration.hours(2),
      }),
    });

    const reviewDlqDepth = props.foundation.reviewDlq.metricApproximateNumberOfMessagesVisible({
      period: cdk.Duration.minutes(5),
      statistic: 'Maximum',
      label: 'Review DLQ messages',
    });
    const pipelineDlqDepth = props.pipeline.eventDlq.metricApproximateNumberOfMessagesVisible({
      period: cdk.Duration.minutes(5),
      statistic: 'Maximum',
      label: 'Pipeline event DLQ messages',
    });
    const schedulerDlqDepth = schedulerDlq.metricApproximateNumberOfMessagesVisible({
      period: cdk.Duration.minutes(5),
      statistic: 'Maximum',
      label: 'Scheduler DLQ messages',
    });
    const reviewQueueDepth = props.foundation.reviewQueue.metricApproximateNumberOfMessagesVisible({
      period: cdk.Duration.minutes(5),
      statistic: 'Maximum',
      label: 'Review queue messages',
    });
    const costPerPhoto = new cloudwatch.Metric({
      namespace: 'InvasiveTrace/Pipeline',
      metricName: 'EstimatedBedrockCostPerPhotoUsd',
      statistic: 'Average',
      period: cdk.Duration.minutes(5),
      label: 'Estimated Bedrock cost per photo (USD)',
    });
    const executionsStarted = props.pipeline.stateMachine.metricStarted({
      period: cdk.Duration.minutes(5),
      statistic: 'Sum',
      label: 'Verification executions started',
    });
    const executionsFailed = props.pipeline.stateMachine.metricFailed({
      period: cdk.Duration.minutes(5),
      statistic: 'Sum',
      label: 'Verification executions failed',
    });

    const alarmConfigs: Array<{ id: string; alarmName: string; metric: cloudwatch.Metric; description: string }> = [
      {
        id: 'ReviewDlqDepthAlarm',
        alarmName: 'invasivetrace-review-dlq-not-empty',
        metric: reviewDlqDepth,
        description: 'Review DLQ has at least one failed message.',
      },
      {
        id: 'PipelineDlqDepthAlarm',
        alarmName: 'invasivetrace-pipeline-dlq-not-empty',
        metric: pipelineDlqDepth,
        description: 'Pipeline event DLQ has at least one failed message.',
      },
      {
        id: 'SchedulerDlqDepthAlarm',
        alarmName: 'invasivetrace-scheduler-dlq-not-empty',
        metric: schedulerDlqDepth,
        description: 'EventBridge Scheduler DLQ has at least one failed invocation.',
      },
    ];
    for (const config of alarmConfigs) {
      const alarm = new cloudwatch.Alarm(this, config.id, {
        alarmName: config.alarmName,
        alarmDescription: config.description,
        metric: config.metric,
        threshold: 0,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
        evaluationPeriods: 1,
        datapointsToAlarm: 1,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      });
      alarm.addAlarmAction(new cloudwatchActions.SnsAction(props.foundation.reviewAlerts));
    }

    this.dashboard = new cloudwatch.Dashboard(this, 'OperationsDashboard', {
      dashboardName: 'InvasiveTrace-Operations',
      defaultInterval: cdk.Duration.days(7),
      widgets: [
        [
          new cloudwatch.GraphWidget({
            title: 'Review queue and dead-letter queues',
            left: [reviewQueueDepth, reviewDlqDepth, pipelineDlqDepth, schedulerDlqDepth],
            width: 12,
            height: 6,
          }),
          new cloudwatch.GraphWidget({
            title: 'Verification workflow executions',
            left: [executionsStarted, executionsFailed],
            width: 12,
            height: 6,
          }),
        ],
        [
          new cloudwatch.GraphWidget({
            title: 'Estimated Bedrock cost per photo',
            left: [costPerPhoto],
            width: 12,
            height: 6,
          }),
          new cloudwatch.SingleValueWidget({
            title: 'Failed verification executions (latest)',
            metrics: [executionsFailed],
            width: 12,
            height: 6,
          }),
        ],
      ],
    });

    new cdk.CfnOutput(this, 'OperationsDashboardName', { value: this.dashboard.dashboardName });
    new cdk.CfnOutput(this, 'OperationsDashboardUrl', {
      value: `https://${this.region}.console.aws.amazon.com/cloudwatch/home?region=${this.region}#dashboards:name=${this.dashboard.dashboardName}`,
    });
    new cdk.CfnOutput(this, 'GbifRefreshScheduleName', { value: 'invasivetrace-nightly-gbif-refresh' });
    new cdk.CfnOutput(this, 'StaleReviewReminderScheduleName', { value: 'invasivetrace-stale-review-reminder' });
    new cdk.CfnOutput(this, 'SchedulerDlqUrl', { value: schedulerDlq.queueUrl });
  }
}
