import * as cdk from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subscriptions from 'aws-cdk-lib/aws-sns-subscriptions';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';

/** Phase 1 shared storage, data tables and review notification plumbing. */
export interface FoundationStackProps extends cdk.StackProps {
  reporterOrigin?: string;
}

export class FoundationStack extends cdk.Stack {
  public readonly uploadsBucket: s3.Bucket;
  public readonly speciesTable: dynamodb.Table;
  public readonly sightingsTable: dynamodb.Table;
  public readonly reviewsTable: dynamodb.Table;
  public readonly reviewQueue: sqs.Queue;
  public readonly reviewDlq: sqs.Queue;
  public readonly reviewAlerts: sns.Topic;

  constructor(scope: Construct, id: string, props?: FoundationStackProps) {
    super(scope, id, props);

    cdk.Tags.of(this).add('Project', 'InvasiveTraceMangaluru');
    cdk.Tags.of(this).add('ManagedBy', 'AWS CDK');

    this.uploadsBucket = new s3.Bucket(this, 'UploadsBucket', {
      encryption: s3.BucketEncryption.KMS_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      eventBridgeEnabled: true,
      cors: [
        {
          allowedMethods: [s3.HttpMethods.POST, s3.HttpMethods.PUT],
          allowedOrigins: [props?.reporterOrigin ?? 'http://localhost:3000'],
          allowedHeaders: ['*'],
          exposedHeaders: ['ETag'],
          maxAge: 3600,
        },
      ],
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // Botanical reference images are intentionally public, read-only site assets.
    // Reports and uploads remain in the separate private uploads bucket above.
    const plantImagesBucket = new s3.Bucket(this, 'PlantImagesBucket', {
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: new s3.BlockPublicAccess({
        blockPublicAcls: true,
        ignorePublicAcls: true,
        blockPublicPolicy: false,
        restrictPublicBuckets: false,
      }),
      publicReadAccess: true,
      enforceSSL: true,
      cors: [{
        allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.HEAD],
        allowedOrigins: ['http://localhost:3000'],
        allowedHeaders: ['*'],
        maxAge: 3600,
      }],
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    this.speciesTable = new dynamodb.Table(this, 'SpeciesTable', {
      tableName: 'InvasiveTrace-Species',
      partitionKey: { name: 'speciesId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    this.sightingsTable = new dynamodb.Table(this, 'SightingsTable', {
      tableName: 'InvasiveTrace-Sightings',
      partitionKey: { name: 'geohash5', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'ts#id', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      stream: dynamodb.StreamViewType.NEW_AND_OLD_IMAGES,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    this.sightingsTable.addGlobalSecondaryIndex({
      indexName: 'byId',
      partitionKey: { name: 'sightingId', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });
    this.sightingsTable.addGlobalSecondaryIndex({
      indexName: 'byStatus',
      partitionKey: { name: 'status', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'createdAt', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    this.reviewsTable = new dynamodb.Table(this, 'ReviewsTable', {
      tableName: 'InvasiveTrace-Reviews',
      partitionKey: { name: 'sightingId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    this.reviewDlq = new sqs.Queue(this, 'ReviewDlq', {
      queueName: 'invasivetrace-review-dlq',
      encryption: sqs.QueueEncryption.KMS_MANAGED,
      retentionPeriod: cdk.Duration.days(14),
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    this.reviewQueue = new sqs.Queue(this, 'ReviewQueue', {
      queueName: 'invasivetrace-review-queue',
      encryption: sqs.QueueEncryption.KMS_MANAGED,
      retentionPeriod: cdk.Duration.days(4),
      visibilityTimeout: cdk.Duration.minutes(5),
      deadLetterQueue: { queue: this.reviewDlq, maxReceiveCount: 3 },
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const snsManagedKey = kms.Key.fromKeyArn(
      this,
      'SnsAwsManagedKey',
      this.formatArn({ service: 'kms', resource: 'alias', resourceName: 'aws/sns' }),
    );
    this.reviewAlerts = new sns.Topic(this, 'ReviewAlertsTopic', {
      displayName: 'InvasiveTrace review alerts',
      masterKey: snsManagedKey,
    });

    const reviewerEmail = new cdk.CfnParameter(this, 'ReviewerEmail', {
      type: 'String',
      description: 'Reviewer email for pending-sighting alerts.',
      allowedPattern: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$',
      constraintDescription: 'Enter a valid email address.',
    });
    const alertEmail = new cdk.CfnParameter(this, 'AlertEmail', {
      type: 'String',
      description: 'Alert email for pending-sighting notifications.',
      allowedPattern: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$',
      constraintDescription: 'Enter a valid email address.',
    });
    this.reviewAlerts.addSubscription(new subscriptions.EmailSubscription(reviewerEmail.valueAsString));
    this.reviewAlerts.addSubscription(new subscriptions.EmailSubscription(alertEmail.valueAsString));

    new cdk.CfnOutput(this, 'UploadsBucketName', { value: this.uploadsBucket.bucketName });
    new cdk.CfnOutput(this, 'PlantImagesBucketName', { value: plantImagesBucket.bucketName });
    new cdk.CfnOutput(this, 'PlantImagesBaseUrl', { value: `https://${plantImagesBucket.bucketRegionalDomainName}/plants/` });
    new cdk.CfnOutput(this, 'SpeciesTableName', { value: this.speciesTable.tableName });
    new cdk.CfnOutput(this, 'SightingsTableName', { value: this.sightingsTable.tableName });
    new cdk.CfnOutput(this, 'ReviewsTableName', { value: this.reviewsTable.tableName });
    new cdk.CfnOutput(this, 'ReviewQueueUrl', { value: this.reviewQueue.queueUrl });
    new cdk.CfnOutput(this, 'ReviewDlqUrl', { value: this.reviewDlq.queueUrl });
    new cdk.CfnOutput(this, 'ReviewAlertsTopicArn', { value: this.reviewAlerts.topicArn });
  }
}
