"""Persist only fully verified reports as public-map candidates."""

from __future__ import annotations

import os
import uuid
from typing import Any

import boto3

table = boto3.resource("dynamodb").Table(os.environ["SIGHTINGS_TABLE"])


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    from common.geohash import encode
    from common.records import decimal_or_none, now_iso

    gate = event["gate"]
    verification = event["checks"]["verification"]
    latitude = decimal_or_none(gate.get("latitude"))
    longitude = decimal_or_none(gate.get("longitude"))
    if latitude is None or longitude is None:
        raise ValueError("A valid location is required before an auto sighting can be written")
    report_id = str(gate.get("reportId") or uuid.uuid4())
    created_at = str(gate.get("createdAt") or now_iso())
    photo_key = event.get("sanitise", {}).get("mainCleanKey")
    if not photo_key:
        raise ValueError("Refusing to create a sighting without a sanitized photo")
    checks = _decision_log(event)
    item = {
        "geohash5": encode(float(latitude), float(longitude), 5),
        "ts#id": f"{created_at}#{report_id}",
        "sightingId": report_id,
        "species": verification.get("species"),
        "status": "auto",
        "lat": latitude,
        "lon": longitude,
        "photoKey": photo_key,
        "createdAt": created_at,
        "source": "field",
        "note": gate.get("note", ""),
        "checks": checks,
    }
    table.put_item(Item=item, ConditionExpression="attribute_not_exists(#pk)", ExpressionAttributeNames={"#pk": "geohash5"})
    return {"reportId": report_id, "status": "auto", "sightingId": report_id}


def _decision_log(event: dict[str, Any]) -> dict[str, Any]:
    return {
        "gate": event.get("gate", {}).get("checks", {}),
        "sanitise": event.get("sanitise", {}).get("checks", {}),
        "runs": event.get("checks", {}).get("runs", []),
        "closeup": event.get("checks", {}).get("closeup"),
        "verification": event.get("checks", {}).get("verification", {}),
        "route": event.get("route", {}),
    }
