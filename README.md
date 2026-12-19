# InvasiveTrace Mangaluru (SANJEEVINI)

A field reporting and human-review tool for tracking invasive plants around Mangaluru. A reporter photographs a plant; the system checks that it is a plant photo, removes faces and text from the image, asks Bedrock vision to identify it three times, and checks the result against a source-backed regional invasive species list. A confident, agreed, source-backed invasive sighting becomes a public map pin automatically. Anything uncertain goes to a named human reviewer through email and a Cognito-protected queue; the reviewer confirms, corrects, or marks it not invasive, and the pin updates through DynamoDB Streams.

The winter-build goal is one reliable loop — phone photo to pin — plus an honest review path for the cases the model should not decide alone.

## Accuracy, cost and status

- **Accuracy: not yet measured.** No labeled field-photo set or deployed AWS stack was available locally. `eval/run_eval.py` uploads labeled photos, waits for each result, and writes the measured sentence `X% correct on N photos, Y% sent to review` (plus the wrong auto-pin rate and cost per 1,000 photos) to `eval/RESULTS.md`. The label format is `photo,true_species,is_invasive`, with native look-alikes as negatives.
- **Cost per 1,000 photos: not yet measured from live usage.** The pipeline estimates each photo's Bedrock cost from token usage and publishes it as the `InvasiveTrace/Pipeline` CloudWatch metric `EstimatedBedrockCostPerPhotoUsd`. Prices are configuration (`infra/cdk.json`: `$1.10` per 1M input tokens and `$5.50` per 1M output tokens for Claude Haiku 4.5 on Bedrock, i.e. `$0.0011` and `$0.0055` per 1K tokens). The eval runner computes cost per 1,000 photos from measured token usage recorded in DynamoDB.
- **Implementation status:** Phases 0–6 are implemented locally with CDK definitions, Lambda handlers, web UI, and tests. No AWS account was changed, no stack was deployed, and no live photo/email/review loop or live evaluation has been run yet. Deployment requires explicit authorization plus the account-specific values in `README_DEV.md` (SSO identity, reviewer/alert emails, hosted origin, and field photos).

## One failure handled well: Bedrock timeout

A Bedrock call can time out or throw before returning an identification. The Step Functions workflow retries the identify task with exponential backoff and jitter; after the retries are exhausted, a `Catch` block routes the execution to `WritePending`. The report is stored with status `pending` and the Bedrock error in `checks.error`, queued for review, and sent to the reviewer by SNS with a `/review?id=...` link. It is not dropped and does not get auto-pinned. The same path handles sanitisation failures without exposing the uncleaned original photo. Reproduce the local failure simulation (stubbed S3/Bedrock/DynamoDB/SQS/SNS, no AWS calls):

```bash
PYTHONPATH=backend .venv/bin/python scripts/demo_timeout_route.py
```

## Architecture

```mermaid
flowchart TB
  Reporter["Reporter PWA<br/>photo + location, offline outbox"] --> API["API Gateway + WAF<br/>presign / status / review"]
  API --> LambdaA["Lambda: presign, report_status, review"]
  API --> Cognito["Cognito (invite-only reviewer login)"]
  Reporter --> S3["S3 private uploads<br/>uploads/{id}/main.jpg last"]
  S3 --> EB["EventBridge rule"]
  EB --> SFN["Step Functions<br/>Gate → Sanitise → Map(3x Identify) → optional Close-up Identify → Verify → optional Source check → Route"]
  SFN --> Rek["Rekognition<br/>plant gate, faces, text"]
  SFN --> Bed["Bedrock vision (Claude Haiku 4.5)<br/>3 consensus runs + reasoning"]
  SFN --> DDB["DynamoDB<br/>Species, Sightings, Reviews"]
  SFN --> SQS["SQS review queue + DLQ"]
  SFN --> SNS["SNS review alerts"]
  SNS --> Reviewer["Reviewer /review page"]
  Reviewer --> API
  Reviewer --> S3
  DDB --> Streams["DynamoDB Streams"] --> Geo["Lambda: geojson + density"] --> MapS3["S3 map bucket"] --> CF["CloudFront OAC"] --> Map["Public field map"]
  Scheduler["EventBridge Scheduler<br/>nightly GBIF refresh + stale reminders"] --> LambdaS["Lambda: scheduler"]
  LambdaS --> DDB
  LambdaS --> SNS
  LambdaS --> GBIF["GBIF occurrence API"]
  SFN --> CW["CloudWatch<br/>logs, cost metric, DLQ alarms, dashboard"]
  LambdaS --> CW
  XRay["X-Ray"] -. traces .-> SFN
  Host["Amplify Hosting<br/>static Next.js export"] --> Reporter
```

## Why each AWS service is here

