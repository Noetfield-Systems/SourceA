import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pre_llm.context_packet import validate_packet_gate  # noqa: E402
from pre_llm.memory_git_bridge import read_git_history  # noqa: E402
from pre_llm.memory_git_bridge.bridge import (  # noqa: E402
    _run_git, read_memory_slots)
from pre_llm.vector_retrieval import LocalRetrievalIndex  # noqa: E402
from pre_llm.vector_retrieval.retrieval import embed_text  # noqa: E402


class TestD5LocalRetrieval(unittest.TestCase):
    def _index(self):
        idx = LocalRetrievalIndex()
        idx.add_chunk(chunk_id="c1", path="a/intent.py",
                      text="intent engine goal classification ambiguity")
        idx.add_chunk(chunk_id="c2", path="b/graph.py",
                      text="dependency graph impact edges module")
        idx.add_chunk(chunk_id="c3", path="c/packet.py",
                      text="llm context packet compression budget")
        return idx

    def test_retrieval_ranking_and_shape(self):
        r = self._index().query("goal classification intent", top_k=2)
        self.assertTrue(r["ok"])
        self.assertFalse(r["semantic"])  # honest: hash != semantic
        self.assertEqual(r["provider"], "hash_local")
        self.assertEqual(r["chunks"][0]["chunk_id"], "c1")
        self.assertEqual(r["chunks"][0]["producer"], "D5")
        self.assertLessEqual(len(r["chunks"][0]["excerpt"]), 400)

    def test_deterministic_embedding(self):
        self.assertEqual(embed_text("packet gate"), embed_text("packet gate"))
        self.assertEqual(len(embed_text("x")), 64)

    def test_empty_query_fails_closed(self):
        self.assertFalse(self._index().query("  ")["ok"])


class TestD6ReadOnly(unittest.TestCase):
    def test_git_history_and_write_refusal(self):
        with tempfile.TemporaryDirectory() as td:
            subprocess.run(["git", "-C", td, "init", "-q"], check=True)
            subprocess.run(["git", "-C", td, "-c", "user.email=t@t",
                            "-c", "user.name=t", "commit", "-q",
                            "--allow-empty", "-m", "init"], check=True)
            r = read_git_history(td)
            self.assertTrue(r["ok"] and r["read_only"])
            self.assertEqual(r["slots"][0]["kind"], "git_commit")
            self.assertEqual(r["slots"][0]["producer"], "D6")
            for bad in (("commit", "-m", "x"), ("push",), ("reset",),
                        ("diff",)):  # diff without --stat also refused
                code, _ = _run_git(Path(td), *bad)
                self.assertEqual(code, 2, bad)

    def test_non_repo_fails_closed(self):
        with tempfile.TemporaryDirectory() as td:
            self.assertFalse(read_git_history(td)["ok"])

    def test_memory_slots_confined_and_bounded(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "note.md").write_text("x" * 5000)
            r = read_memory_slots(root)
            self.assertTrue(r["ok"])
            self.assertLessEqual(len(r["slots"][0]["excerpt"]), 1200)
            self.assertFalse(read_memory_slots(root / "nope")["ok"])


def _full_packet(**over):
    p = {
        "schema": "llm-context-packet-v1",
        "intent": {"goal_class": "build", "producer": "D4"},
        "code": {"files": ["a.py"], "producer": "D1,D2"},
        "dependencies": {"impact_ready": True, "producer": "D3"},
        "ranking": {"ranked_evidence": [{"chunk_id": "c1"}],
                    "producer": "D9"},
        "plan": {"graph": {"nodes": [{"id": "n1"}], "edges": []},
                 "producer": "D10"},
        "compression": {"budget": {"token_limit": 8000,
                                   "tokens_used": 1200},
                        "producer": "D14"},
        "compressed_context": {"narrative": "Build D4.",
                               "producer": "D14"},
        "provenance": {"producer_steps":
                       ["D1", "D3", "D4", "D9", "D10", "D14", "D15"]},
    }
    p.update(over)
    return p


class TestPacketGateLockedS4(unittest.TestCase):
    def test_full_packet_dispatch_eligible(self):
        r = validate_packet_gate(_full_packet())
        self.assertTrue(r["dispatch_eligible"], r)
        self.assertTrue(r["required_fields_ok"])

    def test_over_budget_denied(self):
        # Locked §4.7 — main validate_packet() misses this.
        p = _full_packet(compression={
            "budget": {"token_limit": 100, "tokens_used": 101}})
        r = validate_packet_gate(p)
        self.assertFalse(r["dispatch_eligible"])
        self.assertIn("compression_budget", r["missing"])

    def test_each_missing_input_denies(self):
        cases = {
            "intent_goal_class": {"intent": {"goal_class": None}},
            "code_files": {"code": {"files": []}},
            "dependencies_impact_ready": {
                "dependencies": {"impact_ready": False}},
            "ranking_evidence": {"ranking": {"ranked_evidence": []}},
            "plan_nodes": {"plan": {"graph": {"nodes": []}}},
            "compressed_narrative": {
                "compressed_context": {"narrative": " "}},
            "provenance_steps": {"provenance": {"producer_steps": ["D4"]}},
            "schema": {"schema": "other"},
        }
        for check, over in cases.items():
            r = validate_packet_gate(_full_packet(**over))
            self.assertFalse(r["dispatch_eligible"], check)
            self.assertIn(check, r["missing"], check)

    def test_empty_packet_denied(self):
        r = validate_packet_gate({})
        self.assertFalse(r["required_fields_ok"])
        self.assertEqual(len(r["missing"]), 9)


if __name__ == "__main__":
    unittest.main()
