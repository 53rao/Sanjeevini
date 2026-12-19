"""Cognito-protected reviewer API: pending queue, sighting detail, and decision."""

from __future__ import annotations

import json
import os
import urllib.parse
from decimal import Decimal
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key

sightings_table = boto3.resource("dynamodb").Table(os.environ["SIGHTINGS_TABLE"])
reviews_table = boto3.resource("dynamodb").Table(os.environ["REVIEWS_TABLE"])
s3 = boto3.client("s3")

UPLOADS_BUCKET = os.environ.get("UPLOADS_BUCKET", "")
REPORTER_ORIGIN = os.environ.get("REPORTER_ORIGIN", "http://localhost:3000")
ALLOWED_DECISIONS = {"confirm", "correct", "not_invasive"}
PRESIGN_EXPIRY_SECONDS = 600


def _json_default(value: Any) -> Any:
    if isinstance(value, Decimal):
        return int(value) if value % 1 == 0 else float(value)
    return str(value)


def _response(status_code: int, body: dict[str, Any]) -> dict[str, Any]:
    return {
        "statusCode": status_code,
        "headers": {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": REPORTER_ORIGIN,
            "Access-Control-Allow-Headers": "Content-Type,Authorization,X-Api-Key",
            "Access-Control-Allow-Methods": "OPTIONS,GET,POST",
        },
        "body": json.dumps(body, default=_json_default),
    }


def _reviewer_identity(event: dict[str, Any]) -> str:
    claims = event.get("requestContext", {}).get("authorizer", {}).get("claims", {})
    if isinstance(claims, dict):
        for field in ("email", "cognito:username", "sub"):
            value = str(claims.get(field) or "").strip()
            if value:
                return value
    return "unknown-reviewer"


def _serialize_sighting(item: dict[str, Any], *, include_checks: bool = False) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "sightingId": str(item.get("sightingId", "")),
        "species": item.get("species"),
        "status": str(item.get("status", "pending")),
        "createdAt": str(item.get("createdAt", "")),
        "source": str(item.get("source", "field")),
        "note": str(item.get("note", "")),
        "geohash5": str(item.get("geohash5", "")),
    }
    if "lat" in item:
        payload["lat"] = float(item["lat"])
    if "lon" in item:
        payload["lon"] = float(item["lon"])
    photo_key = item.get("photoKey")
    if isinstance(photo_key, str) and photo_key.startswith("clean/"):
        payload["hasCleanPhoto"] = True
    else:
        payload["hasCleanPhoto"] = False
    if include_checks:
        payload["checks"] = item.get("checks", {})
        if item.get("reviewDecision"):
            payload["reviewDecision"] = item["reviewDecision"]
        if item.get("reviewedBy"):
            payload["reviewedBy"] = item["reviewedBy"]
        if item.get("reviewedAt"):
            payload["reviewedAt"] = item["reviewedAt"]
    return payload


def _presign_clean_photo(photo_key: Any) -> str | None:
    # Only ever expose sanitized clean/ objects to the reviewer UI.
    if not isinstance(photo_key, str) or not photo_key.startswith("clean/") or not UPLOADS_BUCKET:
        return None
    return s3.generate_presigned_url(
        "get_object",
        Params={"Bucket": UPLOADS_BUCKET, "Key": photo_key},
        ExpiresIn=PRESIGN_EXPIRY_SECONDS,
    )


def _find_sighting_by_id(sighting_id: str) -> dict[str, Any] | None:
    result = sightings_table.query(
        IndexName="byId",
        KeyConditionExpression=Key("sightingId").eq(sighting_id),
        Limit=1,
    )
    items = result.get("Items", [])
    return items[0] if items else None


def _list_pending() -> dict[str, Any]:
    result = sightings_table.query(
        IndexName="byStatus",
        KeyConditionExpression=Key("status").eq("pending"),
        ScanIndexForward=False,
        Limit=100,
    )
    items = [_serialize_sighting(item) for item in result.get("Items", [])]
    return _response(200, {"items": items, "count": len(items)})


def _get_detail(sighting_id: str) -> dict[str, Any]:
    item = _find_sighting_by_id(sighting_id)
    if not item:
        return _response(404, {"error": "Sighting not found"})
    payload = _serialize_sighting(item, include_checks=True)
    photo_url = _presign_clean_photo(item.get("photoKey"))
    if photo_url:
        payload["photoUrl"] = photo_url
    return _response(200, payload)


def _submit_decision(event: dict[str, Any], sighting_id: str) -> dict[str, Any]:
    try:
        body = json.loads(event.get("body") or "{}")
    except json.JSONDecodeError:
        return _response(400, {"error": "Invalid JSON body"})
    if not isinstance(body, dict):
        return _response(400, {"error": "Request body must be a JSON object"})

    decision = str(body.get("decision") or "").strip().lower()
    if decision not in ALLOWED_DECISIONS:
        return _response(400, {"error": "decision must be one of confirm, correct, not_invasive"})

    corrected_species = str(body.get("correctedSpecies") or "").strip()
    reviewer_note = str(body.get("note") or "").strip()[:500]
    if decision == "correct" and not corrected_species:
        return _response(400, {"error": "correctedSpecies is required when decision is correct"})

    item = _find_sighting_by_id(sighting_id)
    if not item:
        return _response(404, {"error": "Sighting not found"})

    from common.records import now_iso

    decided_at = now_iso()
    reviewer = _reviewer_identity(event)
    final_species = corrected_species if decision == "correct" else item.get("species")
    next_status = "not_invasive" if decision == "not_invasive" else "reviewed"

    review_item: dict[str, Any] = {
        "sightingId": sighting_id,
        "reviewer": reviewer,
        "decision": decision,
        "decidedAt": decided_at,
    }
    if decision == "correct":
        review_item["correctedSpecies"] = corrected_species
    if reviewer_note:
        review_item["note"] = reviewer_note
    reviews_table.put_item(Item=review_item)

    update_expr = "SET #status = :status, reviewDecision = :decision, reviewedBy = :reviewer, reviewedAt = :decidedAt"
    expr_names = {"#status": "status"}
    expr_values: dict[str, Any] = {
        ":status": next_status,
        ":decision": decision,
        ":reviewer": reviewer,
        ":decidedAt": decided_at,
    }
    if decision == "correct":
        update_expr += ", species = :species"
        expr_values[":species"] = final_species

    sightings_table.update_item(
        Key={"geohash5": item["geohash5"], "ts#id": item["ts#id"]},
        UpdateExpression=update_expr,
        ExpressionAttributeNames=expr_names,
        ExpressionAttributeValues=expr_values,
    )

    return _response(
        200,
        {
            "sightingId": sighting_id,
            "decision": decision,
            "status": next_status,
            "species": final_species,
            "reviewer": reviewer,
            "decidedAt": decided_at,
        },
    )


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    method = str(event.get("httpMethod") or event.get("requestContext", {}).get("http", {}).get("method") or "").upper()
    path_params = event.get("pathParameters") or {}
    raw_id = path_params.get("id")
    sighting_id = urllib.parse.unquote(str(raw_id)).strip() if raw_id else ""

    if method == "GET" and not sighting_id:
        return _list_pending()
    if method == "GET" and sighting_id:
        return _get_detail(sighting_id)
    if method == "POST" and sighting_id:
        return _submit_decision(event, sighting_id)
    return _response(405, {"error": f"Unsupported method {method or 'UNKNOWN'}"})

