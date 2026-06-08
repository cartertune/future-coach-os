import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { blobToVector, getOfflineEmbedder } from "@/src/lib/graph/embeddings";
import { createResolver, type Resolver } from "@/src/lib/graph/resolver";
import { buildMemberConstraints, type MemberConstraints } from "@/src/lib/safety/constraints";
import { buildSingleWorkout } from "@/src/lib/artifact/build-single-workout";
import { findNode } from "@/src/lib/artifact/model";
import { gateChildExercises } from "@/src/lib/artifact/cascade";

/**
 * U2 — buildSingleWorkout tests.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

let graph: KnowledgeGraph;
let constraints: MemberConstraints;
let resolver: Resolver;

beforeAll(async () => {
  const { db, sqlite } = createMemoryDb();
  migrate(db, { migrationsFolder: MIGRATIONS });
  await seedInto(db, sqlite, { offline: true });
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
});

describe("buildSingleWorkout", () => {
  it("focus 'upper' produces a Plan whose training day is labeled UPPER with a non-empty session", () => {
    const result = buildSingleWorkout({
      graph, constraints, resolver,
      focus: "upper",
      durationMin: 40,
      planId: "workout-test-upper",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const plan = result.plan;
    expect(plan.id).toBe("workout-test-upper");
    expect(plan.blocks).toHaveLength(1);

    const block = plan.blocks[0];
    expect(block.weeks).toHaveLength(1);

    const week = block.weeks[0];
    const trainingDay = week.days.find((d) => d.isFlagged);
    expect(trainingDay).toBeDefined();
    expect(trainingDay!.primary).toContain("UPPER");
    expect(trainingDay!.sessionType).toBe("strength_upper");
    expect(trainingDay!.exercises.length).toBeGreaterThan(0);
    expect(trainingDay!.exercises.some((e) => e.phase === "main")).toBe(true);
  });

  it("focus 'lower' produces a safe, non-empty workout (knee-constrained member must still generate safe lower-body exercises)", () => {
    const result = buildSingleWorkout({
      graph, constraints, resolver,
      focus: "lower",
      durationMin: 40,
      planId: "workout-test-lower",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const trainingDay = result.plan.blocks[0].weeks[0].days.find((d) => d.isFlagged);
    expect(trainingDay).toBeDefined();
    expect(trainingDay!.primary).toContain("LOWER");
    expect(trainingDay!.exercises.some((e) => e.phase === "main")).toBe(true);
  });

  it("every exercise in the generated workout passes the safety re-gate", () => {
    const result = buildSingleWorkout({
      graph, constraints, resolver,
      focus: "upper",
      durationMin: 40,
      planId: "workout-test-gate",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const trainingDay = result.plan.blocks[0].weeks[0].days.find((d) => d.isFlagged)!;
    const gate = gateChildExercises(graph, constraints, trainingDay.exercises);
    expect(gate.safe).toBe(true);
  });

  it("node ids are globally unique across the plan", () => {
    const result = buildSingleWorkout({
      graph, constraints, resolver,
      focus: "push",
      durationMin: 40,
      planId: "workout-test-unique",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const plan = result.plan;
    const ids = new Set<string>();
    ids.add(plan.id);
    for (const block of plan.blocks) {
      expect(ids.has(block.id)).toBe(false);
      ids.add(block.id);
      for (const week of block.weeks) {
        expect(ids.has(week.id)).toBe(false);
        ids.add(week.id);
        for (const day of week.days) {
          expect(ids.has(day.id)).toBe(false);
          ids.add(day.id);
          for (const ex of day.exercises) {
            expect(ids.has(ex.id)).toBe(false);
            ids.add(ex.id);
          }
        }
      }
    }
  });

  it("the training day id is findable via findNode", () => {
    const result = buildSingleWorkout({
      graph, constraints, resolver,
      focus: "pull",
      durationMin: 40,
      planId: "workout-test-find",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const plan = result.plan;
    const trainingDay = plan.blocks[0].weeks[0].days.find((d) => d.isFlagged)!;
    const located = findNode(plan, trainingDay.id);
    expect(located?.kind).toBe("day");
  });

  it("an unknown focus returns ok:false without crashing", () => {
    const result = buildSingleWorkout({
      graph, constraints, resolver,
      focus: "notafocus",
      durationMin: 40,
      planId: "workout-test-bad",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("blocked_unresolved");
  });

  it("U4 — a disabled exercise never appears in a create-from-scratch workout", () => {
    // Find an exercise that the baseline 'upper' workout actually picks, then
    // disable it and assert it is gone from the regenerated workout.
    const baseline = buildSingleWorkout({
      graph, constraints, resolver,
      focus: "upper", durationMin: 60, planId: "workout-disabled-baseline",
    });
    if (!baseline.ok) throw new Error("baseline blocked");
    const trainingDay = baseline.plan.blocks[0].weeks[0].days.find((d) => d.isFlagged)!;
    const target = trainingDay.exercises.find((e) => e.phase === "main")!.exerciseId;

    const gated = buildSingleWorkout({
      graph, constraints, resolver,
      focus: "upper", durationMin: 60, planId: "workout-disabled-gated",
      disabledIds: new Set([target]),
    });
    if (!gated.ok) throw new Error("gated blocked");
    const gatedDay = gated.plan.blocks[0].weeks[0].days.find((d) => d.isFlagged)!;
    expect(gatedDay.exercises.some((e) => e.exerciseId === target)).toBe(false);
  });
});
