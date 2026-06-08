import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { readDisabledExerciseIds } from "@/src/lib/db/exercise-settings";

/**
 * U6 — toggleExercise server action.
 *
 * The action resolves the kernel graph + sqlite handle from module-level
 * singletons; we mock those to point at a fresh in-memory seeded DB per test, and
 * stub next/cache's revalidatePath (it throws outside a request context).
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

let sqlite: Database.Database;
let graph: KnowledgeGraph;
let realExerciseId: string;
let syntheticId: string | null;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/src/lib/db/client", async (orig) => {
  const actual = await orig<typeof import("@/src/lib/db/client")>();
  return { ...actual, getSqlite: () => sqlite };
});
vi.mock("@/src/lib/graph/kernel", () => ({
  getGraphKernel: () => ({ graph }),
}));

// Imported AFTER the mocks are registered.
const { toggleExercise } = await import("@/app/(app)/exercises/actions");

beforeEach(async () => {
  const mem = createMemoryDb();
  sqlite = mem.sqlite;
  migrate(mem.db, { migrationsFolder: MIGRATIONS });
  await seedInto(mem.db, sqlite, { offline: true });
  graph = KnowledgeGraph.fromDb(sqlite);
  realExerciseId = graph
    .nodesOfType("exercise")
    .find((n) => n.props?.synthetic !== true)!.id;
  syntheticId =
    graph.nodesOfType("exercise").find((n) => n.props?.synthetic === true)?.id ?? null;
});

describe("toggleExercise", () => {
  it("disables a real exercise: persists enabled=0 and returns ok", async () => {
    const res = await toggleExercise({ exerciseId: realExerciseId, enabled: false });
    expect(res).toEqual({ ok: true, exerciseId: realExerciseId, enabled: false });
    expect(readDisabledExerciseIds(sqlite).has(realExerciseId)).toBe(true);
  });

  it("re-enables a real exercise: persists enabled and returns ok", async () => {
    await toggleExercise({ exerciseId: realExerciseId, enabled: false });
    const res = await toggleExercise({ exerciseId: realExerciseId, enabled: true });
    expect(res).toEqual({ ok: true, exerciseId: realExerciseId, enabled: true });
    expect(readDisabledExerciseIds(sqlite).has(realExerciseId)).toBe(false);
  });

  it("rejects an unknown id and writes nothing", async () => {
    const res = await toggleExercise({ exerciseId: "no-such-exercise", enabled: false });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toMatch(/not a catalog exercise/i);
    expect(readDisabledExerciseIds(sqlite).size).toBe(0);
  });

  it("rejects a synthetic/history id with a clear reason", async () => {
    if (!syntheticId) return; // member may have no synthetic history
    const res = await toggleExercise({ exerciseId: syntheticId, enabled: false });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toMatch(/history|not a togglable/i);
    expect(readDisabledExerciseIds(sqlite).has(syntheticId)).toBe(false);
  });

  it("rejects an empty exerciseId", async () => {
    const res = await toggleExercise({ exerciseId: "", enabled: false });
    expect(res.ok).toBe(false);
  });
});
