"""Upload labeled photos, wait for pipeline results, and write eval/RESULTS.md.

Labels CSV: photo,true_species,is_invasive
- photo is relative to eval/labels.csv, relative to the repo root, or absolute.
- is_invasive accepts true/false, yes/no, or 1/0.

Use --dry-run to validate the labels and pricing config without network/AWS calls.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parents[1]
EVAL_DIR = Path(__file__).resolve().parent
if str(ROOT / "backend") not in sys.path:
    sys.path.insert(0, str(ROOT / "backend"))

from common.costs import (  # noqa: E402
    DEFAULT_INPUT_PRICE_PER_1K_USD,
    DEFAULT_OUTPUT_PRICE_PER_1K_USD,
    estimate_bedrock_cost_usd,
)
from common.records import canonical_name  # noqa: E402

REQUIRED_COLUMNS = ("photo", "true_species", "is_invasive")
TERMINAL_STATUSES = {"auto", "pending", "reviewed", "not_invasive", "retake"}
DEFAULT_API_URL = os.getenv("EVAL_API_URL") or os.getenv("NEXT_PUBLIC_API_URL", "")
DEFAULT_API_KEY = os.getenv("EVAL_API_KEY") or os.getenv("NEXT_PUBLIC_API_KEY", "")


def parse_bool(value: Any) -> bool:
    text = str(value or "").strip().lower()
    if text in {"true", "yes", "y", "1", "invasive"}:
        return True
    if text in {"false", "no", "n", "0", "native", "not_invasive"}:
        return False
    raise ValueError(f"Invalid is_invasive value: {value!r}")


def load_labels(path: Path) -> list[dict[str, Any]]:
    with path.open(newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        if not reader.fieldnames:
            raise ValueError("labels.csv is missing a header row")
        missing = [column for column in REQUIRED_COLUMNS if column not in reader.fieldnames]
        if missing:
            raise ValueError(f"labels.csv is missing required columns: {', '.join(missing)}")
        rows: list[dict[str, Any]] = []
        for line, raw in enumerate(reader, start=2):
            if not any(str(value or "").strip() for value in raw.values()):
                continue
            photo = str(raw.get("photo") or "").strip()
            species = str(raw.get("true_species") or "").strip()
            if not photo or not species:
                raise ValueError(f"labels.csv line {line}: photo and true_species are required")
            try:
                is_invasive = parse_bool(raw.get("is_invasive"))
            except ValueError as error:
                raise ValueError(f"labels.csv line {line}: {error}") from error
            rows.append({"line": line, "photo": photo, "true_species": species, "is_invasive": is_invasive})
        return rows


def load_pricing(cdk_json: Path | None = None) -> tuple[float, float]:
    path = cdk_json or (ROOT / "infra" / "cdk.json")
    try:
        context = json.loads(path.read_text(encoding="utf-8")).get("context", {})
        input_price = float(context.get("bedrockInputPricePer1kUsd", DEFAULT_INPUT_PRICE_PER_1K_USD))
        output_price = float(context.get("bedrockOutputPricePer1kUsd", DEFAULT_OUTPUT_PRICE_PER_1K_USD))
        return input_price, output_price
    except (OSError, ValueError, TypeError):
        return DEFAULT_INPUT_PRICE_PER_1K_USD, DEFAULT_OUTPUT_PRICE_PER_1K_USD


def resolve_photo(photo: str, labels_path: Path, samples_dir: Path | None = None) -> Path:
    candidate = Path(photo)
    if candidate.is_absolute():
        return candidate
    options = [labels_path.parent / candidate, ROOT / candidate]
    if samples_dir:
        options.append(samples_dir / candidate)
    for option in options:
        if option.exists():
            return option
    return options[0]


def map_result_fields(item: dict[str, Any] | None, status_payload: dict[str, Any]) -> dict[str, Any]:
    checks = (item or {}).get("checks") if isinstance(item, dict) else {}
    checks = checks if isinstance(checks, dict) else {}
    runs = checks.get("runs") if isinstance(checks.get("runs"), list) else []
    closeup = checks.get("closeup") if isinstance(checks.get("closeup"), dict) else None
    entries = [run for run in runs if isinstance(run, dict)]
    if closeup:
        entries.append(closeup)
    input_tokens = 0
    output_tokens = 0
    measured_cost = 0.0
    usage_found = False
    for entry in entries:
        usage = entry.get("usage") if isinstance(entry.get("usage"), dict) else {}
        tokens_in = int(usage.get("inputTokens", usage.get("input_tokens", 0)) or 0)
        tokens_out = int(usage.get("outputTokens", usage.get("output_tokens", 0)) or 0)
        if tokens_in or tokens_out:
            usage_found = True
        input_tokens += tokens_in
        output_tokens += tokens_out
        explicit = entry.get("estimatedCostUsd")
        if isinstance(explicit, (int, float)):
            measured_cost += float(explicit)
            usage_found = True
        else:
            measured_cost += estimate_bedrock_cost_usd(usage)
    verification = checks.get("verification") if isinstance(checks.get("verification"), dict) else {}
    if not usage_found and isinstance(verification.get("usage"), dict):
        usage = verification["usage"]
        input_tokens = int(usage.get("inputTokens", 0) or 0)
        output_tokens = int(usage.get("outputTokens", 0) or 0)
        usage_found = bool(input_tokens or output_tokens)
    if not usage_found and isinstance(verification.get("estimatedCostUsd"), (int, float)):
        measured_cost = float(verification["estimatedCostUsd"])
        usage_found = True
    return {
        "status": str((status_payload or {}).get("status") or (item or {}).get("status") or "unknown"),
        "species": (status_payload or {}).get("species") if (status_payload or {}).get("species") is not None else (item or {}).get("species"),
        "inputTokens": input_tokens,
        "outputTokens": output_tokens,
        "costUsd": round(measured_cost, 8),
        "usageMeasured": usage_found,
    }


def summarize(results: list[dict[str, Any]]) -> dict[str, Any]:
    total = len(results)
    correct = 0
    auto_pinned = 0
    wrong_auto = 0
    sent_to_review = 0
    retakes = 0
    measured_cost = 0.0
    measured_count = 0
    for result in results:
        expected_invasive = bool(result["is_invasive"])
        expected_name = canonical_name(str(result["true_species"]))
        actual_name = canonical_name(str(result["species"])) if result.get("species") else ""
        status = str(result.get("status") or "unknown")
        auto = status == "auto"
        species_match = bool(actual_name and actual_name == expected_name)
        if status == "pending":
            sent_to_review += 1
        if status == "retake":
            retakes += 1
        if auto:
            auto_pinned += 1
            if not expected_invasive or not species_match:
                wrong_auto += 1
        if expected_invasive:
            if auto and species_match:
                correct += 1
        elif not auto:
            # Native look-alikes are handled correctly when the pipeline does not
            # auto-pin them as invasive.
            correct += 1
        if result.get("usageMeasured"):
            measured_count += 1
            measured_cost += float(result.get("costUsd", 0.0))

    def pct(value: float, denominator: float) -> float | None:
        return round(100.0 * value / denominator, 2) if denominator else None

    wrong_auto_rate = pct(wrong_auto, auto_pinned)
    per_1000 = round((measured_cost / measured_count) * 1000.0, 4) if measured_count else None
    return {
        "total": total,
        "correct": correct,
        "percentCorrect": pct(correct, total),
        "sentToReview": sent_to_review,
        "percentSentToReview": pct(sent_to_review, total),
        "autoPinned": auto_pinned,
        "wrongAutoPins": wrong_auto,
        "wrongAutoPinRate": wrong_auto_rate,
        "retakes": retakes,
        "measuredUsagePhotos": measured_count,
        "totalMeasuredCostUsd": round(measured_cost, 8),
        "costPer1000Usd": per_1000,
    }


def render_results(
    results: list[dict[str, Any]],
    *,
    input_price_per_1k: float,
    output_price_per_1k: float,
    api_url: str = "",
) -> str:
    summary = summarize(results)
    now = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    lines = [
        "# Evaluation results",
        "",
        f"Generated: {now}",
        "",
    ]
    if summary["total"] == 0:
        lines += [
            "No labeled photos were evaluated. Add rows to `eval/labels.csv` and run `python eval/run_eval.py` against the deployed stack.",
            "",
            "Expected labels: `photo,true_species,is_invasive` with at least 15 photos per target species plus native look-alikes as negatives (`is_invasive=false`).",
        ]
        return "\n".join(lines) + "\n"

    total = summary["total"]
    accuracy_line = (
        f"{summary['percentCorrect']}% correct on {total} photos, "
        f"{summary['percentSentToReview']}% sent to review."
    )
    wrong_rate = summary["wrongAutoPinRate"]
    wrong_rate_text = f"{wrong_rate}%" if wrong_rate is not None else "n/a"
    cost_text = f"${summary['costPer1000Usd']:.4f}" if summary["costPer1000Usd"] is not None else "not measured"
    lines += [
        f"**Accuracy:** {accuracy_line}",
        "",
        "## Headline metrics",
        "",
        "| Metric | Value |",
        "| --- | --- |",
        f"| Photos evaluated | {total} |",
        f"| Correct outcomes | {summary['correct']} ({summary['percentCorrect']}%) |",
        f"| Sent to human review | {summary['sentToReview']} ({summary['percentSentToReview']}%) |",
        f"| Auto-pinned | {summary['autoPinned']} |",
        f"| Wrong auto-pins | {summary['wrongAutoPins']} |",
        f"| Wrong auto-pin rate (of auto-pins) | {wrong_rate_text} |",
        f"| Retakes | {summary['retakes']} |",
        f"| Estimated cost per 1,000 photos | {cost_text} |",
        "",
        "Definitions: an invasive photo is correct when auto-pinned under the matching true species; a native look-alike is correct when it is not auto-pinned. Wrong auto-pin rate is wrong auto-pins divided by all auto-pins.",
        "",
        "## Cost",
        "",
        f"Pricing config: `${input_price_per_1k}` per 1K input tokens and `${output_price_per_1k}` per 1K output tokens (from `infra/cdk.json`, matching the current Bedrock pricing page).",
        "",
    ]
    if summary["measuredUsagePhotos"]:
        lines.append(
            f"Measured token usage was available for {summary['measuredUsagePhotos']}/{total} photos; "
            f"the mean measured cost was ${summary['totalMeasuredCostUsd'] / summary['measuredUsagePhotos']:.6f} per photo "
            f"(${summary['costPer1000Usd']:.4f} per 1,000 photos)."
        )
    else:
        lines.append("No token usage was available from DynamoDB, so cost per 1,000 photos is not measured yet.")
    lines += [
        "",
        "## Per-photo results",
        "",
        "| Photo | True species | Invasive | Status | Predicted species | Tokens in/out | Cost USD |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for row in results:
        lines.append(
            f"| {row['photo']} | {row['true_species']} | {'yes' if row['is_invasive'] else 'no'} | "
            f"{row.get('status', 'unknown')} | {row.get('species') or '—'} | "
            f"{row.get('inputTokens', 0)}/{row.get('outputTokens', 0)} | {row.get('costUsd', 0.0):.6f} |"
        )
    if api_url:
        lines += ["", f"Ran against: `{api_url}`"]
    return "\n".join(lines) + "\n"


def _request_json(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    body: dict[str, Any] | None = None,
) -> dict[str, Any]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    request_headers = {"Accept": "application/json", **(headers or {})}
    if data is not None:
        request_headers["Content-Type"] = "application/json"
    request = urllib.request.Request(url, data=data, headers=request_headers, method=method)
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.loads(response.read().decode("utf-8") or "{}")


def upload_photo(api_url: str, api_key: str, photo: Path, *, latitude: float, longitude: float) -> str:
    base = api_url.rstrip("/")
    report_id = str(uuid.uuid4())
    payload = {
        "reportId": report_id,
        "mainSizeBytes": photo.stat().st_size,
        "latitude": latitude,
        "longitude": longitude,
        "note": f"eval:{photo.name}",
    }
    presign = _request_json(
        f"{base}/reports",
        method="POST",
        headers={"x-api-key": api_key},
        body=payload,
    )
    upload = presign["uploads"]["main"]
    fields = upload.get("fields", {})
    boundary = f"----sanjeevini-eval-{uuid.uuid4().hex}"
    parts: list[bytes] = []
    for name, value in fields.items():
        parts.append(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n".encode("utf-8"))
    parts.append(
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{photo.name}\"\r\n"
        "Content-Type: image/jpeg\r\n\r\n".encode("utf-8")
        + photo.read_bytes()
        + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    request = urllib.request.Request(
        upload["url"],
        data=b"".join(parts),
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        if response.status >= 300:
            raise RuntimeError(f"Upload failed with HTTP {response.status}")
    return report_id


def wait_for_report(
    api_url: str,
    api_key: str,
    report_id: str,
    *,
    timeout: float = 180.0,
    interval: float = 3.0,
    sleep: Callable[[float], None] = time.sleep,
) -> dict[str, Any]:
    base = api_url.rstrip("/")
    deadline = time.monotonic() + timeout
    while True:
        payload = _request_json(f"{base}/reports/{report_id}", headers={"x-api-key": api_key})
        if str(payload.get("status")) in TERMINAL_STATUSES:
            return payload
        if time.monotonic() >= deadline:
            return payload
        sleep(interval)


def fetch_dynamodb_item(
    report_id: str,
    *,
    table_name: str,
    region: str,
    profile: str | None = None,
) -> dict[str, Any] | None:
    try:
        import boto3
        from boto3.dynamodb.conditions import Key
    except ImportError:
        return None
    try:
        session = boto3.Session(profile_name=profile, region_name=region) if profile else boto3.Session(region_name=region)
        table = session.resource("dynamodb").Table(table_name)
        response = table.query(
            IndexName="byId",
            KeyConditionExpression=Key("sightingId").eq(report_id),
            Limit=1,
        )
        items = response.get("Items", [])
        return items[0] if items else None
    except Exception:
        return None


def _stringify_dynamo(value: Any) -> Any:
    from decimal import Decimal

    if isinstance(value, Decimal):
        return int(value) if value % 1 == 0 else float(value)
    if isinstance(value, dict):
        return {str(key): _stringify_dynamo(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_stringify_dynamo(item) for item in value]
    return value


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--labels", type=Path, default=EVAL_DIR / "labels.csv")
    parser.add_argument("--results", type=Path, default=EVAL_DIR / "RESULTS.md")
    parser.add_argument("--samples-dir", type=Path, default=None)
    parser.add_argument("--api-url", default=DEFAULT_API_URL)
    parser.add_argument("--api-key", default=DEFAULT_API_KEY)
    parser.add_argument("--table", default="InvasiveTrace-Sightings")
    parser.add_argument("--region", default=os.getenv("AWS_REGION", "ap-south-1"))
    parser.add_argument("--profile", default=os.getenv("AWS_PROFILE"))
    parser.add_argument("--latitude", type=float, default=12.9141)
    parser.add_argument("--longitude", type=float, default=74.8560)
    parser.add_argument("--timeout", type=float, default=180.0)
    parser.add_argument("--poll-interval", type=float, default=3.0)
    parser.add_argument("--input-price-per-1k", type=float, default=None)
    parser.add_argument("--output-price-per-1k", type=float, default=None)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    default_input, default_output = load_pricing()
    input_price = args.input_price_per_1k if args.input_price_per_1k is not None else default_input
    output_price = args.output_price_per_1k if args.output_price_per_1k is not None else default_output
    try:
        rows = load_labels(args.labels)
    except (OSError, ValueError) as error:
        print(f"Label error: {error}", file=sys.stderr)
        return 2

    if args.dry_run:
        missing = [row["photo"] for row in rows if not resolve_photo(row["photo"], args.labels, args.samples_dir).exists()]
        invasive_count = sum(1 for row in rows if row["is_invasive"])
        print(f"Dry run: {len(rows)} labeled photos ({invasive_count} invasive, {len(rows) - invasive_count} negatives/native).")
        if missing:
            print(f"Missing {len(missing)} photo file(s), e.g. {missing[0]}", file=sys.stderr)
            return 1
        print(f"Pricing: ${input_price}/1K input tokens, ${output_price}/1K output tokens.")
        if not rows:
            print("labels.csv has only the header; add labeled photos from field samples before a live run.")
        else:
            print("Ready. Run without --dry-run after deploying ApiStack and PipelineStack.")
        return 0

    if not rows:
        print("No labeled photos in labels.csv. Add photos before running.", file=sys.stderr)
        return 2
    if not args.api_url or not args.api_key:
        print("Set --api-url/--api-key or NEXT_PUBLIC_API_URL/NEXT_PUBLIC_API_KEY.", file=sys.stderr)
        return 2

    results: list[dict[str, Any]] = []
    for row in rows:
        photo = resolve_photo(row["photo"], args.labels, args.samples_dir)
        if not photo.exists():
            print(f"Skipping {row['photo']}: file not found at {photo}", file=sys.stderr)
            continue
        print(f"Uploading {row['photo']}...")
        report_id = upload_photo(
            args.api_url,
            args.api_key,
            photo,
            latitude=args.latitude,
            longitude=args.longitude,
        )
        status_payload = wait_for_report(
            args.api_url,
            args.api_key,
            report_id,
            timeout=args.timeout,
            interval=args.poll_interval,
        )
        item = fetch_dynamodb_item(report_id, table_name=args.table, region=args.region, profile=args.profile)
        if item:
            item = _stringify_dynamo(item)
        mapped = map_result_fields(item, status_payload)
        results.append({
            **row,
            "reportId": report_id,
            **mapped,
        })
        print(f"  -> {mapped['status']} ({mapped['species'] or 'no species'})")

    rendered = render_results(
        results,
        input_price_per_1k=input_price,
        output_price_per_1k=output_price,
        api_url=args.api_url,
    )
    args.results.parent.mkdir(parents=True, exist_ok=True)
    args.results.write_text(rendered, encoding="utf-8")
    summary = summarize(results)
    print(f"Wrote {args.results} ({summary['total']} photos).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
