# SANJEEVINI developer notes

## Phase 0: local scaffold

The repository root is the Next.js app. AWS CDK TypeScript lives in `infra/`; Python Lambda code and scripts use Python 3.12 at deployment time.

No AWS account has been inspected or changed as part of this local scaffold. Configure the existing-or-new SSO profile with `aws configure sso --profile invasivetrace`, selecting `ap-south-1` as the default service region. Confirm the intended account with `aws sts get-caller-identity --profile invasivetrace` before any AWS operation.

The CDK app defines `SetupStack` (monthly cost notifications) and `FoundationStack` (Phase 1 shared resources). Synthesizing is local. Bootstrapping and deploying can create billable resources; do not run them until the user opts in and provides the required account details.

## Phase 1: foundation code

`infra/lib/foundation-stack.ts` defines private, encrypted upload and map buckets; on-demand Species, Sightings, and Reviews tables; a review queue plus DLQ; and an encrypted SNS review topic. Resource names and table indexes follow `idea.md`.

The stack uses AWS-managed KMS keys instead of creating a customer-managed key to avoid a separate monthly key charge. DynamoDB is on-demand. These choices still do not make requests, storage, or other AWS use free. Both buckets are configured for deletion with the hackathon stack; deleting the stack deletes the bucket contents.

Species source data is derived by `scripts/build_species_seed.py` from the GRIIS India v1.6 archive plus regional field evidence recorded in `data/regional_species_evidence.csv`. It contains 39 unique taxa from 38 Kerala survey entries and five Karnataka state forest records, with three taxa in both sources and one pair of Mimosa varieties consolidated to species level. The Karnataka records are state-level, not district-level. Thirty-four records explicitly marked `Invasive` by GRIIS are `known_invasive`; the other five remain in the corpus as `needs_review`. `Achyranthes aspera` additionally needs local expert review. Run `python3 scripts/seed_species.py --validate-only` to validate; `--apply` upserts all source records and preserves existing human decisions.

### Local commands

```bash
cd infra
npm run build
npx cdk synth
```

```bash
python3 scripts/build_species_seed.py
python3 scripts/seed_species.py --validate-only
```

### Deployment values still needed

- AWS account ID and confirmation to bootstrap/deploy.
- Reviewer and alert email addresses.
- Monthly alert threshold in USD.
- AWS account identity check and deployment authorization.
- Human approval of seed species before any sightings can auto-pin.
- A field-photo sample for the Bedrock image inference check.
- Reporter website origin for production S3 CORS (Phase 3).

No AWS deployment or seed write has been performed.

## Phase 3: Reporter API and app (2026-12-18)

Built: Added `ApiStack` with `POST /reports` returning 15-minute, image/JPEG-only presigned S3 POST forms capped at 8 MB, exact report keys, and main-photo location/note metadata. `GET /reports/{id}` queries the Sightings `byId` GSI and returns only report status and display fields. API Gateway has required public usage-plan key, method throttles, API access logs and exact-origin CORS; a regional WAF blocks IPs above the rate threshold. `write_retake` stores gate failures so status polling can return `retake`.

Reporter flow: the form accepts a main photo and optional close-up, compresses both to JPEG at up to 1600px, records GPS or a selected OSM map point/manual coordinates, and saves report blobs and metadata in IndexedDB. The outbox retries on app open and when connectivity returns. It uploads close-up first and `main.jpg` last, then polls for `pinned`, `sent for review` or `retake`. Reports show local upload and offline states. PWA support includes a static manifest, 192/512 icons, and an app-shell service worker. The design uses the existing approved page style. Native IndexedDB is used directly instead of adding an external library.

Static hosting: `next.config.ts` exports the app to `out/`; `amplify.yml` publishes that directory. The build uses Webpack to avoid Turbopack's sandbox-only helper-port restriction. Google-hosted fonts were replaced with local system font stacks so the static build does not depend on fetching font files.

Services: API Gateway REST, Lambda (presign, status), S3 private uploads, DynamoDB status index, WAFv2, CloudWatch access logs, X-Ray, browser IndexedDB/service worker and OpenStreetMap tiles. No AWS calls or deployments were made. Phase 4's GeoJSON writer/CloudFront distribution and a live map feed remain outstanding.

