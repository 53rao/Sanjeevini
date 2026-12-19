"""Combine identification runs, source-backed corpus match, close-up, and GPS."""

from __future__ import annotations

import os
from typing import Any

import boto3

species_table = boto3.resource("dynamodb").Table(os.getenv("SPECIES_TABLE", "")) if os.getenv("SPECIES_TABLE") else None
cloudwatch = None
COST_METRIC_NAMESPACE = "InvasiveTrace/Pipeline"
COST_METRIC_NAME = "EstimatedBedrockCostPerPhotoUsd"
COASTAL_KARNATAKA = {"minLatitude": 11.5, "maxLatitude": 14.2, "minLongitude": 74.2, "maxLongitude": 75.8}


def _emit_cost_metric(cost_usd: float, _report_id: str | None = None) -> None:
    """Publish the per-photo estimated Bedrock cost; metric failures never block routing."""
    global cloudwatch
    if not (os.getenv("AWS_LAMBDA_FUNCTION_NAME") or os.getenv("COST_METRICS_ENABLED") == "true"):
        return
    try:
        if cloudwatch is None:
            cloudwatch = boto3.client("cloudwatch")
        cloudwatch.put_metric_data(
            Namespace=COST_METRIC_NAMESPACE,
            MetricData=[{
                "MetricName": COST_METRIC_NAME,
                "Value": round(max(0.0, float(cost_usd)), 8),
                "Unit": "None",
                "StorageResolution": 60,
            }],
        )
    except Exception:
        pass


def _species_records() -> list[dict[str, Any]]:
    if species_table is None:
        return []
    records: list[dict[str, Any]] = []
    response = species_table.scan(ProjectionExpression="speciesId, acceptedName, synonyms, approvedForUse, humanConfirmed, reviewStatus, corpusStatus")
    records.extend(response.get("Items", []))
    while response.get("LastEvaluatedKey"):
        response = species_table.scan(
            ProjectionExpression="speciesId, acceptedName, synonyms, approvedForUse, humanConfirmed, reviewStatus, corpusStatus",
            ExclusiveStartKey=response["LastEvaluatedKey"],
        )
        records.extend(response.get("Items", []))
    return records


def _key(name: str) -> str:
    from common.records import canonical_name

    return canonical_name(name)


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    from collections import Counter

    from common.records import decimal_or_none

    runs = event.get("checks", {}).get("runs", [])
    if not isinstance(runs, list):
        runs = []
    records = _species_records()
    lookup: dict[str, dict[str, Any]] = {}
    for record in records:
        accepted = str(record.get("acceptedName", ""))
        if accepted:
            lookup[_key(accepted)] = record
        for synonym in record.get("synonyms", []) or []:
            lookup[_key(str(synonym))] = record

    canonical_runs: list[str | None] = []
    for run in runs:
        if not run.get("isPlant") or not run.get("scientificName"):
            canonical_runs.append(None)
            continue
        matched = lookup.get(_key(str(run["scientificName"])))
        canonical_runs.append(_key(str(matched["acceptedName"])) if matched else _key(str(run["scientificName"])))

    counts = Counter(name for name in canonical_runs if name)
    consensus_name, consensus_count = counts.most_common(1)[0] if counts else (None, 0)
    consensus = bool(consensus_name and consensus_count >= 2)
    winning_record = next((record for record in records if _key(str(record.get("acceptedName", ""))) == consensus_name), None)
    consensus_raw_name = next((
        str(run.get("scientificName")) for run, name in zip(runs, canonical_runs)
        if consensus_name and name == consensus_name and run.get("scientificName")
    ), None)
    # A source-explicit GRIIS invasive record is established corpus data and
    # does not need a second human approval. Legacy records still use their
    # existing approval fields until the seed is refreshed.
    species_approved = bool(winning_record and (
        winning_record.get("corpusStatus") == "known_invasive"
        or (winning_record.get("approvedForUse") and winning_record.get("humanConfirmed"))
    ))
    species_match = winning_record is not None

    closeup = event.get("checks", {}).get("closeup")
    closeup_agrees = True
    if closeup is not None:
        name = closeup.get("scientificName")
        closeup_record = lookup.get(_key(str(name))) if name else None
        closeup_key = _key(str(closeup_record.get("acceptedName"))) if closeup_record else (_key(str(name)) if name else None)
        closeup_agrees = bool(closeup.get("isPlant") and consensus_name and closeup_key == consensus_name)

    latitude = decimal_or_none(event.get("gate", {}).get("latitude"))
    longitude = decimal_or_none(event.get("gate", {}).get("longitude"))
    location_ok = bool(
        latitude is not None and longitude is not None
        and COASTAL_KARNATAKA["minLatitude"] <= float(latitude) <= COASTAL_KARNATAKA["maxLatitude"]
        and COASTAL_KARNATAKA["minLongitude"] <= float(longitude) <= COASTAL_KARNATAKA["maxLongitude"]
    )

    checks = {
        "consistency": {"passed": consensus, "agreementCount": consensus_count, "runs": canonical_runs, "species": consensus_name},
        "listMatch": {
            "passed": species_match,
            "approved": species_approved,
            "corpusStatus": winning_record.get("corpusStatus") if winning_record else "not_in_corpus",
            "acceptedName": winning_record.get("acceptedName") if winning_record else None,
        },
        "closeup": {"passed": closeup_agrees, "provided": closeup is not None},
        "location": {"passed": location_ok, "latitude": float(latitude) if latitude is not None else None, "longitude": float(longitude) if longitude is not None else None, "bounds": COASTAL_KARNATAKA},
    }
    passed = all((consensus, species_match, species_approved, closeup_agrees, location_ok))
    from common.costs import usage_from_runs

    usage_totals, estimated_cost_usd = usage_from_runs(runs, closeup)
    report_id = event.get("gate", {}).get("reportId")
    _emit_cost_metric(estimated_cost_usd, str(report_id) if report_id else None)
    return {
        "species": winning_record.get("acceptedName") if winning_record else consensus_raw_name,
        "confidence": round(sum(float(run.get("confidence", 0)) for run, name in zip(runs, canonical_runs) if consensus_name and name == consensus_name) / max(consensus_count, 1), 4),
        "checks": checks,
        "passed": passed,
        "needsSourceCheck": bool(consensus and not species_match),
        "reasons": [name for name, result in checks.items() if not result["passed"]] + (["species_not_approved"] if species_match and not species_approved else []),
        "estimatedCostUsd": estimated_cost_usd,
        "usage": usage_totals,
    }
