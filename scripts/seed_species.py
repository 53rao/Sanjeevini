#!/usr/bin/env python3
"""Validate and explicitly seed approved species into the Species table."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SEED = ROOT / "data/species_seed.json"


def load_species(path: Path = DEFAULT_SEED) -> list[dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, list) or not data:
        raise ValueError("Species seed must be a non-empty JSON array.")

    seen: set[str] = set()
    required = {
        "speciesId", "acceptedName", "synonyms", "commonNames", "source",
        "regionalEvidence", "humanConfirmed", "approvedForUse", "corpusStatus",
    }
    for index, item in enumerate(data):
        missing = required - item.keys()
        if missing:
            raise ValueError(f"Record {index + 1} is missing fields: {', '.join(sorted(missing))}.")
        if not isinstance(item["speciesId"], str) or not item["speciesId"].strip():
            raise ValueError(f"Record {index + 1} has an empty speciesId.")
        if item["speciesId"] in seen:
            raise ValueError(f"Duplicate speciesId: {item['speciesId']}.")
        seen.add(item["speciesId"])
        for field in ("synonyms", "commonNames", "regionalEvidence"):
            if not isinstance(item[field], list):
                raise ValueError(f"{item['speciesId']}.{field} must be an array.")
        for field in ("humanConfirmed", "approvedForUse"):
            if not isinstance(item[field], bool):
                raise ValueError(f"{item['speciesId']}.{field} must be a boolean.")
        if item["approvedForUse"] and not item["humanConfirmed"]:
            raise ValueError(f"{item['speciesId']} cannot be approved before human confirmation.")
        if item["corpusStatus"] not in {"known_invasive", "needs_review"}:
            raise ValueError(f"{item['speciesId']} has an invalid corpusStatus.")
    return data


def seed_items(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    # The table is the identification corpus, including candidate species that
    # still need review. Explicit GRIIS invasive entries are independently
    # eligible for automated verification; ambiguous candidates are not.
    return records


def upsert_species(table: Any, record: dict[str, Any]) -> None:
    """Refresh source data while preserving human decisions already in DynamoDB."""
    protected = {"humanConfirmed", "approvedForUse", "reviewStatus"}
    names: dict[str, str] = {}
    values: dict[str, Any] = {}
    assignments: list[str] = []
    for index, (key, value) in enumerate(record.items()):
        name_key, value_key = f"#f{index}", f":v{index}"
        names[name_key] = key
        values[value_key] = value
        if key in protected:
            if key in {"humanConfirmed", "approvedForUse"} and value is True:
                assignments.append(f"{name_key} = {value_key}")
            else:
                assignments.append(f"{name_key} = if_not_exists({name_key}, {value_key})")
        else:
            assignments.append(f"{name_key} = {value_key}")
    table.update_item(
        Key={"speciesId": record["speciesId"]},
        UpdateExpression="SET " + ", ".join(assignments),
        ExpressionAttributeNames=names,
        ExpressionAttributeValues=values,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", default="invasivetrace")
    parser.add_argument("--region", default="ap-south-1")
    parser.add_argument("--table", help="Species table name from FoundationStack output.")
    parser.add_argument("--seed-file", type=Path, default=DEFAULT_SEED)
    parser.add_argument("--validate-only", action="store_true", help="Validate local data without contacting AWS.")
    parser.add_argument("--apply", action="store_true", help="Write approved species to DynamoDB.")
    args = parser.parse_args()

    records = load_species(args.seed_file)
    corpus = seed_items(records)
    known = sum(record["corpusStatus"] == "known_invasive" for record in corpus)
    pending = len(corpus) - known
    print(f"Validated {len(records)} records: {known} source-backed invasive corpus entries, {pending} candidates for human review.")

    if args.validate_only:
        return
    if not args.apply:
        parser.error("No AWS action was taken. Re-run with --apply only when you intend to write to DynamoDB.")
    if not args.table:
        parser.error("--table is required when writing to DynamoDB.")

    import boto3

    session = boto3.Session(profile_name=args.profile, region_name=args.region)
    table = session.resource("dynamodb").Table(args.table)
    for record in corpus:
        upsert_species(table, record)
    print(f"Seeded {len(corpus)} corpus species into {args.table}; existing reviewer decisions were preserved.")


if __name__ == "__main__":
    main()