Run locally: copy `env.example` to `.env.local`, configure `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_API_KEY` after deployment, then run `npm run dev`. `npm run build` creates `out/`; public env vars must be set at build time. If the API config is absent, reports stay saved on-device and show `Upload unavailable`. A production API's `reporterOrigin` CDK context must exactly match the hosted app origin. On phones, use HTTPS for geolocation and service workers.

Deploy: not deployed. After AWS values and approval are ready, deploy the dependent Foundation/Pipeline/Api stacks using the hosted origin as `-c reporterOrigin=https://<hosted-domain>`. Set Amplify env vars `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_API_KEY`. The API key is public and exists only as a usage-plan identifier; WAF and stage throttles apply at the API edge. The Amplify app connection to GitHub remains a one-time manual setup.

Outputs: `/reports` creates upload forms; `/reports/{id}` reports pipeline state; client shows local queued, uploading, identifying, pinned, review, and retake states. `ReporterApiUrl` and `ReporterApiKeyId` are CDK outputs. Retrieve the key value after deployment with `aws apigateway get-api-key --api-key <ReporterApiKeyId> --include-value --query value --output text --profile invasivetrace --region ap-south-1`; set that value as `NEXT_PUBLIC_API_KEY` before the static build.

Checks: `npm run lint`, `npx tsc --noEmit`, and `npm run build` pass; static routes `/`, `/_not-found`, and `/v2` were prerendered. `PYTHONPATH=backend .venv/bin/python -m pytest backend/tests -q` passes (23 tests). `cd infra && npm run build`, `npm test -- --runInBand` (4 tests), and `npx cdk synth -c skipLambdaBundling=true` pass. No image was uploaded to AWS and no live offline/reconnect test was possible without a deployed API.

Known issues: deploy-time account, email and hosted-origin values are not configured. Actual AWS S3 upload, EventBridge processing and report status have not been exercised. WAF/API/S3/DynamoDB usage can incur AWS charges. Recent reports and queued photos persist in the browser's IndexedDB until browser storage is cleared.

Next: deploy after account, reviewer/alert email and hosted origin values are ready; run a phone photo through the real pipeline and verify airplane-mode retry.

## Frontend onboarding update (2026-12-18)

Built: four-screen first-visit flow with GSAP reveals, optional location and camera permissions, then account or guest choices. It follows the latest full-screen photo reference: no logo, a different plant image per screen, white headline, dark photo overlay, and translucent bottom controls. Guest continuation is local and remembers completion in browser storage. The account action is not connected because there is no signup route or identity provider. Mobile has a “Check a plant” hero button, and the specimen carousel rotates every five seconds on mobile and desktop. Intro imagery uses WebP assets extracted from the user-provided `plant-ui.html`.

Services: GSAP, browser Geolocation API, browser MediaDevices API, and localStorage. Location and camera permissions are requested only after the user presses the corresponding button. No AWS services are called.

Run locally: `npm run dev` from the repository root. Clear `sanjeevini:intro-complete` from browser localStorage to replay onboarding.

Deploy: not deployed.

Outputs: four full-screen intro steps; optional location and camera grants; create-account placeholder; working “Continue as guest”; mobile scan action.

Checks: `npm run lint` and `npx tsc --noEmit` pass. The latest webpack build could not fetch the existing `next/font` Google Fonts (`fonts.googleapis.com` is unreachable in this environment).

Known issues: create-account is not connected to an auth service. Camera permission requires HTTPS or localhost and is optional. Location is optional.

Next: connect signup only after an identity provider is selected; complete the reporting API and live map feed after AWS verification.

## Phase 2: verification pipeline (2026-12-18)

Built: `PipelineStack` has nine Python 3.12 Lambda functions. S3 Object Created for `*/main.jpg` starts the workflow. The gate reads S3 metadata and requires Rekognition to detect a plant label at 80% confidence. Sanitization blurs Rekognition face and text boxes, re-encodes to strip EXIF, downsizes to 1600px, and caps clean images at 3.5 MB. Three Bedrock identifications run in a Step Functions Map state; a supplied close-up is identified once. Verify requires 2/3 name agreement, a source-backed corpus match, close-up agreement when present, and location inside the configured coastal Karnataka bounds (lat 11.5–14.2, lon 74.2–75.8). The 34 taxa explicitly marked invasive in GRIIS India v1.6 can qualify without separate per-species human approval. Ambiguous species in the corpus remain review candidates. For a consensus name absent from the corpus, `source_check` retrieves the matching GRIIS India ChecklistBank record and asks Bedrock for a constrained evidence summary; it always keeps that report pending for human review. Retrieved evidence or source/assessment errors are recorded in the review log. Only qualifying known-corpus sightings route to `auto`; uncertain/model failures write `pending` to Sightings, SQS and SNS. Privacy-stage failures go to review without exposing the uncleaned original. Step Functions retries model failures with backoff.

