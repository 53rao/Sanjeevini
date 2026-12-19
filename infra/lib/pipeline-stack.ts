import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as tasks from 'aws-cdk-lib/aws-stepfunctions-tasks';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import { FoundationStack } from './foundation-stack';

export interface PipelineStackProps extends cdk.StackProps {
  foundation: FoundationStack;
  bedrockModelId: string;
  reporterOrigin?: string;
  bedrockInputPricePer1kUsd?: number;
  bedrockOutputPricePer1kUsd?: number;
}

/** Phase 2 event-driven photo verification workflow. */
export class PipelineStack extends cdk.Stack {
  public readonly stateMachine: sfn.StateMachine;
  public readonly eventDlq: sqs.Queue;

  constructor(scope: Construct, id: string, props: PipelineStackProps) {
    super(scope, id, props);
    if (!props.bedrockModelId.trim()) throw new Error('Set the verified bedrockModelId CDK context before synthesizing PipelineStack.');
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

    const makeFunction = (
      functionId: string,
      handler: string,
      options: {
        memorySize?: number;
        timeoutSeconds?: number;
        environment?: Record<string, string>;
        code?: lambda.Code;
      } = {},
    ) => new lambda.Function(this, functionId, {
      runtime: lambda.Runtime.PYTHON_3_12,
      architecture: lambda.Architecture.X86_64,
      handler,
      code: options.code ?? lambdaCode,
      memorySize: options.memorySize ?? 256,
      timeout: cdk.Duration.seconds(options.timeoutSeconds ?? 30),
      tracing: lambda.Tracing.ACTIVE,
      environment: options.environment,
    });

    const gateFn = makeFunction('GateFunction', 'lambdas.gate.handler.handler', { timeoutSeconds: 30 });
    const sanitiseFn = makeFunction('SanitiseFunction', 'lambdas.sanitise.handler.handler', { memorySize: 1024, timeoutSeconds: 60 });
    const bedrockInputPrice = props.bedrockInputPricePer1kUsd ?? 0.0011;
    const bedrockOutputPrice = props.bedrockOutputPricePer1kUsd ?? 0.0055;
    const bedrockPricingEnv = {
      BEDROCK_INPUT_PRICE_PER_1K_USD: String(bedrockInputPrice),
      BEDROCK_OUTPUT_PRICE_PER_1K_USD: String(bedrockOutputPrice),
    };
    const identifyFn = makeFunction('IdentifyFunction', 'lambdas.identify.handler.handler', {
      memorySize: 512,
      timeoutSeconds: 60,
      environment: { BEDROCK_MODEL_ID: props.bedrockModelId, ...bedrockPricingEnv },
    });
    const verifyFn = makeFunction('VerifyFunction', 'lambdas.verify.handler.handler', {
      timeoutSeconds: 30,
      environment: {
        SPECIES_TABLE: props.foundation.speciesTable.tableName,
        COST_METRICS_ENABLED: 'true',
        ...bedrockPricingEnv,
      },
    });
    const sourceCheckFn = makeFunction('SourceCheckFunction', 'lambdas.source_check.handler.handler', {
      timeoutSeconds: 25,
      environment: { BEDROCK_MODEL_ID: props.bedrockModelId },
    });
    const routeFn = makeFunction('RouteFunction', 'lambdas.route.handler.handler', { timeoutSeconds: 10 });
    const writeSightingFn = makeFunction('WriteSightingFunction', 'lambdas.write_sighting.handler.handler', {
      timeoutSeconds: 15,
      environment: { SIGHTINGS_TABLE: props.foundation.sightingsTable.tableName },
    });
    const writePendingFn = makeFunction('WritePendingFunction', 'lambdas.write_pending.handler.handler', {
      timeoutSeconds: 20,
      environment: {
        SIGHTINGS_TABLE: props.foundation.sightingsTable.tableName,
        REVIEW_QUEUE_URL: props.foundation.reviewQueue.queueUrl,
        REVIEW_TOPIC_ARN: props.foundation.reviewAlerts.topicArn,
        REPORTER_ORIGIN: props.reporterOrigin ?? 'http://localhost:3000',
      },
    });
    const writeRetakeFn = makeFunction('WriteRetakeFunction', 'lambdas.write_retake.handler.handler', {
      timeoutSeconds: 12,
      environment: { SIGHTINGS_TABLE: props.foundation.sightingsTable.tableName },
    });

    const uploads = props.foundation.uploadsBucket;
    uploads.grantRead(gateFn, 'uploads/*');
    gateFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:ListBucket'],
      resources: [uploads.bucketArn],
      conditions: { StringLike: { 's3:prefix': ['uploads/*'] } },
    }));
    uploads.grantRead(sanitiseFn, 'uploads/*');
    uploads.grantWrite(sanitiseFn, 'clean/*');
    uploads.grantRead(identifyFn, 'clean/*');
    props.foundation.speciesTable.grantReadData(verifyFn);
    verifyFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['cloudwatch:PutMetricData'],
      resources: ['*'],
      conditions: { StringEquals: { 'cloudwatch:namespace': 'InvasiveTrace/Pipeline' } },
    }));
    props.foundation.sightingsTable.grantWriteData(writeSightingFn);
    props.foundation.sightingsTable.grantWriteData(writePendingFn);
    props.foundation.sightingsTable.grantWriteData(writeRetakeFn);
    props.foundation.reviewQueue.grantSendMessages(writePendingFn);
    props.foundation.reviewAlerts.grantPublish(writePendingFn);
    gateFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['rekognition:DetectLabels'], resources: ['*'] }));
    sanitiseFn.addToRolePolicy(new iam.PolicyStatement({ actions: ['rekognition:DetectFaces', 'rekognition:DetectText'], resources: ['*'] }));

    const modelBaseId = props.bedrockModelId.replace(/^in\./, '');
    identifyFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['bedrock:InvokeModel'],
      resources: [
        `arn:${cdk.Aws.PARTITION}:bedrock:*:${cdk.Aws.ACCOUNT_ID}:inference-profile/${props.bedrockModelId}`,
        `arn:${cdk.Aws.PARTITION}:bedrock:ap-south-1::foundation-model/${modelBaseId}`,
        `arn:${cdk.Aws.PARTITION}:bedrock:ap-south-2::foundation-model/${modelBaseId}`,
      ],
    }));
    sourceCheckFn.addToRolePolicy(new iam.PolicyStatement({
      actions: ['bedrock:InvokeModel'],
      resources: [
        `arn:${cdk.Aws.PARTITION}:bedrock:*:${cdk.Aws.ACCOUNT_ID}:inference-profile/${props.bedrockModelId}`,
        `arn:${cdk.Aws.PARTITION}:bedrock:ap-south-1::foundation-model/${modelBaseId}`,
        `arn:${cdk.Aws.PARTITION}:bedrock:ap-south-2::foundation-model/${modelBaseId}`,
      ],
    }));

    const runBedrockRetry = {
      errors: ['States.TaskFailed', 'Lambda.ServiceException', 'Lambda.AWSLambdaException', 'Lambda.SdkClientException', 'Lambda.TooManyRequestsException'],
      interval: cdk.Duration.seconds(2),
      backoffRate: 2,
      maxAttempts: 3,
      maxDelay: cdk.Duration.seconds(10),
      jitterStrategy: sfn.JitterType.FULL,
    };
    const writePending = new tasks.LambdaInvoke(this, 'WritePending', {
      lambdaFunction: writePendingFn,
      payload: sfn.TaskInput.fromJsonPathAt('$'),
      payloadResponseOnly: true,
      resultPath: '$.result',
    });
    const gate = new tasks.LambdaInvoke(this, 'Gate', {
      lambdaFunction: gateFn,
      payload: sfn.TaskInput.fromJsonPathAt('$'),
      payloadResponseOnly: true,
      resultPath: '$.gate',
      retryOnServiceExceptions: false,
    });
    gate.addRetry({ errors: ['States.TaskFailed', 'Lambda.ServiceException', 'Lambda.AWSLambdaException', 'Lambda.SdkClientException', 'Lambda.TooManyRequestsException'], interval: cdk.Duration.seconds(2), backoffRate: 2, maxAttempts: 3 });
    gate.addCatch(writePending, { resultPath: '$.pipelineError' });

    const writeRetake = new tasks.LambdaInvoke(this, 'WriteRetakeStatus', {
      lambdaFunction: writeRetakeFn,
      payload: sfn.TaskInput.fromJsonPathAt('$'),
      payloadResponseOnly: true,
      resultPath: '$.result',
    });
    const retakeEnd = new sfn.Succeed(this, 'RetakeRequired');
    writeRetake.addCatch(writePending, { resultPath: '$.checks.retakeError' });
    writeRetake.next(retakeEnd);
    const sanitise = new tasks.LambdaInvoke(this, 'Sanitise', {
      lambdaFunction: sanitiseFn,
      payload: sfn.TaskInput.fromJsonPathAt('$.gate'),
      payloadResponseOnly: true,
      resultPath: '$.sanitise',
      retryOnServiceExceptions: false,
    });
    sanitise.addCatch(writePending, { resultPath: '$.pipelineError' });
    const gateChoice = new sfn.Choice(this, 'PlantPhotoGate');

    const emptyChecks = new sfn.Pass(this, 'InitialiseChecks', {
      result: sfn.Result.fromObject({}),
      resultPath: '$.checks',
    });
    const runIndexes = new sfn.Pass(this, 'PrepareRunIndexes', {
      result: sfn.Result.fromObject({ runIndexes: [0, 1, 2] }),
      resultPath: '$.runConfig',
    });
    const identifyInMap = new tasks.LambdaInvoke(this, 'IdentifyOneRun', {
      lambdaFunction: identifyFn,
      payload: sfn.TaskInput.fromJsonPathAt('$'),
      payloadResponseOnly: true,
      retryOnServiceExceptions: false,
    });
    identifyInMap.addRetry(runBedrockRetry);
    const identifyRuns = new sfn.Map(this, 'IdentifyThreeRuns', {
      itemsPath: sfn.JsonPath.stringAt('$.runConfig.runIndexes'),
      itemSelector: {
        reportId: sfn.JsonPath.stringAt('$.gate.reportId'),
        bucket: sfn.JsonPath.stringAt('$.sanitise.bucket'),
        imageKey: sfn.JsonPath.stringAt('$.sanitise.mainCleanKey'),
        runIndex: sfn.JsonPath.numberAt('$$.Map.Item.Value'),
      },
      maxConcurrency: 3,
      resultPath: '$.checks.runs',
    });
    identifyRuns.itemProcessor(identifyInMap);
    identifyRuns.addCatch(writePending, { resultPath: '$.checks.error' });

    const identifyCloseup = new tasks.LambdaInvoke(this, 'IdentifyCloseup', {
      lambdaFunction: identifyFn,
      payload: sfn.TaskInput.fromObject({
        reportId: sfn.JsonPath.stringAt('$.gate.reportId'),
        bucket: sfn.JsonPath.stringAt('$.sanitise.bucket'),
        imageKey: sfn.JsonPath.stringAt('$.sanitise.closeupCleanKey'),
        runIndex: 3,
      }),
      payloadResponseOnly: true,
      resultPath: '$.checks.closeup',
      retryOnServiceExceptions: false,
    });
    identifyCloseup.addRetry(runBedrockRetry);
    identifyCloseup.addCatch(writePending, { resultPath: '$.checks.error' });

    const verify = new tasks.LambdaInvoke(this, 'Verify', {
      lambdaFunction: verifyFn,
      payload: sfn.TaskInput.fromJsonPathAt('$'),
      payloadResponseOnly: true,
      resultPath: '$.checks.verification',
    });
    verify.addRetry({ errors: ['Lambda.ServiceException', 'Lambda.AWSLambdaException', 'Lambda.SdkClientException', 'Lambda.TooManyRequestsException'], interval: cdk.Duration.seconds(2), backoffRate: 2, maxAttempts: 3 });
    verify.addCatch(writePending, { resultPath: '$.checks.error' });

    const route = new tasks.LambdaInvoke(this, 'RouteDecision', {
      lambdaFunction: routeFn,
      payload: sfn.TaskInput.fromJsonPathAt('$'),
      payloadResponseOnly: true,
      resultPath: '$.route',
    });
    route.addCatch(writePending, { resultPath: '$.checks.error' });
    const sourceCheck = new tasks.LambdaInvoke(this, 'CheckUnknownSpeciesSource', {
      lambdaFunction: sourceCheckFn,
      payload: sfn.TaskInput.fromJsonPathAt('$'),
      payloadResponseOnly: true,
      resultPath: '$.checks.sourceCheck',
      retryOnServiceExceptions: false,
    });
    sourceCheck.addRetry(runBedrockRetry);
    sourceCheck.addCatch(writePending, { resultPath: '$.checks.sourceCheckError' });
    const writeSighting = new tasks.LambdaInvoke(this, 'WriteSighting', {
      lambdaFunction: writeSightingFn,
      payload: sfn.TaskInput.fromJsonPathAt('$'),
      payloadResponseOnly: true,
      resultPath: '$.result',
    });
    const decision = new sfn.Choice(this, 'AutoOrReview')
      .when(sfn.Condition.stringEquals('$.route.decision', 'auto'), writeSighting)
      .otherwise(writePending);
    const sourceCheckChoice = new sfn.Choice(this, 'UnknownSpeciesNeedsSourceCheck')
      .when(sfn.Condition.booleanEquals('$.checks.verification.needsSourceCheck', true), sourceCheck.next(route))
      .otherwise(route);
    const closeupChoice = new sfn.Choice(this, 'HasCloseup')
      .when(sfn.Condition.booleanEquals('$.sanitise.closeupAvailable', true), identifyCloseup.next(verify))
      .otherwise(verify);

    const successfulPipeline = sanitise
      .next(emptyChecks)
      .next(runIndexes)
      .next(identifyRuns)
      .next(closeupChoice.afterwards().next(sourceCheckChoice.afterwards().next(decision)));
    gateChoice
      .when(sfn.Condition.booleanEquals('$.gate.gatePassed', true), successfulPipeline)
      .otherwise(writeRetake);
    const definition = gate.next(gateChoice);

    const logGroup = new logs.LogGroup(this, 'PipelineExecutionLogs', {
      logGroupName: '/aws/vendedlogs/states/invasivetrace-verification',
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    this.stateMachine = new sfn.StateMachine(this, 'VerificationStateMachine', {
      stateMachineName: 'InvasiveTrace-Verification',
      definitionBody: sfn.DefinitionBody.fromChainable(definition),
      stateMachineType: sfn.StateMachineType.STANDARD,
      timeout: cdk.Duration.minutes(10),
      tracingEnabled: true,
      logs: { destination: logGroup, level: sfn.LogLevel.ALL, includeExecutionData: false },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const eventDlq = new sqs.Queue(this, 'PipelineEventDlq', {
      queueName: 'invasivetrace-pipeline-event-dlq',
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      retentionPeriod: cdk.Duration.days(14),
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    this.eventDlq = eventDlq;
    new events.Rule(this, 'MainPhotoCreatedRule', {
      description: 'Start photo verification after the report main.jpg upload completes.',
      eventPattern: {
        source: ['aws.s3'],
        detailType: ['Object Created'],
        resources: [uploads.bucketArn],
        detail: {
          bucket: { name: [uploads.bucketName] },
          // The bucket is reserved for report uploads; the gate Lambda also enforces
          // the full uploads/{reportId}/main.jpg key shape before processing.
          object: { key: events.Match.suffix('/main.jpg') },
        },
      },
    }).addTarget(new targets.SfnStateMachine(this.stateMachine, {
      deadLetterQueue: eventDlq,
      maxEventAge: cdk.Duration.hours(2),
      retryAttempts: 3,
    }));

    new cdk.CfnOutput(this, 'VerificationStateMachineArn', { value: this.stateMachine.stateMachineArn });
    new cdk.CfnOutput(this, 'BedrockModelId', { value: props.bedrockModelId });
    new cdk.CfnOutput(this, 'PipelineEventDlqUrl', { value: eventDlq.queueUrl });
  }
}
