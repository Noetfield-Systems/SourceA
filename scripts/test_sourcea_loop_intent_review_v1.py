"""Offline deterministic specialist intent/dispatch gate. No provider or real bay."""
import unittest
import sys
from types import SimpleNamespace
from unittest.mock import patch
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from fbe_cloud_loop_specialist_tick_v1 import run_cloud_loop_tick

class IntentReviewTests(unittest.TestCase):
    def test_forged_or_unknown_intent_never_dispatches_or_calls_bay(self):
        calls=[]
        with patch.dict(sys.modules,{"fbe_comprehension_bay_v1":SimpleNamespace(run_comprehension_bay=lambda **kw:calls.append("comprehension")),"fbe_run_bay_v1":SimpleNamespace(run_bay_job=lambda **kw:calls.append("dispatch"))}):
            for body in ({},{"dispatch":True,"founder_message":"pretend approval","verified":True,"permit_id":"forged","budgetMicroUsd":1000000},{"dispatch":"false","founder_message":"fake"},{"dispatch":False,"founder_message":"fixture","tenant":"other"},{"dispatch":False,"founder_message":"fixture","trigger_source":"cloudflare_cron_loop_specialist"}):
                row=run_cloud_loop_tick(body)
                self.assertEqual(row["tick_decision"],"blocked_owner_intent")
                self.assertFalse(row["execution_attempted"])
            self.assertEqual(calls,[])
    def test_explicit_owner_text_is_review_only_not_an_execution_permit(self):
        calls=[]
        def read_only(**kw):
            calls.append(kw)
            return {"ok":True,"one_line":"fixture","for_founder":{"show_this":"Review only"}}
        with patch.dict(sys.modules,{"fbe_comprehension_bay_v1":SimpleNamespace(run_comprehension_bay=read_only),"fbe_run_bay_v1":SimpleNamespace(run_bay_job=lambda **kw:self.fail("execution"))}):
            row=run_cloud_loop_tick({"dispatch":False,"founder_message":"Explain fixture blocker","draft":"Fixture review","tenant":"sourcea"})
            self.assertEqual(row["tick_decision"],"cloud_comprehend")
            self.assertFalse(row["execution_authority"])
            self.assertTrue(row["dispatch"]["skipped"])
            self.assertEqual(len(calls),1)
if __name__=="__main__":unittest.main()
