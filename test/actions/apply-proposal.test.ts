import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { buildMemberConstraints, type MemberConstraints } from "@/src/lib/safety/constraints";
import { safetyFilter } from "@/src/lib/safety/safety-filter";
import { createResolver, type Resolver } from "@/src/lib/graph/resolver";
import { getOfflineEmbedder } from "@/src/lib/graph/embeddings";
import { buildJordanPlan } from "@/src/lib/artifact/build-plan";
import { savePlan, loadPlan } from "@/src/lib/db/plan-store";
import { contentHash } from "@/src/lib/artifact/cascade";
import { findNode, type Plan } from "@/src/lib/artifact/model";
import {
  applyProposalCore,
  rejectProposalCore,
  refreshArtifactCore,
  type ApplyEnv,
} from "@/app/(app)/build/apply-core";

/**
 * A-U2 Server Action core tests. The integrity guarantees (test-first):
 *   - apply persists a swap + writes a provenance row;
 *   - apply persists a generate (new safe session);
 *   - a stale baseHash is rejected and does NOT mutate the plan;
 *   - an unsafe / out-of-catalog swap is blocked server-side and never persists,
 *     even when the client "approved" it;
 *   - reject writes a provenance row and leaves the plan byte-identical;
 *   - refresh returns the current persisted plan.
 *
 * The core functions are pure (no Next runtime) so they run in the node project,
 * exactly like the handleProposeEdit tests. The thin "use server" exports in
 * actions.ts wrap these with getGraphKernel/getSqlite.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

const PLAN_ID = "plan-jordan-q3";

let sqlite: Database.Database;
let graph: KnowledgeGraph;
let constraints: MemberConstraints;
let resolver: Resolver;
let env: ApplyEnv;
let safeId: string;
let unsafeKneeId: string;
let targetDayId: string;

beforeEach(async () => {
  const mem = createMemoryDb();
  sqlite = mem.sqlite;
  migrate(mem.db, { migrationsFolder: MIGRATIONS });
  await seedInto(mem.db, sqlite, { offline: true });
  graph = KnowledgeGraph.fromDb(sqlite);
  constraints = buildMemberConstraints(graph);
  resolver = createResolver({ graph, embeddings: [], embedder: getOfflineEmbedder() });
  env = { sqlite, graph, constraints, resolver };

  const safety = safetyFilter({ graph, constraints });
  safeId = safety.included[0].exerciseId;
  unsafeKneeId = graph
    .nodesOfType("exercise")
    .find(
      (n) =>
        n.props?.synthetic !== true &&
        graph.outEdges(n.id, "stresses").some((e) => e.dst === "joint:knee"),
    )!.id;

  // Materialize + persist the initial plan, then pick a training day with
  // exercises as the swap/generate target.
  const plan = buildJordanPlan({ graph, constraints, resolver });
  savePlan(sqlite, { plan, activity: "generate", payload: {} });
  targetDayId = findTrainingDay(plan).id;
});

function findTrainingDay(plan: Plan): { id: string } {
  for (const b of plan.blocks)
    for (const w of b.weeks)
      for (const d of w.days) if (d.exercises.length > 0) return d;
  throw new Error("no training day with exercises in the seeded plan");
}

function currentHash(): string {
  return loadPlan(sqlite, PLAN_ID)!.contentHash;
}

describe("applyProposalCore — swap", () => {
  it("persists a safe swap and writes a provenance apply row", async () => {
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: targetDayId,
      exerciseId: safeId,
      baseHash: currentHash(),
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // The persisted plan now contains the swapped-in exercise on the target day.
    const loaded = loadPlan(sqlite, PLAN_ID)!;
    const day = findNode(loaded.document, targetDayId);
    expect(day?.kind).toBe("day");
    if (day?.kind === "day") {
      expect(day.node.exercises.some((e) => e.exerciseId === safeId)).toBe(true);
    }
    // A provenance apply row exists.
    const n = sqlite
      .prepare("SELECT COUNT(*) AS n FROM provenance WHERE plan_id = ? AND activity = 'apply'")
      .get(PLAN_ID) as { n: number };
    expect(n.n).toBe(1);
  });

  it("blocks an unsafe (knee-stressing) swap server-side and persists nothing", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: targetDayId,
      exerciseId: unsafeKneeId, // the client "approved" it; the harness must not
      baseHash: before.contentHash,
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("unsafe");

    const after = loadPlan(sqlite, PLAN_ID)!;
    expect(after.contentHash).toBe(before.contentHash); // unchanged
    expect(after.version).toBe(before.version);
  });

  it("blocks an out-of-catalog swap", async () => {
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: targetDayId,
      exerciseId: "exercise:does-not-exist",
      baseHash: currentHash(),
    });
    expect(res.ok).toBe(false);
  });

  it("rejects a stale apply and does not mutate the plan", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: targetDayId,
      exerciseId: safeId,
      baseHash: "deadbeef", // no longer matches
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("stale");

    const after = loadPlan(sqlite, PLAN_ID)!;
    expect(after.contentHash).toBe(before.contentHash);
    expect(after.version).toBe(before.version);
  });
});

describe("applyProposalCore — generate", () => {
  it("persists a regenerated safe session; all exercises are in the safe set", async () => {
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "generate",
      target: targetDayId,
      prompt: "lower-body strength session",
      timeWindowMinutes: 50,
      baseHash: currentHash(),
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const safeSet = new Set(
      safetyFilter({ graph, constraints }).included.map((i) => i.exerciseId),
    );
    const loaded = loadPlan(sqlite, PLAN_ID)!;
    const day = findNode(loaded.document, targetDayId);
    if (day?.kind === "day") {
      expect(day.node.exercises.length).toBeGreaterThan(0);
      for (const ex of day.node.exercises) {
        expect(safeSet.has(ex.exerciseId)).toBe(true);
      }
    }
  });
});

describe("rejectProposalCore", () => {
  it("writes a reject provenance row and leaves the plan unchanged", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const res = await rejectProposalCore(env, {
      planId: PLAN_ID,
      payload: { op: "swap", target: targetDayId },
    });
    expect(res.ok).toBe(true);

    const after = loadPlan(sqlite, PLAN_ID)!;
    expect(after.contentHash).toBe(before.contentHash);
    expect(after.version).toBe(before.version); // no plan version bump
    const n = sqlite
      .prepare("SELECT COUNT(*) AS n FROM provenance WHERE plan_id = ? AND activity = 'reject'")
      .get(PLAN_ID) as { n: number };
    expect(n.n).toBe(1);
  });
});

describe("refreshArtifactCore", () => {
  it("returns the current persisted plan", async () => {
    const res = await refreshArtifactCore(env, { planId: PLAN_ID });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.plan.id).toBe(PLAN_ID);
    // The returned document hashes to the persisted plan's content hash.
    expect(contentHash(res.plan)).toBe(loadPlan(sqlite, PLAN_ID)!.contentHash);
  });
});
