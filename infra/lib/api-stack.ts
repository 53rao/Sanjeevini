import * as path from 'path';
import * as cdk from 'aws-cdk-lib';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as wafv2 from 'aws-cdk-lib/aws-wafv2';
import { Construct } from 'constructs';
import { AuthStack } from './auth-stack';
import { FoundationStack } from './foundation-stack';

export interface ApiStackProps extends cdk.StackProps {
  foundation: FoundationStack;
  reporterOrigin: string;
  auth?: AuthStack;
}

/** Phase 3 anonymous reporter API: short-lived S3 POSTs and public status polling. */
export class ApiStack extends cdk.Stack {
  public readonly api: apigateway.RestApi;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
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

    const presignFn = new lambda.Function(this, 'PresignReportFunction', {
      runtime: lambda.Runtime.PYTHON_3_12,
      architecture: lambda.Architecture.X86_64,
      handler: 'lambdas.presign.handler.handler',
      code: lambdaCode,
      memorySize: 256,
      timeout: cdk.Duration.seconds(10),
      tracing: lambda.Tracing.ACTIVE,
      environment: {
        UPLOADS_BUCKET: props.foundation.uploadsBucket.bucketName,
        REPORTER_ORIGIN: props.reporterOrigin,
      },
    });
    const statusFn = new lambda.Function(this, 'ReportStatusFunction', {
      runtime: lambda.Runtime.PYTHON_3_12,
      architecture: lambda.Architecture.X86_64,
      handler: 'lambdas.report_status.handler.handler',
      code: lambdaCode,
      memorySize: 256,
      timeout: cdk.Duration.seconds(10),
      tracing: lambda.Tracing.ACTIVE,
      environment: {
        SIGHTINGS_TABLE: props.foundation.sightingsTable.tableName,
        UPLOADS_BUCKET: props.foundation.uploadsBucket.bucketName,
        REPORTER_ORIGIN: props.reporterOrigin,
      },
    });
    props.foundation.uploadsBucket.grantPut(presignFn, 'uploads/*');
    props.foundation.sightingsTable.grantReadData(statusFn);
    props.foundation.uploadsBucket.grantRead(statusFn, 'uploads/*');

