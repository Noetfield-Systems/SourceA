"""D3 dependency graph + impact validation (conformance, Mode A).

Deterministic, credential-free, network-free, no disk reads/writes: the
caller supplies D1/D2-shaped inputs in memory. Output feeds the locked
packet ``dependencies`` section (producer D3, gate check
``dependencies.impact_ready``, schema §4.4).

Fixes vs SourceA main ``scripts/pre_llm/dependency_graph/graph_engine.py``:
1. Edge order followed input order; here edges/nodes/dependents are
   sorted and de-duplicated, so shuffled inputs give identical output
   (``generated_at`` is omitted for the same reason).
2. ``simulate_impact`` returned ``ok: True`` with zero dependents for an
   unknown target — a typo was indistinguishable from "nothing breaks".
   Here an unknown target fails closed (``ok: False``).
3. Edges to unknown modules/files were silently dropped and
   ``dependency_ready`` required call edges too. Here validation reports
   unknown endpoints / self-loops / duplicates explicitly, and
   ``impact_ready`` requires a *valid* non-empty module+file graph
   (call edges enrich impact but their absence does not block it).
4. Truncated dependent lists now carry ``truncated: True`` instead of
   silently disagreeing with the counts.
"""
from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from pathlib import Path
from typing import Any

SCHEMA = "dependency-graph-v1"
PRODUCER = "D3"
_LIST_LIMIT = 80


def _module_for_file(rel: str) -> str:
    p = Path(rel)
    if p.suffix == ".py":
        parts = list(p.with_suffix("").parts)
        if parts and parts[-1] == "__init__":
            parts = parts[:-1]
        return ".".join(parts) if parts else rel
    return rel


def _norm_edges(raw: list[dict], *, known: set[str] | None,
                kind: str) -> tuple[list[dict], list[str]]:
    edges: dict[tuple[str, str], dict] = {}
    errors: list[str] = []
    for e in raw or []:
        src, tgt = (e.get("from") or "").strip(), (e.get("to") or "").strip()
        if not src or not tgt:
            errors.append(f"{kind}_edge_missing_endpoint:{src}->{tgt}")
            continue
        if src == tgt:
            errors.append(f"{kind}_self_loop:{src}")
            continue
        if known is not None and tgt not in known:
            errors.append(f"{kind}_edge_unknown_target:{src}->{tgt}")
            continue
        key = (src, tgt)
        if key in edges:
            errors.append(f"{kind}_duplicate_edge:{src}->{tgt}")
            continue
        edges[key] = {"from": src, "to": tgt,
                      "type": e.get("type") or "import"}
    return [edges[k] for k in sorted(edges)], sorted(set(errors))


def _reverse(edges: list[dict]) -> dict[str, list[str]]:
    rev: dict[str, set[str]] = defaultdict(set)
    for e in edges:
        rev[e["to"]].add(e["from"])
    return {k: sorted(rev[k]) for k in sorted(rev)}


def _closure(start: str, rev: dict[str, list[str]],
             limit: int = 500) -> list[str]:
    seen: set[str] = set()
    frontier = [start]
    while frontier and len(seen) < limit:
        cur = frontier.pop()
        if cur in seen:
            continue
        seen.add(cur)
        frontier.extend(p for p in rev.get(cur, []) if p not in seen)
    seen.discard(start)
    return sorted(seen)


def build_dependency_graph(*, files: list[dict],
                           module_edges: list[dict],
                           file_edges: list[dict] | None = None,
                           call_edges: list[dict] | None = None
                           ) -> dict[str, Any]:
    """Build + validate the D3 graph from in-memory D1/D2-shaped inputs.

    ``files``: [{"path": "scripts/pre_llm/.../x.py"}, ...]
    ``module_edges``/``file_edges``: [{"from": ..., "to": ...}, ...]
    (file edge ``to`` may be a module id, resolved to its file, as main).
    ``call_edges``: [{"from": caller_file, "to": symbol}, ...]
    """
    file_paths = sorted({f.get("path") for f in files or []
                         if f.get("path")})
    mod_index: dict[str, str] = {}
    for rel in file_paths:
        if rel.endswith(".py"):
            mid = _module_for_file(rel)
            mod_index[mid] = rel
            if mid.startswith("scripts."):
                mod_index.setdefault(mid[len("scripts."):], rel)
    known_modules = set(mod_index)

    mod_edges, errors = _norm_edges(module_edges or [],
                                    known=known_modules, kind="module")
    # File edges: resolve module targets to files (main behaviour), then
    # validate both endpoints are known files.
    resolved_file: list[dict] = []
    for e in file_edges or []:
        tgt = (e.get("to") or "").strip()
        resolved_file.append({**e, "to": mod_index.get(tgt, tgt)})
    f_edges, f_errors = _norm_edges(resolved_file, kind="file",
                                    known=set(file_paths))
    errors += f_errors
    for e in f_edges:
        if e["from"] not in file_paths:
            errors.append(f"file_edge_unknown_source:{e['from']}")
    f_edges = [e for e in f_edges if e["from"] in file_paths]
    c_edges, c_errors = _norm_edges(call_edges or [], known=None,
                                    kind="call")
    errors = sorted(set(errors + c_errors))

    impact_index = {
        "module_dependents": _reverse(mod_edges),
        "file_dependents": _reverse(f_edges),
        "call_dependents": _reverse(c_edges),
    }
    checks = {
        "files_present": bool(file_paths),
        "module_edges_present": bool(mod_edges),
        "file_edges_present": bool(f_edges),
        "no_validation_errors": not errors,
    }
    impact_ready = all(checks.values())
    graph = {
        "schema": SCHEMA,
        "producer": PRODUCER,
        "files": file_paths,
        "modules": sorted({e["from"] for e in mod_edges}
                          | {e["to"] for e in mod_edges}),
        "module_graph": mod_edges,
        "file_graph": f_edges,
        "call_graph": c_edges,
        "impact_index": impact_index,
        "graph_stats": {
            "files": len(file_paths),
            "module_edges": len(mod_edges),
            "file_edges": len(f_edges),
            "call_edges": len(c_edges),
        },
        "validation": {"ok": not errors, "errors": errors,
                       "checks": checks},
        "impact_ready": impact_ready,
        "dependency_ready": impact_ready,
    }
    graph["graph_hash"] = hashlib.sha256(json.dumps(
        {k: graph[k] for k in ("files", "module_graph", "file_graph",
                               "call_graph")},
        sort_keys=True).encode("utf-8")).hexdigest()
    return graph


