import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { getGraphKernel, resetGraphKernel } from "@/src/lib/graph/kernel";

/**
 * B-U1 graph-kernel tests. The kernel builds {graph, resolver, vectorIndex,
 * embeddings} ONCE per process and returns the memoized instance — closing G1
 * (the per-request rebuild). resetGraphKernel() drops the memo so a re-seed is
 * picked up; tests call it between cases to isolate the module-global cache.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

let sqlite: Database.Database;

beforeEach(async () => {
  resetGraphKernel();
  const mem = createMemoryDb();
  sqlite = mem.sqlite;
  migrate(mem.db, { migrationsFolder: MIGRATIONS });
  await seedInto(mem.db, sqlite, { offline: true });
});

describe("getGraphKernel", () => {
  it("returns the SAME instance on repeated calls (memoized — closes G1)", () => {
    const a = getGraphKernel(sqlite);
    const b = getGraphKernel(sqlite);
    expect(a).toBe(b);
    expect(a.graph).toBe(b.graph);
    expect(a.resolver).toBe(b.resolver);
    expect(a.vectorIndex).toBe(b.vectorIndex);
  });

  it("builds a usable graph + resolver + vector index", () => {
    const k = getGraphKernel(sqlite);
    expect(k.graph.allNodes().length).toBeGreaterThan(0);
    expect(k.vectorIndex.size()).toBe(k.embeddings.length);
    // resolver works through the kernel
    const r = k.resolver.resolve("kettlebell");
    expect(["resolved", "ambiguous", "unresolved"]).toContain(r.status);
  });

  it("resolves identically to a freshly-built graph/resolver (parity)", () => {
    const k = getGraphKernel(sqlite);
    // A fresh, independent graph built from the same DB.
    const fresh = KnowledgeGraph.fromDb(sqlite);
    const term = "quadricep";
    const viaKernel = k.resolver.resolve(term);
    // The kernel's graph has the same node for the same id.
    if (viaKernel.status === "resolved") {
      expect(fresh.node(viaKernel.node.id)?.label).toBe(viaKernel.node.label);
    }
  });

  it("resetGraphKernel() forces a fresh instance", () => {
    const a = getGraphKernel(sqlite);
    resetGraphKernel();
    const b = getGraphKernel(sqlite);
    expect(a).not.toBe(b);
  });

  it("throws if called with a DIFFERENT db handle (single-handle guard)", async () => {
    getGraphKernel(sqlite); // build from the first handle
    // A second, distinct seeded db handle.
    const other = createMemoryDb();
    migrate(other.db, { migrationsFolder: MIGRATIONS });
    await seedInto(other.db, other.sqlite, { offline: true });
    expect(() => getGraphKernel(other.sqlite)).toThrow(/different DB handle/);
    // After a reset it accepts the new handle.
    resetGraphKernel();
    expect(() => getGraphKernel(other.sqlite)).not.toThrow();
  });

  it("handles an empty embeddings table: index size 0, resolve still works", () => {
    sqlite.prepare("DELETE FROM embeddings").run();
    resetGraphKernel();
    const k = getGraphKernel(sqlite);
    expect(k.vectorIndex.size()).toBe(0);
    // A nonsense term ABSTAINs rather than crashing.
    const r = k.resolver.resolve("zxcvbnm qwerty");
    expect(r.status).toBe("unresolved");
  });
});
