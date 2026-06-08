/**
 * The safety filter (U5) — the heart of the assessment.
 *
 * Safety is a DETERMINISTIC GRAPH TRAVERSAL, never an LLM judgment (Risk R1).
 * This module is pure graph code: it never consults a model. It excludes unsafe
 * exercises and substitutes equipment alternatives by walking typed edges, and
 * emits the walked path as provenance AS IT GOES (Risk R7) — so the trace is the
 * actual evidence, not a plausible reconstruction.
 *
 * A pure exported function over `(graph, constraints, candidates, request)` so
 * Vitest imports it with zero Next/React coupling.
 */

import type { KnowledgeGraph } from "../graph/knowledge-graph";
import type { EdgeStep } from "../graph/types";
import type {
  ExcludedRecord,
  IncludedRecord,
  SafetyTrace,
  Substitution,
} from "../provenance/prov-o";
import type { MemberConstraints } from "./constraints";
import { totalConstraintCount } from "./constraints";
import { equipmentFeasible, findSubstitute } from "./substitution";

export interface SafetyRequest {
  /**
   * Resolved exclusion terms (exercise names or substrings) the coach asked to
   * drop, e.g. ["deadlift"]. Matched case-insensitively against exercise labels.
   */
  excludeTerms?: string[];
}

export interface SafetyFilterArgs {
  graph: KnowledgeGraph;
  constraints: MemberConstraints;
  /** Candidate exercise ids to consider. Defaults to all real (non-synthetic) exercises. */
  candidateIds?: string[];
  /**
   * Exercise ids excluded from the candidate pool by the active CATALOG MODE.
   * In "core" mode this is every non-core (expanded) exercise; in "expanded" mode
   * it is empty. Excluded with a first-class `disabled` rule (not silently
   * dropped), so the gate and the agent tools report them as "not in the active
   * catalog", not as a confusing not-in-safe-set absence. Computed live per call
   * by the caller from the catalog mode; the filter stays pure and never touches
   * the DB.
   */
  disabledIds?: ReadonlySet<string>;
  /**
   * The active catalog mode, used only to word the `disabled` rule's reason
   * string ("not in the core catalog (expanded mode is off)"). Does NOT affect
   * which ids are excluded — that is fully determined by `disabledIds`.
   */
  catalogMode?: "core" | "expanded";
  request?: SafetyRequest;
}

export interface SafetyResult {
  included: IncludedRecord[];
  excluded: ExcludedRecord[];
  substitutions: Substitution[];
  trace: SafetyTrace;
}

/** All real (non-synthetic) exercise node ids. */
function realExerciseIds(graph: KnowledgeGraph): string[] {
  return graph
    .nodesOfType("exercise")
    .filter((n) => n.props?.synthetic !== true)
    .map((n) => n.id);
}

/**
 * Injury check: does this exercise stress injured anatomy, or use a
 * contraindicated movement pattern? Returns the disqualifying path if so
 * (captured from the real edges), else null.
 */
function injuryExclusion(
  graph: KnowledgeGraph,
  exerciseId: string,
  constraints: MemberConstraints,
): { reason: string; path: EdgeStep[] } | null {
  for (const inj of constraints.injuries) {
    // (a) stresses an injured-anatomy node (includes the SKOS-bridged catalog joints).
    for (const e of graph.outEdges(exerciseId, "stresses")) {
      if (inj.affectedAnatomy.has(e.dst)) {
        const anatLabel = graph.node(e.dst)?.label ?? e.dst;
        return {
          reason: `stresses ${anatLabel}, within the ${inj.label} affected region`,
          path: [{ from: exerciseId, edge: "stresses", to: e.dst }],
        };
      }
    }
    // (b) uses a contraindicated movement pattern (deep knee flexion, plyometrics).
    for (const e of graph.outEdges(exerciseId, "has_pattern")) {
      if (inj.contraindicatedPatterns.has(e.dst)) {
        const patLabel = graph.node(e.dst)?.label ?? e.dst;
        // The path cites BOTH the exercise→pattern membership and the
        // injury→pattern contraindication, so the trace shows the full reason.
        const contraindEdge = graph
          .outEdges(inj.injuryId, "contraindicated_for")
          .find((c) => c.dst === e.dst);
        const conceptEdge = graph
          .outEdges(inj.injuryId, "exactMatch")
          .flatMap((m) =>
            graph
              .outEdges(m.dst, "contraindicated_for")
              .filter((c) => c.dst === e.dst)
              .map((c) => ({ via: m.dst, c })),
          )[0];
        const path: EdgeStep[] = [
          { from: exerciseId, edge: "has_pattern", to: e.dst },
        ];
        if (contraindEdge) {
          path.push({ from: inj.injuryId, edge: "contraindicated_for", to: e.dst });
        } else if (conceptEdge) {
          path.push({ from: inj.injuryId, edge: "exactMatch", to: conceptEdge.via });
          path.push({ from: conceptEdge.via, edge: "contraindicated_for", to: e.dst });
        }
        return {
          reason: `uses contraindicated movement pattern "${patLabel}" under ${inj.label}`,
          path,
        };
      }
    }
  }
  return null;
}

