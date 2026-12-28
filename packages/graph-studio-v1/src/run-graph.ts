import type { CompiledExecutionPlan, NodeRunStatus, RunGraph, RunGraphNode } from "./types.ts";

export interface MeshRunSnapshot {
  run_id: string;
  status: string;
  terminal: string | null;
  audit: Array<{ at: string; kind: string; detail?: Record<string, unknown> }>;
}

// A Mesh admission status/audit is not independent node execution evidence.
function statusFromMesh(): NodeRunStatus { return "PENDING"; }

/** Project mesh run status + audit onto per-node Run Graph statuses. */
export function projectRunGraph(
  plan: CompiledExecutionPlan,
  mesh: MeshRunSnapshot | null,
  graphRunId: string,
): RunGraph {
  const sorted = [...plan.nodes].sort((a, b) => a.order - b.order);
  const nodes: RunGraphNode[] = sorted.map((n) => {
    if (!mesh) {
      return { id: n.id, node_kind: n.node_kind, status: "PENDING" };
    }
    return {
      id: n.id,
      node_kind: n.node_kind,
      status: statusFromMesh(),
    };
  });

  // Child leases and identities require materialized native evidence.
  const child_runs: RunGraph["child_runs"] = [];

  return {
    run_id: graphRunId,
    plan_hash: plan.plan_hash,
    mesh_run_id: mesh?.run_id ?? null,
    status: mesh?.status ?? "PENDING",
    nodes,
    child_runs,
  };
}
