/**
 * Typed coach-agent tools (U9).
 *
 * Tools are DEDICATED and TYPED (never freeform) so the harness keeps an
 * interceptable hook for the safety traversal, the per-child cascade gate, and
 * provenance — the agent proposes, the harness enforces. The model is NEVER the
 * safety authority (Risk R1): `propose_edit` routes every edit through the U5/U8
 * gate before it can be surfaced or persisted.
 *
 * The tool *handlers* here are pure, synchronous, and unit-testable. coach-agent.ts
 * wraps them in AI SDK `tool()` definitions for the streaming loop.
 */

import { z } from "zod";
import type { KnowledgeGraph } from "../graph/knowledge-graph";
import type { EdgeType } from "../graph/types";
import type { Resolver } from "../graph/resolver";
import type { MemberConstraints } from "../safety/constraints";
import { safetyFilter } from "../safety/safety-filter";
import { gateChildExercises } from "../artifact/cascade";
import type { ExerciseInstance } from "../artifact/model";

// ── Tool input schemas (Zod) ─────────────────────────────────────────────────

export const queryMovementGraphInput = z.object({
  /** A concept term ("knee", "kettlebell") OR a catalog exercise id. */
  query: z.string().describe("A concept term or exercise id to inspect"),
});

export const queryMemberGraphInput = z.object({
  field: z
    .enum(["adherence", "sleep", "injuries", "brief", "churn", "goals", "equipment"])
    .describe("Which member-context field to retrieve"),
});

export const proposeEditInput = z.object({
  target: z.string().describe("The artifact node id to edit (a day id)"),
  op: z
    .enum(["swap", "generate", "remove", "retarget"])
    .describe(
      "swap one exercise, generate a session, remove specific exercises, or retarget a day to a new focus (e.g. make it an upper-body day)",
    ),
  exerciseId: z.string().optional().describe("For swap: the replacement catalog exercise id"),
  targetExerciseInstanceId: z
    .string()
    .optional()
    .describe(
      "For swap: the id of the exercise INSTANCE in the day to replace (e.g. the slot the coach selected, like 'gen-5'). If omitted, the first main-phase exercise is replaced. ALWAYS set this to the exercise the coach actually wants changed — the selected cell id is in the view context.",
    ),
  removeExerciseInstanceIds: z
    .array(z.string())
    .optional()
    .describe(
      "For remove: the ids of the exercise INSTANCES to drop from the day (from the view context, e.g. the last 4 exercises' ids). Use this for 'remove these exercises' / 'trim the session' — no full regenerate needed.",
    ),
  focus: z
    .enum(["upper", "lower", "push", "pull", "core"])
    .optional()
    .describe(
      "For retarget: the new focus the day should become. Use this for 'change Thursday to an upper-body day' / 'make this a push day' — it changes the day's LABEL + type + target muscles AND regenerates the session. 'generate' only swaps the exercises and leaves the day labeled as before, so use retarget when the coach wants to change WHAT the day is.",
    ),
  prompt: z.string().optional().describe("For generate: the session prompt"),
  timeWindowMinutes: z.number().optional().describe("For generate/retarget: the time window"),
});

export const listSafeExercisesInput = z.object({
  muscle: z
    .string()
    .optional()
    .describe('Optional muscle/region filter, e.g. "glutes", "hamstrings", "core".'),
  pattern: z
    .string()
    .optional()
    .describe('Optional movement-pattern filter, e.g. "hip-hinge", "squat".'),
  limit: z.number().int().min(1).optional().describe("Max exercises to return (default 15)."),
});

export type QueryMovementGraphInput = z.infer<typeof queryMovementGraphInput>;
export type QueryMemberGraphInput = z.infer<typeof queryMemberGraphInput>;
export type ProposeEditInput = z.infer<typeof proposeEditInput>;
export type ListSafeExercisesInput = z.infer<typeof listSafeExercisesInput>;

// ── Handler context ──────────────────────────────────────────────────────────

