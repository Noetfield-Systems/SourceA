"""Regression: original intent, policy injection and local failure continuity."""
import unittest
from unittest.mock import patch
from prompt_forge_pipeline_v1 import PromptForge, STANDING_CONSTRAINTS, IF_BLOCKED, _enforce_constraints

class ContinuityTests(unittest.TestCase):
    def test_single_line_preserves_complete_intent(self):
        goal="Find 100 evidence-backed buyers and continue if one research route fails"
        r=PromptForge(api_key="unused").run(goal,use_llm=False)
        self.assertIn(goal,r.prompt)
        self.assertIn("WHAT I WANT: "+goal,r.prompt)
        self.assertFalse(r.used_llm)
        self.assertIn(IF_BLOCKED,r.prompt)
    def test_constraints_header_does_not_erase_rules(self):
        p=_enforce_constraints("GOAL: test\nCONSTRAINTS:\n- verify")
        for rule in STANDING_CONSTRAINTS:self.assertIn(rule,p)
        self.assertIn(IF_BLOCKED,p)
    def test_model_global_stop_falls_back(self):
        with patch("prompt_forge_pipeline_v1.openrouter_call",return_value="IF BLOCKED: STOP all work"):
            r=PromptForge(api_key="unused").run("repair deployment and continue outreach",use_llm=True)
        self.assertFalse(r.used_llm)
        self.assertIn("continue outreach",r.prompt)
        self.assertIn(IF_BLOCKED,r.prompt)
    def test_model_cannot_drop_original_goal(self):
        with patch("prompt_forge_pipeline_v1.openrouter_call",return_value="GOAL: incomplete\nCONSTRAINTS: test"):
            r=PromptForge(api_key="unused").run("Fix issue A and verify independent B",use_llm=True)
        self.assertTrue(r.used_llm)
        self.assertIn("Fix issue A and verify independent B",r.prompt)
        for rule in STANDING_CONSTRAINTS:self.assertIn(rule,r.prompt)
if __name__=="__main__":unittest.main()
