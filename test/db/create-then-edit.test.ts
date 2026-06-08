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
import { loadPlan } from "@/src/lib/db/plan-store";
import { contentHash } from "@/src/lib/artifact/cascade";
import { createPlanCore, applyProposalCore, type ApplyEnv } from "@/app/(app)/build/apply-core";

/**
 * U4 — E2E create→edit integration tests.
 * Proves a createPlan-made workout is editable via applyProposalCore with no
 * extra wiring — the same path the agent and direct-edit flows use.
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

describe("U4 — create then edit", () => {
  it("createPlan → applyProposalCore remove persists the edited day", async () => {
    const created = createPlanCore(env, { focus: "upper", durationMin: 40 });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const loaded = loadPlan(sqlite, created.planId)!;
    const plan = loaded.document;
    const trainingDay = plan.blocks[0].weeks[0].days.find((d) => d.isFlagged)!;
    const firstEx = trainingDay.exercises[0];
    expect(firstEx).toBeDefined();

    const result = await applyProposalCore(env, {
      planId: created.planId,
      op: "remove",
      target: trainingDay.id,
      removeExerciseInstanceIds: [firstEx.id],
      baseHash: contentHash(plan),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const reloaded = loadPlan(sqlite, created.planId)!;
    const editedDay = reloaded.document.blocks[0].weeks[0].days.find((d) => d.isFlagged)!;
    // One exercise was removed.
    expect(editedDay.exercises).toHaveLength(trainingDay.exercises.length - 1);
    expect(editedDay.exercises.find((e) => e.id === firstEx.id)).toBeUndefined();
  });

  it("createPlan → applyProposalCore retarget to 'lower' changes the day label and persists", async () => {
    const created = createPlanCore(env, { focus: "upper", durationMin: 40 });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const loaded = loadPlan(sqlite, created.planId)!;
    const plan = loaded.document;
    const trainingDay = plan.blocks[0].weeks[0].days.find((d) => d.isFlagged)!;
    expect(trainingDay.primary).toContain("UPPER");

    const result = await applyProposalCore(env, {
      planId: created.planId,
      op: "retarget",
      target: trainingDay.id,
      focus: "lower",
      baseHash: contentHash(plan),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const reloaded = loadPlan(sqlite, created.planId)!;
    const retargetedDay = reloaded.document.blocks[0].weeks[0].days.find((d) => d.isFlagged)!;
    expect(retargetedDay.primary).toContain("LOWER");
    expect(retargetedDay.sessionType).toBe("strength_lower");
  });

  it("constraintCounts doesn't crash with a one-Block/one-Week plan (no out-of-bounds)", () => {
    const created = createPlanCore(env, { focus: "push", durationMin: 30 });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const loaded = loadPlan(sqlite, created.planId)!;
    const plan = loaded.document;

    // Replicate the page.tsx logic that was previously unsafe with multi-block assumptions
    const curBlock = plan.blocks.find((b) => b.isCurrent) ?? plan.blocks[0];
    expect(curBlock).toBeDefined();
    const curWeek = curBlock?.weeks.find((w) => w.isCurrent) ?? curBlock?.weeks[0];
    expect(curWeek).toBeDefined();
    const curDay = curWeek?.days.find((d) => d.isFlagged) ?? curWeek?.days[0];
    expect(curDay).toBeDefined();
    // All access patterns succeed without throwing
    expect(curBlock.weeks.length).toBe(1);
    expect(curWeek!.days.length).toBe(7);
    expect(curDay!.exercises.length).toBeGreaterThan(0);
  });
});