export interface AgentContext {
  graph: KnowledgeGraph;
  constraints: MemberConstraints;
  resolver: Resolver;
  /** Member-context payload (the verbatim member-context.json), for retrieval. */
  member: Record<string, unknown>;
  /**
   * Exercise ids excluded by the active catalog mode (every expanded exercise in
   * core mode; empty in expanded mode). Read live per request and threaded into
   * every safety call so the agent never lists, proposes, or verifies an
   * out-of-catalog exercise as safe. Omitted in tests means "full catalog".
   */
  disabledIds?: ReadonlySet<string>;
  /** The active catalog mode, used to word the disabled-rule reason the agent
   * relays ("not in the core catalog"). Omitted defaults to the generic wording. */
  catalogMode?: "core" | "expanded";
}

// ── query_movement_graph ─────────────────────────────────────────────────────

/** One labeled hop of the safety traversal, for the inline path viz. */
export interface SafetyPathStep {
  from: { id: string; label: string };
  edge: string;
  to: { id: string; label: string };
}

export interface MovementGraphAnswer {
  resolved: boolean;
  nodeId?: string;
  label?: string;
  /** If the query was an exercise, whether it is currently safe + why-not. */
  exerciseSafety?: { safe: boolean; reason?: string };
  /** Evidence node ids the UI can highlight. */
  evidence: string[];
  /**
   * The walked safety traversal as labeled steps (the SAME path that justified
   * the verdict), for the inline approval/rejection viz. Present for an exercise
   * safety result; empty for a trivially-safe exercise with no disqualifying path.
   */
  safetyPath?: SafetyPathStep[];
  /** If unresolved/ambiguous, the candidates to surface for clarification. */
  candidates?: { nodeId: string; label: string }[];
}

export function handleQueryMovementGraph(
  ctx: AgentContext,
  input: QueryMovementGraphInput,
): MovementGraphAnswer {
  // If the query is a known exercise id, report its current safety status.
  const exNode = ctx.graph.node(input.query);
  if (exNode?.type === "exercise") {
    // A synthetic/history node (props.synthetic) is NOT a selectable catalog
    // exercise — it can never be a swap target. Say so explicitly so the agent
    // doesn't propose it (and so the answer doesn't contradict the apply gate).
    if (exNode.props?.synthetic === true) {
      return {
        resolved: true,
        nodeId: input.query,
        label: exNode.label,
        exerciseSafety: {
          safe: false,
          reason: `"${exNode.label}" is a workout-history entry, not a selectable catalog exercise — it cannot be used as a swap target`,
        },
        evidence: [input.query],
      };
    }
    // The tool's verdict MUST equal the per-child cascade gate's verdict, or the
    // agent gets told "safe" for an exercise gateChildExercises will reject.
    // "Not in the excluded list" is NOT "safe": an exercise that was never a
    // candidate is neither included nor excluded, yet also not in the safe set.
    // Delegate to the single source of truth — the gate.
    const safety = safetyFilter({
      graph: ctx.graph,
      constraints: ctx.constraints,
      disabledIds: ctx.disabledIds,
      catalogMode: ctx.catalogMode,
    });
    const excluded = safety.excluded.find((e) => e.exerciseId === input.query);
    const probe: ExerciseInstance = {
      id: "probe",
      order: 1,
      exerciseId: input.query,
      displayName: "",
      phase: "main",
      sets: 1,
      reps: "",
      loadOrRpe: "",
      restSeconds: null,
      note: null,
      supersetGroup: null,
      diffState: "proposed-new",
      provenance: null,
    };
    const gate = gateChildExercises(ctx.graph, ctx.constraints, [probe], ctx.disabledIds);
    const labelOf = (id: string) => ctx.graph.node(id)?.label ?? id;
    // The walked path (exercise → anatomy/equipment) as labeled steps — the same
    // traversal that justified the verdict, drawn as the inline approval/rejection
    // viz. A trivially-safe exercise has no disqualifying path → empty.
    const safetyPath: SafetyPathStep[] =
      excluded && excluded.path.length > 0
        ? excluded.path.map((s) => ({
            from: { id: s.from, label: labelOf(s.from) },
            edge: s.edge,
            to: { id: s.to, label: labelOf(s.to) },
          }))
        : [];
    return {
      resolved: true,
      nodeId: input.query,
      label: exNode.label,
      exerciseSafety: gate.safe ? { safe: true } : { safe: false, reason: gate.reason },
      // Cite the excluded traversal path when one exists (injury/equipment);
      // otherwise fall back to the node itself (a not-in-safe-set exercise has no
      // exclusion path because it was never a candidate).
      evidence:
        excluded && excluded.path.length > 0
          ? excluded.path.flatMap((s) => [s.from, s.to])
          : [input.query],
      safetyPath,
    };
  }

  // Otherwise resolve the concept term.
  const r = ctx.resolver.resolve(input.query, {
    activeConstraintNodes: new Set(
      ctx.constraints.injuries.flatMap((i) => [...i.affectedAnatomy]),
    ),
  });
  if (r.status === "resolved") {
    return { resolved: true, nodeId: r.node.id, label: r.node.label, evidence: [r.node.id] };
  }
  if (r.status === "ambiguous" || r.status === "unresolved") {
    return {
      resolved: false,
      evidence: [],
      candidates: r.candidates.map((c) => ({ nodeId: c.node.id, label: c.node.label })),
    };
  }
  return { resolved: false, evidence: [] };
}