Services: EventBridge, Step Functions Standard, Lambda, Rekognition DetectLabels/DetectFaces/DetectText, Bedrock Converse, S3, DynamoDB, SQS, SNS, CloudWatch Logs, and X-Ray. No infrastructure has been deployed. `FoundationStack` must exist and its reviewer/alert email parameters need values and SNS confirmation. Seed entries are unapproved, so they will be reviewed until the species records are explicitly approved.

Model and data routing: `in.anthropic.claude-haiku-4-5-20251001-v1:0`, passed into CDK through the `bedrockModelId` context in `infra/cdk.json`. The user successfully tested a text Converse request. The Bedrock model card lists standard image support and says the India geographic profile can route between ap-south-1 (Mumbai) and ap-south-2 (Hyderabad); this is regional routing within India, not single-Region processing. See [Claude Haiku 4.5 model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-4-5.html). Identification uses temperature 0.7, maximum 500 tokens, and the prompt asks for `scientific_name`, `confidence`, `reasoning`, `visible_features`, and `is_plant`. The species list is not sent to the model. Confidence is informational; the automatic decision relies on run agreement and the checks above.

Run locally: From the repository root, `PYTHONPATH=backend .venv/bin/python -m pytest backend/tests -q`. For infrastructure checks without Docker, run `cd infra && npm run build && npx cdk synth -c skipLambdaBundling=true`. That flag is synth-only; the resulting asset omits the Pillow/Strands runtime dependencies. A real deploy/synth uses the default Docker bundler to install `backend/requirements-lambda.txt`. To call the real model with a local plant photo: `AWS_PROFILE=invasivetrace .venv/bin/python scripts/invoke_local.py identify /path/to/field-photo.jpg --model-id in.anthropic.claude-haiku-4-5-20251001-v1:0`. The repository has no `samples/sample1.jpg` yet, so no image request was run.

Deploy: Not deployed. Once the foundation values and deployment approval are ready, `cd infra && npx cdk deploy PipelineStack --profile invasivetrace --parameters FoundationStack:ReviewerEmail=<reviewer> --parameters FoundationStack:AlertEmail=<alerts>`. CDK will also deploy the FoundationStack dependency. Keep the SSO profile's default region at `ap-south-1`; the user-supplied `in.` profile may send inference to either Indian destination region.

Outputs: `PipelineStack` emits the verification state-machine ARN, configured model ID, and pipeline EventBridge DLQ URL. Runtime outputs are a retake terminal state, an `auto` Sightings record, or a `pending` Sightings record plus review queue/email alert.

Checks: `PYTHONPATH=backend .venv/bin/python -m pytest backend/tests -q` passes (18 tests). `cd infra && npm run build` passes. `cd infra && npm test -- --runInBand` passes (2 tests). `cd infra && npx cdk synth -c skipLambdaBundling=true` passes. Docker-bundled asset synthesis was not run because the local Docker socket denies access; no AWS API calls or deployments were made as part of this implementation.

Known issues: The user verified model access with text, but image inference and the live GRIIS source lookup have not been called in AWS. No sample image is present. The Bedrock model/profile has image support in AWS documentation, but account-side image inference permissions and runtime cost remain untested. A privacy scan failure deliberately creates a pending record without a photo key for review. The Phase 3 client/API are implemented locally, but their AWS upload and status path remains unverified until deployment.

Next: after the Phase 3 API is deployed, provide a field photo and verify S3 upload, Step Functions status, image inference and the review notification against the live stack.

## Phase 4: Public map feed (2026-12-18)

Built: Added `MapStack`. A DynamoDB Streams Lambda scans the Sightings table and writes a public-safe GeoJSON `FeatureCollection` plus density counts grouped by geohash5 and month. It includes only `auto`, `reviewed` and `seed` statuses and omits pending records, notes and photo keys. The private map bucket is read through a CloudFront OAC distribution with HTTPS, CORS and a 30-second cache. The map bucket uses S3-managed encryption so CloudFront OAC can read map objects without a billable customer-managed KMS key. Report uploads remain in their separate private bucket.

