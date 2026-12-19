import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as sources from 'aws-cdk-lib/aws-lambda-event-sources';
import { Construct } from 'constructs';
import { FoundationStack } from './foundation-stack';

export interface MapStackProps extends cdk.StackProps {
  foundation: FoundationStack;
}

/** Publishes a minimal public map snapshot from the private sightings table. */
export class MapStack extends cdk.Stack {
  public readonly distribution: cloudfront.Distribution;
  public readonly mapBucket: s3.Bucket;

  constructor(scope: Construct, id: string, props: MapStackProps) {
    super(scope, id, props);
    cdk.Tags.of(this).add('Project', 'InvasiveTraceMangaluru');
    cdk.Tags.of(this).add('ManagedBy', 'AWS CDK');

    // Keep the bucket and its OAC policy in this stack to avoid a cross-stack
    // cycle back into FoundationStack, which supplies the DynamoDB stream.
    this.mapBucket = new s3.Bucket(this, 'MapBucket', {
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const backendRoot = path.resolve(process.cwd(), '../backend');
    const mapFunction = new lambda.Function(this, 'GeoJsonFunction', {
      runtime: lambda.Runtime.PYTHON_3_12,
      architecture: lambda.Architecture.X86_64,
      handler: 'lambdas.geojson.handler.handler',
      code: lambda.Code.fromAsset(backendRoot, {
        exclude: ['tests/**', '**/__pycache__/**', '**/*.pyc'],
      }),
      memorySize: 256,
      timeout: cdk.Duration.seconds(60),
      reservedConcurrentExecutions: 1,
      environment: {
        SIGHTINGS_TABLE: props.foundation.sightingsTable.tableName,
        MAP_BUCKET: this.mapBucket.bucketName,
      },
    });
    props.foundation.sightingsTable.grantReadData(mapFunction);
    this.mapBucket.grantPut(mapFunction, 'map/*');
    mapFunction.addEventSource(new sources.DynamoEventSource(props.foundation.sightingsTable, {
      startingPosition: lambda.StartingPosition.LATEST,
      batchSize: 100,
      retryAttempts: 3,
      bisectBatchOnError: true,
    }));

    const responseHeaders = new cloudfront.ResponseHeadersPolicy(this, 'MapCorsHeaders', {
      corsBehavior: {
        accessControlAllowCredentials: false,
        accessControlAllowHeaders: ['*'],
        accessControlAllowMethods: ['GET', 'HEAD', 'OPTIONS'],
        accessControlAllowOrigins: ['*'],
        accessControlMaxAge: cdk.Duration.minutes(10),
        originOverride: true,
      },
    });
    const cachePolicy = new cloudfront.CachePolicy(this, 'MapShortCache', {
      minTtl: cdk.Duration.seconds(0),
      defaultTtl: cdk.Duration.seconds(30),
      maxTtl: cdk.Duration.seconds(30),
      enableAcceptEncodingGzip: true,
      enableAcceptEncodingBrotli: true,
    });
    this.distribution = new cloudfront.Distribution(this, 'MapDistribution', {
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(this.mapBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD_OPTIONS,
        cachePolicy,
        responseHeadersPolicy: responseHeaders,
        compress: true,
      },
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      comment: 'Public read-only SANJEEVINI map data',
    });

    new cdk.CfnOutput(this, 'MapDistributionDomain', { value: this.distribution.domainName });
    new cdk.CfnOutput(this, 'MapBucketName', { value: this.mapBucket.bucketName });
    new cdk.CfnOutput(this, 'MapGeoJsonUrl', { value: `https://${this.distribution.domainName}/map/sightings.geojson` });
    new cdk.CfnOutput(this, 'MapDensityUrl', { value: `https://${this.distribution.domainName}/map/density.json` });
  }
}
