"""Return a public, minimal processing status for a report UUID."""

from __future__ import annotations

import json
import os
import re
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key

TABLE = boto3.resource("dynamodb").Table(os.environ["SIGHTINGS_TABLE"])
BUCKET = os.environ["UPLOADS_BUCKET"]
REPORTER_ORIGIN = os.getenv("REPORTER_ORIGIN", "http://localhost:3000")
s3 = boto3.client("s3")
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)


def _response(status: int, value: dict[str, Any], origin: str | None) -> dict[str, Any]:
    headers = {"Content-Type": "application/json", "Cache-Control": "no-store", "Vary": "Origin"}
    if origin == REPORTER_ORIGIN:
        headers["Access-Control-Allow-Origin"] = REPORTER_ORIGIN
    return {"statusCode": status, "headers": headers, "body": json.dumps(value, separators=(",", ":"))}


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    origin = event.get("headers", {}).get("origin") or event.get("headers", {}).get("Origin")
    report_id = str(event.get("pathParameters", {}).get("id", ""))
    if not UUID_RE.fullmatch(report_id):
        return _response(400, {"error": "invalid_report_id"}, origin)
    try:
        result = TABLE.query(
            IndexName="byId",
            KeyConditionExpression=Key("sightingId").eq(report_id),
            ProjectionExpression="#id, #status, species, createdAt, #note",
            ExpressionAttributeNames={"#id": "sightingId", "#status": "status", "#note": "note"},
            Limit=1,
            ScanIndexForward=False,
        )
        items = result.get("Items", [])
        if not items:
            uploaded = False
            try:
                s3.head_object(Bucket=BUCKET, Key=f"uploads/{report_id}/main.jpg")
                uploaded = True
            except s3.exceptions.ClientError as error:
                if error.response.get("ResponseMetadata", {}).get("HTTPStatusCode") not in (403, 404):
                    raise
            return _response(200, {"reportId": report_id, "status": "processing", "mainPhotoUploaded": uploaded}, origin)
        item = items[0]
        payload = {
            "reportId": report_id,
            "status": item.get("status", "processing"),
            "species": item.get("species"),
            "createdAt": item.get("createdAt"),
            "note": item.get("note"),
            "mainPhotoUploaded": True,
        }
        return _response(200, payload, origin)
    except Exception:
        return _response(500, {"error": "status_unavailable"}, origin)
