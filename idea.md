# InvasiveTrace Mangaluru: Idea

What we are building and why. The build plan and status live in `progress.md`.

## 1. The MVP

A reporter photographs a plant on their phone. Within seconds it is identified, verified against a Mangaluru-area invasive species list, and pinned on a map. Uncertain cases go to a named human reviewer, whose correction updates the pin.

**Users:** Reporter (no login), Reviewer (Cognito login), Viewer (public map).

**In scope**

1. Report: PWA with photo, browser GPS, optional close-up, and an offline queue.
2. Identify: Bedrock vision, open-ended, returns species and reasoning.
3. Verify: species on the local list, 2 of 3 runs agree, close-up agrees if present.
4. Route: pass means a pin. Anything else goes to the review queue and an email alert.
5. Review: reviewer confirms or corrects, and the pin updates.
6. Map: Leaflet, pins plus density by area and month, seeded with GBIF and ILORA records and field sightings.

**Out of scope:** Kannada UI polish, Cedar, Location Service, spread prediction, reporter accounts, multi-photo reports, native apps.

**Judging fit (check every decision against this)**

- Idea and impact: named users, real Mangaluru field photos, a named reviewer.
- Built on AWS: mandatory. Many services, each doing a real job, deployed with CDK.
- Design and usability: a stranger can use it with no explanation.
- Execution: one loop that works end to end beats many half features.
- Demo video: 3 minutes, so the demo path must be fast and reliable.

## 2. Verification rules

1. **Photo gate.** Rekognition DetectLabels needs a plant-type label (Plant, Flower, Leaf, Tree and similar) at 80% or more. Fail means retake.
2. **Sanitise.** DetectFaces and DetectText, blur those regions, re-encode the image to strip EXIF, save to the `clean/` prefix.
3. **Identify.** Three parallel Bedrock calls (Step Functions Map state), temperature 0.7. The prompt is open-ended and never shows the species list. Output fields: scientific name, confidence 0 to 1, reasoning, visible features, is_plant.
4. **Consistency.** At least 2 of 3 normalised names agree.
5. **Corpus check.** The agreed species (or a synonym) exists in the Species table. A record explicitly marked `known_invasive` from GRIIS India v1.6 is source-backed and does not need separate per-species human approval. Other corpus candidates remain eligible for review only.
6. **Close-up.** Only if present: identify it too, and it must agree with the main photo. A missing close-up is not a failure.
7. **Location sanity.** GPS inside a coastal Karnataka bounding box (kept in config). Outside means review, not reject.

**Decision.** Gate fails: retake. Steps 2 to 7 all ok for an explicitly source-backed invasive corpus species: pass (status `auto`, pin written). A consensus name missing from the local corpus gets a GRIIS India ChecklistBank source lookup and a constrained Bedrock evidence summary, then always goes to human review. Ambiguous corpus entries, a Bedrock error/timeout, or any other failed check also goes to review with source evidence/errors retained in `checks`.

Model confidence is weakly calibrated. Rely on agreement across runs, not on the number.

## 3. Data model

- **Species:** PK `speciesId`. Fields: acceptedName, synonyms, commonNames, source (GRIIS, ILORA, or named regional authority), supporting sources, regional evidence, lookalikes, `corpusStatus` (`known_invasive` or `needs_review`), and any human decision.
- **Sightings:** PK `geohash5`, SK `ts#id`. Fields: sightingId, species, status (auto, pending, reviewed, seed), lat, lon, photoKey, createdAt, source, and `checks` (gate, sanitise, runs list, listMatch, closeup, location, rule, error). GSI `byId` (PK sightingId). GSI `byStatus` (PK status, SK createdAt).
- **Reviews:** PK `sightingId`. Fields: reviewer, decision (confirm, correct, not_invasive), correctedSpecies, decidedAt.
- **S3:** private, KMS-encrypted `uploads/{reportId}/main.jpg` and `closeup.jpg`, `clean/{reportId}/...`, and `map/sightings.geojson`/`map/density.json` (served through CloudFront); separately, public read-only `plants/*.jpg` reference images (4K-or-HD only, with source/license metadata).

Latitude and longitude travel as S3 object metadata set by the presigned POST. The S3 event does not carry user metadata, so the gate Lambda reads it with HeadObject. The app must upload the close-up first and `main.jpg` last, because `main.jpg` triggers the pipeline.

## 4. AWS services and their job

