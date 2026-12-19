"""Phase 6 scheduled jobs: nightly GBIF refresh and stale review reminders."""

from __future__ import annotations

import json
import os
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

import boto3

species_table = boto3.resource("dynamodb").Table(os.environ["SPECIES_TABLE"])
sightings_table = boto3.resource("dynamodb").Table(os.environ["SIGHTINGS_TABLE"])
sns = boto3.client("sns")


def _scan_species() -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    response = species_table.scan(ProjectionExpression="acceptedName, corpusStatus")
    records.extend(response.get("Items", []))
    while response.get("LastEvaluatedKey"):
        response = species_table.scan(
            ProjectionExpression="acceptedName, corpusStatus",
            ExclusiveStartKey=response["LastEvaluatedKey"],
        )
        records.extend(response.get("Items", []))
    return records


def gbif_refresh(event: dict[str, Any] | None = None, _context: Any = None) -> dict[str, Any]:
    """Fetch licensed GBIF occurrences for invasive corpus species and upsert seed pins."""
    from common.map_seed import fetch_gbif

    event = event or {}
    limit = int(event.get("limitPerSpecies") or os.getenv("GBIF_LIMIT_PER_SPECIES", "30"))
    if limit < 1 or limit > 1000:
        raise ValueError("limitPerSpecies must be between 1 and 1000")
    species = _scan_species()
    records = fetch_gbif(species, limit)
    unique = {str(record["sightingId"]): record for record in records}
    rows = list(unique.values())
    if rows:
        with sightings_table.batch_writer(overwrite_by_pkeys=["geohash5", "ts#id"]) as batch:
            for record in rows:
                item = {
                    **record,
                    "lat": Decimal(str(record["lat"])),
                    "lon": Decimal(str(record["lon"])),
                }
                batch.put_item(Item=item)
    return {
        "action": "gbif_refresh",
        "speciesScanned": len(species),
        "recordsUpserted": len(rows),
    }


def _parse_timestamp(value: Any) -> datetime | None:
    if not value:
        return None
    text = str(value).strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _pending_items() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    kwargs: dict[str, Any] = {
        "IndexName": "byStatus",
        "KeyConditionExpression": "status = :status",
        "ExpressionAttributeValues": {":status": "pending"},
        "Limit": 100,
    }
    while True:
        response = sightings_table.query(**kwargs)
        items.extend(response.get("Items", []))
        if not response.get("LastEvaluatedKey") or len(items) >= 1000:
            break
        kwargs["ExclusiveStartKey"] = response["LastEvaluatedKey"]
    return items


def stale_reminder(event: dict[str, Any] | None = None, _context: Any = None) -> dict[str, Any]:
    """Publish one SNS reminder listing pending reports older than the threshold."""
    from common.records import now_iso

    event = event or {}
    hours = float(event.get("hours") or os.getenv("STALE_HOURS", "24"))
    now = _parse_timestamp(event.get("now")) or _parse_timestamp(now_iso())
    if now is None:
        now = datetime.now(timezone.utc)
    cutoff = now - timedelta(hours=hours)
    overdue: list[dict[str, Any]] = []
    for item in _pending_items():
        if item.get("status") != "pending":
            continue
        created = _parse_timestamp(item.get("createdAt"))
        if created is not None and created < cutoff:
            overdue.append(item)
    if not overdue:
        return {"action": "stale_review_reminder", "hours": hours, "overdue": 0, "published": False}

    origin = os.getenv("REPORTER_ORIGIN", "").rstrip("/")
    lines = [
        f"{len(overdue)} field report(s) have been waiting more than {hours:g} hours for review:",
        "",
    ]
    for item in sorted(overdue, key=lambda row: str(row.get("createdAt", ""))):
        sighting_id = str(item.get("sightingId", ""))
        species = str(item.get("species") or "Unidentified plant")
        created_at = str(item.get("createdAt", ""))
        link = f"{origin}/review?id={sighting_id}" if origin else f"/review?id={sighting_id}"
        lines.append(f"- {species} | {created_at} | {link}")
    message = "\n".join(lines)
    subject = f"{len(overdue)} field report(s) still need review"[:100]
    sns.publish(
        TopicArn=os.environ["REVIEW_TOPIC_ARN"],
        Subject=subject,
        Message=message,
    )
    return {
        "action": "stale_review_reminder",
        "hours": hours,
        "overdue": len(overdue),
        "published": True,
        "reportIds": [str(item.get("sightingId", "")) for item in overdue],
    }