def validate_dependency_graph(graph: dict[str, Any]) -> dict[str, Any]:
    """Re-validate a graph dict (e.g. loaded substrate) fail-closed."""
    g = graph or {}
    errors: list[str] = []
    if g.get("schema") != SCHEMA:
        errors.append("schema_mismatch")
    files = set(g.get("files") or [])
    for kind in ("module_graph", "file_graph", "call_graph"):
        seen: set[tuple[str, str]] = set()
        for e in g.get(kind) or []:
            key = (e.get("from") or "", e.get("to") or "")
            if not all(key):
                errors.append(f"{kind}_missing_endpoint")
            elif key[0] == key[1]:
                errors.append(f"{kind}_self_loop:{key[0]}")
            elif key in seen:
                errors.append(f"{kind}_duplicate_edge:{key[0]}->{key[1]}")
            seen.add(key)
            if kind == "file_graph" and files and key[1] not in files:
                errors.append(f"file_graph_unknown_target:{key[1]}")
    if not (g.get("module_graph") and g.get("file_graph")):
        errors.append("empty_module_or_file_graph")
    errors = sorted(set(errors))
    return {"ok": not errors, "errors": errors,
            "impact_ready": not errors}


def simulate_impact(*, target_type: str, target: str,
                    graph: dict[str, Any]) -> dict[str, Any]:
    """Impact query. Unknown target/type fails closed (never ok+empty)."""
    t = (target_type or "").strip().lower()
    idx = (graph or {}).get("impact_index") or {}
    known = {
        "module": set((graph or {}).get("modules") or []),
        "file": set((graph or {}).get("files") or []),
        "symbol": {e["to"] for e in (graph or {}).get("call_graph") or []},
    }
    rev_key = {"module": "module_dependents", "file": "file_dependents",
               "symbol": "call_dependents"}
    if t not in rev_key:
        return {"ok": False, "error": f"unknown target_type: {target_type}",
                "producer": PRODUCER}
    if target not in known[t]:
        return {"ok": False, "error": f"unknown {t} target: {target}",
                "producer": PRODUCER, "impact_ready": False}
    rev = idx.get(rev_key[t]) or {}
    direct = sorted(set(rev.get(target, [])))
    transitive = _closure(target, rev)
    return {
        "ok": True, "query": "impact", "producer": PRODUCER,
        "target_type": t, "target": target,
        "direct_dependent_count": len(direct),
        "direct_dependents": direct[:_LIST_LIMIT],
        "transitive_dependent_count": len(transitive),
        "transitive_dependents": transitive[:_LIST_LIMIT],
        "truncated": (len(direct) > _LIST_LIMIT
                      or len(transitive) > _LIST_LIMIT),
    }


def packet_dependencies(graph: dict[str, Any]) -> dict[str, Any]:
    """Locked packet ``dependencies`` section (schema §3/§4.4).

    ``impact_ready`` is recomputed from validation, never trusted from
    the input dict, so a stale/forged substrate cannot pass the gate.
    """
    v = validate_dependency_graph(graph)
    return {
        "impact_ready": bool(v["impact_ready"]
                             and (graph or {}).get("impact_ready")),
        "producer": PRODUCER,
        "graph_hash": (graph or {}).get("graph_hash"),
        "graph_stats": (graph or {}).get("graph_stats") or {},
        "module_edges_sample": ((graph or {}).get("module_graph")
                                or [])[:12],
        "validation_errors": v["errors"],
    }
