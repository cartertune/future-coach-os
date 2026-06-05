/**
 * Member constraints derived from the graph (U5).
 *
 * The safety filter reasons over a small typed structure rather than re-querying
 * the graph for every exercise. `buildMemberConstraints` walks the member's
 * sub-graph once and produces it.
 *
 * The load-bearing subtlety is the ANATOMY BRIDGE. Exercises in the catalog
 * `stresses` plain catalog joint nodes (`joint:knee`). The member injury, by
 * contrast, localizes to SNOMED structures (`719442003` left knee) and its
 * part_of closure (generic knee `49076000`, patellofemoral joint `129160003`,
 * sub-structures). For a left-knee injury to actually catch an exercise tagged
 * `joint:knee`, the injured-anatomy set must contain BOTH:
 *   1. the SNOMED part_of closure of every affected structure, AND
 *   2. every catalog joint string that SKOS-maps into that closure (so
 *      `joint:knee` is included because `knee -exactMatch-> 49076000`).
 * Without (2) the hierarchy is silently flattened and the requirement
 * "sub-structures count too" fails (Risk R3).
 */

import type { KnowledgeGraph } from "../graph/knowledge-graph";
import { SKOS_MAPS } from "../graph/ontology/skos-maps";

/** A single active injury with its fully-expanded affected-anatomy node set. */
export interface InjuryConstraint {
  injuryId: string;
  label: string;
  /**
   * Every node id an exercise must NOT `stresses` to stay safe: the SNOMED
   * closure of the affected structures PLUS the catalog joint nodes that bridge
   * into that closure via SKOS.
   */
  affectedAnatomy: Set<string>;
  /** Movement-pattern node ids this injury `contraindicated_for` (deep flexion, plyo). */
  contraindicatedPatterns: Set<string>;
}

export interface MemberConstraints {
  memberId: string;
  injuries: InjuryConstraint[];
  /** Equipment node ids the member owns (an exercise must `requires ⊆ this`). */
  ownedEquipment: Set<string>;
  /** Disliked exercise NAMES (free text, e.g. "Deadlift", "Burpees"). */
  dislikes: string[];
}

/**
 * Resolve the member id and owned-equipment set from the graph. The member
 * (`mbr_*`) is seeded as an edge endpoint (`mbr_... -available_to_member->
 * equipment:*`) rather than a standalone node, so we discover it by scanning the
 * INCOMING `available_to_member` edges on the equipment nodes (those ARE nodes).
 */
function resolveMemberOwnership(graph: KnowledgeGraph): {
  memberId: string;
  ownedEquipment: Set<string>;
} {
  const owned = new Set<string>();
  let memberId = "";
  for (const eq of graph.nodesOfType("equipment")) {
    for (const e of graph.inEdges(eq.id, "available_to_member")) {
      owned.add(eq.id);
      if (!memberId) memberId = e.src;
    }
  }
  if (!memberId) {
    throw new Error(
      "buildMemberConstraints: no `available_to_member` edges found — member not seeded?",
    );
  }
  return { memberId, ownedEquipment: owned };
}

/**
 * Catalog joint/anatomy node ids whose SKOS term maps into `snomedSet`. This is
 * the bridge from the SNOMED closure back to the catalog joints that exercises
 * actually `stresses`.
 */
function catalogJointsForClosure(
  graph: KnowledgeGraph,
  snomedSet: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  for (const m of SKOS_MAPS) {
    if (!snomedSet.has(m.snomedCode)) continue;
    // The SKOS term is the plain anatomy word; the catalog joint node id is
    // `joint:<term>`. Only add it if that node exists.
    const jointId = `joint:${m.term}`;
    if (graph.node(jointId)) out.push(jointId);
  }
  return out;
}

export function buildMemberConstraints(graph: KnowledgeGraph): MemberConstraints {
  const { memberId, ownedEquipment } = resolveMemberOwnership(graph);

  // --- Injuries: each injury node the member node points at, OR every injury
  // node in the graph (single member → injuries are the member's). Injuries are
  // typed 'injury'. ---
  const injuries: InjuryConstraint[] = [];
  for (const inj of graph.nodesOfType("injury")) {
    // Only the MEMBER's injuries are constraints. SNOMED condition concepts
    // (e.g. 430725003 PFPS) are also typed `injury` but are ontology nodes
    // (`sourced:'SNOMED'`) — they carry the clinical contraindication edges but
    // are not themselves a member injury to filter against.
    if (inj.props?.sourced !== "member-context") continue;
    // Affected SNOMED structures = the direct `affects` targets, expanded via
    // their part_of closure (both directions — sub-structures AND parents).
    const affectsTargets = graph.outEdges(inj.id, "affects").map((e) => e.dst);
    const snomed = new Set<string>();
    for (const t of affectsTargets) {
      snomed.add(t);
      for (const step of graph.closure(t, "part_of")) {
        snomed.add(step.from);
        snomed.add(step.to);
      }
    }
    // Bridge: add the catalog joint nodes that map into that SNOMED set.
    const affectedAnatomy = new Set<string>(snomed);
    for (const j of catalogJointsForClosure(graph, snomed)) affectedAnatomy.add(j);

    // Contraindicated movement patterns come from the linked clinical concept
    // (the injury `exactMatch`-es the SNOMED condition, which is the src of the
    // `contraindicated_for` edges).
    const contraindicatedPatterns = new Set<string>();
    const conceptIds = [
      inj.id,
      ...graph.outEdges(inj.id, "exactMatch").map((e) => e.dst),
    ];
    for (const cid of conceptIds) {
      for (const e of graph.outEdges(cid, "contraindicated_for")) {
        contraindicatedPatterns.add(e.dst);
      }
    }

    injuries.push({
      injuryId: inj.id,
      label: inj.label,
      affectedAnatomy,
      contraindicatedPatterns,
    });
  }

  // --- Dislikes: the `preference:dislikes` node's props.values. ---
  const dislikesNode = graph.node("preference:dislikes");
  const dislikes = Array.isArray(dislikesNode?.props?.values)
    ? (dislikesNode.props.values as unknown[]).filter(
        (v): v is string => typeof v === "string",
      )
    : [];

  return {
    memberId,
    injuries,
    ownedEquipment,
    dislikes,
  };
}

/** Count of distinct active constraints (injuries + equipment limit + dislikes). */
export function totalConstraintCount(c: MemberConstraints): number {
  // 1 per injury, 1 for the equipment-availability limit (if any owned set is a
  // real restriction), 1 per dislike.
  return c.injuries.length + (c.ownedEquipment.size > 0 ? 1 : 0) + c.dislikes.length;
}
