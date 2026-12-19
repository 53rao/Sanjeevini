"""Shared parsing and decision-log helpers used by the pipeline Lambdas."""

from __future__ import annotations

import json
import re
import urllib.parse
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any


def decode_s3_key(key: str) -> str:
    return urllib.parse.unquote_plus(key)


def report_id_from_key(key: str) -> str:
    parts = decode_s3_key(key).split("/")
    if len(parts) < 3 or parts[0] != "uploads":
        raise ValueError("Expected uploads/{reportId}/main.jpg")
    return parts[1]


def parse_bedrock_json(text: str) -> dict[str, Any]:
    cleaned = re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$", "", text, flags=re.IGNORECASE)
    start = cleaned.find("{")
    if start < 0:
        raise ValueError("Bedrock response did not contain a JSON object")
    value, _ = json.JSONDecoder().raw_decode(cleaned[start:])
    if not isinstance(value, dict):
        raise ValueError("Bedrock response must be a JSON object")
    return value


def canonical_name(value: str) -> str:
    """Normalize a botanical name while ignoring author citations and case."""
    words = re.sub(r"[^A-Za-z -]", " ", value).split()
    return " ".join(words[:2]).casefold()


def decimal_or_none(value: Any) -> Decimal | None:
    try:
        if value is None or value == "":
            return None
        return Decimal(str(value))
    except Exception:
        return None


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def event_bucket_and_key(event: dict[str, Any]) -> tuple[str, str]:
    """Accept either the S3 EventBridge envelope or an already-normalized event."""
    if "bucket" in event and "mainKey" in event:
        return str(event["bucket"]), str(event["mainKey"])
    detail = event.get("detail", {})
    return str(detail.get("bucket", {}).get("name", "")), decode_s3_key(str(detail.get("object", {}).get("key", "")))
