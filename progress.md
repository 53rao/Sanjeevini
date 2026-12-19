# InvasiveTrace Mangaluru: Progress

The build plan, rules and status tracker. The concept, verification logic, data model and design direction live in `idea.md`.

Give this file (with `idea.md`) to Codex or Antigravity as `AGENTS.md` at the repo root (check where your tool reads project rules). Seven phases. Every phase ends with a local run, an online deploy, and an update to `README_DEV.md`.

**Status:** Phases 0–6 are implemented locally with CDK definitions, Python 3.12 Lambdas, the Next.js app, tests, and docs, but nothing has been deployed: AWS identity checks, bootstrap, seed writes, Cognito reviewer creation, live photo/email/review/map checks, and live model evaluation remain pending explicit authorization and account-specific values. The user verified a text Converse call for the India Claude Haiku 4.5 inference profile; the pipeline uses that model ID. No image inference, Bedrock failure case on live AWS, or end-to-end sample run has been performed against AWS. Phase 5 and Phase 6 have local implementations and checks documented in `README_DEV.md`; their unchecked items require live AWS values/photos.

**Phase 5/6 local completion (2026-12-19):** Added invite-only Cognito reviewer auth, protected review API routes, `/review` page with sign-in/queue/detail/decisions, SNS review links, EventBridge Scheduler nightly GBIF refresh and 24-hour stale-review reminders, estimated Bedrock cost metric/alarms/operations dashboard, local Bedrock-timeout failure route demonstration, eval runner scaffold with dry-run support, frontend polish with the frontend-design skill, and public README content. Still open: deploy stacks, create reviewer, run labeled eval photos, verify live email/correction/map loop and full phone path, and put measured accuracy/cost numbers in README.

**Frontend update (2026-12-18):** The four-screen intro now follows the latest full-bleed plant reference: no logo, a different plant photo on each screen, large white headline, bottom glass controls and subtle GSAP reveals. Location and camera are optional prompts; guest continuation works. Sign-up remains a placeholder because no account service or route is implemented. The hero carousel advances on mobile and desktop; mobile includes a “Check a plant” action. Assets are from the user-provided `plant-ui.html`; no AWS calls were made.

**Timebox:** Phases 0 to 2 on Friday, 3 and 4 on Saturday (core loop working by Saturday night), 5 and 6 on Sunday. Reserve the last 6 hours for the video.

## Rules for the agent

1. Work on one phase at a time. At the end of a phase, stop and report. Do not start the next one.
2. Never ask for, print or store secrets. Use SSO and `AWS_PROFILE=invasivetrace`. Never commit `.env*`, keys or `cdk.out`.
3. Ask the human for any missing value (account ID, emails, model ID, URLs). Never invent them.
4. Do not hardcode a Bedrock model ID that has not been verified. Read `BEDROCK_MODEL_ID` from CDK context after checking `list-foundation-models`. If vision is only available through a cross-region inference profile, use it and note that in README_DEV.
5. Create infrastructure only with CDK. The only manual steps allowed are the Amplify GitHub connection and SNS email confirmation. Record them in README_DEV.
6. Lambdas use Python 3.12. CDK and web use TypeScript. Pillow needs bundling (Docker with `PythonFunction`, or a prebuilt layer).
7. Least-privilege IAM. Use `RemovalPolicy.DESTROY` with auto-delete for hackathon buckets and tables.
8. Control cost: Bedrock `max_tokens` 500, downscale images before upload, short Lambda timeouts, and nothing always-on (no NAT gateway, OpenSearch or EKS).
9. Every phase needs tests, verified local-run steps, deploy commands, a README_DEV update, and one commit named `phase N: summary`.
10. When a command fails, show the error and the fix. Do not retry blindly.

## What the human provides before Phase 0

The agent must ask for these (never keys):

- [ ] AWS account ID and confirmation that the `invasivetrace` SSO profile points to the intended account, region `ap-south-1`. A local profile with this name exists; no AWS identity request has been made.
- [ ] Reviewer email and alert email (SNS sends each a confirmation link).
- [x] GitHub repo URL for Amplify is `https://github.com/53rao/Sanjeevini`; Amplify hosting is not connected yet.
- [ ] Output of the Bedrock vision model list (command in Phase 0).
- [ ] Field photos folder and the name of the reviewer.

## Phases

### Phase 0: Setup and access (about 1 hour)

**Build**

- [x] Scaffold the repo layout, `.gitignore`, `AGENTS.md`, and `README_DEV.md` locally. The repository root is the Next.js app; CDK lives in `infra/`.
- [ ] Check Bedrock and record the model ID:

