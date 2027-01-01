"""D10 deterministic semantic plan graph + plan validation (Mode A).

Deterministic, credential-free, network-free, no disk reads/writes.
Inputs are the D4 decomposition tree + D9 ranked evidence (in memory);
output feeds the locked packet ``plan`` section (producer D10, gate
check ``plan.graph.nodes``, schema §4.6). D10 is the semantic plan
SSOT — not the C6 runtime chain, not B4 bias (schema §5).

Fixes vs SourceA main ``scripts/pre_llm/planning_engine/``:
1. A fallback-only plan (empty decomposition) still emitted one node,
   so the packet gate's ``bool(plan.graph.nodes)`` passed on a plan
   with no real steps. Here ``packet_plan`` emits **no nodes** unless
   validation passes — missing/invalid plan blocks the model call.
2. ``plan_ready`` was only ``nodes>=3 and edges>=2``: duplicate node
   ids, dangling edges, cycles (execute->validate "gates" edge plus a
   sequential validate->...->execute path), missing goal_class and
   zero evidence all passed. ``validate_plan_graph`` checks all of
   these, fail-closed.
3. Evidence refs followed ranked-input order; here they are sorted and
   de-duplicated, nodes/edges are emitted in a canonical order, and a
   SHA-256 ``plan_hash`` makes determinism checkable across processes.
"""
from __future__ import annotations

import hashlib
import json
from typing import Any

SCHEMA = "planning-engine-v1"
PRODUCER = "D10"
FALLBACK_ID = "plan-fallback-retry"
AUTHORITY = ("ONLY SSOT for LLM-bound pre-exec plan; "
             "B4=soft signal; C6=runtime only")
_KIND_PRODUCER = {
    "intent": "D4", "diagnose": "D8", "graph": "D3", "retrieve": "D5",
    "reason": "D9", "plan": "D10", "execute": "spine",
    "validate": "validators", "governance": "governance",
    "observe": "D1", "report": "D10", "fallback": "D9",
}
# D4 decomposition steps carry id/title only; infer the semantic kind.
_KIND_BY_STEP = {
    "clarify": "intent", "spec": "intent", "reproduce": "diagnose",
    "trace": "diagnose", "assess_impact": "graph", "gather": "retrieve",
    "search": "retrieve", "inventory": "retrieve",
    "collect_evidence": "retrieve", "compare": "reason",
    "answer": "report", "report": "report", "patch": "execute",
    "implement": "execute", "merge": "execute",
    "restructure": "execute", "verify": "validate", "test": "validate",
    "run_gate": "validate", "live_check": "validate",
}
# Mutating goals must carry a validation step before dispatch.
_VALIDATE_REQUIRED_GOALS = {"fix", "build", "debug", "ship",
                            "refactor", "validate"}
_EVIDENCE_KINDS = {
    "graph": ("reasoning_path", "symbol"),
    "retrieve": ("retrieval_chunk",),
    "diagnose": ("reasoning_path", "memory_slot"),
    "validate": ("retrieval_chunk", "memory_slot"),
    "execute": ("retrieval_chunk", "symbol"),
    "intent": ("symbol", "retrieval_chunk"),
}


def _evidence_for_kind(kind: str, ranked: list[dict],
                       limit: int = 3) -> list[str]:
    allowed = _EVIDENCE_KINDS.get(
        kind, ("retrieval_chunk", "symbol", "memory_slot",
               "reasoning_path"))
    refs = sorted({r["evidence_id"] for r in ranked or []
                   if r.get("kind") in allowed and r.get("evidence_id")})
    if not refs:  # main behaviour: fall back to any ranked evidence
        refs = sorted({r["evidence_id"] for r in ranked or []
                       if r.get("evidence_id")})
    return refs[:limit]


def build_plan_graph(*, goal_class: str,
                     decomposition_tree: list[dict[str, Any]],
                     ranked_evidence: list[dict[str, Any]],
                     text: str = "") -> dict[str, Any]:
    """Build the semantic plan graph deterministically (no validation
    shortcuts: call ``validate_plan_graph`` / ``packet_plan``)."""
    steps = sorted(decomposition_tree or [],
                   key=lambda s: (s.get("order", 0), s.get("id") or ""))
    nodes: list[dict[str, Any]] = []
    for i, step in enumerate(steps):
        sid = step.get("id") or f"step-{i + 1}"
        kind = step.get("kind") or _KIND_BY_STEP.get(sid, "plan")
        nodes.append({
            "id": f"plan-{sid}", "step_id": sid,
            "title": step.get("title") or sid, "kind": kind,
            "order": step.get("order", i + 1), "status": "pending",
            "producer_hint": _KIND_PRODUCER.get(kind, "D10"),
            "evidence_refs": _evidence_for_kind(kind, ranked_evidence),
            "goal_class": goal_class,
        })
    nodes.append({
        "id": FALLBACK_ID, "step_id": "fallback_retry",
        "title": "Fallback: gather more context and re-rank (D9)",
        "kind": "fallback", "order": len(nodes) + 1,
        "status": "pending", "producer_hint": "D9",
        "evidence_refs": [], "goal_class": goal_class,
    })
    edges: list[dict[str, Any]] = []
    real = nodes[:-1]
    for a, b in zip(real, real[1:]):
        edges.append({"from": a["id"], "to": b["id"],
                      "kind": "sequential"})
    validate = [n for n in real if n["kind"] == "validate"]
    execute = [n for n in real if n["kind"] == "execute"]
    if validate:
        edges.append({"from": validate[-1]["id"], "to": FALLBACK_ID,
                      "kind": "fallback_on_fail"})
    # "gates" edge only when it cannot create a cycle: execute must
    # precede validate in plan order (main added it unconditionally).
    if execute and validate and \
            execute[-1]["order"] < validate[0]["order"] and \
            not any(e["from"] == execute[-1]["id"]
                    and e["to"] == validate[0]["id"] for e in edges):
        edges.append({"from": execute[-1]["id"],
                      "to": validate[0]["id"], "kind": "gates"})
    edges = sorted({(e["from"], e["to"], e["kind"]): e
                    for e in edges}.values(),
                   key=lambda e: (e["from"], e["to"], e["kind"]))
    graph = {
        "schema": SCHEMA, "producer": PRODUCER,
        "goal_class": goal_class, "planning_authority": AUTHORITY,
        "authority": "D10 semantic SSOT — not C6 runtime sequence",
        "input_hint": (text or "")[:160],
        "nodes": nodes, "edges": edges,
        "node_count": len(nodes), "edge_count": len(edges),
    }
    graph["plan_hash"] = hashlib.sha256(json.dumps(
        {"goal_class": goal_class, "nodes": nodes, "edges": edges},
        sort_keys=True).encode("utf-8")).hexdigest()
    graph["validation"] = validate_plan_graph(graph)
    graph["plan_ready"] = graph["validation"]["ok"]
    return graph


