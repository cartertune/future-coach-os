/**
 * U3 — typed node/edge unions and the EdgeStep path type.
 *
 * These string-literal unions mirror EXACTLY what the U2 seed writes into the
 * `nodes.type` / `edges.type` columns. The KnowledgeGraph (knowledge-graph.ts)
 * loads the 2-table store into these typed shapes; everything downstream
 * (resolver U4, safety filter U5, agent U9) reasons over them.
 *
 * NodeType strings written by the seed:
 *   exercise | muscle | joint | movement_pattern | equipment   (KG1 catalog)
 *   injury | signal | goal | preference | coach_brief           (KG2 member)
 * SNOMED concepts are seeded with `type: 'joint'` (anatomy) or `'injury'`
 * (the PFPS concept) — there is no literal `snomed_concept` row type — so the
 * union carries `snomed_concept` only as a forward-compatible label and is
 * widened with `(string & {})` so an unexpected seed type never crashes load.
 *
 * EdgeType strings written by the seed:
 *   targets | stresses | requires | has_pattern                 (catalog)
 *   part_of                                                       (anatomy tree)
 *   affects | contraindicated_for                                (clinical)
 *   exactMatch | closeMatch | broadMatch | relatedMatch          (SKOS)
 *   available_to_member                                           (member↔equipment)
 */

/** Node `type` values. Widened so an unforeseen seed type loads (never throws). */
export type NodeType =
  | "exercise"
  | "muscle"
  | "joint"
  | "movement_pattern"
  | "equipment"
  | "injury"
  | "signal"
  | "goal"
  | "preference"
  | "coach_brief"
  | "snomed_concept"
  // eslint-disable-next-line @typescript-eslint/ban-types
  | (string & {});

/** Edge `type` values. Widened so an unforeseen seed type loads (never throws). */
export type EdgeType =
  | "targets"
  | "stresses"
  | "requires"
  | "has_pattern"
  | "part_of"
  | "contraindicated_for"
  | "affects"
  | "available_to_member"
  | "exactMatch"
  | "closeMatch"
  | "broadMatch"
  | "relatedMatch"
  // eslint-disable-next-line @typescript-eslint/ban-types
  | (string & {});

/** A graph node, as held in memory and as serialized to plain JSON. */
export interface GraphNode {
  id: string;
  type: NodeType;
  label: string;
  props: Record<string, unknown>;
}

/** A graph edge. `id` is the SQLite autoincrement rowid (absent for test fixtures). */
export interface GraphEdge {
  id?: number;
  src: string;
  dst: string;
  type: EdgeType;
  props: Record<string, unknown>;
}

/**
 * One literal hop in a traversal: `from -edge-> to`, exactly as the edge is
 * stored in the graph (`from === edge.src`, `to === edge.dst`). A walked path is
 * an ordered `EdgeStep[]`. Returning the path (not a bare id set) is what makes
 * provenance free for U5 — every hop is the evidence for a decision.
 *
 * NOTE on direction: an EdgeStep always reflects the stored edge orientation.
 * When a traversal walks an edge "in reverse" (e.g. `descendants` over
 * `part_of`, which moves from a parent toward its children by following
 * INCOMING edges), the emitted step is still `{from: child, edge, to: parent}` —
 * the real edge — so the path can be replayed against the graph verbatim. The
 * *frontier* (which node we expand next) is tracked separately by the walker.
 */
export interface EdgeStep {
  from: string;
  edge: EdgeType;
  to: string;
}

/** RSC-boundary-safe serialization of a (sub)graph: plain arrays only. */
export interface PlainGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}
