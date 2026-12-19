import * as cdk from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import { Construct } from 'constructs';

/** Phase 5 reviewer authentication: invite-only Cognito user pool. */
export class AuthStack extends cdk.Stack {
  public readonly userPool: cognito.UserPool;
  public readonly userPoolClient: cognito.UserPoolClient;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);
    cdk.Tags.of(this).add('Project', 'InvasiveTraceMangaluru');
    cdk.Tags.of(this).add('ManagedBy', 'AWS CDK');

    this.userPool = new cognito.UserPool(this, 'ReviewerUserPool', {
      userPoolName: 'sanjeevini-reviewers',
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      autoVerify: { email: true },
      passwordPolicy: {
        minLength: 10,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: false,
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    this.userPoolClient = this.userPool.addClient('ReviewerWebClient', {
      userPoolClientName: 'sanjeevini-reviewer-web',
      generateSecret: false,
      authFlows: {
        userPassword: true,
        userSrp: true,
      },
      accessTokenValidity: cdk.Duration.hours(1),
      idTokenValidity: cdk.Duration.hours(1),
      refreshTokenValidity: cdk.Duration.days(7),
      preventUserExistenceErrors: true,
    });

    new cdk.CfnOutput(this, 'ReviewerUserPoolId', { value: this.userPool.userPoolId });
    new cdk.CfnOutput(this, 'ReviewerUserPoolClientId', { value: this.userPoolClient.userPoolClientId });
    new cdk.CfnOutput(this, 'ReviewerRegion', { value: this.region });
    new cdk.CfnOutput(this, 'CreateReviewerCommand', {
      value: `aws cognito-idp admin-create-user --user-pool-id ${this.userPool.userPoolId} --username <reviewer-email> --user-attributes Name=email,Value=<reviewer-email> Name=email_verified,Value=true --profile invasivetrace --region ${this.region}`,
    });
  }
}

