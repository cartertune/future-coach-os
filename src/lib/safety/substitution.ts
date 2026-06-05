/**
 * Equipment substitution by TRAVERSAL (U5, Risk R5).
 *
 * When an exercise is dropped for an unavailable equipment requirement, we find
 * an equivalent the member CAN do — by walking the graph, never by embedding
 * similarity. A barbell bench press and a barbell curl look similar in embedding
 * space but are not substitutes; shared movement-pattern + muscle overlap +
 * `requires ⊆ owned` is what actually makes one exercise a stand-in for another.
 *
 * Algorithm:
 *   candidates = exercises sharing ≥1 `has_pattern` movement pattern with the
 *                dropped exercise AND overlapping ≥1 muscle group,
 *   filtered to those whose every `requires` target ∈ ownedEquipment,
 *   that are themselves safe (not injury-excluded, not synthetic, not disliked),
 *   ranked by muscle-overlap count (then priority_tier, then id for determinism).
 */

import type { KnowledgeGraph } from "../graph/knowledge-graph";
import type { EdgeStep } from "../graph/types";
import type { Substitution } from "../provenance/prov-o";
import type { MemberConstraints } from "./constraints";

/** Is every equipment this exercise requires owned by the member? */
export function equipmentFeasible(
  graph: KnowledgeGraph,
  exerciseId: string,
  owned: ReadonlySet<string>,
): boolean {
  return graph
    .outEdges(exerciseId, "requires")
    .every((e) => owned.has(e.dst));
}

/** Muscle-group set for an exercise (from node props, the catalog source of truth). */
function muscleGroups(graph: KnowledgeGraph, exerciseId: string): Set<string> {
  const mg = graph.node(exerciseId)?.props?.muscle_groups;
  return new Set(Array.isArray(mg) ? (mg as string[]) : []);
}

/** Movement-pattern node ids an exercise has. */
function patterns(graph: KnowledgeGraph, exerciseId: string): string[] {
  return graph.outEdges(exerciseId, "has_pattern").map((e) => e.dst);
}

export interface SubstitutionContext {
  /** Predicate: is this candidate exercise itself safe to surface? */
  isSafe: (exerciseId: string) => boolean;
}

export function findSubstitute(
  graph: KnowledgeGraph,
  droppedId: string,
  constraints: MemberConstraints,
  ctx: SubstitutionContext,
): Substitution | null {
  const droppedPatterns = new Set(patterns(graph, droppedId));
  const droppedMuscles = muscleGroups(graph, droppedId);
  if (droppedPatterns.size === 0) return null;

  type Scored = { id: string; overlap: number; tier: number; sharedPattern: string };
  const scored: Scored[] = [];

  for (const ex of graph.nodesOfType("exercise")) {
    if (ex.id === droppedId) continue;
    if (ex.props?.synthetic === true) continue; // never substitute in a synthetic
    if (!ctx.isSafe(ex.id)) continue;
    if (!equipmentFeasible(graph, ex.id, constraints.ownedEquipment)) continue;

    // Must share a movement pattern (the structural equivalence).
    const sharedPattern = patterns(graph, ex.id).find((p) => droppedPatterns.has(p));
    if (!sharedPattern) continue;

    // Must overlap on muscles (so it trains the same thing).
    const exMuscles = muscleGroups(graph, ex.id);
    let overlap = 0;
    for (const m of exMuscles) if (droppedMuscles.has(m)) overlap++;
    if (overlap === 0) continue;

    const tier = Number(ex.props?.priority_tier ?? 99);
    scored.push({ id: ex.id, overlap, tier, sharedPattern });
  }

  if (scored.length === 0) return null;

  // Rank: most muscle overlap, then better (lower) priority tier, then id.
  scored.sort(
    (a, b) => b.overlap - a.overlap || a.tier - b.tier || a.id.localeCompare(b.id),
  );
  const best = scored[0];

  // Build the provenance path: the shared-pattern membership of both exercises +
  // the substitute's equipment edges (proof it's feasible). Captured from the
  // real edges, not reconstructed.
  const path: EdgeStep[] = [
    { from: droppedId, edge: "has_pattern", to: best.sharedPattern },
    { from: best.id, edge: "has_pattern", to: best.sharedPattern },
    ...graph.outEdges(best.id, "requires").map((e) => ({
      from: best.id,
      edge: "requires" as const,
      to: e.dst,
    })),
  ];

  const patternLabel = graph.node(best.sharedPattern)?.label ?? best.sharedPattern;
  const origLabel = graph.node(droppedId)?.label ?? droppedId;
  const subLabel = graph.node(best.id)?.label ?? best.id;

  return {
    originalId: droppedId,
    substituteId: best.id,
    reason: `${origLabel} → ${subLabel} via shared movement pattern "${patternLabel}" + ${best.overlap} shared muscle group(s); requires only owned equipment`,
    path,
  };
}
