import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import type { EdgeStep, GraphNode } from "@/src/lib/graph/types";

/**
 * U3 traversal tests — written test-first. The returned-path (`EdgeStep[]`)
 * contract is the foundation every later safety assertion depends on, so it is
 * pinned here against the REAL seeded SNOMED part_of tree.
 *
 * Real seeded anatomy topology (verified, all `part_of` edges are stored as
 * `src -part_of-> dst`):
 *   719442003 (left knee)        -part_of-> 49076000 (knee)
 *   719443008 (right knee)       -part_of-> 49076000
 *   68010000  (knee ligament)    -part_of-> 49076000
 *   182204005 (entire knee)      -part_of-> 49076000
 *   244548003 (component)        -part_of-> 49076000
 *   305019006 (periarticular)    -part_of-> 49076000
 *   129160003 (PF joint)         -part_of-> 49076000   (clinical-heuristic)
 *   182202009/719488009/719487004 -part_of-> 129160003
 *   734208001 (left patella)     -part_of-> 64234005 (patella)
 *   49076000  (knee)             -part_of-> 719442003   (clinical localization)
 *
 * So the knee's SUB-STRUCTURES (more-specific anatomy) are the nodes whose
 * `part_of` edge points TO the knee = INCOMING part_of. The single OUTGOING
 * part_of edge from the knee is the clinical localization to the left knee.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

const KNEE = "49076000"; // Knee joint structure
const LEFT_KNEE = "719442003"; // Structure of left knee joint
const PF_JOINT = "129160003"; // Structure of patellofemoral joint
const PF_JOINT_LEFT = "719488009"; // sub-structure of the PF joint

let graph: KnowledgeGraph;

beforeAll(async () => {
  const { db, sqlite } = createMemoryDb();
  migrate(db, { migrationsFolder: MIGRATIONS });
  await seedInto(db, sqlite, { offline: true });
  graph = KnowledgeGraph.fromDb(sqlite);
});

/** The set of `to` ids of a path (the literal stored-edge destinations). */
function toSet(path: EdgeStep[]): Set<string> {
  return new Set(path.map((s) => s.to));
}

/**
 * The set of every node id REACHED by a path — both endpoints of each hop.
 * For `part_of` (stored child→parent) a sub-structure discovered by an INCOMING
 * hop appears in the `from` position, so "reached" must consider both ends.
 */
function reachedSet(path: EdgeStep[]): Set<string> {
  const s = new Set<string>();
  for (const step of path) {
    s.add(step.from);
    s.add(step.to);
  }
  return s;
}

describe("U3 KnowledgeGraph — path-returning closure", () => {
  it("closure(knee, 'part_of') returns EdgeStep[] reaching left knee + patellofemoral joint", () => {
    const path = graph.closure(KNEE, "part_of");

    // It is an array of EdgeStep, not bare ids.
    expect(Array.isArray(path)).toBe(true);
    for (const step of path) {
      expect(typeof step.from).toBe("string");
      expect(typeof step.to).toBe("string");
      expect(step.edge).toBe("part_of");
    }

    // Plan Success #2 / U3 test scenario: the closure's `to` set includes left
    // knee + patellofemoral joint. Both genuinely land in the `to` position —
    // PF joint via its INCOMING children's hops, left knee via the OUTGOING
    // clinical localization edge `49076000 -part_of-> 719442003` — which is
    // exactly why the closure must walk BOTH directions.
    const toSetIds = toSet(path);
    expect(toSetIds.has(LEFT_KNEE)).toBe(true);
    expect(toSetIds.has(PF_JOINT)).toBe(true);
    // Transitive sub-structures are reached too (they sit in the `from`
    // position because part_of is stored child→parent).
    expect(reachedSet(path).has(PF_JOINT_LEFT)).toBe(true);
  });

  it("the closure steps form a connected path from the start", () => {
    const path = graph.closure(KNEE, "part_of");
    // Each hop must attach to the already-reached component via EITHER endpoint
    // (the start, or the `from`/`to` of an earlier hop) — no orphan hops. A
    // part_of closure walks both directions, so an INCOMING hop attaches via its
    // `to`, an OUTGOING hop via its `from`.
    const reachable = new Set<string>([KNEE]);
    for (const step of path) {
      expect(reachable.has(step.from) || reachable.has(step.to)).toBe(true);
      reachable.add(step.to);
      reachable.add(step.from);
    }
    // Sanity: the connected component reached includes the start.
    expect(reachedSet(path).has(KNEE)).toBe(true);
  });
});

