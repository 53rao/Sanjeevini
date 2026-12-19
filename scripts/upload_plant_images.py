#!/usr/bin/env python3
"""Validate high-resolution reference photos; upload to S3 only with --apply."""

from __future__ import annotations

import argparse
import json
import mimetypes
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
IMAGE_DIR = ROOT / "public" / "plants"
MANIFEST = ROOT / "data" / "plant_image_manifest.json"
def image_dimensions(path: Path) -> tuple[int, int]:
    """Read JPEG or WebP dimensions without third-party packages."""
    data = path.read_bytes()
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        chunk = data[12:16]
        if chunk == b"VP8 ":
            return int.from_bytes(data[26:28], "little") & 0x3FFF, int.from_bytes(data[28:30], "little") & 0x3FFF
        if chunk == b"VP8X":
            width = 1 + int.from_bytes(data[24:27], "little")
            height = 1 + int.from_bytes(data[27:30], "little")
            return width, height
        raise ValueError(f"Unsupported WebP encoding in {path.name}")
    if data[:2] != b"\xff\xd8":
        raise ValueError(f"{path.name} is not a JPEG or WebP")

    offset = 2
    start_of_frame = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}
    while offset + 4 <= len(data):
        if data[offset] != 0xFF:
            offset += 1
            continue
        while offset < len(data) and data[offset] == 0xFF:
            offset += 1
        if offset >= len(data):
            break
        marker = data[offset]
        offset += 1
        if marker in {0xD8, 0xD9} or 0xD0 <= marker <= 0xD7 or marker == 0x01:
            continue
        if offset + 2 > len(data):
            break
        segment_length = int.from_bytes(data[offset:offset + 2], "big")
        if segment_length < 2 or offset + segment_length > len(data):
            break
        if marker in start_of_frame:
            if segment_length < 7:
                break
            height = int.from_bytes(data[offset + 3:offset + 5], "big")
            width = int.from_bytes(data[offset + 5:offset + 7], "big")
            return width, height
        offset += segment_length
    raise ValueError(f"Could not read JPEG dimensions for {path.name}")


def load_and_validate() -> list[dict[str, object]]:
    records = json.loads(MANIFEST.read_text(encoding="utf-8"))
    errors: list[str] = []
    for record in records:
        path = IMAGE_DIR / str(record["filename"])
        if not path.is_file():
            errors.append(f"Missing image: {path.relative_to(ROOT)}")
            continue
        try:
            width, height = image_dimensions(path)
        except ValueError as error:
            errors.append(str(error))
            continue
        declared = (int(record["width"]), int(record["height"]))
        if (width, height) != declared:
            errors.append(f"{path.name} manifest says {declared[0]}x{declared[1]}, file is {width}x{height}.")
        record["actualWidth"] = width
        record["actualHeight"] = height
        record["bytes"] = path.stat().st_size
    if errors:
        raise ValueError("\n".join(errors))
    return records


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bucket", help="S3 PlantImagesBucket name from CDK output")
    parser.add_argument("--apply", action="store_true", help="Upload validated images to S3")
    args = parser.parse_args()

    if args.apply and not args.bucket:
        parser.error("--apply requires --bucket")
    if args.bucket and not args.apply:
        parser.error("--bucket alone does not upload; add --apply to authorize S3 writes")

    try:
        records = load_and_validate()
    except (OSError, ValueError, json.JSONDecodeError) as error:
        print(f"Image validation failed: {error}", file=sys.stderr)
        return 1

    total_bytes = sum(int(record["bytes"]) for record in records)
    print(f"Validated {len(records)} reference images ({total_bytes / 1024 / 1024:.1f} MiB).")
    for record in records:
        print(f"  {record['filename']}: {record['actualWidth']}x{record['actualHeight']} · {record['license']}")
    if not args.apply:
        print("No AWS call made. Pass --bucket and --apply to upload.")
        return 0

    import boto3

    client = boto3.client("s3")
    for record in records:
        path = IMAGE_DIR / str(record["filename"])
        key = f"plants/{record['filename']}"
        client.upload_file(
            str(path),
            args.bucket,
            key,
            ExtraArgs={
                "ContentType": mimetypes.guess_type(path.name)[0] or "image/jpeg",
                "CacheControl": "public, max-age=31536000, immutable",
                "Metadata": {
                    "author": str(record["author"]),
                    "license": str(record["license"]),
                    "source": str(record["source"]),
                    "width": str(record["width"]),
                    "height": str(record["height"]),
                },
            },
        )
        print(f"Uploaded s3://{args.bucket}/{key}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
