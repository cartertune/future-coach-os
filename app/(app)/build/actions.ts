"use server";

/**
 * A-U2 — the server write-path for proposal apply / reject / refresh.
 *
 * These are thin `"use server"` marshallers: they resolve the graph + resolver +
 * sqlite handle, then delegate every integrity decision to the pure core in
 * `apply-core.ts` (staleness, the server-side safety re-gate, atomic persist).
 * The client calls these directly; it never writes to the database itself.
 *
 * NOTE: the graph/resolver are built inline here today, mirroring the existing
 * pages. Plan B (vector/graph upgrade) introduces a cached `getGraphKernel()`
 * that these calls will switch to — a drop-in with no behavior change.
 */

import { getSqlite } from "@/src/lib/db/client";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { buildMemberConstraints } from "@/src/lib/safety/constraints";
import { createResolver } from "@/src/lib/graph/resolver";
import { getEmbedder, blobToVector } from "@/src/lib/graph/embeddings";
import {
  applyProposalCore,
  rejectProposalCore,
  refreshArtifactCore,
  type ApplyEnv,
  type ApplyProposalInput,
  type ApplyResult,
  type RejectProposalInput,
  type RefreshInput,
} from "./apply-core";
import type { Plan } from "@/src/lib/artifact/model";

/** Build the (request-scoped) env the core functions need. */
function buildEnv(): ApplyEnv {
  const sqlite = getSqlite();
  const graph = KnowledgeGraph.fromDb(sqlite);
  const constraints = buildMemberConstraints(graph);
  const rows = sqlite
    .prepare("SELECT node_id, vector FROM embeddings")
    .all() as { node_id: string; vector: Buffer }[];
  const resolver = createResolver({
    graph,
    embeddings: rows.map((r) => ({ nodeId: r.node_id, vector: blobToVector(r.vector) })),
    embedder: getEmbedder(),
  });
  return { sqlite, graph, constraints, resolver };
}

export async function applyProposal(input: ApplyProposalInput): Promise<ApplyResult> {
  return applyProposalCore(buildEnv(), input);
}

export async function rejectProposal(
  input: RejectProposalInput,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  return rejectProposalCore(buildEnv(), input);
}

export async function refreshArtifact(
  input: RefreshInput,
): Promise<{ ok: true; plan: Plan } | { ok: false; reason: string }> {
  return refreshArtifactCore(buildEnv(), input);
}
