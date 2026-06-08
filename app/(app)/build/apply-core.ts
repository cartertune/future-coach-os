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
import { buildSingleWorkout } from "@/src/lib/artifact/build-single-workout";
import type { PreviewLine, ProposalPreview } from "@/src/lib/artifact/proposal-types";
import { DAY_FOCUS, resolveDayFocus } from "@/src/lib/artifact/day-focus";

// Re-export so existing importers (actions.ts) keep working from this module.
export type { PreviewLine, ProposalPreview };
// Re-export so the agent tool and tests that import from apply-core keep working.
export { DAY_FOCUS_KEYS } from "@/src/lib/artifact/day-focus";

/** The dependencies a core call needs — injected so the logic stays pure. */
export interface ApplyEnv {
  sqlite: Database.Database;
  graph: KnowledgeGraph;
  constraints: MemberConstraints;
  resolver: Resolver;
  /**
   * Exercise ids excluded by the active catalog mode (every expanded exercise in
   * core mode; empty in expanded mode). The server-side authority: every generate
   * / retarget / swap re-gate here forwards this set, so an out-of-catalog
   * exercise is never produced or persisted — even if a stale client "approved"
   * it. Read live per request by `buildEnv` (actions.ts).
   */
  disabledIds?: ReadonlySet<string>;
  /** The active catalog mode (carried for completeness/consistency; the gate
   * behavior is fully determined by `disabledIds`). */
  catalogMode?: "core" | "expanded";
}

export interface ApplyProposalInput {
  planId: string;
  op: "swap" | "generate" | "remove" | "retarget";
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
  /**
   * For retarget: the named focus the day should become (e.g. "upper", "lower",
   * "push", "core"). Maps deterministically to the day's sessionType/type/label
   * and target muscles (see DAY_FOCUS), then the session is re-derived from those
   * targets. The agent passes the focus word — it does NOT hand-craft labels.
   */
  focus?: string;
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
  const { sqlite, graph, constraints, resolver, disabledIds } = env;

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
      disabledIds,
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
  } else if (input.op === "retarget") {
    // Change WHAT the day is (its spec), then re-derive the session for the new
    // focus. The label/type/targets change AND the exercises regenerate — this is
    // what "make Thursday an upper-body day" actually means (generate alone only
    // swaps exercises and leaves the day labeled LOWER).
    const focus = resolveDayFocus(input.focus);
    if (!focus) {
      return {
        ok: false,
        reason: "invalid",
        message: `retarget requires a known focus (one of: ${Object.keys(DAY_FOCUS).join(", ")})`,
      };
    }
    const gen = generateSession({
      prompt: focus.label,
      focusTerms: focus.targetMuscleGroups,
      timeWindowMinutes: input.timeWindowMinutes ?? day.durationMin ?? 50,
      graph,
      constraints,
      resolver,
      disabledIds,
    });
    if (gen.status !== "generated") {
      return { ok: false, reason: "blocked_unresolved", message: gen.reason };
    }
    newExercises = gen.exercises;
  } else {
    return { ok: false, reason: "invalid", message: `unknown op "${String(input.op)}"` };
  }

  // 3. Server-side safety re-gate (the R1 invariant). Even a "generated" set is
  //    re-validated here — the harness is the authority, not the generator.
  const gate = gateChildExercises(graph, constraints, newExercises, disabledIds);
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

  // 4. Splice the new day into a cloned plan and persist atomically. A retarget
  //    ALSO rewrites the day's identity (label/type/targets) — so the day visibly
  //    becomes e.g. "THU · UPPER" — via the spec patch; other ops touch only the
  //    exercises. The `primary` label is rebuilt from the day's weekday + the
  //    focus suffix so it stays in the "WEEKDAY · FOCUS" shape.
  let specPatch: Partial<Day> | undefined;
  if (input.op === "retarget") {
    const focus = resolveDayFocus(input.focus)!; // validated above
    const weekday = day.primary.split("·")[0]?.trim() || day.weekday.toUpperCase();
    specPatch = { ...focus.patch, primary: `${weekday} · ${focus.labelSuffix}` };
  }
  const nextPlan = swapDayExercises(loaded.document, input.target, newExercises, specPatch);
  const { version } = savePlan(sqlite, {
    plan: nextPlan,
    activity: "apply",
    payload: {
      op: input.op,
      target: input.target,
      exerciseId: input.exerciseId,
      prompt: input.prompt,
      focus: input.focus,
    },
  });

  return { ok: true, plan: nextPlan, version };
}

