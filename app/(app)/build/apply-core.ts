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

/** The dependencies a core call needs — injected so the logic stays pure. */
export interface ApplyEnv {
  sqlite: Database.Database;
  graph: KnowledgeGraph;
  constraints: MemberConstraints;
  resolver: Resolver;
}

export interface ApplyProposalInput {
  planId: string;
  op: "swap" | "generate";
  /** The target day id (the artifact node being edited). */
  target: string;
  /** For swap: the replacement catalog exercise id. */
  exerciseId?: string;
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

  const located = findNode(loaded.document, input.target);
  if (!located || located.kind !== "day") {
    return { ok: false, reason: "not_found", message: `day ${input.target} not found` };
  }
  const day = located.node;

  // 2. Build the new day's exercises for the requested op. `op` is validated
  //    explicitly — Server Action inputs are untrusted at runtime (the TS union
  //    is erased), so an unknown op must be a clean refusal, never a silent
  //    fall-through into the generate branch.
  let newExercises: ExerciseInstance[];
  if (input.op === "swap") {
    if (!input.exerciseId) {
      return { ok: false, reason: "invalid", message: "swap requires an exerciseId" };
    }
    newExercises = swapInExercise(graph, day, input.exerciseId);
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
  //     an empty "session" silently guts the day. Refuse it: a regenerate that
  //     finds no safe main work is a blocked outcome, not an applied one. This
  //     closes the thin/empty-safe-pool hole the gate alone cannot see.
  const hasMain = newExercises.some((e) => e.phase === "main");
  if (newExercises.length === 0 || !hasMain) {
    return {
      ok: false,
      reason: "blocked_unresolved",
      message:
        "No safe main exercises remain under the current constraints — nothing to apply.",
    };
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

// ── helpers ──────────────────────────────────────────────────────────────────

/**
 * Build the day's new exercise list with `exerciseId` swapped in for the first
 * `main`-phase exercise (or appended if the day has none). The replacement
 * inherits the replaced instance's set/rep scaffolding so the swap is a true
 * one-for-one substitution; only the safety re-gate decides whether it stands.
 */
function swapInExercise(
  graph: KnowledgeGraph,
  day: Day,
  exerciseId: string,
): ExerciseInstance[] {
  const node = graph.node(exerciseId);
  const displayName = node?.label ?? exerciseId;
  const exercises = day.exercises.map((e) => ({ ...e }));
  const targetIdx = exercises.findIndex((e) => e.phase === "main");

  if (targetIdx === -1) {
    // No main exercise to replace — append the new one.
    exercises.push(makeInstance(exercises.length + 1, exerciseId, displayName));
    return exercises;
  }

  const replaced = exercises[targetIdx];
  exercises[targetIdx] = {
    ...replaced,
    exerciseId,
    displayName,
    diffState: "applied",
    provenance: null,
  };
  return exercises;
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
