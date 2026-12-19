"""Persist photo-gate retakes so the reporter can see the result by report ID."""

from __future__ import annotations

import os
from typing import Any

import boto3

table = boto3.resource("dynamodb").Table(os.environ["SIGHTINGS_TABLE"])


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    from common.records import now_iso

    gate = event.get("gate", {})
    report_id = str(gate.get("reportId", ""))
    if not report_id:
        raise ValueError("A report ID is required to persist a retake result")
    created_at = str(gate.get("createdAt") or now_iso())
    item = {
        "geohash5": "unknown",
        "ts#id": f"{created_at}#{report_id}",
        "sightingId": report_id,
        "status": "retake",
        "createdAt": created_at,
        "source": "field",
        "note": gate.get("note", ""),
        "checks": {"gate": gate.get("checks", {}), "route": {"decision": "retake", "reason": "photo_gate_failed"}},
    }
    table.put_item(Item=item, ConditionExpression="attribute_not_exists(#pk)", ExpressionAttributeNames={"#pk": "geohash5"})
    return {"reportId": report_id, "status": "retake", "sightingId": report_id}
