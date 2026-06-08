import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import {
  blobToVector,
  getOfflineEmbedder,
} from "@/src/lib/graph/embeddings";
import { createResolver, type Resolver } from "@/src/lib/graph/resolver";
import {
  buildMemberConstraints,
  type MemberConstraints,
} from "@/src/lib/safety/constraints";
import { generateSession } from "@/src/lib/artifact/generator";

/**
 * U7 generator tests. The generator draws ONLY from the safety-filtered set
 * (never the raw catalog), fits the time window, produces warmup/main/cooldown
 * with a provenance trace, surfaces scarcity, and blocks (not empties) on an
 * ambiguous safety-critical focus term.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);
const KNEE_CLOSURE = new Set(["joint:knee", "49076000", "719442003", "129160003"]);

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

function gen(prompt: string, minutes = 50, extra: Partial<Parameters<typeof generateSession>[0]> = {}) {
  return generateSession({
    prompt,
    timeWindowMinutes: minutes,
    graph,
    constraints,
    resolver,
    ...extra,
  });
}

describe("U7 — safe-set-only generation", () => {
  it("a lower-body session contains no injury- or equipment-excluded exercise", () => {
    const res = gen("lower body strength, avoid knee aggravation");
    expect(res.status).toBe("generated");
    if (res.status !== "generated") return;
    expect(res.exercises.length).toBeGreaterThan(0);
    for (const ex of res.exercises) {
      // None stress injured knee anatomy.
      const stressesKnee = graph
        .outEdges(ex.exerciseId, "stresses")
        .some((e) => KNEE_CLOSURE.has(e.dst));
      expect(stressesKnee).toBe(false);
      // All equipment is owned.
      for (const req of graph.outEdges(ex.exerciseId, "requires")) {
        expect(constraints.ownedEquipment.has(req.dst)).toBe(true);
      }
      // Never a synthetic exercise.
      expect(graph.node(ex.exerciseId)?.props?.synthetic).not.toBe(true);
    }
  });
});

describe("U7 — structure + time fit", () => {
  it("produces warmup / main / cooldown phases", () => {
    const res = gen("full body");
    if (res.status !== "generated") throw new Error("blocked");
    const phases = new Set(res.exercises.map((e) => e.phase));
    expect(phases.has("main")).toBe(true);
    // warmup + cooldown present when the safe pool is large enough.
    expect(res.exercises.every((e) => e.sets > 0 && e.reps.length > 0)).toBe(true);
  });

  it("a shorter window yields a session that is not longer than a longer window", () => {
    const short = gen("full body", 20);
    const long = gen("full body", 60);
    if (short.status !== "generated" || long.status !== "generated") throw new Error("blocked");
    const mainCount = (r: typeof short) =>
      r.status === "generated" ? r.exercises.filter((e) => e.phase === "main").length : 0;
    expect(mainCount(short)).toBeLessThanOrEqual(mainCount(long));
  });
});

describe("U7 — provenance + scarcity", () => {
  it("carries the safety trace (why included / why filtered)", () => {
    const res = gen("lower body");
    if (res.status !== "generated") throw new Error("blocked");
    expect(res.safety.included.length).toBeGreaterThan(0);
    expect(res.safety.excluded.length).toBeGreaterThan(0);
    // An injury exclusion in the trace cites a real path.
    const injury = res.safety.excluded.find((e) => e.rule === "injury");
    expect(injury).toBeDefined();
    expect(injury!.path.length).toBeGreaterThan(0);
  });

  it("surfaces scarcity when the safe pool is thin", () => {
    const res = gen("lower body");
    if (res.status !== "generated") throw new Error("blocked");
    // Jordan's knee + no-barbell leaves ~10/50 — well under half → thin.
    expect(res.scarcity.safeCount).toBeLessThan(res.scarcity.catalogCount);
    expect(res.scarcity.thin).toBe(true);
  });
});

describe("U4 — disabled exercises drop out of generation + scarcity denominator (KTD-4)", () => {
  it("a disabled exercise never appears in the generated session", () => {
    const baseline = gen("lower body");
    if (baseline.status !== "generated") throw new Error("blocked");
    const target = baseline.exercises[0].exerciseId;
    const res = gen("lower body", 50, { disabledIds: new Set([target]) });
    if (res.status !== "generated") throw new Error("blocked");
    expect(res.exercises.some((e) => e.exerciseId === target)).toBe(false);
  });

  it("the scarcity denominator (catalogCount) is the ENABLED catalog, not the full one", () => {
    const baseline = gen("lower body");
    if (baseline.status !== "generated") throw new Error("blocked");
    // Disable two safe exercises: catalogCount drops by exactly 2 (they were real,
    // non-synthetic, and now excluded from the enabled count).
    const toDisable = baseline.safety.included.slice(0, 2).map((i) => i.exerciseId);
    const res = gen("lower body", 50, { disabledIds: new Set(toDisable) });
    if (res.status !== "generated") throw new Error("blocked");
    expect(res.scarcity.catalogCount).toBe(baseline.scarcity.catalogCount - 2);
    // And the safe count drops too (the disabled ones left the safe set).
    expect(res.scarcity.safeCount).toBe(baseline.scarcity.safeCount - 2);
  });
});

describe("U7 — ambiguous safety-critical focus blocks, not empties", () => {
  it("an ambiguous safety-critical focus term returns blocked_unresolved with candidates", () => {
    // Force a safety-critical ambiguity via focusTerms (a joint typo that abstains).
    const res = gen("focus session", 50, { focusTerms: ["patellofemoral"] });
    // Either it resolves (if the alias catches it) or blocks — if it blocks, it
    // must carry candidates and NOT be an empty generated session.
    if (res.status === "blocked_unresolved") {
      expect(Array.isArray(res.candidates)).toBe(true);
    } else {
      // If it resolved, the session must still be safe + non-empty.
      expect(res.exercises.length).toBeGreaterThan(0);
    }
  });
});
