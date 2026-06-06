import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { buildMemberConstraints } from "@/src/lib/safety/constraints";
import { createResolver } from "@/src/lib/graph/resolver";
import { getOfflineEmbedder } from "@/src/lib/graph/embeddings";
import { buildJordanPlan } from "@/src/lib/artifact/build-plan";
import type { Plan } from "@/src/lib/artifact/model";

/**
 * Plan node-id uniqueness — a load-bearing invariant. findNode (and the whole
 * edit/select path) resolves a node by id; if any block/week/day/exercise id
 * repeats, findNode returns the FIRST match in depth-first order, so an edit or
 * selection targeting the visible node silently hits a different (placeholder)
 * one. This was a real bug: every block reused `wk3-mon` and every day reused
 * `gen-5`, so applying a swap "didn't show the change" — it landed on a hidden day.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

let plan: Plan;

beforeAll(async () => {
  const { db, sqlite } = createMemoryDb();
  migrate(db, { migrationsFolder: MIGRATIONS });
  await seedInto(db, sqlite, { offline: true });
  const graph = KnowledgeGraph.fromDb(sqlite);
  const constraints = buildMemberConstraints(graph);
  const resolver = createResolver({ graph, embeddings: [], embedder: getOfflineEmbedder() });
  plan = buildJordanPlan({ graph, constraints, resolver });
});

function allIds(p: Plan): string[] {
  const ids: string[] = [p.id];
  for (const b of p.blocks) {
    ids.push(b.id);
    for (const w of b.weeks) {
      ids.push(w.id);
      for (const d of w.days) {
        ids.push(d.id);
        for (const e of d.exercises) ids.push(e.id);
      }
    }
  }
  return ids;
}

describe("plan node-id uniqueness", () => {
  it("every block / week / day / exercise id is globally unique", () => {
    const ids = allIds(plan);
    const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
    expect([...new Set(dupes)]).toEqual([]);
  });

  it("day ids are unique across blocks (no cross-block collision)", () => {
    const dayIds: string[] = [];
    for (const b of plan.blocks) for (const w of b.weeks) for (const d of w.days) dayIds.push(d.id);
    expect(dayIds.length).toBe(new Set(dayIds).size);
  });

  it("exercise instance ids are unique across days (so a selected slot is unambiguous)", () => {
    const exIds: string[] = [];
    for (const b of plan.blocks)
      for (const w of b.weeks)
        for (const d of w.days) for (const e of d.exercises) exIds.push(e.id);
    expect(exIds.length).toBe(new Set(exIds).size);
  });
});
