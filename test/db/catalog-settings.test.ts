import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import {
  readCatalogMode,
  setCatalogMode,
  computeModeDisabledIds,
} from "@/src/lib/db/catalog-settings";

/**
 * catalog_settings table + store helpers (M1).
 *
 * Pins the global-mode contract:
 *   - default is "core" (a fresh / pre-migration DB never silently unlocks the
 *     larger pool);
 *   - the read tolerates a missing table (degrades to "core", never throws);
 *   - a single atomic upsert flips mode without duplicating the singleton row;
 *   - computeModeDisabledIds = ∅ for expanded, exactly the non-core ids for core.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

let sqlite: Database.Database;

beforeEach(() => {
  const mem = createMemoryDb();
  sqlite = mem.sqlite;
  migrate(mem.db, { migrationsFolder: MIGRATIONS });
});

describe("readCatalogMode / setCatalogMode", () => {
  it("defaults to 'core' on an empty table (never silently unlocks the larger pool)", () => {
    expect(readCatalogMode(sqlite)).toBe("core");
  });

  it("tolerates a MISSING catalog_settings table and returns 'core' (R6 safety net)", () => {
    const bare = createMemoryDb().sqlite; // no migration → table does not exist
    expect(() => readCatalogMode(bare)).not.toThrow();
    expect(readCatalogMode(bare)).toBe("core");
  });

  it("round-trips both modes", () => {
    setCatalogMode(sqlite, "expanded");
    expect(readCatalogMode(sqlite)).toBe("expanded");
    setCatalogMode(sqlite, "core");
    expect(readCatalogMode(sqlite)).toBe("core");
  });

  it("is a single-row upsert (flipping repeatedly leaves exactly one row)", () => {
    setCatalogMode(sqlite, "expanded");
    setCatalogMode(sqlite, "core");
    setCatalogMode(sqlite, "expanded");
    const n = (
      sqlite.prepare("SELECT COUNT(*) AS n FROM catalog_settings").get() as { n: number }
    ).n;
    expect(n).toBe(1);
    expect(readCatalogMode(sqlite)).toBe("expanded");
  });

  it("degrades an unrecognized stored mode to 'core'", () => {
    sqlite
      .prepare("INSERT INTO catalog_settings (id, mode) VALUES ('global', 'nonsense')")
      .run();
    expect(readCatalogMode(sqlite)).toBe("core");
  });
});

describe("computeModeDisabledIds", () => {
  let graph: KnowledgeGraph;
  let coreIds: string[];
  let expandedIds: string[];

  beforeEach(async () => {
    const mem = createMemoryDb();
    sqlite = mem.sqlite;
    migrate(mem.db, { migrationsFolder: MIGRATIONS });
    await seedInto(mem.db, sqlite, { offline: true });
    graph = KnowledgeGraph.fromDb(sqlite);
    const ex = graph.nodesOfType("exercise").filter((n) => n.props?.synthetic !== true);
    coreIds = ex.filter((n) => n.props?.tier === "core").map((n) => n.id);
    expandedIds = ex.filter((n) => n.props?.tier === "expanded").map((n) => n.id);
  });

  it("expanded mode disables nothing", () => {
    expect(computeModeDisabledIds(graph, "expanded")).toEqual(new Set());
  });

  it("core mode disables exactly the non-core (expanded) exercises", () => {
    const disabled = computeModeDisabledIds(graph, "core");
    expect(disabled.size).toBe(expandedIds.length);
    // every expanded id is disabled
    for (const id of expandedIds) expect(disabled.has(id)).toBe(true);
    // no core id is disabled
    for (const id of coreIds) expect(disabled.has(id)).toBe(false);
  });

  it("core mode keeps exactly the 50 original exercises available", () => {
    expect(coreIds.length).toBe(50);
  });

  it("degrades to the full catalog when the graph has NO tier data (un-tiered/stale graph)", () => {
    // Simulate a process-cached graph built BEFORE the tier migration: real
    // exercise nodes, none tagged with a tier. Core mode must NOT collapse the
    // whole catalog to 0 active — it returns an empty disabled set instead.
    const untiered = KnowledgeGraph.fromArrays(
      [
        { id: "ex-a", type: "exercise", label: "A", props: {} },
        { id: "ex-b", type: "exercise", label: "B", props: {} },
      ],
      [],
    );
    expect(computeModeDisabledIds(untiered, "core")).toEqual(new Set());
  });
});
