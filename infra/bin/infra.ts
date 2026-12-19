#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { SetupStack } from '../lib/setup-stack';
import { FoundationStack } from '../lib/foundation-stack';
import { PipelineStack } from '../lib/pipeline-stack';
import { ApiStack } from '../lib/api-stack';
import { AuthStack } from '../lib/auth-stack';
import { MapStack } from '../lib/map-stack';
import { ObservabilityStack } from '../lib/observability-stack';

const app = new cdk.App();
const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION ?? 'ap-south-1',
};
const reporterOrigin = String(app.node.tryGetContext('reporterOrigin') ?? 'http://localhost:3000');

new SetupStack(app, 'SetupStack', { env });
const foundation = new FoundationStack(app, 'FoundationStack', { env, reporterOrigin });
const auth = new AuthStack(app, 'AuthStack', { env });
const bedrockModelId = String(app.node.tryGetContext('bedrockModelId') ?? '').trim();
if (!bedrockModelId) throw new Error('Missing CDK context value: bedrockModelId');
const bedrockInputPricePer1kUsd = Number(app.node.tryGetContext('bedrockInputPricePer1kUsd'));
const bedrockOutputPricePer1kUsd = Number(app.node.tryGetContext('bedrockOutputPricePer1kUsd'));
if (!Number.isFinite(bedrockInputPricePer1kUsd) || bedrockInputPricePer1kUsd < 0) {
  throw new Error('Missing or invalid CDK context value: bedrockInputPricePer1kUsd');
}
if (!Number.isFinite(bedrockOutputPricePer1kUsd) || bedrockOutputPricePer1kUsd < 0) {
  throw new Error('Missing or invalid CDK context value: bedrockOutputPricePer1kUsd');
}
const pipeline = new PipelineStack(app, 'PipelineStack', {
  env,
  foundation,
  bedrockModelId,
  reporterOrigin,
  bedrockInputPricePer1kUsd,
  bedrockOutputPricePer1kUsd,
});
new ApiStack(app, 'ApiStack', { env, foundation, reporterOrigin, auth });
new MapStack(app, 'MapStack', { env, foundation });
new ObservabilityStack(app, 'ObservabilityStack', { env, foundation, pipeline, reporterOrigin });
