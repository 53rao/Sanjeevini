import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { FoundationStack } from '../lib/foundation-stack';
import { ObservabilityStack } from '../lib/observability-stack';
import { PipelineStack } from '../lib/pipeline-stack';

const MODEL_ID = 'in.anthropic.claude-haiku-4-5-20251001-v1:0';

function makeStacks() {
  const app = new cdk.App({ context: { skipLambdaBundling: true } });
  const env = { account: '123456789012', region: 'ap-south-1' };
  const foundation = new FoundationStack(app, 'FoundationStack', { env });
  const pipeline = new PipelineStack(app, 'PipelineStack', {
    env,
    foundation,
    bedrockModelId: MODEL_ID,
    bedrockInputPricePer1kUsd: 0.0011,
    bedrockOutputPricePer1kUsd: 0.0055,
  });
  const observability = new ObservabilityStack(app, 'ObservabilityStack', {
    env,
    foundation,
    pipeline,
  });
  return {
    pipelineTemplate: Template.fromStack(pipeline),
    observabilityTemplate: Template.fromStack(observability),
  };
}

test('creates nightly GBIF refresh and 24-hour stale-review SNS reminders', () => {
  const { observabilityTemplate } = makeStacks();
  observabilityTemplate.hasResourceProperties('AWS::Lambda::Function', {
    Handler: 'lambdas.scheduler.handler.gbif_refresh',
    Runtime: 'python3.12',
  });
  observabilityTemplate.hasResourceProperties('AWS::Lambda::Function', {
    Handler: 'lambdas.scheduler.handler.stale_reminder',
    Runtime: 'python3.12',
  });
  observabilityTemplate.resourceCountIs('AWS::Scheduler::Schedule', 2);
  observabilityTemplate.hasResourceProperties('AWS::Scheduler::Schedule', {
    Name: 'invasivetrace-nightly-gbif-refresh',
    ScheduleExpression: 'cron(0 2 * * ? *)',
  });
  observabilityTemplate.hasResourceProperties('AWS::Scheduler::Schedule', {
    Name: 'invasivetrace-stale-review-reminder',
    ScheduleExpression: 'cron(0 9 * * ? *)',
  });
  observabilityTemplate.hasOutput('OperationsDashboardName', {});
  observabilityTemplate.hasOutput('SchedulerDlqUrl', {});
});

test('alarms on DLQ depth above zero and builds an operations dashboard', () => {
  const { observabilityTemplate } = makeStacks();
  observabilityTemplate.resourceCountIs('AWS::CloudWatch::Alarm', 3);
  observabilityTemplate.hasResourceProperties('AWS::CloudWatch::Alarm', {
    AlarmName: 'invasivetrace-review-dlq-not-empty',
    Threshold: 0,
    ComparisonOperator: 'GreaterThanThreshold',
    EvaluationPeriods: 1,
    TreatMissingData: 'notBreaching',
    AlarmActions: Match.anyValue(),
  });
  observabilityTemplate.hasResourceProperties('AWS::CloudWatch::Alarm', {
    Metrics: Match.arrayWith([
      Match.objectLike({
        MetricStat: Match.objectLike({
          Metric: Match.objectLike({ MetricName: 'ApproximateNumberOfMessagesVisible' }),
        }),
      }),
    ]),
    Threshold: 0,
    ComparisonOperator: 'GreaterThanThreshold',
  });
  observabilityTemplate.hasResourceProperties('AWS::CloudWatch::Dashboard', {
    DashboardName: 'InvasiveTrace-Operations',
  });
});

test('pipeline publishes per-photo cost metric with configurable prices', () => {
  const { pipelineTemplate } = makeStacks();
  pipelineTemplate.hasResourceProperties('AWS::Lambda::Function', {
    Handler: 'lambdas.verify.handler.handler',
    Runtime: 'python3.12',
    Environment: {
      Variables: Match.objectLike({
        COST_METRICS_ENABLED: 'true',
        BEDROCK_INPUT_PRICE_PER_1K_USD: '0.0011',
        BEDROCK_OUTPUT_PRICE_PER_1K_USD: '0.0055',
      }),
    },
  });
  pipelineTemplate.hasResourceProperties('AWS::IAM::Policy', {
    PolicyDocument: {
      Statement: Match.arrayWith([
        Match.objectLike({
          Action: 'cloudwatch:PutMetricData',
          Condition: { StringEquals: { 'cloudwatch:namespace': 'InvasiveTrace/Pipeline' } },
        }),
      ]),
    },
  });
  const stateMachines = pipelineTemplate.findResources('AWS::StepFunctions::StateMachine');
  const definition = JSON.stringify(Object.values(stateMachines)[0]);
  expect(definition).toContain('WritePending');
  expect(definition).toContain('IdentifyThreeRuns');
  expect(definition).toContain('Catch');
});
