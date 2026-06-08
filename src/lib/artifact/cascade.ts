/**
 * Cascade harness (U8) — the headline extension.
 *
 * Editing a block (or week/day) spec re-derives its descendants, diffs them, and
 * **re-runs the safety gate per child diff** before any change is reviewable.
 * The cascade is agent-PROPOSED, coach-APPROVED: this module produces a reviewable
 * proposal aggregate and never persists on its own (no silent writes).
 *
 * THE highest-severity invariant (Risk R2): the safety gate runs PER CHILD DIFF,
 * not once at the root. A re-derivation three levels down cannot smuggle in a
 * contraindicated exercise — every child touching an exercise is re-validated
 * through the full safety filter (U5) before it enters the reviewable set. The
 * cascade cannot widen the safety envelope.
 *
 * Five bounds enforced in code:
 *   1. step cap            — the agent loop (U9) caps tool steps; not here.
 *   2. blast-radius guard  — reject any child diff whose id path escapes the
 *                            edited node's subtree.
 *   3. staleness guard     — content-hash read-before-write; reject if the target
 *                            changed since the agent read it.
 *   4. no silent writes    — the harness returns proposals; nothing is persisted
 *                            without an explicit apply.
 *   5. client reconcile    — a staleness rejection signals the client to refresh
 *                            (handled in U12; the harness emits the signal).
 */

import { diffTrees, applyOps, type DiffOp, type DiffResult } from "./diff";
import { deriveBlock, type DayGenerator } from "./derive";
import {
  clonePlan,
  findNode,
  type Block,
  type ExerciseInstance,
  type Plan,
} from "./model";
import type { KnowledgeGraph } from "../graph/knowledge-graph";
import type { MemberConstraints } from "../safety/constraints";
import { safetyFilter } from "../safety/safety-filter";

// ── Content hashing (staleness guard) ────────────────────────────────────────

