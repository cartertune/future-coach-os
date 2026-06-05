/**
 * U3 — the KnowledgeGraph class + typed traversal that RETURNS the walked path.
 *
 * Built once from SQLite at boot, the graph is the reasoning surface for the
 * whole app. Traversal helpers return `EdgeStep[]` (the literal hops), not bare
 * id sets, so provenance is free downstream (U5 safety filter, U9 agent).
 *
 * Constraints (from the plan):
 *   - In-memory typed walking, NEVER recursive SQL CTEs — every hop captured
 *     deterministically and unit-testable.
 *   - Deterministic: adjacency is sorted (by dst/src id, then edge type, then
 *     rowid) so repeated traversals return identical, identically-ordered paths.
 *   - Cycle-safe: a visited set guards every walk.
 *   - `toPlain()` is RSC-safe: plain arrays/objects only, no Map/Set/Date/class
 *     instances (Risk R9); a JSON round-trip preserves it.
 *
 * ───────────────────────────────────────────────────────────────────────────
 * part_of DIRECTION CONVENTION (the easiest thing to get backwards — read this)
 * ───────────────────────────────────────────────────────────────────────────
 * Every `part_of` edge is stored as `child -part_of-> parent`
 * (e.g. `719442003 (left knee) -part_of-> 49076000 (knee)`). Therefore, for a
 * given node X:
 *
 *   descendants(X, 'part_of')  — the more-SPECIFIC sub-structures of X.
 *       These are the nodes whose part_of edge points TO X, i.e. we follow
 *       INCOMING part_of edges. From the knee `49076000` this reaches the
 *       patellofemoral joint `129160003` and (transitively) its own
 *       sub-structures.
 *
 *   ancestors(X, 'part_of')    — the broader structures X is part of.
 *       These are reached by following OUTGOING part_of edges. From the
 *       patellofemoral joint this reaches the knee.
 *
 *   closure(X, 'part_of')      — BOTH directions: every sub-structure AND every
 *       parent, transitively. This is what the safety filter needs: a left-knee
 *       injury must catch exercises stressing knee sub-structures (down) AND the
 *       knee localizes to the left knee via a clinical OUTGOING part_of edge
 *       (`49076000 -part_of-> 719442003`), so the left knee is only reachable by
 *       also walking UP. Verified BOTH directions in the traversal tests.
 *
 * For NON-part_of edge types the same primitives apply with the natural reading:
 * `descendants` follows OUTGOING edges of the type (e.g. exercise->equipment via
 * `requires`), `ancestors` follows INCOMING, `closure` follows both.
 *
 * Two edge orientations exist for the SAME relation only for `part_of`, where
 * direction encodes hierarchy. To keep one unambiguous rule:
 *   - `descendants` = "toward the more specific" =
 *        for `part_of`: INCOMING edges  (children point up, so specific is below)
 *        for everything else: OUTGOING edges (the natural forward direction)
 *   - `ancestors`  = the opposite of `descendants`.
 * The convention is centralized in `directionFor()` so it lives in ONE place.
 */

import type Database from "better-sqlite3";
import type {
  EdgeStep,
  EdgeType,
  GraphEdge,
  GraphNode,
  NodeType,
  PlainGraph,
} from "./types";

type SqliteLike = Pick<Database.Database, "prepare">;
type DrizzleLike = { session?: unknown; $client?: SqliteLike };

interface NodeRow {
  id: string;
  type: string;
  label: string;
  props: string | null;
}
interface EdgeRow {
  id: number;
  src: string;
  dst: string;
  type: string;
  props: string | null;
}

/** Which stored-edge endpoint we follow when expanding the frontier. */
type Follow = "out" | "in";

