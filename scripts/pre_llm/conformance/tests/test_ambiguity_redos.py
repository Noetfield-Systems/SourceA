"""Regression tests for CodeQL alert #548 (py/polynomial-redos).

The former path-hint regex r"[\\w./-]+\\.(py|sh|md|json|tsx?|jsx?)\\b"
in pre_llm/intent_engine/ambiguity.py took quadratic time on
uncontrolled input such as "-" * n (~2.2s at n=50_000 locally, so
~35s extrapolated at n=200_000). Anchor detection is now a linear
token scan; these tests pin both the preserved anchor semantics and
a generous timing bound on pathological inputs. No network/secrets.
"""
import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pre_llm.intent_engine.ambiguity import (  # noqa: E402
    _has_anchor, detect_ambiguity)


class TestAnchorSemanticsPreserved(unittest.TestCase):
    def test_path_anchors(self):
        for text in ("fix gate.py", "scripts/pre_llm/x.tsx please",
                     "see README.md", "a/b-c_d.json", "(gate.py)",
                     "gate.py:12 broken", "edit app.jsx and lib.ts",
                     "run deploy.sh", "x.js"):
            self.assertTrue(_has_anchor(text), text)

    def test_module_and_step_anchors(self):
        for text in ("pre_llm.intent_engine", "scripts.foo.bar",
                     "runtime.engine", "build D4 next", "d10 plan"):
            self.assertTrue(_has_anchor(text), text)

    def test_non_anchors(self):
        for text in ("fix it please", "gate.pyworld", ".py",
                     "pre_llm. alone", "runtime. ", "notes.txt",
                     "gate.pyc", "xpre_llm.intent", "just words here"):
            self.assertFalse(_has_anchor(text), text)

    def test_public_ambiguity_path(self):
        anchored = detect_ambiguity(
            text="fix the bug in gate.py",
            classification={"goal_class": "fix", "scores": {"fix": 2}})
        codes = [f["code"] for f in anchored["ambiguity_flags"]]
        self.assertNotIn("missing_scope", codes)
        vague = detect_ambiguity(
            text="fix it",
            classification={"goal_class": "fix", "scores": {"fix": 2}})
        codes = [f["code"] for f in vague["ambiguity_flags"]]
        self.assertIn("missing_scope", codes)


class TestPathologicalTiming(unittest.TestCase):
    def test_linear_on_pathological_inputs(self):
        cases = [
            "-" * 200_000,                    # alert #548 trigger shape
            "-" * 100_000 + "!",
            "." * 200_000,
            "pre_llm." + "." * 100_000,
            "a-" * 100_000,
            "-" * 100_000 + " gate.py",       # anchor after the run
        ]
        for text in cases:
            start = time.perf_counter()
            _has_anchor(text)
            elapsed = time.perf_counter() - start
            # Old regex: ~35s extrapolated for the 200k case. The
            # linear scan is milliseconds; 2s is a loose CI bound.
            self.assertLess(elapsed, 2.0,
                            f"{len(text)} chars took {elapsed:.3f}s")

    def test_anchor_still_found_after_pathological_prefix(self):
        self.assertTrue(_has_anchor("-" * 100_000 + " gate.py"))
        self.assertFalse(_has_anchor("-" * 100_000))


if __name__ == "__main__":
    unittest.main()