```
aws sso login --profile invasivetrace
aws sts get-caller-identity --profile invasivetrace
aws bedrock list-foundation-models --region ap-south-1 --profile invasivetrace --query 'modelSummaries[?contains(inputModalities,`IMAGE`)].modelId'
```

- [ ] Request model access in the Bedrock console if needed.
- [x] Define the monthly cost notification in CDK `SetupStack`; deployment still needs the alert email and monthly threshold.
- [ ] Bootstrap CDK after the user confirms the account and authorizes AWS changes: `cd infra && npm i && npx cdk bootstrap aws://ACCOUNT_ID/ap-south-1 --profile invasivetrace`.

**Run locally:** `cd infra && npm run build && npx cdk synth` succeeds without AWS credentials.

**Deploy online:** not run. `SetupStack` adds the monthly alert; it is not an empty stack. Deployment remains unapproved.

**Done when** the account check, Bedrock model ID, budget alert, and CDK deployment all work. Add the Setup section to README_DEV.

- [ ] Phase 0 done

### Phase 1: Foundation (about 2 hours)

**Build (`FoundationStack`)**

- [x] Define private uploads and map buckets with KMS-managed encryption, EventBridge notifications on the uploads bucket, and POST/PUT CORS for local development. The buckets have `RemovalPolicy.DESTROY` and auto-delete for disposable hackathon use.
- [x] Define on-demand DynamoDB Species, Sightings (GSIs `byId`, `byStatus`, Streams enabled), and Reviews tables.
- [x] Define the SQS review queue and DLQ, plus encrypted SNS topic with email parameters. Actual subscriptions need the two email addresses and confirmation.
- [x] Build a source-attributed `data/species_seed.json`: 39 taxa from 38 Kerala survey entries plus 5 Karnataka state forest records, deduplicated across sources and taxonomy. 34 entries have explicit GRIIS India v1.6 `Invasive` status; the remaining five stay candidate records for human review. `Achyranthes aspera` additionally requires local expert review.
- [x] Add `scripts/seed_species.py` with validation and an explicit `--apply` guard. No DynamoDB writes have been made.
- [x] Add CDK outputs for bucket names, table names, topic ARN, and queue URLs.

**Run locally:** `cd infra && npm run build && npx cdk synth`; `.venv/bin/python -m pytest backend/tests/test_seed.py`; and `python scripts/seed_species.py --validate-only`. All pass.

**Deploy online:** not run per the user's local-only AWS preference. After explicit authorization and supplying account/email values: deploy `FoundationStack`, confirm both SNS emails, add approved names to `data/species_confirmed.json`, regenerate the seed, then run the seed script with `--apply` and the table output.

**Done when** resources are deployed, both email subscriptions are confirmed, and the human-approved species are seeded. Add outputs and the seed process to README_DEV.

- [ ] Phase 1 done

### Phase 2: Verification pipeline (about 5 hours)

**Build (`PipelineStack`)**

- [x] Lambdas: `gate` (HeadObject for metadata, Rekognition labels), `sanitise` (blur faces and text, strip EXIF, downscale to 1600px, write to `clean/`), `identify` (Bedrock Converse through Strands Agents with a plain Converse fallback), `verify` (consensus, source-backed corpus, close-up, location), `source_check` (GRIIS ChecklistBank lookup plus constrained Bedrock evidence summary for absent names), `route`, `write_sighting`, `write_pending`, and `write_retake` (persist gate outcomes for report-status polling).
- [x] Step Functions: Gate, Sanitise, Map (3 parallel Identify runs), optional close-up Identify, Verify, conditional source check for out-of-corpus taxa, then `write_sighting` or `write_pending`. Explicit GRIIS invasive corpus entries can pass without a second human approval; ambiguous corpus entries remain review candidates. Out-of-corpus names always remain pending after source checking. Evidence and failures are retained in the review log. X-Ray tracing enabled.
- [x] EventBridge S3 object-created rule starts the state machine for main photos; gate validates `uploads/{reportId}/main.jpg`.
- [x] Workflow outputs and decision checks are retained in the state and written to each Sightings item.

**Run locally**

- `PYTHONPATH=backend .venv/bin/python -m pytest backend/tests` (local unit tests, no AWS calls).
- `AWS_PROFILE=invasivetrace .venv/bin/python scripts/invoke_local.py identify /path/to/field-photo.jpg --model-id in.anthropic.claude-haiku-4-5-20251001-v1:0` calls real Bedrock Converse with the supplied image.

**Status:** Local implementation and tests are complete. The corpus contains 34 explicit GRIIS invasive entries and five review candidates. Real image inference, live GRIIS/Bedrock source checking, and the deployed AWS loop remain unverified; no sample photo is present and Phase 1 is not deployed. Phase 3 now implements the browser upload flow and presigned S3 API locally; actual AWS upload/status remains unverified until deployment.

