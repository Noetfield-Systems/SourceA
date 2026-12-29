"""Mode A pipeline adapter (stacked on PR #148): wire conformance D4->D3->D10->gate.

Fail-closed: any missing/invalid substrate -> dispatch_eligible False, no model call.
This does NOT wire the main runtime and does not enable model calls in production;
COGNITIVE_READY through the main path remains unproven (see PR body / Track E report).
"""
from pre_llm.intent_engine import analyze_intent
from pre_llm.dependency_graph import build_dependency_graph, packet_dependencies
from pre_llm.planning_engine import build_plan_graph, packet_plan
from pre_llm.context_packet import validate_packet_gate

def assemble_packet(*, text, files, module_edges, file_edges=(), call_edges=(),
                    ranked_evidence=(), code_files=(), token_limit=0, tokens_used=0,
                    narrative=""):
    intent = analyze_intent(text=text)
    graph = build_dependency_graph(files=list(files), module_edges=list(module_edges),
                                   file_edges=list(file_edges), call_edges=list(call_edges))
    # D10 only from a ready D4; otherwise empty tree -> invalid plan -> empty nodes
    tree = intent.get("decomposition_tree") if intent.get("intent_ready") else []
    plan = build_plan_graph(goal_class=intent.get("goal_class") or "other",
                            decomposition_tree=tree or [],
                            ranked_evidence=list(ranked_evidence), text=text or "")
    packet = {
        "schema": "llm-context-packet-v1",
        "intent": intent.get("packet_intent") or {},
        "code": {"files": list(code_files), "producer": "D1"},
        "dependencies": packet_dependencies(graph),
        "ranking": {"ranked_evidence": list(ranked_evidence), "producer": "D9"},
        "plan": packet_plan(plan),
        "compression": {"budget": {"token_limit": token_limit, "tokens_used": tokens_used}, "producer": "D14"},
        "compressed_context": {"narrative": narrative, "producer": "D14"},
        "provenance": {"producer_steps": ["D1","D3","D4","D9","D10","D14"]},
    }
    gate = validate_packet_gate(packet)
    # Extra fail-closed: gate alone checks goal_class presence, not intent_ready/ambiguity
    if not intent.get("intent_ready"):
        gate = {**gate, "dispatch_eligible": False, "required_fields_ok": False,
                "missing": sorted(set(gate["missing"]) | {"intent_ready"})}
    return {"packet": packet, "gate": gate, "intent_ready": bool(intent.get("intent_ready")),
            "model_call_allowed": bool(gate["dispatch_eligible"])}