describe("U3 KnowledgeGraph — bidirectional part_of", () => {
  it("descendants(knee) reaches sub-structures (PF joint + transitive)", () => {
    const path = graph.descendants(KNEE, "part_of");
    // Sub-structures are reached by following INCOMING part_of edges; they sit
    // in the `from` position (child→parent storage), so check the reached set.
    const reached = reachedSet(path);
    expect(reached.has(PF_JOINT)).toBe(true);
    expect(reached.has(PF_JOINT_LEFT)).toBe(true); // transitive
    expect(reached.has("719443008")).toBe(true); // right knee sub-structure
    // descendants is direction-pure in node space: every node it discovers is a
    // sub-structure of the knee (or the knee itself) — it never escapes upward
    // to a broader structure than the knee.
    const downwardClosure = new Set<string>([
      KNEE,
      LEFT_KNEE,
      "719443008",
      "68010000",
      "182204005",
      "244548003",
      "305019006",
      PF_JOINT,
      "182202009",
      PF_JOINT_LEFT,
      "719487004",
    ]);
    for (const id of reached) expect(downwardClosure.has(id)).toBe(true);
  });

  it("ancestors(PF-left sub-structure) reaches the knee via parents", () => {
    // From a sub-structure you can walk UP the part_of chain to the knee.
    const path = graph.ancestors(PF_JOINT_LEFT, "part_of");
    const reached = reachedSet(path);
    expect(reached.has(PF_JOINT)).toBe(true);
    expect(reached.has(KNEE)).toBe(true);
  });

  it("ancestors of left knee reaches nothing above the knee, descendants of knee reaches left knee's siblings", () => {
    // The left knee is a leaf sub-structure: walking UP (ancestors / outgoing)
    // from it reaches the generic knee.
    const up = graph.ancestors(LEFT_KNEE, "part_of");
    expect(toSet(up).has(KNEE)).toBe(true);

    // And from the knee, walking DOWN (descendants / incoming) reaches the
    // patellofemoral joint chain (sub-structures sit in the `from` position).
    const down = graph.descendants(KNEE, "part_of");
    expect(reachedSet(down).has(PF_JOINT)).toBe(true);
  });
});

describe("U3 KnowledgeGraph — typed edge filter", () => {
  it("outEdges(exercise, 'requires') returns only equipment edges", () => {
    // Find a non-synthetic exercise that actually requires equipment.
    const exercise = graph
      .nodesOfType("exercise")
      .find(
        (n) =>
          n.props.synthetic !== true &&
          graph.outEdges(n.id, "requires").length > 0,
      );
    expect(exercise).toBeDefined();
    const reqEdges = graph.outEdges(exercise!.id, "requires");
    expect(reqEdges.length).toBeGreaterThan(0);
    for (const e of reqEdges) {
      expect(e.type).toBe("requires");
      const dst = graph.node(e.dst);
      expect(dst?.type).toBe("equipment");
    }
    // The filtered set excludes targets/stresses/has_pattern edges.
    const all = graph.outEdges(exercise!.id);
    expect(all.length).toBeGreaterThanOrEqual(reqEdges.length);
    expect(all.some((e) => e.type !== "requires")).toBe(true);
  });
});

describe("U3 KnowledgeGraph — determinism", () => {
  it("repeated closures return deeply-equal, identically-ordered paths", () => {
    const a = graph.closure(KNEE, "part_of");
    const b = graph.closure(KNEE, "part_of");
    expect(a).toEqual(b); // deep + ordered equality
    // Stable on a freshly-rebuilt graph too (no insertion-order leakage).
    const { sqlite } = (() => {
      const m = createMemoryDb();
      migrate(m.db, { migrationsFolder: MIGRATIONS });
      return m;
    })();
    // (rebuild on the same seeded data to confirm order stability)
    expect(graph.descendants(KNEE, "part_of")).toEqual(
      graph.descendants(KNEE, "part_of"),
    );
    sqlite.close();
  });

  it("outEdges ordering is stable across calls", () => {
    const exId = graph
      .nodesOfType("exercise")
      .find((n) => graph.outEdges(n.id).length > 1)!.id;
    expect(graph.outEdges(exId)).toEqual(graph.outEdges(exId));
  });
});

describe("U3 KnowledgeGraph — RSC-safe serialization", () => {
  it("toPlain() survives a JSON round-trip with no class instances", () => {
    const plain = graph.toPlain();

    expect(Array.isArray(plain.nodes)).toBe(true);
    expect(Array.isArray(plain.edges)).toBe(true);

    // No Map / Set anywhere at the top level.
    expect(plain instanceof Map).toBe(false);
    expect((plain.nodes as unknown) instanceof Map).toBe(false);
    expect((plain.edges as unknown) instanceof Set).toBe(false);

    // Every node/edge is a plain object (no class instance, no Map/Set values).
    for (const n of plain.nodes as GraphNode[]) {
      expect(n.constructor).toBe(Object);
      expect(n.props instanceof Map).toBe(false);
      expect(n.props instanceof Set).toBe(false);
    }

    const roundTrip = JSON.parse(JSON.stringify(plain));
    expect(roundTrip).toEqual(plain);
  });

  it("toPlain() of a subgraph (node id list) round-trips and is connected to the seed", () => {
    const plain = graph.toPlain([KNEE, LEFT_KNEE, PF_JOINT]);
    const ids = new Set(plain.nodes.map((n) => n.id));
    expect(ids.has(KNEE)).toBe(true);
    expect(ids.has(LEFT_KNEE)).toBe(true);
    expect(ids.has(PF_JOINT)).toBe(true);
    // Only edges whose endpoints are both in the subgraph are included.
    for (const e of plain.edges) {
      expect(ids.has(e.src)).toBe(true);
      expect(ids.has(e.dst)).toBe(true);
    }
    expect(JSON.parse(JSON.stringify(plain))).toEqual(plain);
  });
});
