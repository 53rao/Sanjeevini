"""Bedrock usage-to-USD estimates shared by the pipeline, CDK config and eval."""

from __future__ import annotations

import os
from typing import Any

# Claude Haiku 4.5 on-demand pricing (per 1K tokens), verified from the AWS
# Bedrock pricing page / model listing on 2026-12-19. Kept in CDK context too.
DEFAULT_INPUT_PRICE_PER_1K_USD = 0.0011
DEFAULT_OUTPUT_PRICE_PER_1K_USD = 0.0055


def _price(env_name: str, default: float) -> float:
    raw = os.getenv(env_name)
    if raw is None or raw == "":
        return default
    try:
        value = float(raw)
    except ValueError:
        return default
    return value if value >= 0 else default


def pricing_from_env() -> tuple[float, float]:
    return (
        _price("BEDROCK_INPUT_PRICE_PER_1K_USD", DEFAULT_INPUT_PRICE_PER_1K_USD),
        _price("BEDROCK_OUTPUT_PRICE_PER_1K_USD", DEFAULT_OUTPUT_PRICE_PER_1K_USD),
    )


def _token_value(usage: dict[str, Any], *keys: str) -> int:
    for key in keys:
        if key in usage and usage[key] is not None:
            try:
                return max(0, int(usage[key]))
            except (TypeError, ValueError):
                return 0
    return 0


def estimate_bedrock_cost_usd(
    usage: dict[str, Any] | None,
    input_price_per_1k_usd: float | None = None,
    output_price_per_1k_usd: float | None = None,
) -> float:
    """Estimate one Bedrock call or a combined usage map in USD."""
    if not isinstance(usage, dict):
        return 0.0
    if input_price_per_1k_usd is None or output_price_per_1k_usd is None:
        env_input, env_output = pricing_from_env()
        input_price_per_1k_usd = env_input if input_price_per_1k_usd is None else input_price_per_1k_usd
        output_price_per_1k_usd = env_output if output_price_per_1k_usd is None else output_price_per_1k_usd
    input_tokens = _token_value(usage, "inputTokens", "input_tokens", "InputTokens")
    output_tokens = _token_value(usage, "outputTokens", "output_tokens", "OutputTokens")
    cost = (input_tokens / 1000.0) * input_price_per_1k_usd + (output_tokens / 1000.0) * output_price_per_1k_usd
    return round(cost, 8)


def usage_from_runs(runs: list[dict[str, Any]], closeup: dict[str, Any] | None = None) -> tuple[dict[str, int], float]:
    """Sum token counts and estimated USD across identification runs."""
    input_price, output_price = pricing_from_env()
    input_tokens = 0
    output_tokens = 0
    total_usd = 0.0
    entries = [run for run in runs if isinstance(run, dict)]
    if isinstance(closeup, dict):
        entries.append(closeup)
    for entry in entries:
        usage = entry.get("usage") if isinstance(entry.get("usage"), dict) else {}
        input_tokens += _token_value(usage, "inputTokens", "input_tokens", "InputTokens")
        output_tokens += _token_value(usage, "outputTokens", "output_tokens", "OutputTokens")
        explicit = entry.get("estimatedCostUsd")
        if isinstance(explicit, (int, float)):
            total_usd += float(explicit)
        else:
            total_usd += estimate_bedrock_cost_usd(usage, input_price, output_price)
    return {"inputTokens": input_tokens, "outputTokens": output_tokens}, round(total_usd, 8)