Map UI: The full-screen map loads `NEXT_PUBLIC_MAP_URL` plus the paired `density.json`, and has status-colored report pins, month filtering, density view, pan/zoom, report selection and visible OpenStreetMap attribution. A lightweight native OSM tile renderer is used instead of Leaflet because the Leaflet package could not be installed from the local offline npm cache and this static-first page avoids adding unnecessary client dependencies. Local defaults are empty fixtures at `public/mock/sightings.geojson` and `public/mock/density.json`.

Data sources and use: `scripts/seed_map.py` fetches GBIF occurrence data for corpus taxa explicitly marked `known_invasive`, scoped to India and the Dakshina Kannada area. Each imported row retains its GBIF occurrence URL, dataset key and accepted record license (CC0, CC BY 4.0 or CC BY-NC 4.0); rows outside the bounding box or without one of those licenses are skipped. GBIF requires appropriate attribution for CC BY data and restricts CC BY-NC data to non-commercial use. ILORA offers occurrence data but currently requires a login for table downloads; the importer accepts an authorized CSV export and requires coordinates and an explicit license on each row. No ILORA records are bundled or scraped. Existing field reports come from the report workflow; no field-coordinate CSV was available.

Services: DynamoDB Streams, Python 3.12 Lambda, S3, CloudFront OAC and browser OSM tiles. No AWS calls, data imports or deployments were made.

Run locally: `npm run dev` uses empty map fixtures. For seed preview, run `python3 scripts/seed_map.py --out /tmp/sanjeevini-map-seed.json` (makes public GBIF API reads, no AWS writes); `--ilora-csv <authorized-export.csv>` optionally includes an authorized ILORA export. `--apply --profile invasivetrace` is required to write records to DynamoDB.

Deploy: after Phase 1–3 stacks exist and deployment is authorized, run `cd infra && npx cdk deploy MapStack --profile invasivetrace`. Use the `MapGeoJsonUrl` output as Amplify's `NEXT_PUBLIC_MAP_URL`, then rebuild and publish the static site. Run the seed script with `--apply` to insert GBIF rows; each table write triggers map regeneration.

Checks: `npm run lint` and `npx tsc --noEmit` pass; `PYTHONPATH=backend .venv/bin/python -m pytest backend/tests -q` passes (26 tests, including `test_phase4.py` for GeoJSON filtering, density aggregation, S3 snapshot uploads, and `seed_map` license/bounds checks); `cd infra && npm run build`, `npm test -- --runInBand` (7 tests, including `map.test.ts`), and `npx cdk synth -c skipLambdaBundling=true` pass. Fixed a missing `aws-s3` import in `infra/lib/map-stack.ts`, removed an unused `Decimal` import in `backend/lambdas/geojson/handler.py`, and converted `lat`/`lon` to `Decimal` during DynamoDB writes in `scripts/seed_map.py`.

Status: Local Phase 4 implementation and tests are complete. Live CloudFront reads, stream processing, GBIF import and map refresh have not been verified because no AWS calls or deployments were performed (per the local-only rule). Phase 4 remains unchecked until the live core loop is verified.

## Phase 5: Reviewer workflow (2026-12-19)

Built: Added `AuthStack` with an invite-only Cognito user pool (`selfSignUpEnabled: false`, email sign-in, password policy, `RemovalPolicy.DESTROY`) and a public web client without a secret. Exposed `reviewsTable` from `FoundationStack`. Added `backend/lambdas/review/handler.py` handling `GET /review/pending` (`byStatus` GSI), `GET /review/{id}` (short-lived presigned GET strictly for sanitized `clean/` photos plus full `checks` log), and `POST /review/{id}` (`confirm`, `correct`, or `not_invasive`: writes `InvasiveTrace-Reviews` and updates `InvasiveTrace-Sightings` so DynamoDB Streams refreshes the public map). Wired those routes behind a `CognitoUserPoolsAuthorizer` in `ApiStack` and added `Authorization` to CORS `allowHeaders`. Updated `write_pending` to convert `lat`/`lon` to `Decimal` and include `{REPORTER_ORIGIN}/review?id={reportId}` in SNS alert emails. Built the desktop-first `/review` page (`src/app/review/page.tsx`) and lightweight Cognito REST client (`src/lib/review-api.ts`) using `Newsreader` + `IBM Plex Sans`, pending list, sanitized photo, OSM coordinate link, all three model runs with reasoning, failed checks highlighted, and Confirm / Correct / Not invasive actions.

