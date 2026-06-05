import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { buildMemberConstraints } from "@/src/lib/safety/constraints";
import { createResolver } from "@/src/lib/graph/resolver";
import { getOfflineEmbedder } from "@/src/lib/graph/embeddings";
import { buildJordanPlan } from "@/src/lib/artifact/build-plan";
import { ensurePlan, loadPlan, savePlan } from "@/src/lib/db/plan-store";

/**
 * A-U3 integration: the build page's read contract.
 *
 * The page calls `ensurePlan('plan-jordan-q3', () => buildJordanPlan(...))`.
 * This pins the two behaviors that matter for durability:
 *   1. loading twice reads the SAME persisted plan and does not regenerate;
 *   2. an edit persisted between loads survives — the second load returns the
 *      edited document, not a fresh generation (the whole point of A-U3).
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);
const PLAN_ID = "plan-jordan-q3";

let sqlite: Database.Database;
let build: () => ReturnType<typeof buildJordanPlan>;

beforeEach(async () => {
  const mem = createMemoryDb();
  sqlite = mem.sqlite;
  migrate(mem.db, { migrationsFolder: MIGRATIONS });
  await seedInto(mem.db, sqlite, { offline: true });
  const graph = KnowledgeGraph.fromDb(sqlite);
  const constraints = buildMemberConstraints(graph);
  const resolver = createResolver({ graph, embeddings: [], embedder: getOfflineEmbedder() });
  build = () => buildJordanPlan({ graph, constraints, resolver });
});

describe("build page read path (ensurePlan)", () => {
  it("loads twice without regenerating", () => {
    let builds = 0;
    const counting = () => {
      builds += 1;
      return build();
    };
    const first = ensurePlan(sqlite, PLAN_ID, counting);
    const second = ensurePlan(sqlite, PLAN_ID, counting);
    expect(builds).toBe(1); // generated once, read thereafter
    expect(second).toEqual(first);
    // Exactly one plan row, one generate provenance row.
    const planCount = (sqlite.prepare("SELECT COUNT(*) AS n FROM plans").get() as { n: number }).n;
    expect(planCount).toBe(1);
  });

  it("returns a persisted edit on the next load (durability across reload)", () => {
    const initial = ensurePlan(sqlite, PLAN_ID, build);

    // Simulate an applied edit landing between page loads: change the title and
    // persist it the way the Server Action does.
    const edited = { ...initial, title: "EDITED ACROSS RELOAD" };
    savePlan(sqlite, { plan: edited, activity: "apply", payload: { op: "swap" } });

    // The next page load reads the saved row, not a fresh buildJordanPlan().
    const reloaded = ensurePlan(sqlite, PLAN_ID, build);
    expect(reloaded.title).toBe("EDITED ACROSS RELOAD");
    expect(loadPlan(sqlite, PLAN_ID)!.version).toBe(2);
  });
});
