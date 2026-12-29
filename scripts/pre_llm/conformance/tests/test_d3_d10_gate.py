"""D3/D4/D10 acceptance receipts feeding the nine-check packet gate.

Deterministic, ambiguity, impact, plan validation, and missing-input
blocks the model call (dispatch_eligible False). No LLM/network/secrets.
"""
import copy
import random
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pre_llm.context_packet import validate_packet_gate  # noqa: E402
from pre_llm.dependency_graph import (  # noqa: E402
    build_dependency_graph, packet_dependencies, simulate_impact,
    validate_dependency_graph)
from pre_llm.intent_engine import analyze_intent  # noqa: E402
from pre_llm.planning_engine import (  # noqa: E402
    build_plan_graph, packet_plan, validate_plan_graph)

FILES = [{"path": p} for p in (
    "scripts/pre_llm/intent_engine/intent_engine.py",
    "scripts/pre_llm/intent_engine/classifier.py",
    "scripts/pre_llm/context_packet/schema.py",
    "scripts/pre_llm/context_packet/gate.py",
    "scripts/pre_llm/planning_engine/plan.py",
)]
MODULE_EDGES = [
    {"from": "pre_llm.intent_engine.intent_engine",
     "to": "pre_llm.intent_engine.classifier"},
    {"from": "pre_llm.context_packet.gate",
     "to": "pre_llm.context_packet.schema"},
    {"from": "pre_llm.planning_engine.plan",
     "to": "pre_llm.intent_engine.intent_engine"},
    {"from": "pre_llm.planning_engine.plan",
     "to": "pre_llm.context_packet.schema"},
]
FILE_EDGES = [
    {"from": "scripts/pre_llm/intent_engine/intent_engine.py",
     "to": "pre_llm.intent_engine.classifier"},
    {"from": "scripts/pre_llm/planning_engine/plan.py",
     "to": "scripts/pre_llm/intent_engine/intent_engine.py"},
    {"from": "scripts/pre_llm/context_packet/gate.py",
     "to": "scripts/pre_llm/context_packet/schema.py"},
]
CALL_EDGES = [{"from": "scripts/pre_llm/planning_engine/plan.py",
               "to": "analyze_intent"}]
RANKED = [
    {"evidence_id": "ev-2", "kind": "retrieval_chunk"},
    {"evidence_id": "ev-1", "kind": "symbol"},
    {"evidence_id": "ev-3", "kind": "reasoning_path"},
]


def make_graph():
    return build_dependency_graph(files=FILES, module_edges=MODULE_EDGES,
                                  file_edges=FILE_EDGES,
                                  call_edges=CALL_EDGES)


def make_plan():
    intent = analyze_intent(
        text="fix the login bug in auth.py and run tests")
    return build_plan_graph(
        goal_class=intent["goal_class"],
        decomposition_tree=intent["decomposition_tree"],
        ranked_evidence=RANKED, text="fix login bug")


def full_packet():
    intent = analyze_intent(
        text="fix the login bug in auth.py and run tests")
    return {
        "schema": "llm-context-packet-v1",
        "intent": intent["packet_intent"],
        "code": {"files": ["scripts/pre_llm/intent_engine/"
                           "intent_engine.py"], "producer": "D1"},
        "dependencies": packet_dependencies(make_graph()),
        "ranking": {"ranked_evidence": RANKED, "producer": "D9"},
        "plan": packet_plan(make_plan()),
        "compression": {"budget": {"token_limit": 8000,
                                   "tokens_used": 1200},
                        "producer": "D14"},
        "compressed_context": {"narrative": "fix login bug; "
                                            "impact assessed",
                               "producer": "D14"},
        "provenance": {"producer_steps":
                       ["D1", "D3", "D4", "D9", "D10", "D14"]},
    }