    const accessLogs = new logs.LogGroup(this, 'ReporterApiAccessLogs', {
      logGroupName: '/aws/apigateway/sanjeevini-reporter',
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    this.api = new apigateway.RestApi(this, 'ReporterApi', {
      restApiName: 'SANJEEVINI Reporter API',
      description: 'Creates constrained field-photo uploads and returns report processing status.',
      endpointConfiguration: { types: [apigateway.EndpointType.REGIONAL] },
      defaultCorsPreflightOptions: {
        allowOrigins: [props.reporterOrigin],
        allowMethods: ['OPTIONS', 'POST', 'GET'],
        allowHeaders: ['Content-Type', 'X-Api-Key', 'Authorization'],
        maxAge: cdk.Duration.hours(1),
      },
      deployOptions: {
        stageName: 'prod',
        tracingEnabled: true,
        metricsEnabled: true,
        loggingLevel: apigateway.MethodLoggingLevel.ERROR,
        dataTraceEnabled: false,
        accessLogDestination: new apigateway.LogGroupLogDestination(accessLogs),
        accessLogFormat: apigateway.AccessLogFormat.jsonWithStandardFields(),
        methodOptions: {
          '/*/*': { throttlingRateLimit: 10, throttlingBurstLimit: 20 },
        },
      },
    });

    const reportResource = this.api.root.addResource('reports');
    const createReport = reportResource.addMethod('POST', new apigateway.LambdaIntegration(presignFn), { apiKeyRequired: true });
    const reportStatus = reportResource.addResource('{id}').addMethod('GET', new apigateway.LambdaIntegration(statusFn), { apiKeyRequired: true });

    const stageThrottles: apigateway.ThrottlingPerMethod[] = [
      { method: createReport, throttle: { rateLimit: 2, burstLimit: 5 } },
      { method: reportStatus, throttle: { rateLimit: 10, burstLimit: 20 } },
    ];

    if (props.auth) {
      const reviewFn = new lambda.Function(this, 'ReviewFunction', {
        runtime: lambda.Runtime.PYTHON_3_12,
        architecture: lambda.Architecture.X86_64,
        handler: 'lambdas.review.handler.handler',
        code: lambdaCode,
        memorySize: 256,
        timeout: cdk.Duration.seconds(15),
        tracing: lambda.Tracing.ACTIVE,
        environment: {
          SIGHTINGS_TABLE: props.foundation.sightingsTable.tableName,
          REVIEWS_TABLE: props.foundation.reviewsTable.tableName,
          UPLOADS_BUCKET: props.foundation.uploadsBucket.bucketName,
          REPORTER_ORIGIN: props.reporterOrigin,
        },
      });
      props.foundation.sightingsTable.grantReadWriteData(reviewFn);
      props.foundation.reviewsTable.grantReadWriteData(reviewFn);
      props.foundation.uploadsBucket.grantRead(reviewFn, 'clean/*');

      const authorizer = new apigateway.CognitoUserPoolsAuthorizer(this, 'ReviewerAuthorizer', {
        cognitoUserPools: [props.auth.userPool],
        authorizerName: 'sanjeevini-reviewer-auth',
        identitySource: 'method.request.header.Authorization',
      });
      const authMethodOptions: apigateway.MethodOptions = {
        authorizer,
        authorizationType: apigateway.AuthorizationType.COGNITO,
      };
      const reviewIntegration = new apigateway.LambdaIntegration(reviewFn);
      const reviewRoot = this.api.root.addResource('review');
      const reviewPending = reviewRoot.addResource('pending').addMethod('GET', reviewIntegration, authMethodOptions);
      const reviewItem = reviewRoot.addResource('{id}');
      const reviewDetail = reviewItem.addMethod('GET', reviewIntegration, authMethodOptions);
      const reviewDecide = reviewItem.addMethod('POST', reviewIntegration, authMethodOptions);
      stageThrottles.push(
        { method: reviewPending, throttle: { rateLimit: 5, burstLimit: 10 } },
        { method: reviewDetail, throttle: { rateLimit: 5, burstLimit: 10 } },
        { method: reviewDecide, throttle: { rateLimit: 2, burstLimit: 5 } },
      );
    }

    // This key is a public usage-plan identifier in the static app, not an auth
    // secret. The WAF and API stage throttles apply to anonymous traffic too.
    const apiKey = this.api.addApiKey('ReporterPublicApiKey', { apiKeyName: 'sanjeevini-reporter-public' });
    const usagePlan = this.api.addUsagePlan('ReporterUsagePlan', {
      name: 'sanjeevini-reporter',
      throttle: { rateLimit: 10, burstLimit: 20 },
      quota: { limit: 10000, period: apigateway.Period.MONTH },
    });
    usagePlan.addApiKey(apiKey);
    usagePlan.addApiStage({
      stage: this.api.deploymentStage,
      throttle: stageThrottles,
    });

    const rateLimitMetric = 'SanjeeviniReporterRateLimit';
    const webAcl = new wafv2.CfnWebACL(this, 'ReporterWebAcl', {
      name: 'sanjeevini-reporter-rate-limit',
      scope: 'REGIONAL',
      defaultAction: { allow: {} },
      visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: rateLimitMetric, sampledRequestsEnabled: true },
      rules: [{
        name: 'BlockExcessiveRequestsPerIp',
        priority: 1,
        action: { block: {} },
        statement: { rateBasedStatement: { aggregateKeyType: 'IP', limit: 500 } },
        visibilityConfig: { cloudWatchMetricsEnabled: true, metricName: rateLimitMetric, sampledRequestsEnabled: true },
      }],
    });
    new wafv2.CfnWebACLAssociation(this, 'ReporterWebAclAssociation', {
      resourceArn: this.api.deploymentStage.stageArn,
      webAclArn: webAcl.attrArn,
    });

    new cdk.CfnOutput(this, 'ReporterApiUrl', { value: this.api.url });
    new cdk.CfnOutput(this, 'ReporterApiKeyId', { value: apiKey.keyId });
  }
}
