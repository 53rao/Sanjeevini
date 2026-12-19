"""Photo-type and upload metadata gate."""

from __future__ import annotations

import base64
import os
import re
from datetime import datetime, timezone
from typing import Any

import boto3

rekognition = boto3.client("rekognition")
s3 = boto3.client("s3")
PLANT_LABELS = {"plant", "flower", "leaf", "tree", "vegetation", "shrub", "grass", "herb"}
MIN_PLANT_CONFIDENCE = float(os.getenv("MIN_PLANT_CONFIDENCE", "80"))
MAX_IMAGE_BYTES = 8 * 1024 * 1024


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    detail = event.get("detail", {})
    bucket = str(detail.get("bucket", {}).get("name", ""))
    key = str(detail.get("object", {}).get("key", ""))
    if not bucket or not re.fullmatch(r"uploads/[A-Za-z0-9_-]{1,96}/main\.jpg", key):
        raise ValueError("Expected an EventBridge S3 event for uploads/{reportId}/main.jpg")

    head = s3.head_object(Bucket=bucket, Key=key)
    if int(head.get("ContentLength", 0)) > MAX_IMAGE_BYTES:
        raise ValueError("Photo exceeds the 8 MB upload limit")
    metadata = head.get("Metadata", {})
    labels = rekognition.detect_labels(
        Image={"S3Object": {"Bucket": bucket, "Name": key}},
        MaxLabels=30,
        MinConfidence=MIN_PLANT_CONFIDENCE,
    ).get("Labels", [])
    label_names = sorted({
        str(label.get("Name", "")).strip().casefold()
        for label in labels
        if float(label.get("Confidence", 0)) >= MIN_PLANT_CONFIDENCE
    })
    matching = sorted(PLANT_LABELS.intersection(label_names))
    report_id = key.split("/")[1]
    closeup_key = f"uploads/{report_id}/closeup.jpg"
    try:
        s3.head_object(Bucket=bucket, Key=closeup_key)
    except s3.exceptions.ClientError as error:
        if error.response.get("ResponseMetadata", {}).get("HTTPStatusCode") not in (403, 404):
            raise
        closeup_key = ""

    return {
        "reportId": report_id,
        "bucket": bucket,
        "mainKey": key,
        "closeupKey": closeup_key or None,
        "latitude": metadata.get("lat") or metadata.get("latitude"),
        "longitude": metadata.get("lon") or metadata.get("longitude"),
        "note": _decode_note(metadata.get("note", "")),
        "createdAt": event.get("time") or head.get("LastModified", datetime.now(timezone.utc)).isoformat(),
        "gatePassed": bool(matching),
        "checks": {
            "plantGate": {
                "passed": bool(matching),
                "threshold": MIN_PLANT_CONFIDENCE,
                "matchingLabels": matching,
                "labels": label_names,
                "reason": "plant_type_detected" if matching else "no_plant_label_at_threshold",
            }
        },
    }


def _decode_note(value: str) -> str:
    if not value:
        return ""
    try:
        return base64.urlsafe_b64decode(value.encode("ascii")).decode("utf-8")[:500]
    except (ValueError, UnicodeError):
        return ""
