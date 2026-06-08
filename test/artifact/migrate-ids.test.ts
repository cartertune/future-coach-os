import { describe, expect, it } from "vitest";
import { migratePlanIds, planNeedsIdMigration } from "@/src/lib/artifact/migrate-ids";
import { findNode, type Plan } from "@/src/lib/artifact/model";

/**
 * Self-healing id migration. A plan persisted under the OLD scheme had day ids
 * scoped only to the weekday (`wk3-mon`) and exercise ids scoped only to the day
 * (`gen-1`) — both repeating across blocks/days. That broke two real demo flows:
 *   - a remove/swap could hit the WRONG duplicate-id node ("I still see 10
 *     exercises" after a remove), and
 *   - the agent had no stable id to target a day at week zoom.
 * The migration rewrites ids to the globally-unique block-scoped scheme in place,
 * preserving structure + applied edits.
 */

/** A minimal plan in the OLD (stale) id scheme — two blocks that COLLIDE on ids. */
function stalePlan(): Plan {
  const mkDay = (weekday: string, exCount: number) => ({
    id: `wk3-${weekday.slice(0, 3).toLowerCase()}`, // old: not block-scoped
    weekday,
    spec: { intent: null },
    type: "strength" as const,
    sessionType: "strength_lower" as const,
    primary: `${weekday.toUpperCase()} · LOWER`,
    durationMin: 50,
    targetMuscleGroups: [],
    isFlagged: false,
    chip: null,
    note: null,
    exercises: Array.from({ length: exCount }, (_, i) => ({
      id: `gen-${i + 1}`, // old: not day-scoped — repeats across days
      order: i + 1,
      exerciseId: `exercise:ex-${i + 1}`,
      displayName: `Ex ${i + 1}`,
      phase: "main" as const,
      sets: 3,
      reps: "3 × 8",
      loadOrRpe: "@ RPE 7",
      restSeconds: 90,
      note: null,
      supersetGroup: null,
      diffState: "current" as const,
      provenance: null,
    })),
    provenance: null,
  });
  const mkBlock = (id: string, name: string) => ({
    id,
    index: 1,
    name,
    spec: { intent: "x", constraints: [] },
    weekRange: "WK 1–4",
    durationWeeks: 4,
    status: "current" as const,
    progressPct: 0,
    isCurrent: true,
    weeks: [
      {
        id: "wk-3", // old: not block-scoped
        index: 3,
        label: "WK 3",
        spec: { intent: null },
        summary: "",
        densityBars: [],
        status: "current" as const,
        isCurrent: true,
        days: [mkDay("Mon", 10), mkDay("Thu", 10)],
        provenance: null,
      },
    ],
    provenance: null,
  });
  return {
    id: "plan-jordan-q3",
    memberId: "m1",
    title: "T",
    spec: { goalSummary: "" },
    blocks: [mkBlock("block-01-base", "01 BASE"), mkBlock("block-02-accumulation", "02 ACCUMULATION")],
    provenance: null,
  };
}

function allDayIds(p: Plan): string[] {
  const out: string[] = [];
  for (const b of p.blocks) for (const w of b.weeks) for (const d of w.days) out.push(d.id);
  return out;
}
function allExerciseIds(p: Plan): string[] {
  const out: string[] = [];
  for (const b of p.blocks) for (const w of b.weeks) for (const d of w.days) for (const e of d.exercises) out.push(e.id);
  return out;
}

describe("planNeedsIdMigration", () => {
  it("flags a plan whose day ids are not block-scoped", () => {
    expect(planNeedsIdMigration(stalePlan())).toBe(true);
  });

  it("does not flag an already-migrated plan", () => {
    expect(planNeedsIdMigration(migratePlanIds(stalePlan()))).toBe(false);
  });
});

describe("migratePlanIds", () => {
  it("rewrites day ids to the block-scoped scheme (matching build-plan.ts)", () => {
    const migrated = migratePlanIds(stalePlan());
    const ids = allDayIds(migrated);
    expect(ids).toContain("block-02-accumulation-wk3-mon");
    expect(ids).toContain("block-02-accumulation-wk3-thu");
    expect(ids).toContain("block-01-base-wk3-mon");
  });

  it("makes every day id globally unique (no cross-block collision)", () => {
    const ids = allDayIds(migratePlanIds(stalePlan()));
    expect(ids.length).toBe(new Set(ids).size);
  });

  it("makes every exercise instance id globally unique", () => {
    const ids = allExerciseIds(migratePlanIds(stalePlan()));
    expect(ids.length).toBe(new Set(ids).size);
  });

  it("prefixes exercise ids with their new day id (preserving the gen-N suffix)", () => {
    const migrated = migratePlanIds(stalePlan());
    const day = findNode(migrated, "block-02-accumulation-wk3-thu");
    expect(day?.kind).toBe("day");
    if (day?.kind === "day") {
      expect(day.node.exercises[0].id).toBe("block-02-accumulation-wk3-thu-gen-1");
    }
  });

  it("is idempotent — re-running changes nothing", () => {
    const once = migratePlanIds(stalePlan());
    const twice = migratePlanIds(once);
    expect(JSON.stringify(twice)).toBe(JSON.stringify(once));
  });

  it("preserves structure + non-id content (exercise count, weekday, edits)", () => {
    const migrated = migratePlanIds(stalePlan());
    const day = findNode(migrated, "block-02-accumulation-wk3-thu");
    if (day?.kind === "day") {
      expect(day.node.exercises.length).toBe(10);
      expect(day.node.weekday).toBe("Thu");
    }
  });

  it("does not mutate the input plan", () => {
    const original = stalePlan();
    const snapshot = JSON.stringify(original);
    migratePlanIds(original);
    expect(JSON.stringify(original)).toBe(snapshot);
  });
});
