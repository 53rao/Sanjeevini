# Phase 6 evaluation

`labels.csv` columns:

```csv
photo,true_species,is_invasive
../samples/lantana-camara-01.jpg,Lantana camara,true
../samples/native-lookalike-01.jpg,Chromolaena odorata,false
```

- `photo` is resolved relative to `eval/labels.csv`, the repository root, or `--samples-dir`, or may be an absolute path.
- `is_invasive` accepts `true`/`false`, `yes`/`no`, or `1`/`0`.
- Collect at least 15 photos per target invasive species plus native look-alikes as negatives. Photos must be real field photos with the same location metadata the pipeline checks (the runner defaults to Mangaluru coordinates inside the coastal Karnataka bounds).
- Cost estimates use the Bedrock token prices configured in `infra/cdk.json` (`bedrockInputPricePer1kUsd`, `bedrockOutputPricePer1kUsd`) unless overridden on the CLI. Token usage is read from the Sightings record (`checks.runs` / `checks.closeup`) after the status endpoint reaches `auto`, `pending`, `retake`, etc.

Commands:

```bash
python3 eval/run_eval.py --dry-run
NEXT_PUBLIC_API_URL=https://... NEXT_PUBLIC_API_KEY=... AWS_PROFILE=invasivetrace \
  python3 eval/run_eval.py
```

The live run uploads through the public reporter API and writes measured numbers to `eval/RESULTS.md`. No evaluation has been run yet because no labeled field photos or deployed stack are available locally.
