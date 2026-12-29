"""D4 ambiguity tree + missing-context detection (deterministic)."""
from __future__ import annotations

import re
from typing import Any

_SCOPE_GOALS = frozenset({"fix", "refactor", "debug", "validate", "build"})
_PATH_HINT = re.compile(r"[\w./-]+\.(py|sh|md|json|tsx?|jsx?)\b")
_MODULE_HINT = re.compile(r"\b(?:pre_llm|scripts|runtime)\.[\w.]+\b")
_STEP_HINT = re.compile(r"\bD[0-9]{1,2}\b", re.I)


def _has_anchor(raw: str) -> bool:
    return bool(_PATH_HINT.search(raw) or _MODULE_HINT.search(raw)
                or _STEP_HINT.search(raw))


def detect_ambiguity(*, text: str,
                     classification: dict[str, Any]) -> dict[str, Any]:
    raw = (text or "").strip()
    norm = raw.lower()
    words = [w for w in re.split(r"\W+", norm) if w]
    flags: list[dict[str, Any]] = []

    if len(raw) < 8 or len(words) < 2:
        flags.append({"code": "too_short", "severity": "high",
                      "detail": "Input too short to classify reliably"})
    if re.search(r"\b(it|this|that|them)\b", norm) and not _has_anchor(raw):
        flags.append({"code": "vague_target", "severity": "medium",
                      "detail": "Pronoun target without file/module anchor"})
    scores = classification.get("scores") or {}
    active = sorted(((k, v) for k, v in scores.items()
                     if k != "other" and v > 0), key=lambda kv: -kv[1])
    if len(active) >= 2 and active[1][1] >= active[0][1] * 0.75:
        flags.append({"code": "multi_goal", "severity": "medium",
                      "detail": f"Competing goals: {active[0][0]} vs "
                                f"{active[1][0]}",
                      "candidates": [active[0][0], active[1][0]]})
    goal = classification.get("goal_class") or "other"
    if goal in _SCOPE_GOALS and not _has_anchor(raw):
        flags.append({"code": "missing_scope", "severity": "medium",
                      "detail": "No file/module/step scope detected"})
    if " and also " in norm or " then " in norm:
        if classification.get("runner_up"):
            flags.append({"code": "unclear_priority", "severity": "low",
                          "detail": "Multi-clause request — primary goal "
                                    "may be ambiguous"})
    rank = {"high": 3, "medium": 2, "low": 1}
    flags.sort(key=lambda f: (-rank.get(f["severity"], 0), f["code"]))
    return {
        "ambiguity_flags": flags,
        "ambiguity_score": round(min(1.0, len(flags) * 0.22), 3),
        "needs_clarification": any(f["severity"] == "high" for f in flags)
        or sum(1 for f in flags if f["severity"] == "medium") >= 2,
    }


# Decomposition templates per goal class (ambiguity tree leaves = steps).
_TREES: dict[str, tuple[tuple[str, str], ...]] = {
    "fix": (("reproduce", "Reproduce the failure"),
            ("assess_impact", "Assess impact / blast radius"),
            ("patch", "Apply minimal patch"),
            ("verify", "Verify fix + regression test")),
    "build": (("spec", "Confirm spec / acceptance"),
              ("implement", "Implement module"),
              ("test", "Unit + smoke tests"),
              ("verify", "Verify against gate")),
    "debug": (("reproduce", "Reproduce"),
              ("trace", "Trace root cause"),
              ("assess_impact", "Assess impact"),
              ("verify", "Confirm diagnosis")),
    "validate": (("run_gate", "Run validator"),
                 ("collect_evidence", "Collect evidence"),
                 ("report", "Report pass/fail with receipts")),
    "audit": (("inventory", "Inventory scope"),
              ("compare", "Compare claim vs evidence"),
              ("report", "Report corrections")),
    "ship": (("verify", "Verify checks green"),
             ("merge", "Merge"),
             ("live_check", "Live verification")),
    "refactor": (("assess_impact", "Assess impact"),
                 ("restructure", "Restructure"),
                 ("verify", "Behavior-preserved verification")),
    "explain": (("gather", "Gather sources"),
                ("answer", "Answer with citations")),
    "explore": (("search", "Search"),
                ("report", "Report locations")),
    "other": (("clarify", "Clarify goal"),),
}


def build_decomposition_tree(*, goal_class: str,
                             text: str) -> list[dict[str, Any]]:
    steps = _TREES.get(goal_class, _TREES["other"])
    return [{"id": sid, "title": title, "goal_class": goal_class,
             "depends_on": [steps[i - 1][0]] if i else []}
            for i, (sid, title) in enumerate(steps)]


def missing_context_hints(*, goal_class: str,
                          ambiguity: dict[str, Any],
                          text: str) -> list[str]:
    hints = []
    codes = {f["code"] for f in ambiguity.get("ambiguity_flags") or []}
    if "missing_scope" in codes:
        hints.append("scope: file/module/step anchor")
    if "vague_target" in codes:
        hints.append("target: what 'it/this' refers to")
    if "multi_goal" in codes:
        hints.append("priority: which goal first")
    if goal_class == "other":
        hints.append("goal: unclassified — needs clarification")
    return hints
