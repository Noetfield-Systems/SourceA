"""Dispatch-eligibility gate — locked schema §4, all 9 checks, fail-closed.

COGNITIVE_READY input: a packet is dispatch-eligible only when every check
passes on a fresh packet. Unknown/missing = deny (required_fields_ok False).
This is stricter than SourceA main validate_packet(), whose compression
check is token_limit>0 only (§4.7 also requires tokens_used<=token_limit)
and which does not verify provenance lists the contributing steps (§4.9).
"""
from __future__ import annotations

from typing import Any

SCHEMA = "llm-context-packet-v1"
# Steps whose populated fields must appear in provenance.producer_steps.
_CONTRIBUTORS = {
    "intent": "D4", "code": "D1", "dependencies": "D3",
    "ranking": "D9", "plan": "D10", "compression": "D14",
    "compressed_context": "D14",
}


def validate_packet_gate(packet: dict[str, Any]) -> dict[str, Any]:
    checks: dict[str, bool] = {}
    p = packet or {}
    checks["schema"] = p.get("schema") == SCHEMA
    checks["intent_goal_class"] = bool(
        (p.get("intent") or {}).get("goal_class"))
    checks["code_files"] = bool((p.get("code") or {}).get("files"))
    checks["dependencies_impact_ready"] = (
        (p.get("dependencies") or {}).get("impact_ready") is True)
    checks["ranking_evidence"] = bool(
        (p.get("ranking") or {}).get("ranked_evidence"))
    checks["plan_nodes"] = bool(
        ((p.get("plan") or {}).get("graph") or {}).get("nodes"))
    budget = (p.get("compression") or {}).get("budget") or {}
    limit, used = budget.get("token_limit"), budget.get("tokens_used")
    checks["compression_budget"] = (
        isinstance(limit, (int, float)) and isinstance(used, (int, float))
        and limit > 0 and 0 <= used <= limit)
    checks["compressed_narrative"] = bool(
        ((p.get("compressed_context") or {}).get("narrative") or "")
        .strip())
    steps = (p.get("provenance") or {}).get("producer_steps") or []
    required_steps = {step for section, step in _CONTRIBUTORS.items()
                      if p.get(section)}
    checks["provenance_steps"] = bool(steps) and required_steps <= set(steps)

    eligible = all(checks.values())
    return {
        "dispatch_eligible": eligible,
        "required_fields_ok": eligible,
        "checks": checks,
        "missing": sorted(k for k, v in checks.items() if not v),
        "producer_steps": list(steps),
    }
