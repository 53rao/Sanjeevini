"""Issue short-lived, constrained S3 POST forms for anonymous plant reports."""

from __future__ import annotations

import base64
import json
import os
import re
import uuid
from typing import Any

import boto3

BUCKET = os.environ["UPLOADS_BUCKET"]
REPORTER_ORIGIN = os.getenv("REPORTER_ORIGIN", "http://localhost:3000")
MAX_IMAGE_BYTES = 8 * 1024 * 1024
s3 = boto3.client("s3")
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)


def _response(status: int, value: dict[str, Any], origin: str | None = None) -> dict[str, Any]:
    headers = {"Content-Type": "application/json", "Cache-Control": "no-store", "Vary": "Origin"}
    if origin == REPORTER_ORIGIN:
        headers["Access-Control-Allow-Origin"] = REPORTER_ORIGIN
    return {"statusCode": status, "headers": headers, "body": json.dumps(value, separators=(",", ":"))}


def _body(event: dict[str, Any]) -> dict[str, Any]:
    raw = event.get("body") or "{}"
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode("utf-8")
    value = json.loads(raw)
    if not isinstance(value, dict):
        raise ValueError("Expected a JSON object")
    return value


def _valid_coordinate(value: Any, low: float, high: float) -> float | None:
    if value is None or value == "":
        return None
    parsed = float(value)
    if not low <= parsed <= high:
        raise ValueError("Location coordinates are outside the valid range")
    return parsed


def _size(value: Any, label: str) -> int:
    parsed = int(value)
    if parsed < 1 or parsed > MAX_IMAGE_BYTES:
        raise ValueError(f"{label} must be between 1 byte and 8 MB")
    return parsed


def _presign(report_id: str, image_name: str, size: int, metadata: dict[str, str]) -> dict[str, Any]:
    key = f"uploads/{report_id}/{image_name}"
    fields = {"Content-Type": "image/jpeg", **{f"x-amz-meta-{name}": value for name, value in metadata.items()}}
    conditions: list[Any] = [
        {"Content-Type": "image/jpeg"},
        ["content-length-range", 1, MAX_IMAGE_BYTES],
        *({f"x-amz-meta-{name}": value} for name, value in metadata.items()),
    ]
    post = s3.generate_presigned_post(
        Bucket=BUCKET,
        Key=key,
        Fields=fields,
        Conditions=conditions,
        ExpiresIn=900,
    )
    return {"url": post["url"], "fields": post["fields"], "key": key, "maxBytes": MAX_IMAGE_BYTES, "expectedBytes": size}


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    origin = event.get("headers", {}).get("origin") or event.get("headers", {}).get("Origin")
    try:
        body = _body(event)
        report_id = str(body.get("reportId") or uuid.uuid4())
        if not UUID_RE.fullmatch(report_id):
            raise ValueError("reportId must be a UUID v4")
        latitude = _valid_coordinate(body.get("latitude"), -90, 90)
        longitude = _valid_coordinate(body.get("longitude"), -180, 180)
        note = str(body.get("note", "")).strip()
        if len(note) > 500:
            raise ValueError("Field note must be 500 characters or fewer")
        main_size = _size(body.get("mainSizeBytes"), "Main photo")
        closeup_size = _size(body["closeupSizeBytes"], "Close-up photo") if body.get("closeupSizeBytes") is not None else None

        metadata = {"reportid": report_id, "note": base64.urlsafe_b64encode(note.encode("utf-8")).decode("ascii")}
        if latitude is not None:
            metadata["lat"] = str(latitude)
        if longitude is not None:
            metadata["lon"] = str(longitude)
        main = _presign(report_id, "main.jpg", main_size, metadata)
        uploads = {"main": main}
        if closeup_size is not None:
            uploads["closeup"] = _presign(report_id, "closeup.jpg", closeup_size, {"reportid": report_id})
        return _response(201, {"reportId": report_id, "uploads": uploads, "status": "uploading"}, origin)
    except (ValueError, TypeError, KeyError, json.JSONDecodeError) as error:
        return _response(400, {"error": str(error)}, origin)