// ── Create plan ──────────────────────────────────────────────────────────────

export interface CreatePlanInput {
  focus: string;
  durationMin: number;
}

export type CreatePlanResult =
  | { ok: true; planId: string }
  | { ok: false; reason: "blocked_unresolved"; message: string };

/**
 * Generate a new single-workout plan through the safety gate and persist it.
 * Returns the new plan id on success, or a typed refusal when no safe main
 * exercises exist. Persists nothing on refusal.
 */
export function createPlanCore(
  env: ApplyEnv,
  input: CreatePlanInput,
): CreatePlanResult {
  const { sqlite, graph, constraints, resolver, disabledIds } = env;
  const now = new Date();
  const ts = now
    .toISOString()
    .slice(0, 19)
    .replace("T", "-")
    .replace(/:/g, "");
  const slug = input.focus.toLowerCase().replace(/[^a-z]/g, "").slice(0, 8);
  // Append 4 random hex chars so two creates in the same second get distinct ids.
  const rand = Math.floor(Math.random() * 0xffff).toString(16).padStart(4, "0");
  const planId = `workout-${ts}-${slug}-${rand}`;

  const result = buildSingleWorkout({
    graph,
    constraints,
    resolver,
    focus: input.focus,
    durationMin: input.durationMin,
    planId,
    disabledIds,
  });

  if (!result.ok) {
    return { ok: false, reason: result.reason, message: result.message };
  }

  savePlan(sqlite, {
    plan: result.plan,
    activity: "generate",
    payload: { source: "createPlan", focus: input.focus, durationMin: input.durationMin },
  });

  return { ok: true, planId };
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
  op: "swap" | "generate" | "remove" | "retarget";
  target: string;
  exerciseId?: string;
  targetExerciseInstanceId?: string;
  removeExerciseInstanceIds?: string[];
  prompt?: string;
  timeWindowMinutes?: number;
  focus?: string;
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
    if (!gateChildExercises(env.graph, env.constraints, exercises, env.disabledIds).safe) {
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

  if (input.op === "retarget") {
    // Same re-derivation apply runs, so the preview is honest about feasibility.
    const focus = resolveDayFocus(input.focus);
    if (!focus) return null;
    const mins = input.timeWindowMinutes ?? day.durationMin ?? 50;
    const gen = generateSession({
      prompt: focus.label,
      focusTerms: focus.targetMuscleGroups,
      timeWindowMinutes: mins,
      graph: env.graph,
      constraints: env.constraints,
      resolver: env.resolver,
      disabledIds: env.disabledIds,
    });
    if (gen.status !== "generated" || !gen.exercises.some((e) => e.phase === "main")) {
      return null; // apply would block — no confident preview.
    }
    const weekday = day.primary.split("·")[0]?.trim() || day.weekday.toUpperCase();
    return {
      kind: "retarget",
      dayId: input.target,
      fromLabel: day.primary,
      toLabel: `${weekday} · ${focus.labelSuffix}`,
      summary: `Retarget ${day.primary} → ${weekday} · ${focus.labelSuffix} · ${gen.exercises.length} exercises · ~${mins} min.`,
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
    disabledIds: env.disabledIds,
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

/**
 * Return a new plan with the target day's exercises replaced, and — for a
 * retarget — its identity fields (label/type/sessionType/targetMuscleGroups)
 * patched too. `specPatch` is a partial Day; when present its fields overwrite the
 * day's spec so a retargeted day visibly changes (e.g. "THU · LOWER" → "THU ·
 * UPPER"). The day's own id/weekday are preserved (the patch never carries them).
 */
function swapDayExercises(
  plan: Plan,
  dayId: string,
  exercises: ExerciseInstance[],
  specPatch?: Partial<Day>,
): Plan {
  const next = clonePlan(plan);
  for (const block of next.blocks) {
    for (const week of block.weeks) {
      const idx = week.days.findIndex((d) => d.id === dayId);
      if (idx >= 0) {
        week.days[idx] = { ...week.days[idx], ...(specPatch ?? {}), exercises };
        return next;
      }
    }
  }
  return next;
}

