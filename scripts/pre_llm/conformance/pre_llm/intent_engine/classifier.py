"""D4 rule-based goal classification — deterministic, no LLM (D4 law).

Goal classes match existing SourceA main
(scripts/pre_llm/intent_engine/classifier.py) so packet.intent.goal_class
values stay compatible. Adds Persian signals (founder works in Persian)
and word-boundary matching so e.g. "prefix" does not score as "fix".
"""
from __future__ import annotations

import re
from typing import Any

GOAL_CLASSES = (
    "fix", "build", "refactor", "debug", "audit",
    "explain", "validate", "ship", "explore", "other",
)

# (goal_class, weight, patterns) — patterns matched on word boundaries
# for ASCII, substring for Persian (no \b semantics needed there).
_SIGNALS: list[tuple[str, float, tuple[str, ...]]] = [
    ("fix", 1.0, ("fix", "bug", "broken", "error", "failing", "crash",
                  "repair", "resolve", "درست کن", "خراب", "خطا")),
    ("build", 1.0, ("build", "implement", "create", "add", "write",
                    "develop", "scaffold", "بساز", "پیاده", "ایجاد")),
    ("refactor", 1.0, ("refactor", "restructure", "reorganize",
                       "simplify", "dedupe", "cleanup", "clean up")),
    ("debug", 0.95, ("debug", "trace", "investigate", "diagnose",
                     "root cause", "why does", "why is", "چرا")),
    ("audit", 0.9, ("audit", "review", "scan", "alignment", "align",
                    "maturity", "بررسی", "بازبینی")),
    ("explain", 0.85, ("explain", "what is", "how does", "describe",
                       "document", "meaning", "توضیح", "یعنی چی")),
    ("validate", 0.95, ("validate", "verify", "test", "smoke", "green",
                        "validator", "تست", "اعتبارسنجی")),
    ("ship", 0.9, ("ship", "deploy", "release", "publish", "merge",
                   "pull request", "منتشر", "مرج")),
    ("explore", 0.8, ("explore", "find", "search", "where is", "locate",
                      "show me", "list", "پیدا کن", "کجاست")),
]


def _normalize(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip().lower())


def _matches(pattern: str, norm: str) -> bool:
    if pattern.isascii():
        return re.search(r"(?<![a-z0-9_])" + re.escape(pattern) +
                         r"(?![a-z0-9_])", norm) is not None
    return pattern in norm


def score_goal_classes(text: str) -> dict[str, float]:
    norm = _normalize(text)
    scores: dict[str, float] = {g: 0.0 for g in GOAL_CLASSES}
    for goal, weight, patterns in _SIGNALS:
        for pat in patterns:
            if _matches(pat, norm):
                scores[goal] += weight
    if scores["build"] and re.search(r"\bd[0-9]{1,2}\b", norm):
        scores["build"] += 0.5
    if scores["fix"] and scores["validate"]:
        scores["fix"] += 0.25
    if max(scores.values()) <= 0:
        scores["other"] = 1.0
    return scores


def classify_goal(text: str) -> dict[str, Any]:
    """Deterministic: same input -> same output, across processes."""
    scores = score_goal_classes(text)
    # Stable tie-break by GOAL_CLASSES order (not alphabetical).
    ranked = sorted(scores.items(),
                    key=lambda kv: (-kv[1], GOAL_CLASSES.index(kv[0])))
    best_class, best_score = ranked[0]
    second_class, second_score = ranked[1]
    total = sum(scores.values()) or 1.0
    confidence = round(min(1.0, best_score / max(total * 0.55, 0.01)), 3)
    if best_class == "other":
        confidence = 0.35
    return {
        "goal_class": best_class,
        "confidence": confidence,
        "scores": {k: round(v, 3) for k, v in scores.items() if v > 0},
        "runner_up": second_class if second_score >= best_score * 0.75
                     and second_score > 0 else None,
        "runner_up_score": round(second_score, 3),
    }
