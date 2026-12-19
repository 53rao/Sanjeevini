"""Licensed GBIF occurrence helpers shared by the seed script and nightly refresh."""

from __future__ import annotations

import json
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from typing import Any

GBIF_API = "https://api.gbif.org/v1/occurrence/search"
LICENSES = {
    "http://creativecommons.org/publicdomain/zero/1.0/": "CC0",
    "https://creativecommons.org/publicdomain/zero/1.0/": "CC0",
    "http://creativecommons.org/licenses/by/4.0/": "CC BY 4.0",
    "https://creativecommons.org/licenses/by/4.0/": "CC BY 4.0",
    "http://creativecommons.org/licenses/by-nc/4.0/": "CC BY-NC 4.0",
    "https://creativecommons.org/licenses/by-nc/4.0/": "CC BY-NC 4.0",
}
# Dakshina Kannada and immediate coastal surroundings.
LATITUDE_RANGE = "12.3,14.2"
LONGITUDE_RANGE = "74.5,75.9"


def canonical_license(value: Any) -> str | None:
    text = str(value or "").strip()
    normalized = text.lower().replace("http://", "https://")
    for url, label in LICENSES.items():
        if url.replace("http://", "https://") == normalized:
            return label
    aliases = {label.lower(): label for label in LICENSES.values()}
    aliases.update({"cc_by_4_0": "CC BY 4.0", "cc_by_nc_4_0": "CC BY-NC 4.0", "cc0_1_0": "CC0"})
    return aliases.get(text.lower())


def valid_coordinates(latitude: Any, longitude: Any) -> tuple[float, float] | None:
    try:
        lat, lon = float(latitude), float(longitude)
    except (TypeError, ValueError):
        return None
    if not (12.3 <= lat <= 14.2 and 74.5 <= lon <= 75.9):
        return None
    return lat, lon


def iso_date(value: Any) -> str:
    text = str(value or "").strip()
    if len(text) >= 10:
        try:
            parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
            return parsed.isoformat()
        except ValueError:
            pass
    return datetime.now(timezone.utc).isoformat()


def normalize_record(
    *,
    source: str,
    source_id: str,
    species: str,
    latitude: Any,
    longitude: Any,
    license_value: Any,
    source_url: str,
    created_at: Any = None,
    dataset_key: str | None = None,
) -> dict[str, Any] | None:
    coords = valid_coordinates(latitude, longitude)
    license_name = canonical_license(license_value)
    if not coords or not license_name or not source_id or not species:
        return None
    from common.geohash import encode

    lat, lon = coords
    created = iso_date(created_at)
    record: dict[str, Any] = {
        "geohash5": encode(lat, lon, 5),
        "ts#id": f"{created}#seed:{source.lower()}:{source_id}",
        "sightingId": f"seed:{source.lower()}:{source_id}",
        "species": species.strip(),
        "status": "seed",
        "lat": lat,
        "lon": lon,
        "createdAt": created,
        "source": source,
        "sourceUrl": source_url,
        "license": license_name,
    }
    if dataset_key:
        record["datasetKey"] = dataset_key
    return record


def fetch_gbif(species: list[dict[str, Any]], limit_per_species: int) -> list[dict[str, Any]]:
    results = []
    for entry in species:
        if entry.get("corpusStatus") != "known_invasive":
            continue
        name = str(entry.get("acceptedName", "")).strip()
        if not name:
            continue
        offset = 0
        received = 0
        while received < limit_per_species:
            page_size = min(100, limit_per_species - received)
            query = urllib.parse.urlencode({
                "scientificName": name,
                "country": "IN",
                "decimalLatitude": LATITUDE_RANGE,
                "decimalLongitude": LONGITUDE_RANGE,
                "hasCoordinate": "true",
                "hasGeospatialIssue": "false",
                "occurrenceStatus": "PRESENT",
                "limit": page_size,
                "offset": offset,
            })
            request = urllib.request.Request(
                f"{GBIF_API}?{query}",
                headers={"User-Agent": "Sanjeevini/0.1 biodiversity-map-seed"},
            )
            with urllib.request.urlopen(request, timeout=25) as response:
                page = json.load(response)
            records = page.get("results", [])
            for occurrence in records:
                license_name = canonical_license(occurrence.get("license"))
                gbif_id = occurrence.get("gbifID")
                if not license_name or not gbif_id:
                    continue
                result = normalize_record(
                    source="GBIF",
                    source_id=str(gbif_id),
                    species=str(occurrence.get("scientificName") or name),
                    latitude=occurrence.get("decimalLatitude"),
                    longitude=occurrence.get("decimalLongitude"),
                    license_value=occurrence.get("license"),
                    source_url=f"https://www.gbif.org/occurrence/{gbif_id}",
                    created_at=occurrence.get("eventDate") or occurrence.get("year"),
                    dataset_key=occurrence.get("datasetKey"),
                )
                if result:
                    results.append(result)
            received += len(records)
            offset += len(records)
            if not records or offset >= int(page.get("count", 0)):
                break
            time.sleep(0.15)
    return results
