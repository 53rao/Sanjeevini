# InvasiveTrace AWS infrastructure

This is a TypeScript AWS CDK v2 app. `SetupStack` defines the Phase 0 monthly cost alert; `FoundationStack` defines shared storage and data resources. All AWS resources are provisioned with CDK.

## Local synthesis

```bash
npm install
npx cdk synth
```

Synthesis does not contact AWS or create resources. The default stack region is `ap-south-1`.

## Before any deployment

The AWS account and SSO profile must be confirmed first. Deploying and bootstrapping create AWS resources and may incur charges. The monthly budget emits notifications only and does not stop spending.

```bash
aws configure sso --profile invasivetrace
aws sso login --profile invasivetrace
aws sts get-caller-identity --profile invasivetrace
npx cdk bootstrap aws://ACCOUNT_ID/ap-south-1 --profile invasivetrace
```

After the user authorizes deployment, provide CloudFormation parameters without committing them:

```bash
npx cdk deploy SetupStack --profile invasivetrace \
  --parameters SetupStack:AlertEmail=YOUR_ALERT_EMAIL \
  --parameters SetupStack:MonthlyLimitUsd=YOUR_MONTHLY_LIMIT_USD

npx cdk deploy FoundationStack --profile invasivetrace \
  --parameters FoundationStack:ReviewerEmail=YOUR_REVIEWER_EMAIL \
  --parameters FoundationStack:AlertEmail=YOUR_ALERT_EMAIL
```

Confirm both SNS email subscriptions using the confirmation links. Do not commit the email addresses, `.env*`, credentials, or `cdk.out`.

The stack uses AWS-managed KMS keys (no monthly charge for key existence), on-demand DynamoDB, and `RemovalPolicy.DESTROY` resources intended for a disposable hackathon account. The upload bucket allows local development from `http://localhost:3000`; update this origin to the production app URL before hosted uploads.

`FoundationStack` also defines `PlantImagesBucket`, a separate public-read-only bucket for licensed, non-user HD/4K botanical reference photos. Reporter uploads remain in the private encrypted uploads bucket. `PlantImagesBucketName` and `PlantImagesBaseUrl` are CloudFormation outputs. After an approved deployment, validate and upload the local reference set with `python3 scripts/upload_plant_images.py --bucket BUCKET_NAME --apply`. No AWS upload or deployment has been run for this prototype.