| Service | Job | Phase |
| --- | --- | --- |
| Amplify Hosting | Hosts the Next.js app | 3 |
| CloudFront | Serves GeoJSON and photos, S3 kept private via OAC | 4 |
| S3 | Uploads, clean copies, map data | 1 |
| S3 public reference bucket | Serves licensed HD/4K plant guide images; contains no reporter uploads | 3 (local UI setup) |
| KMS | Encrypts S3, DynamoDB, SNS | 1 |
| API Gateway | Public API, Cognito authorizer for review routes, throttling | 3, 5 |
| WAF | Rate-limits the anonymous upload route | 3 |
| Lambda (Python) | Gate, sanitise, identify, verify, route, presign, status, geojson, review | 2 to 6 |
| Cognito | Reviewer login only | 5 |
| EventBridge | S3 upload event starts the pipeline | 2 |
| EventBridge Scheduler | Nightly GBIF refresh, 24-hour stale-review reminder | 6 |
| Step Functions | Orchestrates the pipeline, Map state for 3 runs | 2 |
| Rekognition | Plant gate, faces, number plates | 2 |
| Bedrock plus Strands Agents | Species identification and reasoning | 2 |
| DynamoDB plus Streams | Sightings, reviews, decision log, map refresh trigger | 1, 4 |
| SQS plus DLQ | Review queue and failure catch | 1, 2 |
| SNS | Email alert to the reviewer | 1, 2, 6 |
| X-Ray | Trace of each pipeline run | 2, 6 |
| CloudWatch | Logs, cost metric, DLQ alarm, dashboard | 6 |
| Budgets | Cost alert | 0 |
| IAM | Least-privilege role per Lambda | all |
| CDK (CloudFormation) | Deploys everything | all |

Athena (density-by-month over GBIF CSVs) is a stretch item only.

## 5. Design direction (frontend-design skill)

The skill is installed at `/Users/shravansrao/.codex/skills/frontend-design/SKILL.md`. It comes from Anthropic's Frontend Design plugin (version 1.1.1). It is UI guidance only. Do not apply it to CDK, Lambdas or data code.

**How to use it:** at the start of every UI task, say "Use the frontend-design skill" and paste the design brief below.

**Where:** Phase 3 (reporter page), Phase 4 (map page), Phase 5 (reviewer page), Phase 6 (final polish pass).

**Design brief**

- Direction: field-guide or naturalist notebook. Warm paper off-white background, deep green primary, one alert colour (amber or red) reserved for invasive status. Serif for headings, clean sans for UI. Avoid generic purple gradients and stock dashboard looks.
- Reporter page is mobile first, readable in sunlight (high contrast), tap targets at least 48px, one primary action per screen. It needs clear states: ready, GPS found, queued offline, uploading, identifying, pinned, sent for review, retake. Include an offline banner and an empty state.
- Reviewer page is desktop first but usable on a phone: pending list, photo, map snippet, the model's three answers with reasoning, which checks failed, and Confirm, Correct, Not invasive buttons.
- Map page: pins coloured by status (auto, reviewed, seed), a month filter, and a density toggle. Show OSM attribution.

**Guardrails**

- No heavy dependencies (no animation libraries). Fonts through `next/font` with fallbacks. Keep initial JavaScript small because this is an offline-first PWA.
- WCAG AA contrast, works at 360px width, respects `prefers-reduced-motion`.
- The skill points to an upstream LICENSE.txt. Do not commit the skill file into this repo. Credit the plugin in the README if you reuse its wording.

## 6. Repo layout

```
invasivetrace/
  AGENTS.md  README.md  README_DEV.md  package.json
  src/app/    Next.js App Router (TypeScript, repository root)
  infra/       CDK (TypeScript): bin/, lib/ (foundation, pipeline, api, map, auth stacks)
  backend/     lambdas/{gate,sanitise,identify,verify,route,presign,status,geojson,review,scheduler}
               common/  tests/  requirements.txt
  data/        species_seed.json
               sources/  regional_species_evidence.csv  species_confirmed.json
  samples/     test photos
  scripts/     seed_species.py  seed_map.py  run_samples.sh
  eval/        labels.csv  run_eval.py  RESULTS.md
```

## 7. Demo plan (3 minutes)

| Time | Beat |
| --- | --- |
| 0:00 to 0:25 | The problem and the user |
| 0:25 to 0:50 | Architecture diagram naming the services |
| 0:50 to 1:50 | Phone photo to pin |
| 1:50 to 2:30 | Uncertain photo, email, reviewer correction, pin updates |
| 2:30 to 3:00 | Step Functions graph, X-Ray trace, cost per 1,000 photos and the accuracy number |
