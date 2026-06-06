import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * /healthz (deploy plan U5). The route probes the DB so a broken volume is
 * caught before traffic shifts: 200 {ok:true} when the DB answers, 503 when it
 * throws. The route reads DATABASE_URL via the shared client, so we point it at
 * a throwaway file (good) vs an unwritable path (bad) and re-import per case.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

const ORIGINAL_DB = process.env.DATABASE_URL;

afterEach(() => {
  process.env.DATABASE_URL = ORIGINAL_DB;
  vi.resetModules();
});

describe("GET /healthz", () => {
  it("returns 200 {ok:true} when the DB is reachable", async () => {
    // A fresh in-memory-ish file the client can open + migrate.
    process.env.DATABASE_URL = ":memory:";
    vi.resetModules();
    const { getDb } = await import("@/src/lib/db/client");
    migrate(getDb(), { migrationsFolder: MIGRATIONS });
    const { GET } = await import("@/app/healthz/route");
    const res = GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("returns 503 {ok:false} when the DB cannot be opened", async () => {
    // A path whose parent directory does not exist → better-sqlite3 throws on open.
    process.env.DATABASE_URL = "/nonexistent-dir-xyz/coachos.db";
    vi.resetModules();
    const { GET } = await import("@/app/healthz/route");
    const res = GET();
    expect(res.status).toBe(503);
    expect((await res.json()).ok).toBe(false);
  });
});
