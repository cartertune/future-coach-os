/**
 * Workout/session generator (U7) — the PRD's Workout Generator, folded in as the
 * Day-level generation path (Reconciliation C9).
 *
 * Turns a prompt + time window into a structured session (warmup / main /
 * cooldown with sets/reps/rest) drawn ONLY from the safety-filtered candidate set
 * (U5), with a provenance trace. The LLM never sees the raw catalog and is never
 * asked to judge safety (Risk R1): this module resolves intent, runs the
 * deterministic safety filter, and sequences the already-safe set. The agent
 * (U9) only narrates/justifies the result.
 *
 * Unresolved-intent guard: if the prompt intent can't be resolved (U4 ABSTAIN),
 * the generator returns `blocked_unresolved` with candidates rather than silently
 * producing an empty session — the cascade (U8) surfaces it for coach
 * clarification.
 */

import type { KnowledgeGraph } from "../graph/knowledge-graph";
import type { Resolver } from "../graph/resolver";
import type { MemberConstraints } from "../safety/constraints";
import { safetyFilter, type SafetyResult } from "../safety/safety-filter";
import type { ExerciseInstance, SessionPhase } from "./model";

export interface GenerateInput {
  prompt: string;
  timeWindowMinutes: number;
  graph: KnowledgeGraph;
  constraints: MemberConstraints;
  resolver: Resolver;
  /**
   * Concept terms the prompt asks to focus on (muscle/pattern). The agent (U9)
   * extracts these from the prompt; for direct calls the caller may pass them.
   * If omitted, the generator derives a coarse focus from the prompt text.
   */
  focusTerms?: string[];
  /** Explicit exclusion terms ("exclude deadlifts"). */
  excludeTerms?: string[];
  /**
   * Exercise ids excluded by the active catalog mode (every expanded exercise in
   * core mode; empty in expanded mode). Forwarded to the safety filter so
   * out-of-catalog exercises are never generated, and subtracted from the
   * scarcity denominator so "N of M available" stays honest. Read live per
   * request by the caller; omitted in tests/direct calls means "full catalog".
   */
  disabledIds?: ReadonlySet<string>;
}

export interface GeneratedSession {
  status: "generated";
  exercises: ExerciseInstance[];
  /** The underlying safety decision (included/excluded/substitutions + trace). */
  safety: SafetyResult;
  /** True when the safe pool was thin relative to the catalog (surfaced to the coach). */
  scarcity: { safeCount: number; catalogCount: number; thin: boolean };
}

export interface BlockedSession {
  status: "blocked_unresolved";
  reason: string;
  candidates: { nodeId: string; label: string }[];
}

export type GenerateResult = GeneratedSession | BlockedSession;

/** A safe pool below this fraction of the catalog is "thin" (surfaced to coach). */
const SCARCITY_FRACTION = 0.5;

/** Rough seconds an exercise instance consumes (work + rest), for time-fit. */
function instanceSeconds(
  graph: KnowledgeGraph,
  exerciseId: string,
  sets: number,
  repsPerSet: number,
  restSeconds: number,
): number {
  const repDur = Number(graph.node(exerciseId)?.props?.estimated_rep_duration ?? 3);
  const workPerSet = Math.max(repDur, 1) * repsPerSet;
  return sets * (workPerSet + restSeconds);
}

function muscleGroups(graph: KnowledgeGraph, exerciseId: string): Set<string> {
  const mg = graph.node(exerciseId)?.props?.muscle_groups;
  return new Set(Array.isArray(mg) ? (mg as string[]) : []);
}

/**
 * Resolve the prompt's focus into target muscle/pattern node ids. Safety-critical
 * terms that ABSTAIN block the whole generation (we never guess an injury term).
 */
function resolveFocus(
  input: GenerateInput,
): { ok: true; focus: Set<string> } | BlockedSession {
  const terms =
    input.focusTerms && input.focusTerms.length > 0
      ? input.focusTerms
      : input.prompt
          .toLowerCase()
          .split(/[^a-z0-9-]+/)
          .filter((w) => w.length > 2);

  const focus = new Set<string>();
  for (const term of terms) {
    const r = input.resolver.resolve(term, {
      activeConstraintNodes: new Set(
        input.constraints.injuries.flatMap((i) => [...i.affectedAnatomy]),
      ),
    });
    if (r.status === "resolved") {
      focus.add(r.node.id);
    } else if (
      (r.status === "unresolved" || r.status === "ambiguous") &&
      "safetyCritical" in r &&
      r.safetyCritical
    ) {
      // A safety-critical focus term we can't place blocks generation — never
      // guess an injury/anatomy term.
      return {
        status: "blocked_unresolved",
        reason: `Couldn't confirm the safety-relevant term "${term}". Please clarify.`,
        candidates: r.candidates.map((c) => ({
          nodeId: c.node.id,
          label: c.node.label,
        })),
      };
    }
    // Non-safety-critical unresolved terms are simply ignored (broad prompt).
  }
  return { ok: true, focus };
}