class TestD3DependencyGraph(unittest.TestCase):
    def test_deterministic_under_shuffled_inputs(self):
        a = make_graph()
        rng = random.Random(7)
        files, mods, fedges = (list(FILES), list(MODULE_EDGES),
                               list(FILE_EDGES))
        for lst in (files, mods, fedges):
            rng.shuffle(lst)
        b = build_dependency_graph(files=files, module_edges=mods,
                                   file_edges=fedges,
                                   call_edges=list(CALL_EDGES))
        self.assertEqual(a, b)
        self.assertTrue(a["impact_ready"])
        self.assertEqual(a["producer"], "D3")

    def test_impact_direct_and_transitive(self):
        g = make_graph()
        r = simulate_impact(
            target_type="module",
            target="pre_llm.intent_engine.classifier", graph=g)
        self.assertTrue(r["ok"])
        self.assertEqual(r["direct_dependents"],
                         ["pre_llm.intent_engine.intent_engine"])
        self.assertIn("pre_llm.planning_engine.plan",
                      r["transitive_dependents"])
        self.assertFalse(r["truncated"])

    def test_unknown_target_fails_closed_not_empty_ok(self):
        # Main defect: ok=True + zero dependents for a typo target.
        r = simulate_impact(target_type="module",
                            target="pre_llm.nope.typo", graph=make_graph())
        self.assertFalse(r["ok"])
        self.assertFalse(simulate_impact(
            target_type="bogus", target="x", graph=make_graph())["ok"])

    def test_validation_errors_block_impact_ready(self):
        bad = build_dependency_graph(
            files=FILES,
            module_edges=MODULE_EDGES + [
                {"from": "pre_llm.planning_engine.plan",
                 "to": "pre_llm.ghost.module"},
                {"from": "pre_llm.planning_engine.plan",
                 "to": "pre_llm.planning_engine.plan"},
                MODULE_EDGES[0]],  # duplicate
            file_edges=FILE_EDGES)
        self.assertFalse(bad["impact_ready"])
        errs = " ".join(bad["validation"]["errors"])
        for needle in ("unknown_target", "self_loop", "duplicate"):
            self.assertIn(needle, errs)
        self.assertFalse(packet_dependencies(bad)["impact_ready"])

    def test_empty_graph_not_ready_and_forged_ready_rejected(self):
        empty = build_dependency_graph(files=[], module_edges=[])
        self.assertFalse(empty["impact_ready"])
        forged = make_graph()
        forged["module_graph"] = []  # stale/forged substrate
        self.assertFalse(validate_dependency_graph(forged)["ok"])
        self.assertFalse(packet_dependencies(forged)["impact_ready"])


