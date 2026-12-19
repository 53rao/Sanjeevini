"""Keep the final auto-pin decision in one small, explicit rule step."""

from typing import Any


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    gate_passed = bool(event.get("gate", {}).get("gatePassed"))
    verification = event.get("checks", {}).get("verification", {})
    if not gate_passed:
        decision = "retake"
        reason = "photo_gate_failed"
    elif verification.get("passed"):
        decision = "auto"
        reason = "all_checks_passed"
    else:
        decision = "pending"
        reason = "human_review_required"
    return {"decision": decision, "reason": reason, "status": "auto" if decision == "auto" else "pending"}
