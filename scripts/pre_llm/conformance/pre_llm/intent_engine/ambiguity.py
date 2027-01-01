"""D4 ambiguity tree + missing-context detection (deterministic)."""
from __future__ import annotations

import re
from typing import Any

_SCOPE_GOALS = frozenset({"fix", "refactor", "debug", "validate", "build"})
# CodeQL py/polynomial-redos (alert #548): the former path-hint regex
# r"[\w./-]+\.(py|sh|md|json|tsx?|jsx?)\b" backtracks quadratically on
# uncontrolled input such as "-" * n (the stem class also matches the
# "." before the extension, so every start position rescans the run).
# Anchor detection is therefore a linear token scan with no unbounded
# regex over user text; only the bounded step hint remains a regex.
_PATH_EXTS = (".py", ".sh", ".md", ".json", ".tsx", ".ts", ".jsx", ".js")
_MODULE_PREFIXES = ("pre_llm.", "scripts.", "runtime.")
_STEP_HINT = re.compile(r"\bD[0-9]{1,2}\b", re.I)


def _is_word_char(ch: str) -> bool:
    return ch == "_" or ch.isalnum()


def _has_path_hint(raw: str) -> bool:
    """True if a whitespace token contains <stem>.<known extension>.

    Linear in len(raw): str.find scans in C, and the stem walk-back
    only runs at an extension hit with a word boundary after it.
    """
    for token in raw.split():
        for ext in _PATH_EXTS:
            start = 0
            while True:
                i = token.find(ext, start)
                if i < 0:
                    break
                after = i + len(ext)
                if after < len(token) and _is_word_char(token[after]):
                    start = i + 1
                    continue
                j = i
                while j > 0 and (_is_word_char(token[j - 1])
                                 or token[j - 1] in "./-"):
                    j -= 1
                if j < i:
                    return True
                start = i + 1
    return False


def _has_module_hint(raw: str) -> bool:
    """True for pre_llm./scripts./runtime. followed by a module name.

    Same linear-scan rationale as _has_path_hint (the former
    r"\\b(?:pre_llm|scripts|runtime)\\.[\\w.]+\\b" could rescan a long
    dotted run from every prefix occurrence).
    """
    for prefix in _MODULE_PREFIXES:
        start = 0
        while True:
            i = raw.find(prefix, start)
            if i < 0:
                break
            if i > 0 and _is_word_char(raw[i - 1]):
                start = i + 1
                continue
            j = i + len(prefix)
            while j < len(raw) and (_is_word_char(raw[j])
                                    or raw[j] == "."):
                if _is_word_char(raw[j]):
                    return True
                j += 1
            start = i + 1
    return False


def _has_anchor(raw: str) -> bool:
    return bool(_has_path_hint(raw) or _has_module_hint(raw)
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
