import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pre_llm.pipeline_adapter import assemble_packet  # noqa: E402
FILES=[{"path":p} for p in ("scripts/pre_llm/intent_engine/intent_engine.py","scripts/pre_llm/intent_engine/classifier.py","scripts/pre_llm/context_packet/schema.py","scripts/pre_llm/context_packet/gate.py","scripts/pre_llm/planning_engine/plan.py")]
EDGES=[{"from":"pre_llm.intent_engine.intent_engine","to":"pre_llm.intent_engine.classifier"},{"from":"pre_llm.context_packet.gate","to":"pre_llm.context_packet.schema"},{"from":"pre_llm.planning_engine.plan","to":"pre_llm.intent_engine.intent_engine"}]
FEDGES=[{"from":"scripts/pre_llm/intent_engine/intent_engine.py","to":"pre_llm.intent_engine.classifier"}]
CEDGES=[{"from":"scripts/pre_llm/planning_engine/plan.py","to":"analyze_intent"}]
RANKED=[{"evidence_id":"ev-1","kind":"symbol"},{"evidence_id":"ev-2","kind":"retrieval_chunk"}]
def good(**kw):
    d=dict(text="fix the login bug in auth.py and run tests",files=FILES,module_edges=EDGES,file_edges=FEDGES,call_edges=CEDGES,
           ranked_evidence=RANKED,code_files=["scripts/pre_llm/intent_engine/intent_engine.py"],
           token_limit=8000,tokens_used=1200,narrative="fix login; impact assessed")
    d.update(kw); return assemble_packet(**d)
class T(unittest.TestCase):
    def test_complete_eligible(self):
        r=good(); self.assertTrue(r["gate"]["dispatch_eligible"],r["gate"]); self.assertTrue(r["model_call_allowed"])
    def test_vague_intent_blocks_despite_substrates(self):
        r=good(text="do the thing"); self.assertFalse(r["model_call_allowed"]); self.assertIn("intent_ready",r["gate"]["missing"])
    def test_empty_graph_blocks(self):
        r=good(files=[],module_edges=[]); self.assertFalse(r["model_call_allowed"])
    def test_no_ranking_blocks_plan_and_gate(self):
        r=good(ranked_evidence=[]); self.assertFalse(r["model_call_allowed"])
    def test_over_budget_blocks(self):
        r=good(tokens_used=9000); self.assertFalse(r["model_call_allowed"]); self.assertIn("compression_budget",r["gate"]["missing"])
    def test_deterministic_packet_hashes(self):
        a,b=good(),good()
        self.assertEqual(a["packet"]["dependencies"]["graph_hash"],b["packet"]["dependencies"]["graph_hash"])
        self.assertEqual(a["packet"]["plan"].get("plan_hash"),b["packet"]["plan"].get("plan_hash"))
if __name__=="__main__": unittest.main()
