import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { contentHash } from "@/src/lib/artifact/cascade";
import type { Plan } from "@/src/lib/artifact/model";
import {
  ensurePlan,
  loadPlan,
  savePlan,
} from "@/src/lib/db/plan-store";

/**
 * A-U1 plan-store tests. The persistence layer is the foundation the Server
 * Action (A-U2) depends on, so the contract is pinned here test-first:
 *   - round-trip: savePlan then loadPlan returns the same document, with a
 *     matching contentHash and an incremented version;
 *   - provenance append: each savePlan writes exactly one provenance row with
 *     the given activity + payload;
 *   - ensurePlan: generates + persists once, reads thereafter (no regenerate);
 *   - atomicity: a forced provenance failure rolls back the plan upsert too;
 *   - absent plan: loadPlan returns null.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

const PLAN_ID = "plan-test";
const MEMBER_ID = "member-test";

/** A tiny but schema-valid Plan fixture (no graph dependency needed). */
function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    id: PLAN_ID,
    memberId: MEMBER_ID,
    title: "Test Plan",
    spec: { goalSummary: "test goal" },
    blocks: [],
    provenance: null,
    ...overrides,
  };
}

let sqlite: Database.Database;

beforeEach(() => {
  const mem = createMemoryDb();
  sqlite = mem.sqlite;
  migrate(mem.db, { migrationsFolder: MIGRATIONS });
});

function countProvenance(planId: string): number {
  const row = sqlite
    .prepare("SELECT COUNT(*) AS n FROM provenance WHERE plan_id = ?")
    .get(planId) as { n: number };
  return row.n;
}

function provenanceRows(planId: string): { activity: string; payload: string }[] {
  // Order by rowid — the audit log's monotonic insertion order. created_at has
  // 1-second resolution, so two saves in the same second tie on it; rowid does
  // not. Any consumer reading provenance chronologically must order by rowid.
  return sqlite
    .prepare("SELECT activity, payload FROM provenance WHERE plan_id = ? ORDER BY rowid")
    .all(planId) as { activity: string; payload: string }[];
}

describe("plan-store", () => {
  it("round-trips a plan: same document, matching hash, incremented version", () => {
    const plan = makePlan({ title: "Original" });
    savePlan(sqlite, { plan, activity: "generate", payload: { source: "test" } });

    const loaded = loadPlan(sqlite, PLAN_ID);
    expect(loaded).not.toBeNull();
    expect(loaded!.document).toEqual(plan);
    expect(loaded!.contentHash).toBe(contentHash(plan));
    expect(loaded!.version).toBe(1);

    // A second save of a changed plan bumps the version and re-hashes.
    const edited = makePlan({ title: "Edited" });
    savePlan(sqlite, { plan: edited, activity: "apply", payload: { op: "swap" } });
    const reloaded = loadPlan(sqlite, PLAN_ID);
    expect(reloaded!.document.title).toBe("Edited");
    expect(reloaded!.contentHash).toBe(contentHash(edited));
    expect(reloaded!.version).toBe(2);
  });

  it("appends exactly one provenance row per save, with the activity + payload", () => {
    const plan = makePlan();
    savePlan(sqlite, { plan, activity: "generate", payload: { a: 1 } });
    expect(countProvenance(PLAN_ID)).toBe(1);

    savePlan(sqlite, { plan, activity: "apply", payload: { op: "swap", target: "day-mon" } });
    expect(countProvenance(PLAN_ID)).toBe(2);

    const rows = provenanceRows(PLAN_ID);
    expect(rows.map((r) => r.activity)).toEqual(["generate", "apply"]);
    // payload is stored as JSON (drizzle json mode -> a JSON string column).
    const applyPayload = JSON.parse(rows[1].payload) as Record<string, unknown>;
    expect(applyPayload).toMatchObject({ op: "swap", target: "day-mon" });
  });

  it("ensurePlan generates + persists once, then reads without regenerating", () => {
    let buildCount = 0;
    const build = () => {
      buildCount += 1;
      return makePlan({ title: `built-${buildCount}` });
    };

    const first = ensurePlan(sqlite, PLAN_ID, build);
    expect(buildCount).toBe(1);
    expect(first.title).toBe("built-1");
    // One generate provenance row from the initial materialization.
    expect(countProvenance(PLAN_ID)).toBe(1);
    expect(provenanceRows(PLAN_ID)[0].activity).toBe("generate");

    const second = ensurePlan(sqlite, PLAN_ID, build);
    expect(buildCount).toBe(1); // did NOT rebuild
    expect(second.title).toBe("built-1"); // read the persisted row
    expect(countProvenance(PLAN_ID)).toBe(1); // no new provenance write
  });

  it("is atomic: a failing provenance insert rolls back the plan upsert", () => {
    // Seed a known plan so we can assert it is unchanged after a failed save.
    const original = makePlan({ title: "Untouched" });
    savePlan(sqlite, { plan: original, activity: "generate", payload: {} });
    const versionBefore = loadPlan(sqlite, PLAN_ID)!.version;

    // A payload that cannot be JSON-serialized forces the provenance insert to
    // throw inside the transaction; better-sqlite3 rolls the whole tx back.
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    expect(() =>
      savePlan(sqlite, {
        plan: makePlan({ title: "Should not persist" }),
        activity: "apply",
        payload: circular,
      }),
    ).toThrow();

    const after = loadPlan(sqlite, PLAN_ID)!;
    expect(after.document.title).toBe("Untouched");
    expect(after.version).toBe(versionBefore);
    expect(countProvenance(PLAN_ID)).toBe(1); // the failed apply left no row
  });

  it("returns null for an absent plan", () => {
    expect(loadPlan(sqlite, "does-not-exist")).toBeNull();
  });
});
