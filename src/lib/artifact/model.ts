/**
 * The periodized training artifact (U6) — the central editable object.
 *
 * Plan → Block → Week → Day → ExerciseInstance. This is the EXTENSION beyond the
 * PRD's single workout (Reconciliation C2): a coach builds and revises a member's
 * plan at any level, and edits cascade (U8).
 *
 * The load-bearing design is the SPEC / DERIVED split. Every level carries an
 * editable `spec` (the "why" — intent, constraints, targets) separate from its
 * derived children (the concrete sessions/exercises produced from that spec).
 * A cascade edits a spec, then RE-DERIVES the descendant derived layers. Without
 * this split there is nothing to re-derive from.
 *
 * Arrays are ordered lists of `{id, ...}` objects so the custom differ (diff.ts)
 * can key children by stable id rather than numeric index (Risk R13).
 */

import type { ProvenanceChain } from "../provenance/projection";

// ── Exercise instance (leaf) ───────────────────────────────────────────────

/** Where an exercise sits in the session structure. */
export type SessionPhase = "warmup" | "main" | "cooldown";

/** The diff state used by the UI to render proposed changes (mockup parity). */
export type DiffState =
  | "current"
  | "proposed-old"
  | "proposed-new"
  | "applied"
  | "rejected";

export interface ExerciseInstance {
  id: string;
  /** 1-based order within its day. */
  order: number;
  /** FK to a catalog exercise node id. */
  exerciseId: string;
  /** Display name (the catalog label, or a synthesized name). */
  displayName: string;
  phase: SessionPhase;
  sets: number;
  /** Human reps string, e.g. "4 × 5" or "3 × 10/side". */
  reps: string;
  /** Load or RPE string, e.g. "@ RPE 7" or "BW". */
  loadOrRpe: string;
  restSeconds: number | null;
  note: string | null;
  /** Superset grouping tag, e.g. "SS·A". */
  supersetGroup: string | null;
  diffState: DiffState;
  provenance: ProvenanceChain | null;
}

// ── Day ────────────────────────────────────────────────────────────────────

export type DayType = "strength" | "cardio" | "mobility" | "rest";
export type SessionType =
  | "strength_lower"
  | "strength_upper"
  | "cardio_easy"
  | "mobility"
  | "rest";

/** A status chip rendered on the day cell. */
export interface DayChip {
  label: string;
  severity: "flag" | "decline" | "constraint" | "safe" | "elevated";
}

/** The editable spec layer for a day. */
export interface DaySpec {
  intent: string | null;
}

export interface Day {
  id: string;
  /** Mon..Sun. */
  weekday: string;
  spec: DaySpec;
  type: DayType;
  sessionType: SessionType;
  /** Display label, e.g. "MON · LOWER". */
  primary: string;
  durationMin: number;
  targetMuscleGroups: string[];
  isFlagged: boolean;
  chip: DayChip | null;
  note: string | null;
  /** Derived: exercises grouped warmup/main/cooldown (ordered by `order`). */
  exercises: ExerciseInstance[];
  provenance: ProvenanceChain | null;
}

// ── Week ─────────────────────────────────────────────────────────────────────

export interface WeekSpec {
  intent: string | null;
}

export interface Week {
  id: string;
  /** 1-based index within its block. */
  index: number;
  label: string;
  spec: WeekSpec;
  summary: string;
  /** Volume/density bars (relative heights) for the mockup week strip. */
  densityBars: number[];
  status: "done" | "current" | "deload" | "planned";
  isCurrent: boolean;
  days: Day[];
  provenance: ProvenanceChain | null;
}

// ── Block ────────────────────────────────────────────────────────────────────

export type BlockStatus =
  | "complete"
  | "current"
  | "conditional"
  | "planned"
  | "deload";

export interface BlockSpec {
  /** The editable "why" of the block — the cascade entry point. */
  intent: string;
  /** Constraint pill labels surfaced on the block. */
  constraints: string[];
}

export interface Block {
  id: string;
  /** 1-based index within the plan. */
  index: number;
  /** e.g. "01 BASE", "02 ACCUMULATION". */
  name: string;
  spec: BlockSpec;
  weekRange: string;
  durationWeeks: number;
  status: BlockStatus;
  progressPct: number;
  isCurrent: boolean;
  weeks: Week[];
  provenance: ProvenanceChain | null;
}

// ── Plan (root) ──────────────────────────────────────────────────────────────

export interface PlanSpec {
  goalSummary: string;
}

export interface Plan {
  id: string;
  memberId: string;
  title: string;
  spec: PlanSpec;
  blocks: Block[];
  provenance: ProvenanceChain | null;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** A node anywhere in the artifact tree, discriminated by `kind`. */
export type ArtifactNode =
  | { kind: "plan"; node: Plan }
  | { kind: "block"; node: Block }
  | { kind: "week"; node: Week }
  | { kind: "day"; node: Day }
  | { kind: "exercise"; node: ExerciseInstance };

/** Stable ordered child-array accessor used by the differ + cascade. */
export function childrenOf(node: ArtifactNode): { id: string }[] {
  switch (node.kind) {
    case "plan":
      return node.node.blocks;
    case "block":
      return node.node.weeks;
    case "week":
      return node.node.days;
    case "day":
      return node.node.exercises;
    case "exercise":
      return [];
  }
}

/** Find a node by id anywhere in the plan (depth-first). Returns its kind+node. */
export function findNode(plan: Plan, id: string): ArtifactNode | null {
  if (plan.id === id) return { kind: "plan", node: plan };
  for (const block of plan.blocks) {
    if (block.id === id) return { kind: "block", node: block };
    for (const week of block.weeks) {
      if (week.id === id) return { kind: "week", node: week };
      for (const day of week.days) {
        if (day.id === id) return { kind: "day", node: day };
        for (const ex of day.exercises) {
          if (ex.id === id) return { kind: "exercise", node: ex };
        }
      }
    }
  }
  return null;
}

/** Deep clone the plan (structuredClone, plain-JSON safe — no class instances). */
export function clonePlan(plan: Plan): Plan {
  return structuredClone(plan);
}

/**
 * Format one exercise as a single display line: "04 · Name · 3×8 · @ RPE 7".
 * The shared formatter used by the proposal card, the center-panel diff, and the
 * agent view-context — so the "what's changing" line reads identically everywhere
 * (previously assembled ad-hoc in three places).
 */
export function formatExerciseLine(ex: {
  order: number;
  displayName: string;
  reps: string;
  loadOrRpe: string;
}): string {
  const order = String(ex.order).padStart(2, "0");
  const parts = [order, ex.displayName, ex.reps, ex.loadOrRpe].filter(
    (p) => p !== "" && p != null,
  );
  return parts.join(" · ");
}
