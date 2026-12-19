"""Refresh public GeoJSON and month-by-cell counts from publishable sightings."""

from __future__ import annotations

import json
import os
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

import boto3

TABLE = boto3.resource("dynamodb").Table(os.environ["SIGHTINGS_TABLE"])
BUCKET = os.environ["MAP_BUCKET"]
S3 = boto3.client("s3")
PUBLIC_STATUSES = {"auto", "reviewed", "seed"}


def _number(value: Any) -> float | None:
    try:
        number = float(value)
        return number if -180 <= number <= 180 else None
    except (TypeError, ValueError, OverflowError):
        return None


def _month(value: Any) -> str:
    if not isinstance(value, str) or len(value) < 7:
        return "unknown"
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).strftime("%Y-%m")
    except ValueError:
        return "unknown"


def build_map(items: list[dict[str, Any]]) -> tuple[dict[str, Any], dict[str, Any]]:
    features = []
    cells: dict[tuple[str, str], dict[str, Any]] = defaultdict(
        lambda: {"count": 0, "latitude": 0.0, "longitude": 0.0}
    )
    for item in items:
        status = str(item.get("status", ""))
        if status not in PUBLIC_STATUSES:
            continue
        latitude = _number(item.get("lat"))
        longitude = _number(item.get("lon"))
        if latitude is None or longitude is None or not -90 <= latitude <= 90:
            continue
        created_at = str(item.get("createdAt", ""))
        month = _month(created_at)
        cell = str(item.get("geohash5", ""))
        if cell:
            aggregate = cells[(cell, month)]
            aggregate["count"] += 1
            aggregate["latitude"] += latitude
            aggregate["longitude"] += longitude
        properties = {
            "sightingId": str(item.get("sightingId", "")),
            "species": str(item.get("species", "Unidentified plant")),
            "status": status,
            "createdAt": created_at,
            "source": str(item.get("source", "field")),
        }
        for field in ("license", "sourceUrl", "gbifId", "datasetKey"):
            value = item.get(field)
            if value is not None:
                properties[field] = str(value)
        features.append({
            "type": "Feature",
            "id": properties["sightingId"],
            "geometry": {"type": "Point", "coordinates": [longitude, latitude]},
            "properties": properties,
        })
    features.sort(key=lambda feature: feature["properties"]["createdAt"], reverse=True)
    density = []
    for (geohash, month), value in sorted(cells.items()):
        count = value["count"]
        latitude = value["latitude"] / count
        longitude = value["longitude"] / count
        density.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [longitude, latitude]},
            "properties": {
            "geohash5": geohash,
            "month": month,
            "count": count,
            },
        })
    return (
        {"type": "FeatureCollection", "features": features},
        {"type": "FeatureCollection", "features": density},
    )


def _scan_all() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    response = TABLE.scan()
    items.extend(response.get("Items", []))
    while response.get("LastEvaluatedKey"):
        response = TABLE.scan(ExclusiveStartKey=response["LastEvaluatedKey"])
        items.extend(response.get("Items", []))
    return items


def handler(_event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    sightings, density = build_map(_scan_all())
    refreshed_at = datetime.now(timezone.utc).isoformat()
    for key, payload in (
        ("map/sightings.geojson", sightings),
        ("map/density.json", density),
    ):
        S3.put_object(
            Bucket=BUCKET,
            Key=key,
            Body=json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
            ContentType="application/geo+json" if key.endswith("geojson") else "application/json",
            CacheControl="public, max-age=30",
            Metadata={"refreshed-at": refreshed_at},
        )
    return {"statusCode": 200, "published": len(sightings["features"]), "densityCells": len(density["features"])}
