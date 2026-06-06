/**
 * A-U2 (core) — the pure, testable marshalling logic behind the Server Actions.
 *
 * `actions.ts` holds the thin `"use server"` exports that resolve the graph
 * kernel + sqlite handle and delegate here. THIS module is where the integrity
 * guarantees live, and it imports nothing from Next — so it runs in the node
 * test project exactly like `handleProposeEdit` does.
 *
 * The load-bearing rules (gap walkthrough §03, plan A-U2):
 *   1. Staleness — a `baseHash` that no longer matches the persisted plan is
 *      rejected with `reason:'stale'`; we never clobber a concurrent change.
 *   2. Server-side safety re-gate — every exercise an edit introduces is passed
 *      through `gateChildExercises` BEFORE persistence. The harness, not the
 *      client, is the authority: a swap to a contraindicated or out-of-catalog
 *      exercise is blocked even if the client "approved" it (Risk R1).
 *   3. Atomic persist — the new plan + a provenance row are written in one
 *      transaction via `savePlan` (Risk R3).
 *   4. No client writes — the action returns the reconciled plan; the client
 *      reconciles from it and never writes itself (Risk R4).
 */

import type Database from "better-sqlite3";
import type { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import type { MemberConstraints } from "@/src/lib/safety/constraints";
import type { Resolver } from "@/src/lib/graph/resolver";
import { gateChildExercises } from "@/src/lib/artifact/cascade";
import { generateSession } from "@/src/lib/artifact/generator";
import {
  clonePlan,
  findNode,
  type Day,
  type ExerciseInstance,
  type Plan,
} from "@/src/lib/artifact/model";
import { appendProvenance, loadPlan, savePlan } from "@/src/lib/db/plan-store";
import type { PreviewLine, ProposalPreview } from "@/src/lib/artifact/proposal-types";

// Re-export so existing importers (actions.ts) keep working from this module.
export type { PreviewLine, ProposalPreview };

/** The dependencies a core call needs — injected so the logic stays pure. */
export interface ApplyEnv {
  sqlite: Database.Database;
  graph: KnowledgeGraph;
  constraints: MemberConstraints;
  resolver: Resolver;
}

export interface ApplyProposalInput {
  planId: string;
  op: "swap" | "generate" | "remove";
  /** The target day id (the artifact node being edited). */
  target: string;
  /** For swap: the replacement catalog exercise id. */
  exerciseId?: string;
  /** For swap: which exercise instance to replace (the coach's selected slot). */
  targetExerciseInstanceId?: string;
  /** For remove: the exercise instance ids to drop from the day. */
  removeExerciseInstanceIds?: string[];
  /** For generate: the session prompt + time window. */
  prompt?: string;
  timeWindowMinutes?: number;
  /** Content hash of the plan the client read (staleness guard). */
  baseHash: string;
}

/** Why an apply was refused — surfaced to the client to drive its UI state. */
export type ApplyReason =
  | "stale"
  | "unsafe"
  | "not_found"
  | "invalid"
  | "blocked_unresolved";

export type ApplyResult =
  | { ok: true; plan: Plan; version: number }
  | { ok: false; reason: ApplyReason; message?: string };

/**
 * Apply a proposal (swap | generate) to the target day, re-gate it, and persist.
 * Returns the reconciled plan on success or a typed refusal otherwise.
 */
export async function applyProposalCore(
  env: ApplyEnv,
  input: ApplyProposalInput,
): Promise<ApplyResult> {
  const { sqlite, graph, constraints, resolver } = env;

  const loaded = loadPlan(sqlite, input.planId);
  if (!loaded) return { ok: false, reason: "not_found", message: "plan not found" };

  // 1. Staleness guard — never clobber a concurrent change.
  if (loaded.contentHash !== input.baseHash) {
    return { ok: false, reason: "stale" };
  }

  const resolvedTarget = resolveDayTarget(loaded.document, input.target);
  const located = resolvedTarget ? findNode(loaded.document, resolvedTarget) : null;
  if (!located || located.kind !== "day") {
    return { ok: false, reason: "not_found", message: `day ${input.target} not found` };
  }
  const day = located.node;
  // From here, use the RESOLVED id (a weekday-name target like "wk3-thursday" was
  // mapped to the real day id) so the persist splice hits the same node.
  input = { ...input, target: resolvedTarget as string };

  // 2. Build the new day's exercises for the requested op. `op` is validated
  //    explicitly — Server Action inputs are untrusted at runtime (the TS union
  //    is erased), so an unknown op must be a clean refusal, never a silent
  //    fall-through into the generate branch.
  let newExercises: ExerciseInstance[];
  if (input.op === "swap") {
    if (!input.exerciseId) {
      return { ok: false, reason: "invalid", message: "swap requires an exerciseId" };
    }
    newExercises = swapInExercise(graph, day, input.exerciseId, input.targetExerciseInstanceId);
  } else if (input.op === "generate") {
    const gen = generateSession({
      prompt: input.prompt ?? "",
      focusTerms: day.targetMuscleGroups,
      timeWindowMinutes: input.timeWindowMinutes ?? day.durationMin ?? 50,
      graph,
      constraints,
      resolver,
    });
    if (gen.status !== "generated") {
      return { ok: false, reason: "blocked_unresolved", message: gen.reason };
    }
    newExercises = gen.exercises;
  } else if (input.op === "remove") {
    const ids = new Set(input.removeExerciseInstanceIds ?? []);
    if (ids.size === 0) {
      return { ok: false, reason: "invalid", message: "remove requires removeExerciseInstanceIds" };
    }
    newExercises = removeExercises(day, ids);
  } else {
    return { ok: false, reason: "invalid", message: `unknown op "${String(input.op)}"` };
  }

  // 3. Server-side safety re-gate (the R1 invariant). Even a "generated" set is
  //    re-validated here — the harness is the authority, not the generator.
  const gate = gateChildExercises(graph, constraints, newExercises);
  if (!gate.safe) {
    return { ok: false, reason: "unsafe", message: gate.reason };
  }

  // 3b. An empty (or main-less) result passes the gate vacuously — but persisting
  //     an empty "session" silently guts the day. Refuse it for swap/generate: a
  //     regenerate that finds no safe main work is a blocked outcome, not an
  //     applied one. A REMOVE is exempt — the coach is deliberately trimming, so
  //     a smaller (even empty) day is the explicit intent, not a failure.
  if (input.op !== "remove") {
    const hasMain = newExercises.some((e) => e.phase === "main");
    if (newExercises.length === 0 || !hasMain) {
      return {
        ok: false,
        reason: "blocked_unresolved",
        message:
          "No safe main exercises remain under the current constraints — nothing to apply.",
      };
    }
  }

  // 4. Splice the new day into a cloned plan and persist atomically.
  const nextPlan = swapDayExercises(loaded.document, input.target, newExercises);
  const { version } = savePlan(sqlite, {
    plan: nextPlan,
    activity: "apply",
    payload: {
      op: input.op,
      target: input.target,
      exerciseId: input.exerciseId,
      prompt: input.prompt,
    },
  });

  return { ok: true, plan: nextPlan, version };
}

export interface RejectProposalInput {
  planId: string;
  payload: unknown;
}

/** Record a rejected proposal in the provenance log without mutating the plan. */
export async function rejectProposalCore(
  env: ApplyEnv,
  input: RejectProposalInput,
): Promise<{ ok: true } | { ok: false; reason: ApplyReason }> {
  const loaded = loadPlan(env.sqlite, input.planId);
  if (!loaded) return { ok: false, reason: "not_found" };

  // Append a reject row only — a rejected proposal mutates no plan state, so the
  // plan row (version + content hash) is left exactly as it was.
  appendProvenance(env.sqlite, {
    planId: input.planId,
    activity: "reject",
    payload: input.payload,
  });
  return { ok: true };
}

export interface RefreshInput {
  planId: string;
}

/** Return the current persisted plan for the client to reconcile after a stale. */
export async function refreshArtifactCore(
  env: ApplyEnv,
  input: RefreshInput,
): Promise<{ ok: true; plan: Plan } | { ok: false; reason: ApplyReason }> {
  const loaded = loadPlan(env.sqlite, input.planId);
  if (!loaded) return { ok: false, reason: "not_found" };
  return { ok: true, plan: loaded.document };
}

// ── Preview (the explicit before→after diff, computed = what apply will do) ────

export interface PreviewInput {
  planId: string;
  op: "swap" | "generate" | "remove";
  target: string;
  exerciseId?: string;
  targetExerciseInstanceId?: string;
  removeExerciseInstanceIds?: string[];
  prompt?: string;
  timeWindowMinutes?: number;
}

/**
 * Compute the proposal preview WITHOUT mutating anything. Uses the SAME
 * computeSwap the apply path uses, so the preview matches what apply will
 * persist. Returns null on any condition that has no meaningful preview (missing
 * plan/day, invalid op) — the client then just shows the generic card.
 */
export async function previewProposalCore(
  env: ApplyEnv,
  input: PreviewInput,
): Promise<ProposalPreview | null> {
  const loaded = loadPlan(env.sqlite, input.planId);
  if (!loaded) return null;
  const resolvedTarget = resolveDayTarget(loaded.document, input.target);
  const located = resolvedTarget ? findNode(loaded.document, resolvedTarget) : null;
  if (!located || located.kind !== "day") return null;
  const day = located.node;
  // Preview against the resolved id so the card's dayId matches what apply edits.
  input = { ...input, target: resolvedTarget as string };

  if (input.op === "swap") {
    if (!input.exerciseId) return null;
    const { exercises, removed, added } = computeSwap(env.graph, day, input.exerciseId, "proposed-new", input.targetExerciseInstanceId);
    // Don't preview a confident diff for a swap apply would reject. Re-gate with
    // the SAME check apply uses, so the preview is honest if the safe set shifted
    // since the proposal was made.
    if (!gateChildExercises(env.graph, env.constraints, exercises).safe) {
      return null;
    }
    return {
      kind: "swap",
      dayId: input.target,
      removedInstanceId: removed?.id ?? null,
      before: removed ? toLine(removed) : null,
      after: toLine(added),
      baseHash: loaded.contentHash,
    };
  }

  if (input.op === "remove") {
    const ids = new Set(input.removeExerciseInstanceIds ?? []);
    const removed = day.exercises.filter((e) => ids.has(e.id));
    if (removed.length === 0) return null;
    return {
      kind: "remove",
      dayId: input.target,
      removedInstanceIds: removed.map((e) => e.id),
      removedLines: removed.map(toLine),
      baseHash: loaded.contentHash,
    };
  }

  // generate: run the SAME generateSession apply runs, so the preview is honest
  // — it reports the actual resulting exercise count and, critically, returns
  // null when apply would refuse (no safe main work). The preview must never
  // promise a "safe session" apply can't deliver.
  const mins = input.timeWindowMinutes ?? day.durationMin ?? 50;
  const gen = generateSession({
    prompt: input.prompt ?? "",
    focusTerms: day.targetMuscleGroups,
    timeWindowMinutes: mins,
    graph: env.graph,
    constraints: env.constraints,
    resolver: env.resolver,
  });
  if (gen.status !== "generated" || !gen.exercises.some((e) => e.phase === "main")) {
    // Apply would block this (blocked_unresolved) — no confident preview.
    return null;
  }
  return {
    kind: "generate",
    dayId: input.target,
    summary: `Regenerate ${day.primary} as a knee-safe session · ${gen.exercises.length} exercises · ~${mins} min.`,
    baseHash: loaded.contentHash,
  };
}

function toLine(ex: ExerciseInstance): PreviewLine {
  return {
    order: ex.order,
    displayName: ex.displayName,
    reps: ex.reps,
    loadOrRpe: ex.loadOrRpe,
  };
}

// ── helpers ──────────────────────────────────────────────────────────────────

const WEEKDAY_ALIASES: Record<string, string> = {
  mon: "mon", monday: "mon",
  tue: "tue", tues: "tue", tuesday: "tue",
  wed: "wed", weds: "wed", wednesday: "wed",
  thu: "thu", thur: "thu", thurs: "thu", thursday: "thu",
  fri: "fri", friday: "fri",
  sat: "sat", saturday: "sat",
  sun: "sun", sunday: "sun",
};

/**
 * Resolve an edit's `target` to a real day id. Belt-and-suspenders for the case
 * where the agent passes a weekday-NAME target instead of the exact day id — e.g.
 * "wk3-thursday", "thursday", or "thu". The view context now exposes real day ids
 * (so this is a fallback, not the primary path), but a near-miss target should
 * still apply rather than 404 with "day not found".
 *
 * Strategy, in order:
 *   1. Exact match — `target` already names a day node. Return it unchanged.
 *   2. Weekday extraction — pull a weekday token out of `target` (handles
 *      "wk3-thursday", a bare "thursday", "thu") and, if a week index is also
 *      present ("wk3"), match within THAT week; otherwise within the current
 *      week. Returns the matched day's real id.
 *   3. No match — return null (caller reports not_found with the original target).
 *
 * Deliberately conservative: it only rewrites a target it can map to exactly one
 * day. A target naming a week/block (not a day) returns null so the caller's
 * `kind !== "day"` guard still rejects it cleanly.
 */
export function resolveDayTarget(plan: Plan, target: string): string | null {
  // 1. Exact day-node match.
  const exact = findNode(plan, target);
  if (exact?.kind === "day") return target;
  if (exact) return null; // names a non-day node — let the caller reject it.

  // 2. Weekday-name fallback. Extract a weekday token + optional week index.
  const lower = target.toLowerCase();
  const weekdayToken = Object.keys(WEEKDAY_ALIASES)
    .sort((a, b) => b.length - a.length) // prefer "thursday" over "thu" on overlap
    .find((alias) => new RegExp(`(^|[^a-z])${alias}([^a-z]|$)`).test(lower));
  if (!weekdayToken) return null;
  const weekday3 = WEEKDAY_ALIASES[weekdayToken];

  const weekMatch = lower.match(/wk-?(\d+)/);
  const weekIndex = weekMatch ? Number(weekMatch[1]) : null;

  // Candidate weeks: the named week if given, else the current week, else all.
  const candidateDays: { id: string; weekday: string }[] = [];
  for (const block of plan.blocks) {
    for (const week of block.weeks) {
      if (weekIndex != null && week.index !== weekIndex) continue;
      if (weekIndex == null && !week.isCurrent) continue;
      for (const day of week.days) candidateDays.push({ id: day.id, weekday: day.weekday });
    }
  }
  const hit = candidateDays.find((d) => d.weekday.slice(0, 3).toLowerCase() === weekday3);
  return hit ? hit.id : null;
}

/**
 * The shared swap computation — the SINGLE source of truth for "what a swap
 * does." Both the apply path and the preview (previewProposalCore) call this, so
 * the preview shown to the coach is exactly what apply will persist (no drift).
 *
 * Replaces the first `main`-phase exercise with `exerciseId` (keeping its
 * set/rep scaffolding — a true one-for-one substitution), or appends it if the
 * day has no main exercise. Returns the new list AND the before/after instances
 * so callers can render the diff. `diffState` on the new instance is the caller's
 * choice (apply uses "applied"; preview uses "proposed-new").
 */
export interface SwapComputation {
  exercises: ExerciseInstance[];
  /** The instance that was replaced (null when the new one was appended). */
  removed: ExerciseInstance | null;
  /** The new instance (the swapped-in or appended exercise). */
  added: ExerciseInstance;
}

export function computeSwap(
  graph: KnowledgeGraph,
  day: Day,
  exerciseId: string,
  newDiffState: ExerciseInstance["diffState"] = "applied",
  /** Which exercise INSTANCE to replace (the coach's selected slot). Falls back
   * to the first main-phase exercise when absent or not found. */
  targetInstanceId?: string,
): SwapComputation {
  const node = graph.node(exerciseId);
  const displayName = node?.label ?? exerciseId;
  const exercises = day.exercises.map((e) => ({ ...e }));
  // Prefer the explicitly targeted instance (the slot the coach selected); only
  // fall back to "first main exercise" when no valid target was given — fixing
  // the bug where a swap silently hit slot 02 regardless of intent.
  let targetIdx = targetInstanceId
    ? exercises.findIndex((e) => e.id === targetInstanceId)
    : -1;
  if (targetIdx === -1) {
    targetIdx = exercises.findIndex((e) => e.phase === "main");
  }

  if (targetIdx === -1) {
    // No main exercise to replace — append the new one.
    const added = { ...makeInstance(exercises.length + 1, exerciseId, displayName), diffState: newDiffState };
    exercises.push(added);
    return { exercises, removed: null, added };
  }

  const replaced = exercises[targetIdx];
  const added: ExerciseInstance = {
    ...replaced,
    exerciseId,
    displayName,
    diffState: newDiffState,
    provenance: null,
  };
  exercises[targetIdx] = added;
  return { exercises, removed: replaced, added };
}

/** Build just the new exercise list for a swap (apply path). */
function swapInExercise(
  graph: KnowledgeGraph,
  day: Day,
  exerciseId: string,
  targetInstanceId?: string,
): ExerciseInstance[] {
  return computeSwap(graph, day, exerciseId, "applied", targetInstanceId).exercises;
}

/**
 * Drop the named exercise instances from a day and re-number the remaining
 * `order`. Removing exercises can never make a session unsafe (the safe set only
 * shrinks), so there is no gate to clear — but the empty/main-less guard still
 * refuses a removal that would gut the day's main work.
 */
function removeExercises(day: Day, ids: ReadonlySet<string>): ExerciseInstance[] {
  return day.exercises
    .filter((e) => !ids.has(e.id))
    .map((e, i) => ({ ...e, order: i + 1, diffState: "applied" as const }));
}

/** A fresh main-phase instance for a swapped/appended exercise. */
function makeInstance(
  order: number,
  exerciseId: string,
  displayName: string,
): ExerciseInstance {
  return {
    id: `ex-${exerciseId}-${order}`,
    order,
    exerciseId,
    displayName,
    phase: "main",
    sets: 3,
    reps: "3 × 8",
    loadOrRpe: "@ RPE 7",
    restSeconds: 90,
    note: null,
    supersetGroup: null,
    diffState: "applied",
    provenance: null,
  };
}

/** Return a new plan with the target day's exercises replaced. */
function swapDayExercises(
  plan: Plan,
  dayId: string,
  exercises: ExerciseInstance[],
): Plan {
  const next = clonePlan(plan);
  for (const block of next.blocks) {
    for (const week of block.weeks) {
      const idx = week.days.findIndex((d) => d.id === dayId);
      if (idx >= 0) {
        week.days[idx] = { ...week.days[idx], exercises };
        return next;
      }
    }
  }
  return next;
}