class TestD10PlanGraph(unittest.TestCase):
    def test_deterministic_and_valid(self):
        a, b = make_plan(), make_plan()
        self.assertEqual(a, b)
        self.assertTrue(a["plan_ready"], a["validation"])
        kinds = [n["kind"] for n in a["nodes"]]
        self.assertIn("validate", kinds)
        self.assertIn("graph", kinds)  # assess_impact step
        pp = packet_plan(a)
        self.assertTrue(pp["plan_ready"])
        self.assertTrue(pp["graph"]["nodes"])
        self.assertEqual(pp["producer"], "D10")

    def test_fallback_only_plan_emits_no_nodes(self):
        # Main defect: fallback node alone satisfied gate plan_nodes.
        g = build_plan_graph(goal_class="other", decomposition_tree=[],
                             ranked_evidence=[])
        self.assertFalse(g["plan_ready"])
        self.assertEqual(packet_plan(g)["graph"]["nodes"], [])

    def test_plan_validation_defects(self):
        base = make_plan()
        dup = copy.deepcopy(base)
        dup["nodes"].append(dict(dup["nodes"][0]))
        self.assertIn("duplicate_node_ids",
                      validate_plan_graph(dup)["errors"])
        dangling = copy.deepcopy(base)
        dangling["edges"].append({"from": "plan-verify",
                                  "to": "plan-ghost", "kind": "x"})
        self.assertTrue(any(e.startswith("dangling_edge")
                            for e in validate_plan_graph(dangling)
                            ["errors"]))
        cyclic = copy.deepcopy(base)
        cyclic["edges"].append({"from": "plan-verify",
                                "to": "plan-reproduce", "kind": "x"})
        self.assertIn("plan_graph_cycle",
                      validate_plan_graph(cyclic)["errors"])
        no_evidence = build_plan_graph(
            goal_class="fix",
            decomposition_tree=analyze_intent(
                text="fix the login bug in auth.py and run tests")
            ["decomposition_tree"],
            ranked_evidence=[])
        self.assertIn("no_evidence_refs",
                      no_evidence["validation"]["errors"])
        self.assertEqual(packet_plan(cyclic)["graph"]["nodes"], [])

    def test_cross_process_plan_hash_stable(self):
        code = (
            "import sys; sys.path.insert(0, %r);"
            "from pre_llm.planning_engine import build_plan_graph;"
            "from pre_llm.intent_engine import analyze_intent;"
            "i=analyze_intent(text='fix the login bug in auth.py and"
            " run tests');"
            "g=build_plan_graph(goal_class=i['goal_class'],"
            "decomposition_tree=i['decomposition_tree'],"
            "ranked_evidence=[{'evidence_id':'ev-1','kind':'symbol'}]);"
            "print(g['plan_hash'])"
            % str(Path(__file__).resolve().parents[1]))
        hashes = {subprocess.run([sys.executable, "-c", code],
                                 capture_output=True, text=True,
                                 check=True).stdout.strip()
                  for _ in range(2)}
        self.assertEqual(len(hashes), 1)


class TestGateIntegrationD3D4D10(unittest.TestCase):
    def test_complete_packet_dispatch_eligible(self):
        r = validate_packet_gate(full_packet())
        self.assertTrue(r["dispatch_eligible"], r)
        self.assertEqual(r["missing"], [])

    def test_missing_inputs_block_model_call(self):
        for section, check in (
                ("intent", "intent_goal_class"),
                ("dependencies", "dependencies_impact_ready"),
                ("plan", "plan_nodes"),
                ("ranking", "ranking_evidence"),
                ("code", "code_files")):
            p = full_packet()
            p[section] = {} if section != "plan" else {
                "graph": {"nodes": [], "edges": []}, "producer": "D10"}
            r = validate_packet_gate(p)
            self.assertFalse(r["dispatch_eligible"], section)
            self.assertFalse(r["required_fields_ok"], section)
            self.assertIn(check, r["missing"], section)

    def test_invalid_d3_or_d10_blocks_gate(self):
        p = full_packet()
        p["dependencies"] = packet_dependencies(
            build_dependency_graph(files=[], module_edges=[]))
        self.assertFalse(validate_packet_gate(p)["dispatch_eligible"])
        p = full_packet()
        p["plan"] = packet_plan(build_plan_graph(
            goal_class="other", decomposition_tree=[],
            ranked_evidence=[]))
        r = validate_packet_gate(p)
        self.assertFalse(r["dispatch_eligible"])
        self.assertIn("plan_nodes", r["missing"])

    def test_d4_ambiguity_blocks(self):
        # D4 already in PR #148; receipt that vague/empty intent
        # cannot produce a dispatch-eligible packet or a ready plan.
        vague = analyze_intent(text="do the thing")
        self.assertFalse(vague["intent_ready"])
        g = build_plan_graph(
            goal_class=vague["goal_class"],
            decomposition_tree=vague["decomposition_tree"],
            ranked_evidence=RANKED)
        self.assertFalse(g["plan_ready"])
        empty = analyze_intent(text="  ")
        self.assertFalse(empty["ok"])
        self.assertIsNone(empty["packet_intent"]["goal_class"])
        p = full_packet()
        p["intent"] = empty["packet_intent"]
        self.assertFalse(validate_packet_gate(p)["dispatch_eligible"])


if __name__ == "__main__":
    unittest.main()
