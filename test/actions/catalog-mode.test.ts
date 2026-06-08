import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { readCatalogMode } from "@/src/lib/db/catalog-settings";

/**
 * M3 — setCatalogModeAction server action. Mocks next/cache (revalidatePath
 * throws outside a request context) and getSqlite to point at a fresh migrated
 * in-memory DB per test.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

let sqlite: Database.Database;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/src/lib/db/client", async (orig) => {
  const actual = await orig<typeof import("@/src/lib/db/client")>();
  return { ...actual, getSqlite: () => sqlite };
});

const { setCatalogModeAction } = await import("@/app/(app)/exercises/actions");

beforeEach(() => {
  const mem = createMemoryDb();
  sqlite = mem.sqlite;
  migrate(mem.db, { migrationsFolder: MIGRATIONS });
});

describe("setCatalogModeAction", () => {
  it("sets expanded and persists it", async () => {
    const res = await setCatalogModeAction("expanded");
    expect(res).toEqual({ ok: true, mode: "expanded" });
    expect(readCatalogMode(sqlite)).toBe("expanded");
  });

  it("round-trips back to core", async () => {
    await setCatalogModeAction("expanded");
    const res = await setCatalogModeAction("core");
    expect(res).toEqual({ ok: true, mode: "core" });
    expect(readCatalogMode(sqlite)).toBe("core");
  });

  it("rejects an invalid mode and writes nothing", async () => {
    const res = await setCatalogModeAction("nonsense" as never);
    expect(res.ok).toBe(false);
    // unchanged from the default
    expect(readCatalogMode(sqlite)).toBe("core");
  });
});