**Deploy online:** `npx cdk deploy PipelineStack --profile invasivetrace`, then `bash scripts/run_samples.sh`. It uploads 5 sample photos and prints each execution status.

**Done when** one sample is auto-pinned in DynamoDB, one lands in `pending` with an email received, and the execution graph shows the Map state. Document the model ID, prompt and thresholds in README_DEV.

- [ ] Phase 2 done

### Phase 3: API and reporter app (about 5 hours)

**UI continuity:** Existing full-bleed hero and botanical styling remain. The report form and recent-report feed now show upload/offline states. Location can come from GPS, map selection or manual coordinates. The map picker uses OpenStreetMap tiles and attribution.

**Build**

- [x] `ApiStack`: constrained S3 POST forms, status endpoint, usage plan, method throttles, WAF rate limit, origin CORS and access logs.
- [x] Next.js App Router static export (`output: 'export'`) for Amplify Hosting.
- [x] Reporter app: camera/gallery photo selection, optional close-up, browser JPEG processing, GPS/map/coordinate location, IndexedDB outbox, online/app-open retry, close-up first/main last, status polling.
- [x] PWA manifest, icons and service worker shell cache.
- [x] Use the frontend-design skill for the reporter UI while preserving the approved page style.

**Run locally**

- Copy `.env.example` to `.env.local`, set `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_API_KEY` after deployment, then run `npm run dev`. Without those values a report is saved on-device and marked unavailable for upload.
- `npm run build` writes the static `out/` directory. Set the API URL and key before building because Next.js embeds these public variables in the static bundle.
- Phones need HTTPS for geolocation and service workers. Use `npx next dev --experimental-https`, a tunnel, or the deployed site.

**Deploy online:** Not run. When AWS values and authorization are ready, deploy Foundation, Pipeline and Api stacks with `-c reporterOrigin=https://<hosted-domain>`. Configure Amplify with `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_API_KEY`; the key identifies public usage for throttling and is not user authentication. `amplify.yml` uses the static `out/` artifact. Creating/connecting Amplify remains a one-time manual step.

**Status:** Local code and checks are implemented. Live upload-to-status and airplane-mode retry remain unverified because AWS stacks are not deployed and the hosted origin/API outputs are not configured.

- [ ] Phase 3 done (requires deployed end-to-end and offline checks)

### Phase 4: Map and GeoJSON (about 4 hours)

**Build**

- [x] `MapStack`: a `geojson` Lambda triggered by DynamoDB Streams. It scans Sightings and writes `map/sightings.geojson` and `map/density.json` (counts by geohash5 and month) to S3. Only `auto`, `reviewed` and `seed` records are public; pending records and photo keys are omitted.
- [x] CloudFront distribution in front of the private map bucket with OAC, a CORS response headers policy, HTTPS-only access and a 30-second cache TTL. Map files use S3-managed encryption to work with OAC without adding a customer-managed key charge; reporter uploads remain in the separate encrypted uploads bucket.
- [x] `scripts/seed_map.py` queries licensed GBIF occurrences for known invasive corpus taxa in India and the Dakshina Kannada area. It keeps occurrence/dataset IDs, source URL and per-record licence, defaults to read-only and requires `--apply --profile` to write. ILORA's current download route requires login, so the script accepts a user-authorized CSV export and skips rows without coordinates or a reusable per-record licence. Field reports are already captured in the Sightings table; no CSV of field coordinates was provided, so no locations were invented.
- [x] Full-screen OSM map with visible attribution, status-colored pins, month filter, density toggle, drag/zoom controls and report selection. To keep the static page's initial JavaScript small and avoid adding a map dependency that is not available in the local package cache, the map uses a compact native tile renderer instead of Leaflet. **Use the frontend-design skill.**

**Run locally:** `npm run dev`. The page reads `/mock/sightings.geojson` and `/mock/density.json` by default; set `NEXT_PUBLIC_MAP_URL` to the deployed `MapGeoJsonUrl` at build time to use AWS data.

**Deploy online:** after Foundation/Pipeline/Api exist, deploy `npx cdk deploy MapStack --profile invasivetrace`; read the `MapGeoJsonUrl` output, set it as `NEXT_PUBLIC_MAP_URL` in Amplify, and rebuild. `python3 scripts/seed_map.py --profile invasivetrace --apply` imports licensed GBIF records. Add an authorized ILORA CSV with `--ilora-csv` only when its data-use terms are confirmed.

**Done when** a new auto-pinned report appears on the live map within about a minute. This is the core loop, and it must work by Saturday night. Document the data sources and licences in README_DEV.

