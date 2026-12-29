"""D4 orchestrator: text -> packet.intent (locked schema §3).

Deterministic, no LLM, no credentials, no network, no disk writes.
Fix vs SourceA main: input_hash is SHA-256, not Python hash()
(process-randomized for strings).
"""
from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from typing import Any

from pre_llm.intent_engine.ambiguity import (
    build_decomposition_tree, detect_ambiguity, missing_context_hints)
from pre_llm.intent_engine.classifier import classify_goal

SCHEMA = "intent-engine-v1"
PRODUCER = "D4"


def analyze_intent(*, text: str, repo_root: str | None = None,
                   task_id: str = "") -> dict[str, Any]:
    input_text = (text or "").strip()
    if not input_text:
        # Fail closed: no goal_class -> packet gate (§4.2) blocks dispatch.
        return {"ok": False, "error": "text required", "schema": SCHEMA,
                "packet_intent": {"goal_class": None, "producer": PRODUCER},
                "intent_ready": False}
    classification = classify_goal(input_text)
    ambiguity = detect_ambiguity(text=input_text,
                                 classification=classification)
    goal_class = classification["goal_class"]
    tree = build_decomposition_tree(goal_class=goal_class, text=input_text)
    missing = missing_context_hints(goal_class=goal_class,
                                    ambiguity=ambiguity, text=input_text)
    confidence = float(classification["confidence"])
    intent_ready = (bool(goal_class) and goal_class != "other"
                    and confidence >= 0.4
                    and not ambiguity["needs_clarification"])
    packet_intent = {
        "goal_class": goal_class,
        "confidence": confidence,
        "ambiguity_flags": ambiguity["ambiguity_flags"],
        "decomposition_tree": tree,
        "missing_context": missing,
        "needs_clarification": ambiguity["needs_clarification"],
        "producer": PRODUCER,
    }
    return {
        "ok": True,
        "schema": SCHEMA,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "task_id": task_id or "intent:default",
        "repo_root": repo_root or "",
        "input_text": input_text,
        "input_hash": hashlib.sha256(
            input_text.encode("utf-8")).hexdigest(),
        "goal_class": goal_class,
        "confidence": confidence,
        "scores": classification["scores"],
        "runner_up": classification["runner_up"],
        "ambiguity_flags": ambiguity["ambiguity_flags"],
        "ambiguity_score": ambiguity["ambiguity_score"],
        "needs_clarification": ambiguity["needs_clarification"],
        "decomposition_tree": tree,
        "missing_context": missing,
        "packet_intent": packet_intent,
        "intent_ready": intent_ready,
    }
