import json
import os
import sys
from decimal import Decimal
from pathlib import Path

os.environ.setdefault("AWS_DEFAULT_REGION", "ap-south-1")
os.environ.setdefault("SIGHTINGS_TABLE", "test-sightings")
os.environ.setdefault("MAP_BUCKET", "test-map-bucket")

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from lambdas.geojson import handler as geojson_module
from scripts import seed_map


def test_build_map_filters_private_statuses_and_fields():
    items = [
        {
            "sightingId": "s-auto",
            "species": "Lantana camara",
            "status": "auto",
            "lat": Decimal("12.9141"),
            "lon": Decimal("74.8560"),
            "geohash5": "tde6n",
            "createdAt": "2026-12-18T10:00:00+00:00",
            "source": "field",
            "photoKey": "clean/s-auto/main.jpg",
            "note": "private note",
        },
        {
            "sightingId": "s-pending",
            "species": "Mikania micrantha",
            "status": "pending",
            "lat": Decimal("12.9150"),
            "lon": Decimal("74.8570"),
            "geohash5": "tde6n",
            "createdAt": "2026-12-18T11:00:00+00:00",
        },
        {
            "sightingId": "s-retake",
            "species": "Unknown",
            "status": "retake",
            "lat": Decimal("12.9100"),
            "lon": Decimal("74.8500"),
            "geohash5": "tde6n",
            "createdAt": "2026-12-18T12:00:00+00:00",
        },
        {
            "sightingId": "s-seed",
            "species": "Chromolaena odorata",
            "status": "seed",
            "lat": Decimal("12.9145"),
            "lon": Decimal("74.8565"),
            "geohash5": "tde6n",
            "createdAt": "2026-12-01T08:00:00+00:00",
            "source": "GBIF",
            "license": "CC BY 4.0",
            "sourceUrl": "https://www.gbif.org/occurrence/123",
        },
        {
            "sightingId": "s-reviewed",
            "species": "Lantana camara",
            "status": "reviewed",
            "lat": Decimal("12.9200"),
            "lon": Decimal("74.8600"),
            "geohash5": "tde6p",
            "createdAt": "2026-11-15T09:00:00+00:00",
            "source": "field",
        },
    ]

    sightings, density = geojson_module.build_map(items)
    ids = [feature["id"] for feature in sightings["features"]]
    assert ids == ["s-auto", "s-seed", "s-reviewed"]

    for feature in sightings["features"]:
        props = feature["properties"]
        assert "photoKey" not in props
        assert "note" not in props

    assert len(density["features"]) == 2
    by_cell = {
        (f["properties"]["geohash5"], f["properties"]["month"]): f["properties"]["count"]
        for f in density["features"]
    }
    assert by_cell == {("tde6n", "2026-12"): 2, ("tde6p", "2026-11"): 1}


def test_geojson_handler_uploads_public_snapshots(monkeypatch):
    puts = {}

    class FakeTable:
        def scan(self, **_kwargs):
            return {
                "Items": [
                    {
                        "sightingId": "s-1",
                        "species": "Lantana camara",
                        "status": "auto",
                        "lat": Decimal("12.87"),
                        "lon": Decimal("74.85"),
                        "geohash5": "tde6j",
                        "createdAt": "2026-12-18T12:00:00+00:00",
                        "source": "field",
                    }
                ]
            }

    class FakeS3:
        def put_object(self, **kwargs):
            puts[kwargs["Key"]] = kwargs

    monkeypatch.setattr(geojson_module, "TABLE", FakeTable())
    monkeypatch.setattr(geojson_module, "S3", FakeS3())
    monkeypatch.setattr(geojson_module, "BUCKET", "test-map-bucket")

    result = geojson_module.handler({}, None)
    assert result == {"statusCode": 200, "published": 1, "densityCells": 1}
    assert set(puts) == {"map/sightings.geojson", "map/density.json"}
    assert puts["map/sightings.geojson"]["ContentType"] == "application/geo+json"
    assert puts["map/density.json"]["ContentType"] == "application/json"
    assert puts["map/sightings.geojson"]["CacheControl"] == "public, max-age=30"
    payload = json.loads(puts["map/sightings.geojson"]["Body"].decode("utf-8"))
    assert payload["features"][0]["id"] == "s-1"


def test_seed_map_license_and_bounds_filtering(tmp_path: Path):
    assert seed_map.canonical_license("http://creativecommons.org/licenses/by/4.0/") == "CC BY 4.0"
    assert seed_map.canonical_license("https://creativecommons.org/publicdomain/zero/1.0/") == "CC0"
    assert seed_map.canonical_license("all rights reserved") is None

    assert seed_map.valid_coordinates(12.87, 74.85) == (12.87, 74.85)
    assert seed_map.valid_coordinates(28.61, 77.20) is None

    csv_file = tmp_path / "ilora.csv"
    csv_file.write_text(
        "acceptedName,occurrenceID,decimalLatitude,decimalLongitude,license,eventDate\n"
        "Lantana camara,il-1,12.87,74.85,CC BY 4.0,2026-10-01\n"
        "Lantana camara,il-2,12.87,74.85,unknown,2026-10-01\n"
        "Lantana camara,il-3,19.07,72.87,CC0,2026-10-01\n",
        encoding="utf-8",
    )
    rows = seed_map.read_ilora(csv_file)
    assert len(rows) == 1
    assert rows[0]["sightingId"] == "seed:ilora:il-1"
    assert rows[0]["status"] == "seed"
    assert rows[0]["license"] == "CC BY 4.0"

