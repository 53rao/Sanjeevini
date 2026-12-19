"""Write uncertain or failed reports to DynamoDB, SQS, and reviewer SNS."""

from __future__ import annotations

import json
import os
import uuid
from typing import Any

import boto3

table = boto3.resource("dynamodb").Table(os.environ["SIGHTINGS_TABLE"])
sqs = boto3.client("sqs")
sns = boto3.client("sns")


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    from common.geohash import encode
    from common.records import decimal_or_none, event_bucket_and_key, report_id_from_key, now_iso

    gate = event.get("gate", {})
    bucket, source_key = event_bucket_and_key(gate or event)
    report_id = str(gate.get("reportId") or (report_id_from_key(source_key) if source_key else uuid.uuid4()))
    latitude = decimal_or_none(gate.get("latitude"))
    longitude = decimal_or_none(gate.get("longitude"))
    created_at = str(gate.get("createdAt") or now_iso())
    verification = event.get("checks", {}).get("verification", {})
    photo_key = event.get("sanitise", {}).get("mainCleanKey")
    route = event.get("route", {})
    if not photo_key and gate.get("reportId"):
        # Do not expose an unsanitized upload when the privacy stage fails.
        photo_key = None
    lat_value = float(latitude) if latitude is not None else None
    lon_value = float(longitude) if longitude is not None else None
    checks = {
        "gate": gate.get("checks", {}),
        "sanitise": event.get("sanitise", {}).get("checks", {}),
        "runs": event.get("checks", {}).get("runs", []),
        "closeup": event.get("checks", {}).get("closeup"),
        "verification": verification,
        "sourceCheck": event.get("checks", {}).get("sourceCheck"),
        "sourceCheckError": event.get("checks", {}).get("sourceCheckError"),
        "route": route,
        "error": event.get("checks", {}).get("error") or event.get("pipelineError"),
    }
    item: dict[str, Any] = {
        "geohash5": encode(lat_value, lon_value, 5) if lat_value is not None and lon_value is not None else "unknown",
        "ts#id": f"{created_at}#{report_id}",
        "sightingId": report_id,
        "species": verification.get("species"),
        "status": "pending",
        "createdAt": created_at,
        "source": "field",
        "note": gate.get("note", ""),
        "checks": checks,
    }
    if lat_value is not None:
        item["lat"] = latitude
    if lon_value is not None:
        item["lon"] = longitude
    if photo_key:
        item["photoKey"] = photo_key
    table.put_item(Item=item, ConditionExpression="attribute_not_exists(#pk)", ExpressionAttributeNames={"#pk": "geohash5"})
    origin = os.environ.get("REPORTER_ORIGIN", "").rstrip("/")
    review_url = f"{origin}/review?id={report_id}" if origin else f"/review?id={report_id}"
    message = {
        "reportId": report_id,
        "reviewUrl": review_url,
        "bucket": bucket,
        "photoKey": photo_key,
        "species": item["species"],
        "status": "pending",
        "checks": checks,
    }
    sqs.send_message(QueueUrl=os.environ["REVIEW_QUEUE_URL"], MessageBody=json.dumps(message, default=str))
    sns.publish(
        TopicArn=os.environ["REVIEW_TOPIC_ARN"],
        Subject=f"Field report needs review: {report_id}"[:100],
        Message=f"Review this report: {review_url}\n\n{json.dumps(message, indent=2, default=str)}",
    )
    return {"reportId": report_id, "status": "pending", "sightingId": report_id, "reviewQueued": True, "reviewUrl": review_url}