export function generateSession(input: GenerateInput): GenerateResult {
  const { graph, constraints, timeWindowMinutes } = input;

  // 1. Resolve intent (blocks on a safety-critical ABSTAIN).
  const resolved = resolveFocus(input);
  if ("status" in resolved) return resolved;
  const focus = resolved.focus;

  // 2. Deterministic safety filter — the already-safe candidate set.
  const disabledIds = input.disabledIds ?? new Set<string>();
  const safety = safetyFilter({
    graph,
    constraints,
    disabledIds,
    request: { excludeTerms: input.excludeTerms },
  });
  const safeIds = safety.included.map((i) => i.exerciseId);
  // Scarcity denominator is the ENABLED catalog (KTD-4): a disabled exercise is
  // not part of "how many could be safe", so "5 of 12 enabled" is the honest
  // signal, not "5 of 50 total".
  const catalogCount = graph
    .nodesOfType("exercise")
    .filter((n) => n.props?.synthetic !== true && !disabledIds.has(n.id)).length;

  // 3. Rank the safe set by focus relevance (muscle/pattern overlap), then by a
  // stable id for determinism. Focus is a soft preference, NOT a safety gate.
  const ranked = [...safeIds].sort((a, b) => {
    const sa = focusScore(graph, a, focus);
    const sb = focusScore(graph, b, focus);
    return sb - sa || a.localeCompare(b);
  });

  // 4. Sequence warmup / main / cooldown sized to the time window.
  const exercises = sequence(graph, ranked, timeWindowMinutes);

  const thin = safeIds.length < catalogCount * SCARCITY_FRACTION;
  return {
    status: "generated",
    exercises,
    safety,
    scarcity: { safeCount: safeIds.length, catalogCount, thin },
  };
}

function focusScore(
  graph: KnowledgeGraph,
  exerciseId: string,
  focus: ReadonlySet<string>,
): number {
  if (focus.size === 0) return 0;
  let score = 0;
  const mg = muscleGroups(graph, exerciseId);
  for (const f of focus) {
    // focus may be a muscle node id ("muscle:quads") → check membership.
    const label = graph.node(f)?.label;
    if (label && mg.has(label)) score += 2;
    if (graph.outEdges(exerciseId, "has_pattern").some((e) => e.dst === f)) score += 1;
    if (graph.outEdges(exerciseId, "targets").some((e) => e.dst === f)) score += 2;
  }
  return score;
}

/**
 * Build the ordered session: a couple of mobility/light picks for warmup, the
 * top focus-ranked picks for main work sized to fit the window, a light cooldown.
 * Time-fit uses estimated_rep_duration so the session fits the requested window.
 */
function sequence(
  graph: KnowledgeGraph,
  rankedSafeIds: string[],
  windowMinutes: number,
): ExerciseInstance[] {
  const budget = windowMinutes * 60;
  const out: ExerciseInstance[] = [];
  let used = 0;
  let order = 1;

  const push = (
    exerciseId: string,
    phase: SessionPhase,
    sets: number,
    reps: number,
    rest: number,
    repsLabel: string,
  ) => {
    const secs = instanceSeconds(graph, exerciseId, sets, reps, rest);
    if (used + secs > budget && phase === "main" && out.some((e) => e.phase === "main")) {
      return false;
    }
    out.push({
      id: `gen-${order}`,
      order: order++,
      exerciseId,
      displayName: graph.node(exerciseId)?.label ?? exerciseId,
      phase,
      sets,
      reps: repsLabel,
      loadOrRpe: phase === "warmup" || phase === "cooldown" ? "BW" : "@ RPE 7",
      restSeconds: rest,
      note: null,
      supersetGroup: null,
      diffState: "current",
      provenance: null,
    });
    used += secs;
    return true;
  };

  // Reserve ~15% of the window for warmup + cooldown combined.
  const warmup = rankedSafeIds.slice(0, 1);
  for (const id of warmup) push(id, "warmup", 1, 8, 20, "1 × 8");

  // Main work: the next focus-ranked picks until the budget is spent.
  for (const id of rankedSafeIds.slice(1)) {
    if (!push(id, "main", 3, 8, 90, "3 × 8")) break;
  }

  // Cooldown: one light pick if any remain.
  const usedIds = new Set(out.map((e) => e.exerciseId));
  const cooldown = rankedSafeIds.find((id) => !usedIds.has(id));
  if (cooldown) push(cooldown, "cooldown", 1, 10, 0, "1 × 10");

  return out;
}