/** A stable content hash of any JSON value (FNV-1a over the canonical string). */
export function contentHash(value: unknown): string {
  const str = JSON.stringify(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// ── Per-child safety gate ────────────────────────────────────────────────────

export type ChildGateResult =
  | { safe: true }
  | { safe: false; reason: string; offendingExerciseId: string };

/**
 * Validate one re-derived child's exercises against the full safety filter. The
 * 3-part check (review finding safety-cascade-direct-ex-1):
 *   (1) every exercise_id exists in the catalog,
 *   (2) every exercise_id is NOT in the excluded set of the current safety filter
 *       (safe-set membership — not merely "no contraindication edge"),
 *   (3) (handled by 2) a replacement must itself be in the safe set.
 */
export function gateChildExercises(
  graph: KnowledgeGraph,
  constraints: MemberConstraints,
  exercises: ExerciseInstance[],
  disabledIds?: ReadonlySet<string>,
): ChildGateResult {
  const safety = safetyFilter({ graph, constraints, disabledIds });
  const safeSet = new Set(safety.included.map((i) => i.exerciseId));

  for (const ex of exercises) {
    // (1) catalog membership.
    const node = graph.node(ex.exerciseId);
    if (!node || node.type !== "exercise") {
      return {
        safe: false,
        reason: `exercise_id "${ex.exerciseId}" is not in the catalog`,
        offendingExerciseId: ex.exerciseId,
      };
    }
    // (2) safe-set membership (catches equipment-filtered + injury-excluded even
    // when there is no direct contraindication edge).
    if (!safeSet.has(ex.exerciseId)) {
      const why = safety.excluded.find((e) => e.exerciseId === ex.exerciseId);
      return {
        safe: false,
        reason: why
          ? `"${node.label}" is unsafe: ${why.reason}`
          : `"${node.label}" is not in the current safe set`,
        offendingExerciseId: ex.exerciseId,
      };
    }
  }
  return { safe: true };
}

// ── Proposal aggregate ───────────────────────────────────────────────────────

export interface ChildDiff {
  /** The id of the artifact node this diff targets (a day, typically). */
  targetId: string;
  ops: DiffOp[];
  inverse: DiffOp[];
  /** Safety outcome: clean | auto-substituted | blocked (kept out of reviewable). */
  status: "clean" | "blocked";
  blockReason?: string;
}

export interface CascadeProposal {
  status: "proposal";
  /** The node whose spec was edited (the cascade root). */
  rootId: string;
  /** Content hash of the plan the agent read (staleness check at apply time). */
  baseHash: string;
  /** The reviewable child diffs (blocked ones are excluded from `children`). */
  children: ChildDiff[];
  /** Diffs dropped by the per-child gate (surfaced as annotations, not applied). */
  blocked: ChildDiff[];
}

export interface CascadeBlocked {
  status: "blocked";
  reason: string;
}

export type CascadeResult = CascadeProposal | CascadeBlocked;

/**
 * Produce a cascade proposal from a block-spec edit. `editedBlock` is the block
 * with its new spec; the harness re-derives it, diffs each day against the
 * current plan, gates each child, and assembles the aggregate. Nothing is
 * persisted.
 */
export function proposeCascade(args: {
  plan: Plan;
  editedBlock: Block;
  graph: KnowledgeGraph;
  constraints: MemberConstraints;
  generate: DayGenerator;
  /** Catalog-disabled exercise ids; forwarded to the per-child gate so a cascade
   * never admits a turned-off exercise (consistent with every other gate call). */
  disabledIds?: ReadonlySet<string>;
}): CascadeResult {
  const { plan, editedBlock, graph, constraints, generate, disabledIds } = args;

  const located = findNode(plan, editedBlock.id);
  if (!located || located.kind !== "block") {
    return { status: "blocked", reason: `block ${editedBlock.id} not found in plan` };
  }
  const currentBlock = located.node;

  // Re-derive the edited block's descendants from the new spec.
  const rederived = deriveBlock(editedBlock, generate);

  const children: ChildDiff[] = [];
  const blocked: ChildDiff[] = [];

  // Diff + gate each day independently. The set of day ids that legitimately
  // belong to the edited block's subtree (the blast radius).
  const currentDays = currentBlock.weeks.flatMap((w) => w.days);
  const subtreeDayIds = new Set(currentDays.map((d) => d.id));
  const newDays = rederived.weeks.flatMap((w) => w.days);
  const currentById = new Map(currentDays.map((d) => [d.id, d]));

  for (const newDay of newDays) {
    // Blast-radius guard (bound 2): a re-derived day whose id is NOT in the
    // edited block's subtree means the generator escaped its scope — reject it.
    if (!subtreeDayIds.has(newDay.id)) {
      blocked.push({
        targetId: newDay.id,
        ops: [],
        inverse: [],
        status: "blocked",
        blockReason: "re-derived day escapes the edited block subtree (blast-radius guard)",
      });
      continue;
    }

    const before = currentById.get(newDay.id);
    if (!before) continue;
    const diff: DiffResult = diffTrees(before, newDay);
    if (diff.ops.length === 0) continue; // unchanged → not a proposal

    // Per-child safety gate (the R2 invariant).
    const gate = gateChildExercises(graph, constraints, newDay.exercises, disabledIds);
    if (!gate.safe) {
      blocked.push({
        targetId: newDay.id,
        ops: diff.ops,
        inverse: diff.inverse,
        status: "blocked",
        blockReason: gate.reason,
      });
      continue;
    }

    children.push({
      targetId: newDay.id,
      ops: diff.ops,
      inverse: diff.inverse,
      status: "clean",
    });
  }

  return {
    status: "proposal",
    rootId: editedBlock.id,
    baseHash: contentHash(plan),
    children,
    blocked,
  };
}

// ── Apply (atomic / partial / rollback) ──────────────────────────────────────

export interface ApplyResult {
  status: "applied" | "rejected";
  plan?: Plan;
  reason?: string;
  /** New content hash after a successful apply. */
  newHash?: string;
}

/**
 * Apply a set of child diffs to the plan atomically. Staleness guard: if the
 * plan's current content hash differs from the proposal's `baseHash`, reject with
 * `reason:'stale'` (the client refreshes — bound 5). Apply-all is all-or-nothing.
 */
export function applyCascade(args: {
  plan: Plan;
  proposal: CascadeProposal;
  /** Which child target ids to apply (default: all clean children). */
  acceptTargetIds?: string[];
}): ApplyResult {
  const { plan, proposal } = args;

  // Staleness guard (bound 3 / 5).
  if (contentHash(plan) !== proposal.baseHash) {
    return { status: "rejected", reason: "stale" };
  }

  const accept = new Set(
    args.acceptTargetIds ?? proposal.children.map((c) => c.targetId),
  );
  const toApply = proposal.children.filter(
    (c) => c.status === "clean" && accept.has(c.targetId),
  );

  // Apply each accepted child's ops against its day, atomically (clone-then-swap).
  let next = clonePlan(plan);
  for (const child of toApply) {
    const located = findNode(next, child.targetId);
    if (!located || located.kind !== "day") {
      // A child target vanished → abort the whole apply (atomic).
      return { status: "rejected", reason: `target ${child.targetId} not found` };
    }
    const newDay = applyOps(located.node, child.ops);
    // Swap the day in place within the cloned plan.
    next = swapDay(next, child.targetId, newDay);
  }

  return { status: "applied", plan: next, newHash: contentHash(next) };
}

/** Roll back an applied cascade by applying the stored inverse op sets. */
export function rollbackCascade(args: {
  plan: Plan;
  applied: ChildDiff[];
}): Plan {
  let next = clonePlan(args.plan);
  // Inverse in reverse application order.
  for (const child of [...args.applied].reverse()) {
    const located = findNode(next, child.targetId);
    if (!located || located.kind !== "day") continue;
    const restored = applyOps(located.node, child.inverse);
    next = swapDay(next, child.targetId, restored);
  }
  return next;
}

/** Replace the day with id `dayId` in the plan with `newDay` (returns new plan). */
function swapDay(plan: Plan, dayId: string, newDay: unknown): Plan {
  const next = clonePlan(plan);
  for (const block of next.blocks) {
    for (const week of block.weeks) {
      const idx = week.days.findIndex((d) => d.id === dayId);
      if (idx >= 0) {
        week.days[idx] = newDay as (typeof week.days)[number];
        return next;
      }
    }
  }
  return next;
}
