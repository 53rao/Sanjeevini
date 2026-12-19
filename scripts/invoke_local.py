#!/usr/bin/env python3
"""Invoke the configured Bedrock vision model locally for one photo."""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import boto3

SYSTEM_PROMPT = (
    "You are a careful field botanist identifying plants from photographs. "
    "Report visible evidence only. Never invent details or infer invasiveness from appearance alone. "
    "The species list is intentionally not provided. Return exactly one JSON object with keys "
    "scientific_name (string or null), confidence (number from 0 to 1), reasoning (short string), "
    "visible_features (array of short strings), and is_plant (boolean). If uncertain, use null and low confidence."
)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["identify"])
    parser.add_argument("image", type=Path)
    parser.add_argument("--profile", default="invasivetrace")
    parser.add_argument("--region", default="ap-south-1")
    parser.add_argument("--model-id", required=True)
    args = parser.parse_args()
    if not args.image.is_file():
        parser.error(f"image does not exist: {args.image}")
    image_format = args.image.suffix.lower().lstrip(".")
    if image_format == "jpg":
        image_format = "jpeg"
    if image_format not in {"jpeg", "png", "gif", "webp"}:
        parser.error("image must be JPEG, PNG, GIF, or WebP")

    session = boto3.Session(profile_name=args.profile, region_name=args.region)
    client = session.client("bedrock-runtime")
    started = time.perf_counter()
    response = client.converse(
        modelId=args.model_id,
        system=[{"text": SYSTEM_PROMPT}],
        messages=[{"role": "user", "content": [
            {"text": "Identify the most likely plant taxon shown. Return JSON only."},
            {"image": {"format": image_format, "source": {"bytes": args.image.read_bytes()}}},
        ]}],
        inferenceConfig={"temperature": 0.7, "maxTokens": 500},
    )
    elapsed_ms = round((time.perf_counter() - started) * 1000)
    text = "".join(block.get("text", "") for block in response.get("output", {}).get("message", {}).get("content", []))
    print(json.dumps({"modelId": args.model_id, "elapsedMs": elapsed_ms, "usage": response.get("usage", {}), "answer": text}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
