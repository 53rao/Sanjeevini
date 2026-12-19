import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { AuthStack } from '../lib/auth-stack';

test('creates invite-only Cognito user pool and public web client without a secret', () => {
  const app = new cdk.App();
  const stack = new AuthStack(app, 'AuthStack', {
    env: { account: '123456789012', region: 'ap-south-1' },
  });
  const template = Template.fromStack(stack);

  template.hasResourceProperties('AWS::Cognito::UserPool', {
    UserPoolName: 'sanjeevini-reviewers',
    AdminCreateUserConfig: {
      AllowAdminCreateUserOnly: true,
    },
    UsernameAttributes: ['email'],
    AutoVerifiedAttributes: ['email'],
  });
  template.hasResourceProperties('AWS::Cognito::UserPoolClient', {
    ClientName: 'sanjeevini-reviewer-web',
    GenerateSecret: false,
    ExplicitAuthFlows: Match.arrayWith(['ALLOW_USER_PASSWORD_AUTH', 'ALLOW_USER_SRP_AUTH']),
  });
  template.hasOutput('ReviewerUserPoolId', {});
  template.hasOutput('ReviewerUserPoolClientId', {});
  template.hasOutput('CreateReviewerCommand', {});
});

