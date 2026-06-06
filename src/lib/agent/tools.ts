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
  op: z.enum(["swap", "generate"]).describe("swap one exercise, or generate a session"),
  exerciseId: z.string().optional().describe("For swap: the replacement catalog exercise id"),
  prompt: z.string().optional().describe("For generate: the session prompt"),
  timeWindowMinutes: z.number().optional().describe("For generate: the time window"),
});

export type QueryMovementGraphInput = z.infer<typeof queryMovementGraphInput>;
export type QueryMemberGraphInput = z.infer<typeof queryMemberGraphInput>;
export type ProposeEditInput = z.infer<typeof proposeEditInput>;

// ── Handler context ──────────────────────────────────────────────────────────

export interface AgentContext {
  graph: KnowledgeGraph;
  constraints: MemberConstraints;
  resolver: Resolver;
  /** Member-context payload (the verbatim member-context.json), for retrieval. */
  member: Record<string, unknown>;
}

// ── query_movement_graph ─────────────────────────────────────────────────────

export interface MovementGraphAnswer {
  resolved: boolean;
  nodeId?: string;
  label?: string;
  /** If the query was an exercise, whether it is currently safe + why-not. */
  exerciseSafety?: { safe: boolean; reason?: string };
  /** Evidence node ids the UI can highlight. */
  evidence: string[];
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
    const safety = safetyFilter({ graph: ctx.graph, constraints: ctx.constraints });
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
    const gate = gateChildExercises(ctx.graph, ctx.constraints, [probe]);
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
  | { ok: true; target: string; op: "swap"; exerciseId: string }
  | { ok: true; op: "generate"; target: string; prompt: string; timeWindowMinutes: number }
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
    const gate = gateChildExercises(ctx.graph, ctx.constraints, [probe]);
    if (!gate.safe) {
      return { ok: false, blocked: true, reason: gate.reason };
    }
    return { ok: true, target: input.target, op: "swap", exerciseId: input.exerciseId };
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
  query_movement_graph:
    "Inspect the movement/clinical knowledge graph. Call this BEFORE proposing ANY exercise substitution to verify the replacement is not contraindicated and is in the member's safe set. Also use it to resolve a free-text term (e.g. 'knee', 'kettlebell') to a graph concept.",
  query_member_graph:
    "Retrieve the member's context (adherence, sleep, injuries, morning brief, churn risk, goals, equipment). Call this to ground any answer about the member in their real data — never invent member facts.",
  propose_edit:
    "Propose an edit to the training plan (swap an exercise, or generate a session for a day). REQUIRES coach approval. Only call after a query_movement_graph safety check for any exercise you introduce. An unsafe proposal is blocked by the harness.",
} as const;