// ── list_safe_exercises ──────────────────────────────────────────────────────

export interface SafeExercise {
  exerciseId: string;
  label: string;
  muscleGroups: string[];
  equipment: string[];
}

export interface SafeExercisesAnswer {
  /** Total safe + available exercises (before the limit, after any filter). */
  total: number;
  /** The bounded list of real catalog ids ready to pass to propose_edit. */
  exercises: SafeExercise[];
  /** A note when a filter term didn't resolve (the unfiltered safe set is returned). */
  note?: string;
}

/**
 * Return the member's SAFE + available exercises directly — the antidote to the
 * agent guessing exercise names. REUSES `safetyFilter` (the deterministic safe
 * set, identical to the apply gate's `included`), so it can never disagree with
 * gateChildExercises. Optionally narrows by a muscle or movement-pattern filter;
 * a filter MISS degrades to the full safe set with a note (never blocks). Each
 * row carries the muscle/equipment taxonomy + a real catalog id the agent passes
 * straight to propose_edit — no name-resolution round-trip, no guessing.
 */
export function handleListSafeExercises(
  ctx: AgentContext,
  input: ListSafeExercisesInput,
): SafeExercisesAnswer {
  const safety = safetyFilter({
    graph: ctx.graph,
    constraints: ctx.constraints,
    disabledIds: ctx.disabledIds,
    catalogMode: ctx.catalogMode,
  });
  const labelOf = (id: string) => ctx.graph.node(id)?.label ?? id;
  // Member-derived "safe" wording (don't hardcode "knee-safe" — a future member
  // may have a different injury).
  const injuryLabel =
    ctx.constraints.injuries.map((i) => i.label).join(", ") || "the member's constraints";
  // Resolve safety-critical filter terms under the SAME bars query_movement_graph
  // uses, so a term like "knee" resolves consistently across both tools.
  const activeConstraintNodes = new Set(
    ctx.constraints.injuries.flatMap((i) => [...i.affectedAnatomy]),
  );

  // Enrich each safe exercise with its muscle/equipment taxonomy.
  const enriched: SafeExercise[] = safety.included.map((rec) => ({
    exerciseId: rec.exerciseId,
    label: labelOf(rec.exerciseId),
    muscleGroups: ctx.graph.outEdges(rec.exerciseId, "targets").map((e) => labelOf(e.dst)),
    equipment: ctx.graph.outEdges(rec.exerciseId, "requires").map((e) => labelOf(e.dst)),
  }));

  // Apply each provided filter (muscle via `targets`, pattern via `has_pattern`)
  // as an INTERSECTION — both filters narrow when both are given. A filter that
  // doesn't resolve or matches nothing degrades to the broader set with a note;
  // it never blocks.
  let filtered = enriched;
  const notes: string[] = [];
  const applyFilter = (term: string, edgeTypes: EdgeType[]) => {
    const r = ctx.resolver.resolve(term, { activeConstraintNodes });
    if (r.status !== "resolved") {
      notes.push(`couldn't resolve "${term}"`);
      return;
    }
    const targetId = r.node.id;
    const matches = filtered.filter((ex) =>
      edgeTypes.some((t) => ctx.graph.outEdges(ex.exerciseId, t).some((e) => e.dst === targetId)),
    );
    if (matches.length > 0) {
      filtered = matches;
    } else {
      notes.push(`no safe exercises matched "${term}"`);
    }
  };
  if (input.muscle) applyFilter(input.muscle, ["targets"]);
  if (input.pattern) applyFilter(input.pattern, ["has_pattern"]);

  const note =
    notes.length > 0
      ? `${notes.join("; ")} — showing all available options safe for ${injuryLabel}.`
      : undefined;

  // Clamp the limit defensively (schema enforces int>=1, but never let total and
  // the returned slice disagree, e.g. a 0/negative slip-through emptying the list).
  const limit = Math.max(1, Math.floor(input.limit ?? 15));
  return {
    total: filtered.length,
    exercises: filtered.slice(0, limit),
    note,
  };
}