def validate_plan_graph(graph: dict[str, Any]) -> dict[str, Any]:
    """Fail-closed plan validation. The fallback node never counts as
    a real step; an invalid plan must not reach the packet gate."""
    g = graph or {}
    errors: list[str] = []
    goal = g.get("goal_class")
    if not goal or goal == "other":
        errors.append("goal_class_missing_or_other")
    nodes = g.get("nodes") or []
    ids = [n.get("id") for n in nodes]
    if len(ids) != len(set(ids)):
        errors.append("duplicate_node_ids")
    real = [n for n in nodes if n.get("id") != FALLBACK_ID
            and n.get("kind") != "fallback"]
    if len(real) < 2:
        errors.append("fewer_than_two_real_steps")
    if real and goal in _VALIDATE_REQUIRED_GOALS and not any(
            n.get("kind") == "validate" for n in real):
        errors.append("no_validate_step")
    if real and not any(n.get("evidence_refs") for n in real):
        errors.append("no_evidence_refs")
    id_set = set(ids)
    adj: dict[str, list[str]] = {i: [] for i in id_set if i}
    for e in g.get("edges") or []:
        frm, to = e.get("from"), e.get("to")
        if frm not in id_set or to not in id_set:
            errors.append(f"dangling_edge:{frm}->{to}")
            continue
        if frm == to:
            errors.append(f"self_loop:{frm}")
            continue
        adj[frm].append(to)
    # Cycle detection (iterative DFS, deterministic order).
    WHITE, GREY, BLACK = 0, 1, 2
    color = {i: WHITE for i in adj}
    has_cycle = False
    for root in sorted(adj):
        if color[root] != WHITE:
            continue
        stack = [(root, iter(sorted(adj[root])))]
        color[root] = GREY
        while stack and not has_cycle:
            node, it = stack[-1]
            advanced = False
            for nxt in it:
                if color[nxt] == GREY:
                    has_cycle = True
                    break
                if color[nxt] == WHITE:
                    color[nxt] = GREY
                    stack.append((nxt, iter(sorted(adj[nxt]))))
                    advanced = True
                    break
            if not advanced and not has_cycle:
                color[node] = BLACK
                stack.pop()
    if has_cycle:
        errors.append("plan_graph_cycle")
    # Every real step reachable in order: sequential chain covers the
    # real nodes (no orphan real step with no path from the first).
    if len(real) >= 2:
        first = min(real, key=lambda n: n.get("order", 0))["id"]
        seen, frontier = set(), [first]
        while frontier:
            cur = frontier.pop()
            if cur in seen:
                continue
            seen.add(cur)
            frontier.extend(adj.get(cur, []))
        orphans = sorted(n["id"] for n in real if n["id"] not in seen)
        if orphans:
            errors.append(f"orphan_steps:{','.join(orphans)}")
    errors = sorted(set(errors))
    return {"ok": not errors, "errors": errors,
            "real_step_count": len(real)}


def packet_plan(graph: dict[str, Any]) -> dict[str, Any]:
    """Locked packet ``plan`` section (schema §3/§4.6), fail-closed:
    invalid/missing plan -> empty nodes -> nine-check gate denies
    dispatch (no model call). Validation is recomputed, not trusted."""
    v = validate_plan_graph(graph)
    if not v["ok"]:
        return {"graph": {"nodes": [], "edges": []},
                "producer": PRODUCER, "plan_ready": False,
                "goal_class": (graph or {}).get("goal_class"),
                "planning_authority": AUTHORITY,
                "validation_errors": v["errors"]}
    g = graph
    return {
        "graph": {
            "nodes": [{"id": n.get("id"), "title": n.get("title"),
                       "kind": n.get("kind"), "order": n.get("order"),
                       "status": n.get("status"),
                       "evidence_refs": n.get("evidence_refs") or []}
                      for n in g.get("nodes") or []],
            "edges": [{"from": e.get("from"), "to": e.get("to"),
                       "kind": e.get("kind")}
                      for e in g.get("edges") or []],
        },
        "producer": PRODUCER, "plan_ready": True,
        "goal_class": g.get("goal_class"),
        "planning_authority": AUTHORITY,
        "plan_hash": g.get("plan_hash"),
        "validation_errors": [],
    }
