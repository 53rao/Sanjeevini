import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { FoundationStack } from '../lib/foundation-stack';
import { PipelineStack } from '../lib/pipeline-stack';

const MODEL_ID = 'in.anthropic.claude-haiku-4-5-20251001-v1:0';

function makePipeline() {
  const app = new cdk.App({ context: { skipLambdaBundling: true } });
  const foundation = new FoundationStack(app, 'FoundationStack', {
    env: { account: '123456789012', region: 'ap-south-1' },
  });
  const pipeline = new PipelineStack(app, 'PipelineStack', {
    env: { account: '123456789012', region: 'ap-south-1' },
    foundation,
    bedrockModelId: MODEL_ID,
  });
  return Template.fromStack(pipeline);
}

test('synthesizes the nine pipeline Lambda handlers', () => {
  const template = makePipeline();
  template.resourceCountIs('AWS::Lambda::Function', 9);
  template.hasResourceProperties('AWS::Lambda::Function', {
    Handler: 'lambdas.identify.handler.handler',
    Runtime: 'python3.12',
    Environment: { Variables: { BEDROCK_MODEL_ID: MODEL_ID } },
  });
});

test('state machine is traced, logs without execution payloads, and starts on S3 main photos', () => {
  const template = makePipeline();
  template.hasResourceProperties('AWS::StepFunctions::StateMachine', {
    StateMachineName: 'InvasiveTrace-Verification',
    StateMachineType: 'STANDARD',
    TracingConfiguration: { Enabled: true },
    LoggingConfiguration: Match.objectLike({ IncludeExecutionData: false, Level: 'ALL' }),
  });
  template.hasResourceProperties('AWS::Events::Rule', {
    EventPattern: Match.objectLike({
      source: ['aws.s3'],
      'detail-type': ['Object Created'],
      detail: Match.objectLike({ object: Match.objectLike({ key: [{ suffix: '/main.jpg' }] }) }),
    }),
  });
  template.hasResourceProperties('AWS::Lambda::Function', {
    Handler: 'lambdas.source_check.handler.handler',
    Runtime: 'python3.12',
    Environment: { Variables: { BEDROCK_MODEL_ID: MODEL_ID } },
  });
});