// ── query_member_graph ───────────────────────────────────────────────────────

export function handleQueryMemberGraph(
  ctx: AgentContext,
  input: QueryMemberGraphInput,
): unknown {
  const m = ctx.member;
  switch (input.field) {
    case "adherence":
      return m.adherence;
    case "sleep":
      return (m.biomarkers as Record<string, unknown> | undefined)?.sleep_hours_last_7_days;
    case "injuries":
      return m.injuries;
    case "brief":
      return m.coach_brief;
    case "churn":
      return (m.coach_brief as Record<string, unknown> | undefined)?.churn_risk;
    case "goals":
      return m.goals;
    case "equipment":
      return m.equipment_available;
  }
}

// ── propose_edit (safety-gated) ──────────────────────────────────────────────

export type ProposeEditResult =
  | { ok: true; target: string; op: "swap"; exerciseId: string; targetExerciseInstanceId?: string }
  | { ok: true; op: "generate"; target: string; prompt: string; timeWindowMinutes: number }
  | { ok: true; op: "remove"; target: string; removeExerciseInstanceIds: string[] }
  | { ok: true; op: "retarget"; target: string; focus: string; timeWindowMinutes: number }
  | { ok: false; blocked: true; reason: string };

/**
 * The harness-level gate on a proposed edit. THIS is where safety is enforced —
 * the model can ask for any edit, but an unsafe one is blocked HERE, before it is
 * surfaced to the coach or persisted (Risk R1/R2). A swap to a contraindicated or
 * out-of-catalog exercise never becomes a reviewable proposal.
 */