- [ ] Phase 4 done (implementation is local; deploy, licensed data import and live auto-pin refresh remain unverified because no AWS calls were made)

### Phase 5: Reviewer (about 4 hours)

**Build**

- [x] `AuthStack`: Cognito user pool with self sign-up disabled and one app client. Create the reviewer with `aws cognito-idp admin-create-user`.
- [x] API routes behind the Cognito authorizer: `GET /review/pending` (byStatus GSI), `GET /review/{id}` (returns a presigned GET for the clean photo plus the `checks` log), `POST /review/{id}` (confirm, correct or not_invasive: writes the Reviews item and updates the sighting's status and species). The Streams trigger then refreshes the map.
- [x] SNS email body links to `/review?id={id}` (static-export workaround for arbitrary IDs on Amplify).
- [x] `/review` pages in Next.js with Cognito auth. Show the model's three answers, reasoning and failed checks. **Use the frontend-design skill.**

**Run locally:** `npm run dev`, log in as the reviewer, and confirm the pending list loads.

**Deploy online:** `npx cdk deploy AuthStack ApiStack --profile invasivetrace`, then add the Cognito IDs to the Amplify env vars.

**Done when** the full demo path works: uncertain photo, email, reviewer corrects, pin updates. Add reviewer setup steps to README_DEV.

- [ ] Phase 5 done (local implementation and tests complete; live Cognito sign-in, email-to-correction-to-map refresh, and full deployed demo path remain pending AWS authorization/deployment)

### Phase 6: Harden, prove and ship (about 6 hours plus video)

**Build**

- [x] EventBridge Scheduler: a nightly GBIF refresh Lambda, and a reminder through SNS for reviews pending over 24 hours.
- [x] CloudWatch: a custom metric for estimated Bedrock cost per photo (token usage times a price taken from the current Bedrock pricing page, kept in `infra/cdk.json` config), alarms on DLQ depth above 0, and an operations dashboard.
- [x] Failure case for the README: local Bedrock-timeout simulation (`scripts/demo_timeout_route.py` + tests) shows the report routed to `pending` review, not dropped; live forced timeout remains pending deployment.
- [ ] Eval: `eval/labels.csv` (photo, true species, is_invasive) with at least 15 photos per target species plus native look-alikes as negatives. `eval/run_eval.py` uploads each photo, waits for the result, then writes `eval/RESULTS.md` with percent correct on N photos, percent sent to review, wrong auto-pin rate, and cost per 1,000 photos from measured usage. Runner, pricing config, dry-run, and result rendering are implemented; labeled photo set and live numbers are pending real field photos/deployment.
- [ ] Final polish pass with the frontend-design skill. Test the whole path on a real phone. Local reviewer/reader UI polish, check summaries, 360px-friendly build, and LAN mobile intro flow are verified; live AWS phone path remains pending deployment.
- [ ] Public `README.md` with: the winter pitch, one line per service on why it is there, the accuracy sentence ("X% correct on N photos, Y% sent to review"), cost per 1,000 photos, one failure handled well, data sources and licences, and an architecture diagram. Public draft now covers all sections honestly, with accuracy/cost marked pending until the live eval runs.

**Run locally:** `pytest`, `npm run lint && npm run build`, `npx cdk synth -c skipLambdaBundling=true`, `python eval/run_eval.py --dry-run`, `PYTHONPATH=backend .venv/bin/python scripts/demo_timeout_route.py`.

**Deploy online:** `npx cdk deploy --all --profile invasivetrace`, then push to main for Amplify. Run the eval against the deployed stack.

**Done when** the eval numbers are in the README and a stranger can use the live link without help.

- [ ] Phase 6 done (all local code/tests/scaffold complete; live deployment, labeled eval numbers, and real-phone end-to-end check remain pending)

## README_DEV.md update protocol

After every phase the agent appends a section with this template, then commits:

```
## Phase N: name (date)
Built: what now exists
Services: which AWS services and why
Run locally: exact commands and env vars
Deploy: exact commands and any manual step
Outputs: CDK outputs and URLs (no secrets)
Tests: what was run and the result
Known issues: open problems and workarounds
Next: what Phase N+1 needs from the human
```

## Cut line

**Cut in this order:** Athena, close-up check, Scheduler, WAF tuning.

**Never cut:** deployed CDK, the Step Functions flow, the review path, real field photos.

## Final checks

- [ ] Core loop (photo to pin) works by Saturday night
- [ ] Full demo path works: uncertain photo, email, reviewer corrects, pin updates
- [ ] Eval numbers in README
- [ ] 3-minute demo video recorded (last 6 hours reserved)
