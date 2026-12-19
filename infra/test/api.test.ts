import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { ApiStack } from '../lib/api-stack';
import { AuthStack } from '../lib/auth-stack';
import { FoundationStack } from '../lib/foundation-stack';

function makeApi(withAuth = false) {
  const app = new cdk.App({ context: { skipLambdaBundling: true } });
  const env = { account: '123456789012', region: 'ap-south-1' };
  const foundation = new FoundationStack(app, 'FoundationStack', {
    env,
    reporterOrigin: 'https://field.example.org',
  });
  const auth = withAuth ? new AuthStack(app, 'AuthStack', { env }) : undefined;
  const api = new ApiStack(app, 'ApiStack', {
    env,
    foundation,
    reporterOrigin: 'https://field.example.org',
    auth,
  });
  return Template.fromStack(api);
}

test('builds the report presign and status endpoints with public API key metering', () => {
  const template = makeApi();
  template.resourceCountIs('AWS::Lambda::Function', 2);
  template.resourceCountIs('AWS::ApiGateway::Method', 5); // POST, GET, and API Gateway's CORS preflight methods.
  template.hasResourceProperties('AWS::ApiGateway::Method', {
    HttpMethod: 'POST',
    ApiKeyRequired: true,
    Integration: Match.objectLike({ Type: 'AWS_PROXY' }),
  });
  template.hasResourceProperties('AWS::ApiGateway::Method', {
    HttpMethod: 'GET',
    ApiKeyRequired: true,
    Integration: Match.objectLike({ Type: 'AWS_PROXY' }),
  });
  template.resourceCountIs('AWS::ApiGateway::ApiKey', 1);
  template.resourceCountIs('AWS::ApiGateway::UsagePlan', 1);
});

test('applies a regional WAF rate limit and reporter CORS origin', () => {
  const template = makeApi();
  template.hasResourceProperties('AWS::WAFv2::WebACL', {
    Scope: 'REGIONAL',
    Rules: Match.arrayWith([Match.objectLike({
      Statement: { RateBasedStatement: { AggregateKeyType: 'IP', Limit: 500 } },
      Action: { Block: {} },
    })]),
  });
  template.resourceCountIs('AWS::WAFv2::WebACLAssociation', 1);
  template.hasResourceProperties('AWS::ApiGateway::RestApi', {
    Name: 'SANJEEVINI Reporter API',
    EndpointConfiguration: { Types: ['REGIONAL'] },
  });
});

test('protects /review routes with Cognito user pool authorizer', () => {
  const template = makeApi(true);
  template.resourceCountIs('AWS::Lambda::Function', 3);
  template.hasResourceProperties('AWS::ApiGateway::Authorizer', {
    Type: 'COGNITO_USER_POOLS',
    IdentitySource: 'method.request.header.Authorization',
  });
  template.hasResourceProperties('AWS::Lambda::Function', {
    Handler: 'lambdas.review.handler.handler',
    Runtime: 'python3.12',
  });
});
