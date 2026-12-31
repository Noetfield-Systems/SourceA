#!/usr/bin/env python3
"""Regression tests: Forge Swarm reviewer/critic paths fail closed."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path
from types import ModuleType
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import forge_agent_kernel_v3_swarm as kernel
from forge_agent_kernel_v3_swarm import ForgeState
from forge_swarm_blackboard_v1 import aggregate_critic_verdicts


def fake_model_dispatch() -> ModuleType:
    module = ModuleType("model_dispatch")
    module.pick_roi_model = lambda _tier: "unit-test-model"
    return module


class ForgeSwarmFailClosedTests(unittest.TestCase):
    def test_empty_critic_set_does_not_approve(self):
        result = aggregate_critic_verdicts([])
        self.assertFalse(result["approved"])
        self.assertEqual(result["score"], 0.0)
        self.assertEqual(result["required_votes"], 0)
        self.assertIn("no_critic_verdicts", result["issues"])

    def test_even_count_tie_is_not_a_majority(self):
        result = aggregate_critic_verdicts([
            {"approved": True, "score": 1.0},
            {"approved": False, "score": 0.0},
        ])
        self.assertFalse(result["approved"])
        self.assertEqual(result["approved_votes"], 1)
        self.assertEqual(result["required_votes"], 2)

    def test_strict_majority_can_approve(self):
        result = aggregate_critic_verdicts([
            {"approved": True, "score": 0.9},
            {"approved": True, "score": 0.8},
            {"approved": False, "score": 0.1},
        ])
        self.assertTrue(result["approved"])
        self.assertEqual(result["approved_votes"], 2)
        self.assertEqual(result["required_votes"], 2)

    def test_fallback_verdict_never_counts_as_approval(self):
        result = aggregate_critic_verdicts([
            {"approved": True, "score": 1.0},
            {"approved": True, "score": 1.0, "fallback": True},
        ])
        self.assertFalse(result["approved"])
        self.assertEqual(result["approved_votes"], 1)
        self.assertIn("critic_fallback_not_an_approval", result["issues"])

    def test_missing_or_invalid_score_cannot_approve(self):
        for score in (None, "not-a-number", -0.1, 1.1):
            with self.subTest(score=score):
                result = aggregate_critic_verdicts([
                    {"approved": True, "score": score},
                ])
                self.assertFalse(result["approved"])
                self.assertIn("invalid_or_missing_critic_score", result["issues"])

    def test_task_review_provider_failure_is_negative(self):
        with patch.dict(sys.modules, {"model_dispatch": fake_model_dispatch()}):
            with patch.object(kernel, "_llm_json", return_value={"ok": False}):
                result = kernel._review_task(goal="goal", task="task", builder_out={})
        self.assertFalse(result["approved"])
        self.assertTrue(result["fallback"])
        self.assertIn("review_unavailable", result["issues"])

    def test_task_review_without_explicit_boolean_is_negative(self):
        with patch.dict(sys.modules, {"model_dispatch": fake_model_dispatch()}):
            with patch.object(kernel, "_llm_json", return_value={"ok": True, "parsed": {"issues": []}}):
                result = kernel._review_task(goal="goal", task="task", builder_out={})
        self.assertFalse(result["approved"])
        self.assertIn("review_verdict_missing_or_invalid", result["issues"])

    def test_critic_provider_failure_is_negative(self):
        with patch.dict(sys.modules, {"model_dispatch": fake_model_dispatch()}):
            with patch.object(kernel, "_llm_json", return_value={"ok": False}):
                result = kernel._critic_swarm(goal="goal", board={}, critic_id=1)
        self.assertFalse(result["approved"])
        self.assertEqual(result["score"], 0.0)
        self.assertTrue(result["fallback"])
        self.assertIn("critic_unavailable", result["issues"])

    def test_critic_requires_explicit_boolean_and_valid_score(self):
        cases = [
            {"ok": True, "parsed": {"score": 1.0, "issues": []}},
            {"ok": True, "parsed": {"approved": True, "score": "bad", "issues": []}},
        ]
        with patch.dict(sys.modules, {"model_dispatch": fake_model_dispatch()}):
            for response in cases:
                with self.subTest(response=response):
                    with patch.object(kernel, "_llm_json", return_value=response):
                        result = kernel._critic_swarm(goal="goal", board={}, critic_id=2)
                    self.assertFalse(result["approved"])
                    self.assertTrue(result["fallback"])

    def test_partial_builder_or_failed_harness_is_not_terminal_success(self):
        self.assertTrue(kernel._successful_terminal_run(ForgeState.DONE, {"ok": True}))
        self.assertFalse(kernel._successful_terminal_run(ForgeState.DONE, {"ok": False}))
        self.assertFalse(kernel._successful_terminal_run(ForgeState.FAILED, {"ok": True}))

    def test_packaged_app_sources_match_canonical_sources(self):
        bundle = ROOT / "brand" / "macos-apps" / "Forge Terminal.app" / "Contents" / "Resources" / "forge-terminal-bundle" / "scripts"
        self.assertEqual((SCRIPTS / "forge_agent_kernel_v3_swarm.py").read_bytes(),
                         (bundle / "forge_agent_kernel_v3_swarm.py").read_bytes())
        self.assertEqual((SCRIPTS / "forge_swarm_blackboard_v1.py").read_bytes(),
                         (bundle / "forge_swarm_blackboard_v1.py").read_bytes())


if __name__ == "__main__":
    unittest.main(verbosity=2)