function parseProps(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Deterministic edge comparator: by dst id, then src id, then type, then rowid.
 * Applied to every adjacency list so traversals are stable regardless of the
 * order rows came out of SQLite.
 */
function compareEdges(a: GraphEdge, b: GraphEdge): number {
  if (a.dst !== b.dst) return a.dst < b.dst ? -1 : 1;
  if (a.src !== b.src) return a.src < b.src ? -1 : 1;
  if (a.type !== b.type) return a.type < b.type ? -1 : 1;
  return (a.id ?? 0) - (b.id ?? 0);
}

export class KnowledgeGraph {
  private readonly nodesById: Map<string, GraphNode>;
  /** out[src] = edges leaving src (sorted). */
  private readonly out: Map<string, GraphEdge[]>;
  /** in[dst] = edges entering dst (sorted). */
  private readonly inc: Map<string, GraphEdge[]>;

  private constructor(nodes: GraphNode[], edges: GraphEdge[]) {
    this.nodesById = new Map();
    for (const n of nodes) this.nodesById.set(n.id, n);

    this.out = new Map();
    this.inc = new Map();
    for (const e of edges) {
      (this.out.get(e.src) ?? this.setGet(this.out, e.src)).push(e);
      (this.inc.get(e.dst) ?? this.setGet(this.inc, e.dst)).push(e);
    }
    for (const list of this.out.values()) list.sort(compareEdges);
    for (const list of this.inc.values()) list.sort(compareEdges);
  }

  private setGet(m: Map<string, GraphEdge[]>, k: string): GraphEdge[] {
    const list: GraphEdge[] = [];
    m.set(k, list);
    return list;
  }

  // ── Factories ────────────────────────────────────────────────────────────

  /**
   * Build the graph from the DB by reading ALL nodes + edges into memory once.
   * Accepts either the raw better-sqlite3 handle (`getSqlite()`) or the drizzle
   * client (`getDb()`); the underlying sqlite handle is used for a plain read.
   */
  static fromDb(source: SqliteLike | DrizzleLike): KnowledgeGraph {
    const sqlite = resolveSqlite(source);
    const nodeRows = sqlite
      .prepare("SELECT id, type, label, props FROM nodes")
      .all() as NodeRow[];
    const edgeRows = sqlite
      .prepare("SELECT id, src, dst, type, props FROM edges")
      .all() as EdgeRow[];

    const nodes: GraphNode[] = nodeRows.map((r) => ({
      id: r.id,
      type: r.type as NodeType,
      label: r.label,
      props: parseProps(r.props),
    }));
    const edges: GraphEdge[] = edgeRows.map((r) => ({
      id: r.id,
      src: r.src,
      dst: r.dst,
      type: r.type as EdgeType,
      props: parseProps(r.props),
    }));
    return new KnowledgeGraph(nodes, edges);
  }

  /** Build directly from arrays (tests / fixtures). Inputs are cloned defensively. */
  static fromArrays(nodes: GraphNode[], edges: GraphEdge[]): KnowledgeGraph {
    return new KnowledgeGraph(
      nodes.map((n) => ({ ...n, props: { ...n.props } })),
      edges.map((e) => ({ ...e, props: { ...e.props } })),
    );
  }

  // ── Lookups ──────────────────────────────────────────────────────────────

  node(id: string): GraphNode | undefined {
    return this.nodesById.get(id);
  }

  /** All nodes (insertion order). */
  allNodes(): GraphNode[] {
    return [...this.nodesById.values()];
  }

  /** All nodes of a given type (deterministic, sorted by id). */
  nodesOfType(type: NodeType): GraphNode[] {
    return this.allNodes()
      .filter((n) => n.type === type)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** Outgoing edges from `id`, optionally filtered by edge type. Sorted, copied. */
  outEdges(id: string, type?: EdgeType): GraphEdge[] {
    const list = this.out.get(id) ?? [];
    const filtered = type ? list.filter((e) => e.type === type) : list;
    return filtered.map(cloneEdge);
  }

  /** Incoming edges into `id`, optionally filtered by edge type. Sorted, copied. */
  inEdges(id: string, type?: EdgeType): GraphEdge[] {
    const list = this.inc.get(id) ?? [];
    const filtered = type ? list.filter((e) => e.type === type) : list;
    return filtered.map(cloneEdge);
  }

  // ── Traversal (returns the walked path as EdgeStep[]) ─────────────────────

  /**
   * The more-SPECIFIC closure from `id` over a single edge type.
   * For `part_of` this walks INCOMING edges (children point up → specifics are
   * below); for every other edge type it walks OUTGOING edges (forward).
   * Returns each hop as an EdgeStep in stored-edge orientation.
   */
  descendants(id: string, edgeType: EdgeType): EdgeStep[] {
    return this.bfs(id, [edgeType], directionFor(edgeType, "descendants"));
  }

  /** The opposite direction of `descendants` (broader structures). */
  ancestors(id: string, edgeType: EdgeType): EdgeStep[] {
    return this.bfs(id, [edgeType], directionFor(edgeType, "ancestors"));
  }

  /**
   * The FULL transitive set over an edge type in BOTH directions (sub-structures
   * AND parents). This is what the safety filter needs — see the part_of
   * direction note at the top of this file. Steps from the two directions are
   * concatenated (descendants first, then the ancestor hops not already seen),
   * de-duplicated, and the whole thing is deterministic.
   */
  closure(id: string, edgeType: EdgeType): EdgeStep[] {
    return this.bfs(id, [edgeType], "both");
  }

  /**
   * General typed BFS returning the walked path. Follows the given edge types in
   * the chosen direction (`out` | `in` | `both`). Deterministic and cycle-safe.
   *
   * @param startId    node to start from
   * @param edgeTypes  edge types to traverse (any of); empty = all edge types
   * @param opts.direction  'out' (default) | 'in' | 'both'
   * @param opts.maxDepth   optional hop limit (default: unbounded)
   */
  walk(
    startId: string,
    edgeTypes: EdgeType[],
    opts: { direction?: Follow | "both"; maxDepth?: number } = {},
  ): EdgeStep[] {
    return this.bfs(
      startId,
      edgeTypes,
      opts.direction ?? "out",
      opts.maxDepth,
    );
  }

  /**
   * Breadth-first walk. The FRONTIER moves along the chosen direction(s); the
   * emitted EdgeStep always reflects the stored edge orientation so the path can
   * be replayed verbatim against the graph.
   */
  private bfs(
    startId: string,
    edgeTypes: EdgeType[],
    direction: Follow | "both",
    maxDepth = Number.POSITIVE_INFINITY,
  ): EdgeStep[] {
    const typeSet = edgeTypes.length ? new Set<string>(edgeTypes) : null;
    const path: EdgeStep[] = [];
    if (!this.nodesById.has(startId)) return path;

    const visited = new Set<string>([startId]);
    const emitted = new Set<string>(); // de-dupe identical hops (from|type|to)
    let frontier: string[] = [startId];
    let depth = 0;

    const follows: Follow[] =
      direction === "both" ? ["out", "in"] : [direction];

    while (frontier.length > 0 && depth < maxDepth) {
      const next: string[] = [];
      for (const current of frontier) {
        // Gather candidate edges in a deterministic, direction-aware order.
        const candidates: { edge: GraphEdge; nextNode: string }[] = [];
        for (const f of follows) {
          const list = (f === "out" ? this.out : this.inc).get(current) ?? [];
          for (const edge of list) {
            if (typeSet && !typeSet.has(edge.type)) continue;
            // Frontier moves to the OTHER endpoint of the edge.
            const nextNode = f === "out" ? edge.dst : edge.src;
            candidates.push({ edge, nextNode });
          }
        }
        // `out`/`in` lists are each already sorted; when following BOTH, sort the
        // merged set so the combined order is stable too.
        if (follows.length > 1) {
          candidates.sort((a, b) => compareEdges(a.edge, b.edge));
        }

        for (const { edge, nextNode } of candidates) {
          const key = `${edge.src}|${edge.type}|${edge.dst}`;
          if (!emitted.has(key)) {
            emitted.add(key);
            path.push({ from: edge.src, edge: edge.type, to: edge.dst });
          }
          if (!visited.has(nextNode)) {
            visited.add(nextNode);
            next.push(nextNode);
          }
        }
      }
      frontier = next;
      depth += 1;
    }
    return path;
  }

  // ── Serialization (RSC-boundary safe) ─────────────────────────────────────

  /**
   * Serialize the whole graph, or the subgraph induced by `nodeIds`, to plain
   * JSON: `{ nodes, edges }` with NO Map/Set/Date/class instances. A round-trip
   * through `JSON.parse(JSON.stringify(...))` preserves it exactly (Risk R9).
   * For a subgraph, only edges whose BOTH endpoints are in the set are included.
   */
  toPlain(nodeIds?: Iterable<string>): PlainGraph {
    if (!nodeIds) {
      return {
        nodes: this.allNodes().map(cloneNode),
        edges: this.allEdges().map(cloneEdge),
      };
    }
    const idSet = new Set(nodeIds);
    const nodes: GraphNode[] = [];
    for (const id of idSet) {
      const n = this.nodesById.get(id);
      if (n) nodes.push(cloneNode(n));
    }
    const edges = this.allEdges()
      .filter((e) => idSet.has(e.src) && idSet.has(e.dst))
      .map(cloneEdge);
    return { nodes, edges };
  }

  /** All edges (deterministically ordered). */
  allEdges(): GraphEdge[] {
    const all: GraphEdge[] = [];
    for (const list of this.out.values()) all.push(...list);
    all.sort(compareEdges);
    return all.map(cloneEdge);
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Centralized direction rule (one place so part_of can't get flipped). For
 * `part_of`, "descendants" (sub-structures) follow INCOMING edges because edges
 * are stored child→parent. For every other edge type, "descendants" follow the
 * natural OUTGOING direction.
 */
function directionFor(
  edgeType: EdgeType,
  sense: "descendants" | "ancestors",
): Follow {
  const childToParent = edgeType === "part_of";
  if (sense === "descendants") return childToParent ? "in" : "out";
  return childToParent ? "out" : "in";
}

function cloneNode(n: GraphNode): GraphNode {
  return { id: n.id, type: n.type, label: n.label, props: { ...n.props } };
}

function cloneEdge(e: GraphEdge): GraphEdge {
  const out: GraphEdge = { src: e.src, dst: e.dst, type: e.type, props: { ...e.props } };
  if (e.id !== undefined) out.id = e.id;
  return out;
}

/** Resolve a usable sqlite handle from either a raw handle or a drizzle client. */
function resolveSqlite(source: SqliteLike | DrizzleLike): SqliteLike {
  if (typeof (source as SqliteLike).prepare === "function") {
    return source as SqliteLike;
  }
  const client = (source as DrizzleLike).$client;
  if (client && typeof client.prepare === "function") return client;
  throw new Error(
    "KnowledgeGraph.fromDb: pass a better-sqlite3 handle (getSqlite()) or a drizzle client exposing $client.",
  );
}
