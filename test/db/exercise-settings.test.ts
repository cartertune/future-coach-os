import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import {
  readDisabledExerciseIds,
  setExerciseEnabled,
} from "@/src/lib/db/exercise-settings";

/**
 * exercise_settings table + store helpers (U1 + U2).
 *
 * The table is the durable backing for the catalog on/off toggles. Its contract
 * is pinned here:
 *   - default is ENABLED: absence of a row means enabled (KTD-5), so the disabled
 *     set is exactly the `enabled = 0` rows;
 *   - a single atomic upsert flips state without duplicating rows;
 *   - the read tolerates a MISSING table (the migration-ordering safety net,
 *     R6): no table → empty disabled set, never a throw.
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

function rowCount(): number {
  const row = sqlite
    .prepare("SELECT COUNT(*) AS n FROM exercise_settings")
    .get() as { n: number };
  return row.n;
}

describe("exercise_settings table (U1)", () => {
  it("stores a disabled row and reads it back", () => {
    sqlite
      .prepare(
        "INSERT INTO exercise_settings (exercise_id, enabled) VALUES (?, 0)",
      )
      .run("ex-1");
    const row = sqlite
      .prepare("SELECT exercise_id, enabled FROM exercise_settings WHERE exercise_id = ?")
      .get("ex-1") as { exercise_id: string; enabled: number };
    expect(row.exercise_id).toBe("ex-1");
    expect(row.enabled).toBe(0);
  });

  it("defaults enabled to 1 when not specified", () => {
    sqlite
      .prepare("INSERT INTO exercise_settings (exercise_id) VALUES (?)")
      .run("ex-2");
    const row = sqlite
      .prepare("SELECT enabled FROM exercise_settings WHERE exercise_id = ?")
      .get("ex-2") as { enabled: number };
    expect(row.enabled).toBe(1);
  });
});

describe("readDisabledExerciseIds (U2)", () => {
  it("returns only enabled=0 ids; enabled and absent ids are excluded", () => {
    setExerciseEnabled(sqlite, "off-1", false);
    setExerciseEnabled(sqlite, "off-2", false);
    setExerciseEnabled(sqlite, "on-1", true);
    // "absent-1" has no row at all.
    const disabled = readDisabledExerciseIds(sqlite);
    expect(disabled).toEqual(new Set(["off-1", "off-2"]));
    expect(disabled.has("on-1")).toBe(false);
    expect(disabled.has("absent-1")).toBe(false);
  });

  it("returns an empty set on an empty table (default-enabled invariant)", () => {
    expect(readDisabledExerciseIds(sqlite)).toEqual(new Set());
  });

  it("tolerates a MISSING exercise_settings table and returns an empty set (R6 safety net)", () => {
    const bare = createMemoryDb().sqlite; // no migration run → table does not exist
    expect(() => readDisabledExerciseIds(bare)).not.toThrow();
    expect(readDisabledExerciseIds(bare)).toEqual(new Set());
  });
});

describe("setExerciseEnabled (U2)", () => {
  it("disabling then reading includes the id", () => {
    setExerciseEnabled(sqlite, "ex-3", false);
    expect(readDisabledExerciseIds(sqlite).has("ex-3")).toBe(true);
  });

  it("re-enabling removes the id from the disabled set", () => {
    setExerciseEnabled(sqlite, "ex-4", false);
    expect(readDisabledExerciseIds(sqlite).has("ex-4")).toBe(true);
    setExerciseEnabled(sqlite, "ex-4", true);
    expect(readDisabledExerciseIds(sqlite).has("ex-4")).toBe(false);
  });

  it("is an idempotent single-row upsert (toggling twice leaves exactly one row)", () => {
    setExerciseEnabled(sqlite, "ex-5", false);
    setExerciseEnabled(sqlite, "ex-5", true);
    setExerciseEnabled(sqlite, "ex-5", false);
    expect(rowCount()).toBe(1);
    expect(readDisabledExerciseIds(sqlite).has("ex-5")).toBe(true);
  });
});
