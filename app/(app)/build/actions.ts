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
import { getGraphKernel } from "@/src/lib/graph/kernel";
import { computeModeDisabledIds, readCatalogMode } from "@/src/lib/db/catalog-settings";
import {
  applyProposalCore,
  createPlanCore,
  rejectProposalCore,
  refreshArtifactCore,
  previewProposalCore,
  type ApplyEnv,
  type ApplyProposalInput,
  type ApplyResult,
  type CreatePlanInput,
  type CreatePlanResult,
  type RejectProposalInput,
  type RefreshInput,
  type PreviewInput,
  type ProposalPreview,
} from "./apply-core";
import type { Plan } from "@/src/lib/artifact/model";

/**
 * Build the env the core functions need. graph/resolver/constraints come from
 * the process-cached kernel (B-U1) — built once, not rebuilt per action (G1).
 */
function buildEnv(): ApplyEnv {
  const sqlite = getSqlite();
  const { graph, constraints, resolver } = getGraphKernel(sqlite);
  // Read the catalog mode live (NOT from the kernel memo) so a mode flip takes
  // effect on the next apply/generate/create action without a restart.
  const catalogMode = readCatalogMode(sqlite);
  const disabledIds = computeModeDisabledIds(graph, catalogMode);
  return { sqlite, graph, constraints, resolver, disabledIds, catalogMode };
}

export async function createPlan(input: CreatePlanInput): Promise<CreatePlanResult> {
  return createPlanCore(buildEnv(), input);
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

/**
 * Compute the explicit before→after preview for a pending proposal — the same
 * computation apply uses, so the diff shown matches what apply will persist.
 * Returns null when there's no meaningful preview (the client shows the generic
 * card). Read-only: mutates nothing.
 */
export async function previewProposal(
  input: PreviewInput,
): Promise<ProposalPreview | null> {
  return previewProposalCore(buildEnv(), input);
}
