import hashlib
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pre_llm.intent_engine import analyze_intent  # noqa: E402
from pre_llm.intent_engine.classifier import classify_goal  # noqa: E402


class TestD4Intent(unittest.TestCase):
    def test_build_goal_packet_shape(self):
        r = analyze_intent(
            text="build D4 intent engine with goal classification",
            task_id="t1")
        self.assertTrue(r["ok"])
        self.assertEqual(r["goal_class"], "build")
        self.assertTrue(r["intent_ready"])
        pkt = r["packet_intent"]  # locked schema §3: intent <- D4
        self.assertEqual(pkt["goal_class"], "build")
        self.assertEqual(pkt["producer"], "D4")
        self.assertTrue(pkt["decomposition_tree"])

    def test_fix_goal_and_tree(self):
        r = analyze_intent(
            text="fix the dependency graph validator failing on file_edges")
        self.assertEqual(r["goal_class"], "fix")
        self.assertIn("assess_impact",
                      [s["id"] for s in r["decomposition_tree"]])

    def test_vague_needs_clarification_not_ready(self):
        r = analyze_intent(text="it")
        self.assertEqual(r["goal_class"], "other")
        self.assertTrue(r["needs_clarification"])
        self.assertFalse(r["intent_ready"])

    def test_empty_fails_closed(self):
        r = analyze_intent(text="   ")
        self.assertFalse(r["ok"])
        self.assertIsNone(r["packet_intent"]["goal_class"])
        self.assertFalse(r["intent_ready"])

    def test_deterministic_and_stable_hash(self):
        text = "validate the packet gate in gate.py"
        a, b = analyze_intent(text=text), analyze_intent(text=text)
        for key in ("goal_class", "confidence", "scores",
                    "ambiguity_flags", "decomposition_tree", "input_hash"):
            self.assertEqual(a[key], b[key], key)
        self.assertEqual(a["input_hash"],
                         hashlib.sha256(text.encode()).hexdigest())

    def test_hash_stable_across_processes(self):
        # Regression: SourceA main uses hash() (randomized per process).
        code = ("import sys; sys.path.insert(0, %r);"
                "from pre_llm.intent_engine import analyze_intent;"
                "print(analyze_intent(text='build D5 retrieval')"
                "['input_hash'])"
                % str(Path(__file__).resolve().parents[1]))
        outs = {subprocess.run([sys.executable, "-c", code],
                               capture_output=True, text=True,
                               check=True).stdout.strip()
                for _ in range(3)}
        self.assertEqual(len(outs), 1)

    def test_word_boundary_no_false_fix(self):
        self.assertNotEqual(classify_goal("explain the prefix tree")
                            ["goal_class"], "fix")

    def test_persian_signals(self):
        self.assertEqual(classify_goal("این باگ را درست کن در gate.py")
                         ["goal_class"], "fix")
        self.assertEqual(classify_goal("D4 را بساز")["goal_class"],
                         "build")

    def test_no_llm_or_network_imports(self):
        root = Path(__file__).resolve().parents[1] / "pre_llm"
        for py in root.rglob("*.py"):
            src = py.read_text().lower()
            for forbidden in ("openai", "openrouter", "anthropic",
                              "requests", "urllib", "socket",
                              "api_key", "secrets.env"):
                self.assertNotIn(forbidden, src, f"{py}: {forbidden}")


if __name__ == "__main__":
    unittest.main()
