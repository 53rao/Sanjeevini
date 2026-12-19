"""Import licensed GBIF occurrences and an authorized ILORA export as map seeds.

The script is read-only by default. Use --apply to write records to DynamoDB.
GBIF public search is used without credentials. ILORA requires a user-provided
CSV export because its downloadable tables are currently behind a login.
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from decimal import Decimal
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from common.map_seed import (  # noqa: E402
    GBIF_API,
    LATITUDE_RANGE,
    LICENSES,
    LONGITUDE_RANGE,
    canonical_license,
    fetch_gbif,
    iso_date,
    normalize_record,
    valid_coordinates,
)

SPECIES_FILE = ROOT / "data" / "species_seed.json"


def read_ilora(path: Path) -> list[dict[str, Any]]:
    results = []
    with path.open(newline="", encoding="utf-8-sig") as handle:
        for index, row in enumerate(csv.DictReader(handle), start=2):
            name = row.get("acceptedName") or row.get("scientificName") or row.get("species")
            source_id = row.get("occurrenceID") or row.get("recordID") or f"row-{index}"
            result = normalize_record(
                source="ILORA",
                source_id=str(source_id),
                species=str(name or ""),
                latitude=row.get("decimalLatitude") or row.get("latitude"),
                longitude=row.get("decimalLongitude") or row.get("longitude"),
                license_value=row.get("license"),
                source_url=row.get("sourceUrl") or row.get("url") or "https://iloradb.wixsite.com/alienflora/data",
                created_at=row.get("eventDate") or row.get("year"),
                dataset_key=row.get("datasetKey"),
            )
            if result:
                results.append(result)
            else:
                print(f"Skipping ILORA CSV row {index}: missing/invalid coordinates or reusable license", file=sys.stderr)
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", help="AWS CLI profile to use with --apply")
    parser.add_argument("--region", default="ap-south-1")
    parser.add_argument("--table", default="InvasiveTrace-Sightings")
    parser.add_argument("--ilora-csv", type=Path, help="Authorized ILORA export with coordinates and per-record license")
    parser.add_argument("--limit-per-species", type=int, default=30)
    parser.add_argument("--out", type=Path, help="Write normalized seed rows as JSON for inspection")
    parser.add_argument("--apply", action="store_true", help="Write seed rows to DynamoDB (otherwise read-only)")
    args = parser.parse_args()
    if args.apply and not args.profile:
        parser.error("--apply requires --profile")
    if args.limit_per_species < 1 or args.limit_per_species > 1000:
        parser.error("--limit-per-species must be from 1 to 1000")

    species = json.loads(SPECIES_FILE.read_text(encoding="utf-8"))
    records = fetch_gbif(species, args.limit_per_species)
    if args.ilora_csv:
        records.extend(read_ilora(args.ilora_csv))
    unique = {record["sightingId"]: record for record in records}
    records = list(unique.values())
    print(f"Prepared {len(records)} licensed records ({sum(row['source'] == 'GBIF' for row in records)} GBIF, {sum(row['source'] == 'ILORA' for row in records)} ILORA)")
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(records, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"Wrote reviewable seed rows to {args.out}")
    if args.apply:
        import boto3

        session = boto3.Session(profile_name=args.profile, region_name=args.region)
        table = session.resource("dynamodb").Table(args.table)
        with table.batch_writer(overwrite_by_pkeys=["geohash5", "ts#id"]) as batch:
            for record in records:
                item = {
                    **record,
                    "lat": Decimal(str(record["lat"])),
                    "lon": Decimal(str(record["lon"])),
                }
                batch.put_item(Item=item)
        print(f"Inserted {len(records)} seed rows into {args.table}")
    else:
        print("Dry run: no AWS writes. Add --apply and --profile to import.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
