"""Bedrock Converse vision identification with a constrained JSON response."""

from __future__ import annotations

import os
import time
from typing import Any

import boto3

MODEL_ID = os.getenv("BEDROCK_MODEL_ID", "")
MAX_TOKENS = 500
SYSTEM_PROMPT = (
    "You are a careful field botanist identifying plants from photographs. "
    "Report visible evidence only. Never invent details or infer invasiveness from appearance alone. "
    "The species list is intentionally not provided. Return exactly one JSON object with keys "
    "scientific_name (string or null), confidence (number from 0 to 1), reasoning (short string), "
    "visible_features (array of short strings), and is_plant (boolean). If uncertain, use null and low confidence."
)


def _image_format(key: str) -> str:
    suffix = key.rsplit(".", 1)[-1].lower()
    return suffix if suffix in {"jpeg", "png", "gif", "webp"} else "jpeg"


def _converse(image_bytes: bytes, image_format: str) -> tuple[str, dict[str, Any]]:
    response = boto3.client("bedrock-runtime").converse(
        modelId=MODEL_ID,
        system=[{"text": SYSTEM_PROMPT}],
        messages=[{
            "role": "user",
            "content": [
                {"text": "Identify the most likely plant taxon shown. Return JSON only."},
                {"image": {"format": image_format, "source": {"bytes": image_bytes}}},
            ],
        }],
        inferenceConfig={"temperature": 0.7, "maxTokens": MAX_TOKENS},
    )
    blocks = response.get("output", {}).get("message", {}).get("content", [])
    return "".join(str(block.get("text", "")) for block in blocks if "text" in block), response.get("usage", {})


def _strands(image_bytes: bytes, image_format: str) -> tuple[str, dict[str, Any]]:
    from strands import Agent
    from strands.models import BedrockModel

    model = BedrockModel(
        model_id=MODEL_ID,
        region_name=os.getenv("AWS_REGION", "ap-south-1"),
        temperature=0.7,
        max_tokens=MAX_TOKENS,
        streaming=False,
    )
    response = Agent(model=model, system_prompt=SYSTEM_PROMPT)([
        {"text": "Identify the most likely plant taxon shown. Return JSON only."},
        {"image": {"format": image_format, "source": {"bytes": image_bytes}}},
    ])
    message = getattr(response, "message", {})
    blocks = message.get("content", []) if isinstance(message, dict) else []
    text = "".join(str(block.get("text", "")) for block in blocks if "text" in block)
    if not text:
        text = str(response)
    metrics = getattr(response, "metrics", None)
    usage = getattr(metrics, "accumulated_usage", {}) if metrics else {}
    return text, usage if isinstance(usage, dict) else {}


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    if not MODEL_ID:
        raise RuntimeError("BEDROCK_MODEL_ID must be set in PipelineStack context")
    bucket = str(event["bucket"])
    key = str(event["imageKey"])
    image_bytes = boto3.client("s3").get_object(Bucket=bucket, Key=key)["Body"].read()
    started = time.perf_counter()
    image_format = _image_format(key)
    try:
        response_text, usage = _strands(image_bytes, image_format)
        sdk = "strands"
    except ImportError:
        # Packaging the optional agent SDK into a small Python runtime failed; keep
        # the same prompt and Bedrock Converse request without the framework.
        response_text, usage = _converse(image_bytes, image_format)
        sdk = "bedrock-converse"
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    from common.costs import estimate_bedrock_cost_usd  # local import keeps pure parsing testable without boto clients
    from common.records import parse_bedrock_json

    parsed = parse_bedrock_json(response_text)
    scientific_name = parsed.get("scientific_name") or parsed.get("scientificName")
    confidence = max(0.0, min(1.0, float(parsed.get("confidence", 0))))
    usage = usage if isinstance(usage, dict) else {}
    return {
        "runIndex": int(event.get("runIndex", 0)),
        "scientificName": str(scientific_name).strip() if scientific_name else None,
        "confidence": confidence,
        "reasoning": str(parsed.get("reasoning", ""))[:1200],
        "visibleFeatures": [str(item)[:240] for item in parsed.get("visible_features", parsed.get("visibleFeatures", [])) if item][:12],
        "isPlant": bool(parsed.get("is_plant", parsed.get("isPlant", False))),
        "usage": usage,
        "estimatedCostUsd": estimate_bedrock_cost_usd(usage),
        "latencyMs": elapsed_ms,
        "modelId": MODEL_ID,
        "sdk": sdk,
    }