export function safetyFilter({
  graph,
  constraints,
  candidateIds,
  disabledIds,
  catalogMode,
  request,
}: SafetyFilterArgs): SafetyResult {
  const candidates = candidateIds ?? realExerciseIds(graph);
  const disabled = disabledIds ?? new Set<string>();
  const excludeTerms = (request?.excludeTerms ?? []).map((t) => t.toLowerCase());
  const dislikeTerms = constraints.dislikes.map((d) => d.toLowerCase());

  const included: IncludedRecord[] = [];
  const excluded: ExcludedRecord[] = [];
  const substitutions: Substitution[] = [];

  // First pass: classify every candidate. We need the safe-set membership to be
  // computable for the substitution step, so we record exclusions as we go.
  const excludedIds = new Set<string>();

  for (const exId of candidates) {
    const node = graph.node(exId);
    if (!node) continue;
    const label = (node.label ?? "").toLowerCase();

    // Synthetic exercises render in history but are never a generator pick.
    if (node.props?.synthetic === true) {
      excluded.push({
        exerciseId: exId,
        rule: "synthetic",
        reason: "synthetic history entry, not a generator candidate",
        path: [],
      });
      excludedIds.add(exId);
      continue;
    }

    // Excluded by the active catalog mode (core mode → expanded exercises are out
    // of pool). Fires before the safety gates so the catalog-scope reason
    // surfaces (an exercise can be both out-of-catalog AND injury-unsafe; "not in
    // the active catalog" is the more actionable verdict). First-class rule, not a
    // silent pool subtraction — the gate and the agent tools report it explicitly.
    if (disabled.has(exId)) {
      excluded.push({
        exerciseId: exId,
        rule: "disabled",
        reason:
          catalogMode === "core"
            ? `"${node.label}" is not in the core catalog (expanded mode is off)`
            : `"${node.label}" is not in the active catalog`,
        path: [],
      });
      excludedIds.add(exId);
      continue;
    }

    // Explicit coach exclusion (e.g. "exclude deadlifts").
    const hitExclude = excludeTerms.find((t) => label.includes(t));
    if (hitExclude) {
      excluded.push({
        exerciseId: exId,
        rule: "explicit_exclusion",
        reason: `matches coach exclusion "${hitExclude}"`,
        path: [],
      });
      excludedIds.add(exId);
      continue;
    }

    // Member dislike (Deadlift, Burpees).
    const hitDislike = dislikeTerms.find((t) => label.includes(t));
    if (hitDislike) {
      excluded.push({
        exerciseId: exId,
        rule: "preference",
        reason: `member dislikes "${hitDislike}"`,
        path: [],
      });
      excludedIds.add(exId);
      continue;
    }

    // Injury exclusion (the graph traversal — the graded core).
    const injury = injuryExclusion(graph, exId, constraints);
    if (injury) {
      excluded.push({
        exerciseId: exId,
        rule: "injury",
        reason: injury.reason,
        path: injury.path,
      });
      excludedIds.add(exId);
      continue;
    }

    // Equipment exclusion (every `requires` must be owned).
    if (!equipmentFeasible(graph, exId, constraints.ownedEquipment)) {
      const missing = graph
        .outEdges(exId, "requires")
        .filter((e) => !constraints.ownedEquipment.has(e.dst));
      excluded.push({
        exerciseId: exId,
        rule: "equipment",
        reason: `requires unavailable equipment: ${missing
          .map((e) => graph.node(e.dst)?.label ?? e.dst)
          .join(", ")}`,
        path: missing.map((e) => ({ from: exId, edge: "requires" as const, to: e.dst })),
      });
      excludedIds.add(exId);
      continue;
    }

    // Survived every gate → included, with the (trivial) safe path.
    included.push({
      exerciseId: exId,
      reasons: ["passed injury, equipment, exclusion and preference gates"],
      path: [],
    });
  }

  // Second pass: for equipment-excluded exercises, try a traversal substitution
  // into the safe set. `isSafe` = not excluded by anything above.
  const isSafe = (id: string) => !excludedIds.has(id);
  for (const rec of excluded) {
    if (rec.rule !== "equipment") continue;
    const sub = findSubstitute(graph, rec.exerciseId, constraints, { isSafe });
    if (sub) substitutions.push(sub);
  }

  const trace: SafetyTrace = { included, excluded, substitutions };
  return { included, excluded, substitutions, trace };
}

/**
 * C3 constraint count for the UI. Union semantics, fresh at query time. The
 * artifact tree (U6) doesn't exist yet, so scoping is by an optional in-scope
 * exercise-id set: PLAN-level (no scope) = all distinct active constraints; a
 * scoped call counts only constraints that actually affect the passed exercises.
 * U10 wires the real zoom scopes.
 */
export function constraintsInScope(
  graph: KnowledgeGraph,
  constraints: MemberConstraints,
  scopeExerciseIds?: Iterable<string>,
): number {
  if (!scopeExerciseIds) return totalConstraintCount(constraints);

  const ids = [...scopeExerciseIds];
  let count = 0;

  // Injuries that affect any in-scope exercise.
  for (const inj of constraints.injuries) {
    const affects = ids.some((exId) => {
      const stressesInjured = graph
        .outEdges(exId, "stresses")
        .some((e) => inj.affectedAnatomy.has(e.dst));
      const contraPattern = graph
        .outEdges(exId, "has_pattern")
        .some((e) => inj.contraindicatedPatterns.has(e.dst));
      return stressesInjured || contraPattern;
    });
    if (affects) count++;
  }

  // Equipment limit in scope if any in-scope exercise needs unowned equipment.
  const equipInScope = ids.some(
    (exId) => !equipmentFeasible(graph, exId, constraints.ownedEquipment),
  );
  if (equipInScope) count++;

  // Dislikes in scope if any in-scope exercise label matches one.
  for (const d of constraints.dislikes) {
    const dl = d.toLowerCase();
    if (ids.some((exId) => (graph.node(exId)?.label ?? "").toLowerCase().includes(dl))) {
      count++;
    }
  }

  return count;
}
