import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type Database from "better-sqlite3";
import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { ACTIVE_MEMBER_ID } from "@/src/lib/db/member-ids";

/**
 * U5 — the active member must resolve to Jordan even though the members table now
 * holds the roster sample clients. Dana's id (`mbr_01HX9DANA`) sorts BEFORE
 * Jordan's (`mbr_01HX9JORDAN`), so an unordered `SELECT … LIMIT 1` would return
 * Dana — silently switching Build/agent's active member while safety stayed on
 * Jordan (KTD-6). The fix is selecting by `ACTIVE_MEMBER_ID` explicitly.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

let sqlite: Database.Database;

beforeAll(async () => {
  const mem = createMemoryDb();
  sqlite = mem.sqlite;
  migrate(mem.db, { migrationsFolder: MIGRATIONS });
  await seedInto(mem.db, sqlite, { offline: true });
});

describe("active member resolution (U5)", () => {
  it("the seeded members include a client whose id sorts BEFORE Jordan's (the regression trigger)", () => {
    const first = sqlite
      .prepare("SELECT id FROM members ORDER BY id LIMIT 1")
      .get() as { id: string };
    // Dana sorts first — proving the regression is real: an unordered LIMIT 1
    // would NOT return Jordan.
    expect(first.id).toBe("mbr_01HX9DANA");
    expect(first.id).not.toBe(ACTIVE_MEMBER_ID);
  });

  it("selecting by ACTIVE_MEMBER_ID resolves Jordan, not the alphabetically-first client", () => {
    const row = sqlite
      .prepare("SELECT data FROM members WHERE id = ?")
      .get(ACTIVE_MEMBER_ID) as { data: string } | undefined;
    expect(row).toBeDefined();
    const member = JSON.parse(row!.data);
    expect(member.profile.name).toBe("Jordan Rivera");
    expect(member.profile.id).toBe(ACTIVE_MEMBER_ID);
  });

  it("ACTIVE_MEMBER_ID matches the graph-resident member's id", () => {
    // The plans/constraints member id (graph-derived) must equal the active id the
    // app pages select with, or Build would show one member's plan and another's
    // panel.
    expect(ACTIVE_MEMBER_ID).toBe("mbr_01HX9JORDAN");
  });
});
