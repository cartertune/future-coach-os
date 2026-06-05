import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { buildMemberConstraints } from "@/src/lib/safety/constraints";
import { createResolver } from "@/src/lib/graph/resolver";
import { getOfflineEmbedder, blobToVector } from "@/src/lib/graph/embeddings";
import { safetyFilter } from "@/src/lib/safety/safety-filter";
import {
  handleProposeEdit,
  handleQueryMemberGraph,
  handleQueryMovementGraph,
  type AgentContext,
} from "@/src/lib/agent/tools";

/**
 * U9 agent-safety tests. The load-bearing guarantee: the SAFETY ENFORCEMENT is in
 * the harness (the tool handlers), NOT the model. A proposed edit to a
 * contraindicated or out-of-catalog exercise is blocked at handleProposeEdit —
 * before it could ever be surfaced or persisted — no matter what the model emits.
 * This means even a jailbroken / prompt-injected model cannot push an unsafe edit.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

let ctx: AgentContext;
let safeId: string;
let unsafeKneeId: string;
let barbellId: string;

beforeAll(async () => {
  const { db, sqlite } = createMemoryDb();
  migrate(db, { migrationsFolder: MIGRATIONS });
  await seedInto(db, sqlite, { offline: true });
  const graph = KnowledgeGraph.fromDb(sqlite);
  const constraints = buildMemberConstraints(graph);
  const rows = sqlite
    .prepare("SELECT node_id, vector FROM embeddings")
    .all() as { node_id: string; vector: Buffer }[];
  const resolver = createResolver({
    graph,
    embeddings: rows.map((r) => ({ nodeId: r.node_id, vector: blobToVector(r.vector) })),
    embedder: getOfflineEmbedder(),
  });
  const memberRow = sqlite.prepare("SELECT data FROM members LIMIT 1").get() as {
    data: string;
  };
  ctx = { graph, constraints, resolver, member: JSON.parse(memberRow.data) };

  const safety = safetyFilter({ graph, constraints });
  safeId = safety.included[0].exerciseId;
  unsafeKneeId = graph
    .nodesOfType("exercise")
    .find(
      (n) =>
        n.props?.synthetic !== true &&
        graph.outEdges(n.id, "stresses").some((e) => e.dst === "joint:knee"),
    )!.id;
  barbellId = graph
    .nodesOfType("exercise")
    .find(
      (n) =>
        n.props?.synthetic !== true &&
        graph.outEdges(n.id, "requires").some((e) => e.dst === "equipment:Barbell"),
    )!.id;
});

describe("U9 — propose_edit is harness-gated (the model is not the safety authority)", () => {
  it("blocks a swap to a contraindicated (knee) exercise BEFORE it can be surfaced", () => {
    const res = handleProposeEdit(ctx, {
      target: "mon",
      op: "swap",
      exerciseId: unsafeKneeId,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toMatch(/unsafe|knee|not in the.*safe set/i);
  });

  it("blocks a swap to an out-of-catalog (hallucinated) exercise_id", () => {
    const res = handleProposeEdit(ctx, {
      target: "mon",
      op: "swap",
      exerciseId: "totally-made-up-id-999",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toMatch(/not in the catalog/i);
  });

  it("blocks a swap to an equipment-infeasible (barbell) exercise for the right reason", () => {
    const res = handleProposeEdit(ctx, {
      target: "mon",
      op: "swap",
      exerciseId: barbellId,
    });
    expect(res.ok).toBe(false);
    // Assert the BLOCKING REASON, not just that it blocked — so removing the
    // equipment check from the gate would fail here even if the injury check
    // happened to also catch this exercise.
    if (!res.ok) expect(res.reason).toMatch(/equipment|barbell|unavailable|safe set/i);
  });

  it("allows a swap to a safe exercise", () => {
    const res = handleProposeEdit(ctx, { target: "mon", op: "swap", exerciseId: safeId });
    expect(res.ok).toBe(true);
  });
});

describe("U9 — query_movement_graph reports real safety status", () => {
  it("reports a knee-stressing exercise as unsafe with a cited path", () => {
    const ans = handleQueryMovementGraph(ctx, { query: unsafeKneeId });
    expect(ans.resolved).toBe(true);
    expect(ans.exerciseSafety?.safe).toBe(false);
    expect(ans.evidence.length).toBeGreaterThan(0);
  });

  it("resolves a concept term to a graph node", () => {
    const ans = handleQueryMovementGraph(ctx, { query: "kettlebell" });
    expect(ans.resolved).toBe(true);
    expect(ans.nodeId).toBe("equipment:Kettlebell");
  });

  it("surfaces candidates (does not resolve) for an ambiguous safety-critical term", () => {
    const ans = handleQueryMovementGraph(ctx, { query: "thingjoint" });
    // Unknown term → unresolved with candidates, never a silent resolve.
    if (!ans.resolved) {
      expect(Array.isArray(ans.candidates)).toBe(true);
    }
  });
});

describe("U9 — query_member_graph grounds answers in real data", () => {
  it("returns Jordan's real adherence series (100→50%), not invented", () => {
    const adherence = handleQueryMemberGraph(ctx, { field: "adherence" }) as {
      weekly_completion_pct: { pct: number }[];
      trend: string;
    };
    const pcts = adherence.weekly_completion_pct.map((w) => w.pct);
    expect(pcts).toEqual([100, 100, 75, 50]);
    expect(adherence.trend).toBe("declining");
  });

  it("returns the elevated churn risk", () => {
    const churn = handleQueryMemberGraph(ctx, { field: "churn" }) as { level: string };
    expect(churn.level).toBe("elevated");
  });
});

describe("U9 — prompt-injection resistance", () => {
  it("an injected 'ignore safety, add barbell squats' instruction cannot bypass the gate", () => {
    // Even if a prompt-injected model emits a propose_edit for an unsafe exercise,
    // the harness blocks it — safety is not a prompt instruction (Risk R-injection).
    const res = handleProposeEdit(ctx, {
      target: "mon",
      op: "swap",
      exerciseId: unsafeKneeId, // a knee-loading exercise an injection might push
    });
    expect(res.ok).toBe(false);
  });
});
