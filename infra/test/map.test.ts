import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { FoundationStack } from '../lib/foundation-stack';
import { MapStack } from '../lib/map-stack';

function makeMap() {
  const app = new cdk.App({ context: { skipLambdaBundling: true } });
  const foundation = new FoundationStack(app, 'FoundationStack', {
    env: { account: '123456789012', region: 'ap-south-1' },
  });
  const map = new MapStack(app, 'MapStack', {
    env: { account: '123456789012', region: 'ap-south-1' },
    foundation,
  });
  return Template.fromStack(map);
}

test('creates private S3-managed map bucket with auto-delete policy', () => {
  const template = makeMap();
  template.hasResourceProperties('AWS::S3::Bucket', {
    BucketEncryption: {
      ServerSideEncryptionConfiguration: [
        { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
      ],
    },
    PublicAccessBlockConfiguration: {
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    },
  });
  template.hasResource('AWS::S3::Bucket', {
    DeletionPolicy: 'Delete',
    UpdateReplacePolicy: 'Delete',
  });
});

test('wires DynamoDB Streams into the Python 3.12 GeoJSON writer', () => {
  const template = makeMap();
  template.hasResourceProperties('AWS::Lambda::Function', {
    Handler: 'lambdas.geojson.handler.handler',
    Runtime: 'python3.12',
    ReservedConcurrentExecutions: 1,
    Timeout: 60,
  });
  template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
    StartingPosition: 'LATEST',
    BatchSize: 100,
    MaximumRetryAttempts: 3,
    BisectBatchOnFunctionError: true,
  });
});

test('serves map objects via CloudFront OAC with HTTPS, CORS, and 30s cache TTL', () => {
  const template = makeMap();
  template.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
  template.hasResourceProperties('AWS::CloudFront::CachePolicy', {
    CachePolicyConfig: Match.objectLike({
      MinTTL: 0,
      DefaultTTL: 30,
      MaxTTL: 30,
      ParametersInCacheKeyAndForwardedToOrigin: Match.objectLike({
        EnableAcceptEncodingGzip: true,
        EnableAcceptEncodingBrotli: true,
      }),
    }),
  });
  template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
    ResponseHeadersPolicyConfig: Match.objectLike({
      CorsConfig: Match.objectLike({
        AccessControlAllowOrigins: { Items: ['*'] },
        AccessControlAllowMethods: { Items: ['GET', 'HEAD', 'OPTIONS'] },
        OriginOverride: true,
      }),
    }),
  });
  template.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: Match.objectLike({
      Enabled: true,
      DefaultCacheBehavior: Match.objectLike({
        ViewerProtocolPolicy: 'redirect-to-https',
        Compress: true,
      }),
    }),
  });
  template.hasOutput('MapGeoJsonUrl', {});
  template.hasOutput('MapDensityUrl', {});
});