Services: Amazon Cognito User Pools, API Gateway Cognito Authorizer, Python 3.12 Lambda (`review`), DynamoDB (`Reviews`, `Sightings` GSIs + Streams), S3 presigned GET (`clean/` only), SNS email link. No AWS calls or deployments were made.

Run locally: copy `env.example` to `.env.local` and run `npm run dev`, then visit `/review`. Without `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_USER_POOL_CLIENT_ID`, `/review` displays a clear unconfigured notice and disables sign-in.

Deploy: after Phase 0–4 stacks exist and deployment is authorized, run `cd infra && npx cdk deploy AuthStack PipelineStack ApiStack --profile invasivetrace`. Create the reviewer with the `CreateReviewerCommand` output (`aws cognito-idp admin-create-user ...`), then set `NEXT_PUBLIC_COGNITO_REGION`, `NEXT_PUBLIC_USER_POOL_ID`, and `NEXT_PUBLIC_USER_POOL_CLIENT_ID` in Amplify and rebuild.

Outputs: `AuthStack` emits `ReviewerUserPoolId`, `ReviewerUserPoolClientId`, `ReviewerRegion`, and `CreateReviewerCommand`.

Checks: `cd infra && npm run build`, `npm test -- --runInBand` (4 suites, 9 tests including `auth.test.ts` and Cognito assertions in `api.test.ts`), and `npx cdk synth -c skipLambdaBundling=true` pass (all 6 stacks). `PYTHONPATH=backend .venv/bin/python -m pytest backend/tests -q` passes (30 tests, including `test_phase5.py`). `npx tsc --noEmit && npm run lint` pass.

Known issues: Live Cognito sign-in, presigned clean photo display, and email-to-correction-to-map-refresh have not been exercised in AWS. Note that static export uses `/review?id={reportId}` instead of `/review/[id]` so arbitrary report IDs never 404 on Amplify Hosting.

Next: deploy stacks when authorized, create the reviewer account in Cognito, and verify the full loop (uncertain photo -> email link -> reviewer corrects -> map pin updates).

## Phase 6: Hardening, observability, eval and public README (2026-12-19)

Built: Added `backend/common/costs.py` to estimate Bedrock token cost from configured prices (Claude Haiku 4.5: `$0.0011` per 1K input tokens, `$0.0055` per 1K output tokens, stored as `bedrockInputPricePer1kUsd`/`bedrockOutputPricePer1kUsd` in `infra/cdk.json` context). `identify` now attaches `estimatedCostUsd` to each run; `verify` sums run + close-up usage, returns `estimatedCostUsd`/`usage`, and publishes the CloudWatch custom metric `InvasiveTrace/Pipeline / EstimatedBedrockCostPerPhotoUsd`. Added `ObservabilityStack` with two Python 3.12 scheduler Lambdas (`lambdas.scheduler.handler.gbif_refresh` and `stale_reminder`), EventBridge Scheduler cron jobs in `Asia/Kolkata` (nightly GBIF refresh at 02:00 and stale-review reminder at 09:00, with a scheduler DLQ), CloudWatch alarms on review, pipeline-event, and scheduler DLQ depth > 0, and the `InvasiveTrace-Operations` dashboard (queues/DLQs, workflow starts/failures, estimated cost per photo). Refactored shared GBIF/licence/normalisation helpers from `scripts/seed_map.py` into `backend/common/map_seed.py` so the nightly Lambda can reuse them; the scheduler refreshes only `known_invasive` corpus species and upserts licensed seed rows. The stale-review job queries pending sightings and sends one SNS reminder listing items older than 24 hours with `/review?id=...` links. Added `scripts/demo_timeout_route.py` and unit/CDK tests for the Bedrock-timeout failure path, which retries then catches to `WritePending` and persists `pending` with the error plus SQS/SNS review routing. Added `eval/run_eval.py`, `eval/labels.csv` header, `eval/README.md`, and renderer logic for `eval/RESULTS.md`: validates labels, supports `--dry-run`, uploads photos through the reporter API, waits for terminal status, reads token usage from the Sightings table for cost per 1,000 photos, and reports percent correct on N photos, percent sent to review, and wrong auto-pin rate. Final UI polish per frontend-design skill: fixed review verification-check parsing for the current nested verify shape, added agreement/corpus/close-up/location outcome summary, stale >24h queue badge, photo/check empty states, reviewer link from home footer, and 48px-friendly controls. Expanded public `README.md` with pitch, service rationale, architecture Mermaid diagram, data licences, timeout failure case, and honest pending accuracy/cost markers.