| Service | Job in this project |
| --- | --- |
| AWS Amplify Hosting | Serves the static Next.js PWA and reviewer page; connected to GitHub as a one-time manual step. |
| CloudFront + OAC | Serves private map GeoJSON/density files over HTTPS without making the S3 bucket public. |
| Amazon S3 | Private report uploads and clean sanitised copies; separate map bucket; separate public read-only licensed plant reference bucket. |
| AWS KMS | Encryption for uploads bucket, SNS topic, and SQS queues (AWS-managed keys to avoid a fixed customer-key charge). |
| Amazon API Gateway | Public reporter API with usage-plan key, throttles, and Cognito authorizer on reviewer routes. |
| AWS WAF | Regional per-IP rate limit on the anonymous upload API edge. |
| AWS Lambda (Python 3.12) | Gate, sanitise, identify, verify, source_check, route, write_sighting, write_pending, write_retake, presign, report_status, geojson, review, and scheduler jobs. |
| Amazon Cognito | Invite-only reviewer login; self sign-up is disabled and only admins create reviewers. |
| Amazon EventBridge | S3 object-created event starts the verification state machine on `main.jpg`. |
| EventBridge Scheduler | Nightly GBIF refresh job and daily reminder for pending reviews older than 24 hours. |
| AWS Step Functions | Orchestrates the verification flow, including the Map state for three parallel identification runs and retries/catches. |
| Amazon Rekognition | Detects plant labels for the photo gate, and faces/text boxes to blur before review or display. |
| Amazon Bedrock + Strands Agents | Open-ended vision identification and reasoning (Converse fallback if Strands is not packaged). |
| Amazon DynamoDB + Streams | Stores Species, Sightings (with `byId` and `byStatus` GSIs), and Reviews; Streams trigger map snapshot regeneration. |
| Amazon SQS + DLQ | Review queue and failure catch for pipeline events and scheduler invocations. |
| Amazon SNS | Reviewer email alerts with review links, stale-review reminders, and CloudWatch alarm notifications. |
| AWS X-Ray | Traces Lambda and Step Functions pipeline runs for debugging latency and failures. |
| Amazon CloudWatch | Logs, per-photo estimated Bedrock cost metric, DLQ-depth alarms above zero, and the operations dashboard. |
| AWS Budgets | Monthly cost alert in `SetupStack`; it warns but does not stop spending. |
| AWS IAM | Least-privilege roles and inline policies per Lambda/queue/topic. |
| AWS CDK (TypeScript) | Defines every stack and resource; no infrastructure is created by hand. |

## Data sources and licences

- **GRIIS India v1.6** (Global Register of Introduced and Invasive Species — India, DOI-linked GBIF ChecklistBank resource, **CC BY 4.0**): source for the invasive corpus in `data/species_seed.json` and the ChecklistBank evidence lookup for out-of-corpus consensus names. The seed contains 39 unique taxa; 34 are explicitly marked `Invasive` and treated as source-backed `known_invasive`; five remain `needs_review` candidates.
- **Regional field/forest evidence** (`data/regional_species_evidence.csv` and `regionalEvidence` in the seed): Kerala forest survey entries (KFRI, state-wide observations) and Karnataka state forest records. The Karnataka records are state-level, not district-level, and source URLs are retained per record. Review status is visible in the seed; ambiguous entries stay review candidates.
- **GBIF occurrence API** (`scripts/seed_map.py` and the nightly refresh Lambda): imports occurrences for `known_invasive` corpus taxa inside the coastal Karnataka bounding box (approximately 12.3–14.2°N, 74.5–75.9°E). Only records with a reusable licence — **CC0**, **CC BY 4.0**, or **CC BY-NC 4.0** — are kept, with occurrence URL, dataset key, and licence per record. CC BY requires attribution; CC BY-NC is for non-commercial use only.
- **ILORA**: occurrence data is not bundled or scraped. The importer accepts a user-authorized CSV export (`--ilora-csv`) and skips rows without valid coordinates or an explicit per-record licence.
- **OpenStreetMap**: map tiles and coordinate links use OpenStreetMap contributors, available under the **Open Database Licence (ODbL)**; attribution is shown on the map.
- **Plant imagery**: onboarding plant photos are user-provided WebP assets from the supplied `plant-ui.html`; the optional public reference bucket is for licensed HD/4K plant guide images with source/license metadata and never contains reporter uploads.
- **Field reports**: photos uploaded by reporters through the PWA; raw uploads are private and only sanitised `clean/` copies are shown to reviewers or processed for the map.

## Repository layout

```
src/app/            Next.js App Router PWA (reporter, map, /review)
src/components/     Location picker and native OSM field map
src/lib/            Reporter API, IndexedDB outbox, reviewer Cognito client
infra/              AWS CDK TypeScript stacks (foundation, pipeline, api, map, auth, observability)
backend/lambdas/    Python 3.12 Lambda handlers (including review and scheduler)
backend/common/     shared records, geohash, cost estimate, GBIF seed helpers
backend/tests/      pytest unit tests
data/               species seed and regional evidence
scripts/            seed_species.py, seed_map.py, invoke_local.py, demo_timeout_route.py
eval/               labels.csv, run_eval.py, RESULTS.md, README.md
```

## Run the web app locally

The repository root is the Next.js app (App Router, TypeScript, Tailwind CSS).

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Without AWS environment values, reports are saved in the browser IndexedDB outbox and `/review` explains which Cognito/API settings are missing. The static build (`npm run build`) writes `out/` for Amplify Hosting.

Local checks:

```bash
PYTHONPATH=backend .venv/bin/python -m pytest backend/tests -q
npx tsc --noEmit && npm run lint && npm run build
cd infra && npm run build && npm test -- --runInBand && npx cdk synth -c skipLambdaBundling=true
python3 eval/run_eval.py --dry-run
PYTHONPATH=backend .venv/bin/python scripts/demo_timeout_route.py
```

## Deployment

Not deployed yet. After explicit AWS authorization and supplying the account-specific values (SSO profile identity, reviewer and alert emails, hosted origin), follow the stack commands and manual steps recorded in [README_DEV.md](README_DEV.md). The only planned manual AWS actions are confirming SNS email subscriptions and connecting the GitHub repository to Amplify.

Project concept and verification rules: [idea.md](idea.md). Build plan and phase checklist: [progress.md](progress.md). Developer notes and test/deploy details: [README_DEV.md](README_DEV.md).

Design guidance for the field-guide/naturalist UI follows Anthropic's Claude Marketplace Frontend Design plugin, version 1.1.1 (Dec 16, 2026).
