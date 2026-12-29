"""Regression tests for the real SourceA main runtime (not the conformance copy)."""
from __future__ import annotations

import os
import subprocess
import sys
import unittest
from pathlib import Path

SOURCE_ROOT = Path(__file__).resolve().parents[4]
PYTHON_ENV = {**os.environ, "PYTHONPATH": str(SOURCE_ROOT / "scripts")}


def run_python(code: str) -> str:
    result = subprocess.run(
        [sys.executable, "-c", code],
        cwd=str(SOURCE_ROOT),
        env=PYTHON_ENV,
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        raise AssertionError(result.stderr or result.stdout)
    return result.stdout.strip()


class TestMainD4Runtime(unittest.TestCase):
    def test_input_hash_is_sha256_and_stable_across_processes(self):
        code = (
            "from pre_llm.intent_engine.intent_engine import analyze_intent; "
            "print(analyze_intent(text='build D5 retrieval')['input_hash'])"
        )
        outputs = {run_python(code) for _ in range(4)}
        self.assertEqual(len(outputs), 1)
        self.assertEqual(len(next(iter(outputs))), 64)
        self.assertTrue(all(c in "0123456789abcdef" for c in next(iter(outputs))))

    def test_classifier_does_not_match_substrings_or_identifier_prefixes(self):
        code = (
            "from pre_llm.intent_engine.classifier import classify_goal; "
            "import json; "
            "print(json.dumps([classify_goal('explain the prefix tree'), "
            "classify_goal('describe the D40 register')]))"
        )
        import json
        rows = json.loads(run_python(code))
        self.assertNotEqual(rows[0]["goal_class"], "fix")
        self.assertNotIn("fix", rows[0]["scores"])
        self.assertNotEqual(rows[1]["goal_class"], "build")
        self.assertNotIn("build", rows[1]["scores"])


class TestMainPacketGate(unittest.TestCase):
    def _valid_packet_code(self, mutation: str = "") -> str:
        template = """
from pre_llm.context_packet.schema import SCHEMA, validate_packet
packet = {
    "schema": SCHEMA,
    "task_id": "main-runtime-regression",
    "intent": {"goal_class": "build", "producer": "D4"},
    "code": {"files": ["src/example.py"], "symbols": ["example"], "producer": "D1,D2"},
    "dependencies": {"impact_ready": True, "producer": "D3"},
    "ranking": {"ranked_evidence": [{"id": "e1"}], "producer": "D9"},
    "plan": {"graph": {"nodes": [{"id": "n1"}]}, "producer": "D10"},
    "compression": {"budget": {"token_limit": 1000, "tokens_used": 120}, "producer": "D14"},
    "compressed_context": {"narrative": "Build example module.", "producer": "D14"},
    "constraints": {"policy_refs": ["law.md"], "safety": [{"id": "no-dispatch"}], "producer": "governance"},
    "provenance": {
        "producer": "D15",
        "producer_steps": ["D1", "D2", "D3", "D4", "D9", "D10", "D14", "D15", "governance"]
    }
}
__MUTATION__
result = validate_packet(packet, strict_gate=True)
import json
print(json.dumps(result, sort_keys=True))
"""
        return template.replace("__MUTATION__", mutation)

    def test_main_packet_gate_passes_only_with_bound_producer_receipts(self):
        import json
        result = json.loads(run_python(self._valid_packet_code()))
        self.assertTrue(result["gate_eligible"], result)
        self.assertTrue(result["checks"]["provenance_steps"], result)

    def test_main_packet_gate_rejects_over_budget_and_boolean_tokens(self):
        import json
        over = json.loads(run_python(self._valid_packet_code(
            'packet["compression"]["budget"]["tokens_used"] = 1001'
        )))
        self.assertFalse(over["gate_eligible"])
        self.assertFalse(over["checks"]["compression_budget"])
        boolean = json.loads(run_python(self._valid_packet_code(
            'packet["compression"]["budget"]["tokens_used"] = True'
        )))
        self.assertFalse(boolean["gate_eligible"])
        self.assertFalse(boolean["checks"]["compression_budget"])

    def test_main_packet_gate_rejects_missing_producer_and_unbound_claim(self):
        import json
        missing = json.loads(run_python(self._valid_packet_code(
            'packet["provenance"]["producer_steps"].remove("D10")'
        )))
        self.assertFalse(missing["gate_eligible"])
        self.assertFalse(missing["checks"]["provenance_steps"])
        unbound = json.loads(run_python(self._valid_packet_code(
            'packet["provenance"]["producer_steps"].append("D16")'
        )))
        self.assertFalse(unbound["gate_eligible"])
        self.assertFalse(unbound["checks"]["provenance_steps"])

    def test_main_packet_gate_rejects_populated_section_without_producer(self):
        import json
        result = json.loads(run_python(self._valid_packet_code(
            'del packet["ranking"]["producer"]'
        )))
        self.assertFalse(result["gate_eligible"])
        self.assertFalse(result["checks"]["provenance_steps"])
        self.assertTrue(any("producer_missing:ranking" in x for x in result["provenance_errors"]))

    def test_empty_template_does_not_claim_all_shipped_producers(self):
        code = (
            "from pre_llm.context_packet.schema import empty_packet_template, "
            "hydrate_from_disk_substrate; "
            "p = hydrate_from_disk_substrate(empty_packet_template()); "
            "print(','.join(p.get('provenance', {}).get('producer_steps', [])))"
        )
        self.assertEqual(run_python(code), "")


if __name__ == "__main__":
    unittest.main()