Services: EventBridge Scheduler, Lambda (2 scheduler functions), CloudWatch custom metric/alarms/dashboard, SNS alarm + reminder actions, SQS scheduler DLQ, IAM (CloudWatch PutMetricData constrained to `InvasiveTrace/Pipeline`), DynamoDB reads/writes for scheduled seed refresh/reminders, and reused Foundation/Pipeline resources. No AWS calls or deployments were made.

Run locally: `PYTHONPATH=backend .venv/bin/python -m pytest backend/tests -q`; `python3 eval/run_eval.py --dry-run`; `PYTHONPATH=backend .venv/bin/python scripts/demo_timeout_route.py`; `npx tsc --noEmit && npm run lint && npm run build`; `cd infra && npm run build && npm test -- --runInBand && npx cdk synth -c skipLambdaBundling=true`. For a live eval, set `NEXT_PUBLIC_API_URL`/`NEXT_PUBLIC_API_KEY` (or `EVAL_API_URL`/`EVAL_API_KEY`), populate `eval/labels.csv` with real field photos (at least 15 per target species plus native look-alikes as negatives), and run `python3 eval/run_eval.py` with AWS read access (`--table`, `--region`, `--profile`).

Deploy: not deployed. When authorized, run `cd infra && npx cdk deploy --all --profile invasivetrace` with the required CDK parameters/context values, confirm SNS emails, create the reviewer with the `AuthStack` output command, configure Amplify env vars, and then run the live eval and a real-phone pass. Set `reporterOrigin` to the hosted origin so SNS review links and S3 CORS match production.

Outputs: `ObservabilityStack` outputs `OperationsDashboardName`, `OperationsDashboardUrl`, `GbifRefreshScheduleName`, `StaleReviewReminderScheduleName`, and `SchedulerDlqUrl`. CloudWatch namespace/metric: `InvasiveTrace/Pipeline` / `EstimatedBedrockCostPerPhotoUsd`. `eval/run_eval.py` writes `eval/RESULTS.md` only on a live run; `--dry-run` leaves it unchanged.

Tests: `PYTHONPATH=backend .venv/bin/python -m pytest backend/tests -q` passes (38 tests, including `test_phase6.py` for cost estimates, verify metric, scheduler GBIF refresh/stale reminders, Bedrock timeout routing, timeout demo, and eval dry-run/metrics rendering). `npx tsc --noEmit && npm run lint && npm run build` pass (routes `/`, `/_not-found`, `/review`, `/v2` static). `cd infra && npm run build && npm test -- --runInBand` passes (5 suites, 12 tests including `observability.test.ts`); `npx cdk synth -c skipLambdaBundling=true` passes for all 7 stacks (`SetupStack`, `FoundationStack`, `AuthStack`, `PipelineStack`, `ApiStack`, `MapStack`, `ObservabilityStack`). `python3 eval/run_eval.py --dry-run` passes and reports 0 labeled photos (header only). `scripts/demo_timeout_route.py` prints the simulated timeout persisted as `pending` with 1 SQS message and 1 SNS alert. No Docker-bundled synth, AWS deployment, or live evaluation was run.

Known issues: `eval/labels.csv` has no real photos yet, so accuracy, wrong auto-pin rate, and measured cost per 1,000 photos are not in the README; the live eval requires deployed API/pipeline and labeled field photos with Mangaluru coordinates. Live Scheduler jobs, dashboard, alarms, Cognito reviewer auth, and the end-to-end uncertain-photo -> email -> reviewer correction -> map refresh loop remain unverified until deployment. The timeout failure case is demonstrated locally with stubs, not forced on live Bedrock. Public README marks pending numbers honestly; update it after the live eval. Cost metric uses configured prices and token counts, so actual AWS bill can differ slightly due to retries/other services.

Next: obtain explicit AWS deployment authorization and account-specific values; deploy all stacks; seed approved species/map data; create reviewer; populate labeled field photos and run `eval/run_eval.py`; test the full path on a real phone; then paste measured accuracy and cost numbers into `README.md` and check off remaining Phase 5/6 items.
