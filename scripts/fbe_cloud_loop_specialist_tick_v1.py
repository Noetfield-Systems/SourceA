#!/usr/bin/env python3
"""Cloud Auto Runtime specialist tick — comprehension + optional bay dispatch on Railway FBE.

No Mac ~/.sina reads. Body carries founder_message, draft, optional system_snapshot.
Law: data/loop-specialist-cloud-contract-v1.json · Mac = glance only.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def run_cloud_loop_tick(body: dict[str, Any]) -> dict[str, Any]:
    # Transport authentication and a boolean flag do not confer Founder
    # authority. This legacy route has no owner permit resolver. Do not
    # fabricate approval from a cron string, source snapshot, or raw JSON.
    founder_message = str(body.get("founder_message") or "")
    draft = str(body.get("draft") or body.get("text") or founder_message)
    dispatch = body.get("dispatch") is not False
    tenant = body.get("tenant") or body.get("tenant_id") or "sourcea"
    trigger = str(body.get("trigger_source") or "")
    if dispatch or tenant != "sourcea" or trigger == "cloudflare_cron_loop_specialist" or not founder_message.strip() or not draft.strip() or len(founder_message) > 4000 or len(draft) > 12000:
        return {
            "schema": "loop-specialist-cloud-tick-receipt-v1",
            "ok": False, "execution_plane": "headless_cloud",
            "execution_authority": False, "execution_attempted": False,
            "tick_decision": "blocked_owner_intent",
            "block_reasons": ["owner_intent_and_governor_permit_uncommissioned"],
            "next_founder_action": "Resolve authenticated owner intent and canonical WorkPacket permit. Do not change goals.",
            "dispatch": {"skipped": True},
        }
    snap = body.get("system_snapshot") if isinstance(body.get("system_snapshot"), dict) else {}

    from fbe_comprehension_bay_v1 import run_comprehension_bay  # noqa: WPS433

    comp = run_comprehension_bay(
        draft=draft,
        founder_message=founder_message,
        system_snapshot=snap or None,
    )

    dispatch_result: dict[str, Any] = {"skipped": True}
    tick_decision = "observe_only"
    block_reasons: list[str] = []

    if not comp.get("ok"):
        tick_decision = "compose_blocked"
        block_reasons.append("comprehension_blocked")
    else:
        tick_decision = "cloud_comprehend"

    one = str(comp.get("one_line") or "")[:96]
    line = f"loop-specialist · cloud · {tick_decision} · {one}".strip(" ·")

    ff = comp.get("for_founder") or {}
    next_action = (
        str(ff.get("show_this") or "")[:200]
        if ff.get("show_this")
        else "Hub glance only · cloud loop tick · no RUN INBOX · no Mac Terminal"
    )

    return {
        "schema": "loop-specialist-cloud-tick-receipt-v1",
        "ok": tick_decision in ("observe_only", "cloud_comprehend"),
        "at": _now(),
        "execution_plane": "headless_cloud",
        "execution_authority": False,
        "mac_role": "control_plane_only",
        "tick_decision": tick_decision,
        "loop_specialist_line": line,
        "loop_auto_dispatch_enabled": bool(body.get("loop_auto_dispatch_enabled", True)),
        "dispatch_requested": dispatch,
        "block_reasons": block_reasons,
        "comprehension": comp,
        "dispatch": dispatch_result,
        "next_founder_action": next_action,
        "for_founder": ff,
    }
