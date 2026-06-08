import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { buildMemberConstraints, type MemberConstraints } from "@/src/lib/safety/constraints";
import { createResolver, type Resolver } from "@/src/lib/graph/resolver";
import { blobToVector, getOfflineEmbedder } from "@/src/lib/graph/embeddings";
import { listPlans, loadPlan } from "@/src/lib/db/plan-store";
import { findNode } from "@/src/lib/artifact/model";
import { createPlanCore, type ApplyEnv } from "@/app/(app)/build/apply-core";

/**
 * U2 — createPlan core tests.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

let sqlite: Database.Database;
let graph: KnowledgeGraph;
let constraints: MemberConstraints;
let resolver: Resolver;
let env: ApplyEnv;

beforeEach(async () => {
  const mem = createMemoryDb();
  sqlite = mem.sqlite;
  migrate(mem.db, { migrationsFolder: MIGRATIONS });
  await seedInto(mem.db, sqlite, { offline: true });
  graph = KnowledgeGraph.fromDb(sqlite);
  constraints = buildMemberConstraints(graph);
  const rows = sqlite
    .prepare("SELECT node_id, vector FROM embeddings")
    .all() as { node_id: string; vector: Buffer }[];
  resolver = createResolver({
    graph,
    embeddings: rows.map((r) => ({ nodeId: r.node_id, vector: blobToVector(r.vector) })),
    embedder: getOfflineEmbedder(),
  });
  env = { sqlite, graph, constraints, resolver };
});

describe("createPlanCore", () => {
  it("persists exactly one plans row and one provenance row with activity:'generate'", () => {
    const result = createPlanCore(env, { focus: "upper", durationMin: 40 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const planId = result.planId;
    const loaded = loadPlan(sqlite, planId);
    expect(loaded).not.toBeNull();
    expect(loaded!.version).toBe(1);

    const provRow = sqlite
      .prepare("SELECT activity FROM provenance WHERE plan_id = ?")
      .get(planId) as { activity: string } | undefined;
    expect(provRow?.activity).toBe("generate");
  });

  it("listPlans includes the new plan id after creation", () => {
    const result = createPlanCore(env, { focus: "push", durationMin: 30 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const list = listPlans(sqlite, constraints.memberId);
    expect(list.some((p) => p.id === result.planId)).toBe(true);
  });

  it("two creates produce two distinct plan rows", () => {
    const r1 = createPlanCore(env, { focus: "upper", durationMin: 40 });
    const r2 = createPlanCore(env, { focus: "upper", durationMin: 40 });
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    if (!r1.ok || !r2.ok) return;

    expect(r1.planId).not.toBe(r2.planId);
    const list = listPlans(sqlite, constraints.memberId);
    expect(list.length).toBeGreaterThanOrEqual(2);
  });

  it("the created plan loads via loadPlan and its training day is findable via findNode", () => {
    const result = createPlanCore(env, { focus: "pull", durationMin: 40 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const loaded = loadPlan(sqlite, result.planId);
    expect(loaded).not.toBeNull();

    const plan = loaded!.document;
    const trainingDay = plan.blocks[0]?.weeks[0]?.days.find((d) => d.isFlagged);
    expect(trainingDay).toBeDefined();

    const located = findNode(plan, trainingDay!.id);
    expect(located?.kind).toBe("day");
  });

  it("an invalid focus returns ok:false and persists nothing", () => {
    const before = (sqlite.prepare("SELECT COUNT(*) AS n FROM plans").get() as { n: number }).n;
    const result = createPlanCore(env, { focus: "notarealfocus", durationMin: 40 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("blocked_unresolved");

    const after = (sqlite.prepare("SELECT COUNT(*) AS n FROM plans").get() as { n: number }).n;
    expect(after).toBe(before);
  });

  it("an out-of-catalog exercise is never produced or persisted by createPlan", () => {
    // Baseline: which exercise does an 'upper' create actually pick?
    const baseline = createPlanCore(env, { focus: "upper", durationMin: 60 });
    if (!baseline.ok) throw new Error("baseline blocked");
    const day = loadPlan(sqlite, baseline.planId)!.document.blocks[0].weeks[0].days.find(
      (d) => d.isFlagged,
    )!;
    const target = day.exercises.find((e) => e.phase === "main")!.exerciseId;

    // Put it out of the active catalog (as buildEnv does live from the catalog
    // mode's computeModeDisabledIds) and re-create: the persisted plan must not
    // contain it.
    const gatedEnv: ApplyEnv = { ...env, disabledIds: new Set([target]) };
    const gated = createPlanCore(gatedEnv, { focus: "upper", durationMin: 60 });
    if (!gated.ok) throw new Error("gated blocked");
    const gatedDay = loadPlan(sqlite, gated.planId)!.document.blocks[0].weeks[0].days.find(
      (d) => d.isFlagged,
    )!;
    expect(gatedDay.exercises.some((e) => e.exerciseId === target)).toBe(false);
  });
});