export function handleProposeEdit(
  ctx: AgentContext,
  input: ProposeEditInput,
): ProposeEditResult {
  if (input.op === "swap") {
    if (!input.exerciseId) {
      return { ok: false, blocked: true, reason: "swap requires an exerciseId" };
    }
    // Reuse the per-child gate: a single-exercise day stands in for the check.
    const probe: ExerciseInstance = {
      id: "probe",
      order: 1,
      exerciseId: input.exerciseId,
      displayName: "",
      phase: "main",
      sets: 1,
      reps: "",
      loadOrRpe: "",
      restSeconds: null,
      note: null,
      supersetGroup: null,
      diffState: "proposed-new",
      provenance: null,
    };
    const gate = gateChildExercises(ctx.graph, ctx.constraints, [probe], ctx.disabledIds);
    if (!gate.safe) {
      return { ok: false, blocked: true, reason: gate.reason };
    }
    return {
      ok: true,
      target: input.target,
      op: "swap",
      exerciseId: input.exerciseId,
      targetExerciseInstanceId: input.targetExerciseInstanceId,
    };
  }

  if (input.op === "remove") {
    const ids = input.removeExerciseInstanceIds ?? [];
    if (ids.length === 0) {
      return { ok: false, blocked: true, reason: "remove requires removeExerciseInstanceIds" };
    }
    // Removing exercises can never make a session UNSAFE (it only shrinks the
    // set), so there's no safety gate to clear — the harness just carries the ids.
    return { ok: true, op: "remove", target: input.target, removeExerciseInstanceIds: ids };
  }

  if (input.op === "retarget") {
    if (!input.focus) {
      return { ok: false, blocked: true, reason: "retarget requires a focus (upper, lower, push, pull, or core)" };
    }
    // The session is re-derived from the focus at apply time and re-gated there
    // (the safety filter still decides what's safe for the focus) — the proposal
    // just carries the requested focus.
    return {
      ok: true,
      op: "retarget",
      target: input.target,
      focus: input.focus,
      timeWindowMinutes: input.timeWindowMinutes ?? 50,
    };
  }

  // generate: defer to U7 at apply time; the proposal just carries the request.
  return {
    ok: true,
    op: "generate",
    target: input.target,
    prompt: input.prompt ?? "",
    timeWindowMinutes: input.timeWindowMinutes ?? 50,
  };
}

// ── Tool descriptions (prescriptive triggers — Opus under-reaches by default) ─

export const TOOL_DESCRIPTIONS = {
  list_safe_exercises:
    "List the member's SAFE + available catalog exercises (already filtered for their injuries, owned equipment, AND any exercises the coach has turned off). Call this FIRST whenever you need a replacement or alternative exercise — do NOT guess exercise names with query_movement_graph (you can't reliably guess the exact catalog ids, and a guessed name won't reflect what's currently enabled). Optionally filter by `muscle` (e.g. 'glutes') or `pattern` (e.g. 'hip-hinge'). Returns real catalog ids you can pass straight to propose_edit. This is the right way to answer 'replace this with something different' or 'suggest a knee-safe option'.",
  query_movement_graph:
    "Inspect ONE exercise or concept in the movement/clinical graph. Use it to double-check a specific exercise's safety verdict (and see WHY via the traversal), or to resolve a concept term ('knee', 'kettlebell'). To FIND candidate exercises, use list_safe_exercises instead — query_movement_graph resolves concepts, not exercise names, so guessing names here wastes turns.",
  query_member_graph:
    "Retrieve the member's context (adherence, sleep, injuries, morning brief, churn risk, goals, equipment). Call this to ground any answer about the member in their real data — never invent member facts.",
  propose_edit:
    "Propose an edit to the training plan. FOUR ops: 'swap' one exercise for another, 'generate' a fresh session for a day, 'remove' specific exercises, or 'retarget' a day to a new focus. REQUIRES coach approval. For SWAP, set targetExerciseInstanceId to the id of the exercise the coach wants changed (the selected cell id, or the named slot's instance id, from the view context — omitting it swaps the first exercise, usually wrong). For REMOVE (e.g. 'remove the last 4 exercises', 'trim this session'), set removeExerciseInstanceIds to the instance ids to drop (from the view context) — do NOT regenerate the whole day for a removal. For RETARGET (e.g. 'change Thursday to an upper-body day', 'make this a push day'), set op='retarget' and focus to one of upper/lower/push/pull/core — this changes the day's LABEL + type + target muscles AND regenerates the session, so the day visibly becomes e.g. 'THU · UPPER'. Use retarget (NOT generate) whenever the coach wants to change WHAT a day is; generate only swaps the exercises and leaves the label unchanged. Only propose an exercise from list_safe_exercises (or one you verified safe). An unsafe proposal is blocked by the harness.",
} as const;
