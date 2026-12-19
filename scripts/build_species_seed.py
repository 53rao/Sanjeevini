#!/usr/bin/env python3
"""Join regional field lists to the versioned GRIIS India checklist."""

from __future__ import annotations

import argparse
import csv
import json
import re
import zipfile
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_ARCHIVE = ROOT / "data/sources/griis-india-v1.6.zip"
DEFAULT_EVIDENCE = ROOT / "data/regional_species_evidence.csv"
DEFAULT_CONFIRMATIONS = ROOT / "data/species_confirmed.json"
DEFAULT_OUTPUT = ROOT / "data/species_seed.json"


def taxon_key(name: str) -> str:
    """Return the genus + epithet, ignoring authorship and punctuation."""
    tokens = re.findall(r"[A-Za-z]+", name.lower())
    return " ".join(tokens[:2])


def read_dwca(archive_path: Path) -> list[dict[str, str]]:
    with zipfile.ZipFile(archive_path) as archive:
        with archive.open("taxon.txt") as source:
            taxa = list(csv.DictReader((line.decode("utf-8") for line in source), delimiter="\t"))
        with archive.open("speciesprofile.txt") as source:
            profiles = list(csv.DictReader((line.decode("utf-8") for line in source), delimiter="\t"))

    profile_by_id = {row["id"]: row for row in profiles}
    result = []
    for row in taxa:
        if row.get("kingdom") != "Plantae":
            continue
        profile = profile_by_id.get(row["id"], {})
        result.append({**row, "isInvasive": profile.get("isInvasive", "Null")})
    return result


def index_taxa(taxa: list[dict[str, str]]) -> dict[str, list[dict[str, str]]]:
    index: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in taxa:
        for field in ("scientificName", "acceptedNameUsage"):
            key = taxon_key(row.get(field, ""))
            if key:
                index[key].append(row)
    return index


def read_evidence(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as source:
        return list(csv.DictReader(source))


def read_confirmations(path: Path) -> set[str]:
    names = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(names, list) or not all(isinstance(name, str) for name in names):
        raise ValueError("Species confirmations must be a JSON array of accepted names.")
    return set(names)


def build_records(
    evidence: list[dict[str, str]],
    taxa_index: dict[str, list[dict[str, str]]],
    confirmed_names: set[str] | None = None,
) -> list[dict[str, Any]]:
    confirmed_names = confirmed_names or set()
    grouped: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in evidence:
        grouped[row["accepted_name"]].append(row)

    output: list[dict[str, Any]] = []
    for name, rows in sorted(grouped.items()):
        matches: dict[str, dict[str, str]] = {}
        for row in rows:
            for source_name in (row["accepted_name"], row["published_name"]):
                for match in taxa_index.get(taxon_key(source_name), []):
                    matches[match["taxonID"]] = match

        invasive_matches = [row for row in matches.values() if row.get("isInvasive") == "Invasive"]
        preferred_match = next(iter(invasive_matches), next(iter(matches.values()), None))
        synonyms: set[str] = set()
        for row in rows:
            for alias in row["published_name"].split("/"):
                alias_key = taxon_key(alias)
                if alias_key and alias_key != taxon_key(name):
                    synonyms.add(alias_key.title())
        griis = None
        if preferred_match:
            griis = {
                "dataset": "Global Register of Introduced and Invasive Species - India",
                "version": "1.6",
                "license": "CC BY 4.0",
                "taxonId": preferred_match["taxonID"],
                "listedName": preferred_match["scientificName"],
                "acceptedNameUsage": preferred_match.get("acceptedNameUsage") or None,
                "invasiveStatus": preferred_match.get("isInvasive", "Null"),
                "url": "https://cloud.gbif.org/griis/resource?r=griis-india&v=1.6",
            }
            source_name = taxon_key(preferred_match["scientificName"])
            if preferred_match.get("acceptedNameUsage") and source_name and source_name != taxon_key(name):
                synonyms.add(source_name.title())

        regional_evidence = []
        for row in rows:
            record = {
                "region": row["region"],
                "risk": row.get("risk") or None,
                "habit": row.get("habit") or None,
                "nativeRange": row.get("native_range") or None,
                "source": row["source"],
                "year": int(row["year"]),
                "sourceUrl": row["source_url"],
            }
            if row.get("extent_km2"):
                record["estimatedExtentKm2"] = float(row["extent_km2"])
            if row.get("review_note"):
                record["note"] = row["review_note"]
            regional_evidence.append(record)

        requires_review = any("require local expert review" in row.get("review_note", "").lower() for row in rows)
        human_confirmed = name in confirmed_names
        sources = sorted({row["source"] for row in rows})
        if griis:
            sources.insert(0, "GRIIS India v1.6")
        primary_source = "GRIIS India v1.6" if griis and griis["invasiveStatus"] == "Invasive" else rows[0]["source"]

        output.append({
            "speciesId": re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_"),
            "acceptedName": name,
            "synonyms": sorted(synonyms),
            "commonNames": [],
            "source": primary_source,
            "sources": sources,
            "griis": griis,
            # Only an explicit GRIIS invasive designation is sufficient for the
            # automatic corpus check. Regional records and unknown GRIIS values
            # remain candidates for source review.
            "corpusStatus": "known_invasive" if griis and griis["invasiveStatus"] == "Invasive" else "needs_review",
            "regionalEvidence": regional_evidence,
            "lookalikes": [],
            "humanConfirmed": human_confirmed,
            "approvedForUse": human_confirmed and not requires_review,
            "reviewStatus": (
                "needs_local_expert_review" if requires_review
                else "ready_for_use" if human_confirmed
                else "pending_human_confirmation"
            ),
        })

    return output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=DEFAULT_ARCHIVE)
    parser.add_argument("--evidence", type=Path, default=DEFAULT_EVIDENCE)
    parser.add_argument("--confirmations", type=Path, default=DEFAULT_CONFIRMATIONS)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()

    records = build_records(
        read_evidence(args.evidence),
        index_taxa(read_dwca(args.archive)),
        read_confirmations(args.confirmations),
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(records, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    known = sum(record["corpusStatus"] == "known_invasive" for record in records)
    print(f"Wrote {len(records)} regional species records ({known} explicitly invasive in GRIIS India v1.6, {len(records) - known} retained for review).")


if __name__ == "__main__":
    main()
