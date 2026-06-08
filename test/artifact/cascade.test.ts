import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { buildMemberConstraints, type MemberConstraints } from "@/src/lib/safety/constraints";
import { safetyFilter } from "@/src/lib/safety/safety-filter";
import {
  applyCascade,
  contentHash,
  gateChildExercises,
  proposeCascade,
  rollbackCascade,
} from "@/src/lib/artifact/cascade";
import type { DayGenerator } from "@/src/lib/artifact/derive";
import type { Block, Day, ExerciseInstance, Plan, Week } from "@/src/lib/artifact/model";

/**
 * U8 cascade-harness tests. The safety-critical invariant is the PER-CHILD gate:
 * a re-derivation that would introduce a contraindicated / out-of-catalog /
 * not-in-safe-set exercise is blocked before it becomes reviewable. Plus the
 * bounds: staleness, no auto-commit, atomic + partial apply, rollback.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

let graph: KnowledgeGraph;
let constraints: MemberConstraints;
let safeId: string;
let unsafeKneeId: string;

beforeAll(async () => {
  const { db, sqlite } = createMemoryDb();
  migrate(db, { migrationsFolder: MIGRATIONS });
  await seedInto(db, sqlite, { offline: true });
  graph = KnowledgeGraph.fromDb(sqlite);
  constraints = buildMemberConstraints(graph);
  const safety = safetyFilter({ graph, constraints });
  safeId = safety.included[0].exerciseId;
  // A knee-stressing (injury-excluded) exercise for the unsafe case.
  unsafeKneeId = graph
    .nodesOfType("exercise")
    .find(
      (n) =>
        n.props?.synthetic !== true &&
        graph.outEdges(n.id, "stresses").some((e) => e.dst === "joint:knee"),
    )!.id;
});

function exInstance(id: string, exerciseId: string): ExerciseInstance {
  return {
    id,
    order: 1,
    exerciseId,
    displayName: "x",
    phase: "main",
    sets: 3,
    reps: "3 × 8",
    loadOrRpe: "@ RPE 7",
    restSeconds: 90,
    note: null,
    supersetGroup: null,
    diffState: "current",
    provenance: null,
  };
}

function day(id: string, exercises: ExerciseInstance[]): Day {
  return {
    id,
    weekday: "mon",
    spec: { intent: null },
    type: "strength",
    sessionType: "strength_lower",
    primary: "MON · LOWER",
    durationMin: 50,
    targetMuscleGroups: [],
    isFlagged: false,
    chip: null,
    note: null,
    exercises,
    provenance: null,
  };
}

function plan(block: Block): Plan {
  return {
    id: "plan-1",
    memberId: "mbr_01HX9JORDAN",
    title: "T",
    spec: { goalSummary: "" },
    blocks: [block],
    provenance: null,
  };
}

function block(intent: string, days: Day[]): Block {
  const week: Week = {
    id: "wk-1",
    index: 1,
    label: "WK 1",
    spec: { intent: null },
    summary: "",
    densityBars: [],
    status: "current",
    isCurrent: true,
    days,
    provenance: null,
  };
  return {
    id: "block-1",
    index: 1,
    name: "01 BASE",
    spec: { intent, constraints: [] },
    weekRange: "WK 1",
    durationWeeks: 1,
    status: "current",
    progressPct: 0,
    isCurrent: true,
    weeks: [week],
    provenance: null,
  };
}

describe("U8 — per-child safety gate", () => {
  it("gateChildExercises blocks an out-of-catalog exercise_id", () => {
    const res = gateChildExercises(graph, constraints, [exInstance("e", "not-a-real-id")]);
    expect(res.safe).toBe(false);
    if (!res.safe) expect(res.reason).toMatch(/not in the catalog/i);
  });

  it("gateChildExercises blocks a not-in-safe-set exercise (injury-excluded)", () => {
    const res = gateChildExercises(graph, constraints, [exInstance("e", unsafeKneeId)]);
    expect(res.safe).toBe(false);
    if (!res.safe) expect(res.offendingExerciseId).toBe(unsafeKneeId);
  });

  it("gateChildExercises passes a safe exercise", () => {
    const res = gateChildExercises(graph, constraints, [exInstance("e", safeId)]);
    expect(res.safe).toBe(true);
  });

  it("gateChildExercises blocks an out-of-catalog exercise (disabledIds forward)", () => {
    const res = gateChildExercises(
      graph,
      constraints,
      [exInstance("e", safeId)],
      new Set([safeId]),
    );
    expect(res.safe).toBe(false);
    if (!res.safe) {
      expect(res.offendingExerciseId).toBe(safeId);
      expect(res.reason).toMatch(/active catalog|core catalog/i);
    }
  });

  it("gateChildExercises catches an unsafe exercise at ANY position in a multi-exercise day", () => {
    // Realistic training day: several safe exercises with one unsafe in the middle.
    const safety = safetyFilter({ graph, constraints });
    const safeIds = safety.included.slice(0, 2).map((i) => i.exerciseId);
    const day = [
      exInstance("e1", safeIds[0]),
      exInstance("e2", unsafeKneeId), // unsafe, not first
      exInstance("e3", safeIds[1]),
    ];
    const res = gateChildExercises(graph, constraints, day);
    expect(res.safe).toBe(false);
    if (!res.safe) expect(res.offendingExerciseId).toBe(unsafeKneeId);
  });

  it("gateChildExercises passes a multi-exercise day where every exercise is safe", () => {
    const safe = safetyFilter({ graph, constraints }).included.slice(0, 3).map((i) => i.exerciseId);
    const day = safe.map((id, i) => exInstance(`e${i}`, id));
    expect(day.length).toBeGreaterThan(1);
    const res = gateChildExercises(graph, constraints, day);
    expect(res.safe).toBe(true);
  });

  it("a cascade re-deriving an unsafe day blocks that child (kept out of reviewable)", () => {
    const start = plan(block("old", [day("mon", [exInstance("i1", safeId)])]));
    // The generator re-derives mon with a KNEE-UNSAFE exercise.
    const badGenerator: DayGenerator = ({ day }) => ({
      ...day,
      exercises: [exInstance(`${day.id}-x`, unsafeKneeId)],
    });
    const edited: Block = { ...start.blocks[0], spec: { intent: "new", constraints: [] } };
    const res = proposeCascade({
      plan: start,
      editedBlock: edited,
      graph,
      constraints,
      generate: badGenerator,
    });
    expect(res.status).toBe("proposal");
    if (res.status !== "proposal") return;
    // The unsafe day is in `blocked`, NOT in the reviewable `children`.
    expect(res.children.find((c) => c.targetId === "mon")).toBeUndefined();
    expect(res.blocked.find((c) => c.targetId === "mon")).toBeDefined();
  });

  it("a cascade re-deriving a safe day yields a clean reviewable child", () => {
    const other = graph
      .nodesOfType("exercise")
      .find((n) => n.props?.synthetic !== true && n.id !== safeId &&
        safetyFilter({ graph, constraints }).included.some((i) => i.exerciseId === n.id))!.id;
    const start = plan(block("old", [day("mon", [exInstance("i1", safeId)])]));
    const goodGenerator: DayGenerator = ({ day }) => ({
      ...day,
      exercises: [exInstance(`${day.id}-x`, other)],
    });
    const edited: Block = { ...start.blocks[0], spec: { intent: "new", constraints: [] } };
    const res = proposeCascade({ plan: start, editedBlock: edited, graph, constraints, generate: goodGenerator });
    if (res.status !== "proposal") throw new Error("blocked");
    expect(res.children.find((c) => c.targetId === "mon")).toBeDefined();
    expect(res.blocked).toHaveLength(0);
  });
});

describe("U8 — blast-radius guard", () => {
  it("a re-derived day whose id escapes the edited block subtree is blocked", () => {
    const start = plan(block("old", [day("mon", [exInstance("i1", safeId)])]));
    // A malformed generator that renames the day to a foreign id.
    const escapeGenerator: DayGenerator = ({ day }) => ({
      ...day,
      id: "FOREIGN-DAY",
      exercises: [exInstance("x", safeId)],
    });
    const res = proposeCascade({
      plan: start,
      editedBlock: { ...start.blocks[0], spec: { intent: "new", constraints: [] } },
      graph, constraints, generate: escapeGenerator,
    });
    if (res.status !== "proposal") throw new Error("blocked");
    expect(res.children).toHaveLength(0);
    expect(res.blocked.some((c) => /blast-radius/.test(c.blockReason ?? ""))).toBe(true);
  });
});

describe("U8 — no auto-commit + staleness", () => {
  it("proposeCascade never mutates the input plan", () => {
    const start = plan(block("old", [day("mon", [exInstance("i1", safeId)])]));
    const snapshot = contentHash(start);
    const gen: DayGenerator = ({ day }) => ({ ...day, exercises: [exInstance(`${day.id}-x`, safeId)] });
    proposeCascade({
      plan: start,
      editedBlock: { ...start.blocks[0], spec: { intent: "new", constraints: [] } },
      graph,
      constraints,
      generate: gen,
    });
    expect(contentHash(start)).toBe(snapshot);
  });

  it("applyCascade rejects with reason 'stale' when the plan changed since propose", () => {
    const start = plan(block("old", [day("mon", [exInstance("i1", safeId)])]));
    const other = graph.nodesOfType("exercise").find((n) =>
      n.props?.synthetic !== true && n.id !== safeId &&
      safetyFilter({ graph, constraints }).included.some((i) => i.exerciseId === n.id))!.id;
    const gen: DayGenerator = ({ day }) => ({ ...day, exercises: [exInstance(`${day.id}-x`, other)] });
    const proposal = proposeCascade({
      plan: start,
      editedBlock: { ...start.blocks[0], spec: { intent: "new", constraints: [] } },
      graph, constraints, generate: gen,
    });
    if (proposal.status !== "proposal") throw new Error("blocked");

    // Mutate the plan after proposing (a concurrent coach edit).
    const mutated = plan(block("CHANGED", [day("mon", [exInstance("i1", safeId)])]));
    const res = applyCascade({ plan: mutated, proposal });
    expect(res.status).toBe("rejected");
    expect(res.reason).toBe("stale");
  });
});

describe("U8 — apply + rollback", () => {
  it("apply-all applies the clean children and round-trips via rollback", () => {
    const other = graph.nodesOfType("exercise").find((n) =>
      n.props?.synthetic !== true && n.id !== safeId &&
      safetyFilter({ graph, constraints }).included.some((i) => i.exerciseId === n.id))!.id;
    const start = plan(block("old", [day("mon", [exInstance("i1", safeId)])]));
    const gen: DayGenerator = ({ day }) => ({ ...day, exercises: [exInstance(`${day.id}-x`, other)] });
    const proposal = proposeCascade({
      plan: start,
      editedBlock: { ...start.blocks[0], spec: { intent: "new", constraints: [] } },
      graph, constraints, generate: gen,
    });
    if (proposal.status !== "proposal") throw new Error("blocked");
    expect(proposal.children.length).toBeGreaterThan(0);

    const applied = applyCascade({ plan: start, proposal });
    expect(applied.status).toBe("applied");
    const newPlan = applied.plan!;
    // The mon day now has the re-derived exercise.
    const monDay = newPlan.blocks[0].weeks[0].days.find((d) => d.id === "mon")!;
    expect(monDay.exercises[0].exerciseId).toBe(other);

    // Rollback restores the original.
    const restored = rollbackCascade({ plan: newPlan, applied: proposal.children });
    const restoredMon = restored.blocks[0].weeks[0].days.find((d) => d.id === "mon")!;
    expect(restoredMon.exercises[0].exerciseId).toBe(safeId);
  });

  it("applyCascade atomically rejects when a target day vanished since propose", () => {
    const other = graph.nodesOfType("exercise").find((n) =>
      n.props?.synthetic !== true && n.id !== safeId &&
      safetyFilter({ graph, constraints }).included.some((i) => i.exerciseId === n.id))!.id;
    const start = plan(block("old", [
      day("mon", [exInstance("i1", safeId)]),
      day("tue", [exInstance("i2", safeId)]),
    ]));
    const gen: DayGenerator = ({ day }) => ({ ...day, exercises: [exInstance(`${day.id}-x`, other)] });
    const proposal = proposeCascade({
      plan: start,
      editedBlock: { ...start.blocks[0], spec: { intent: "new", constraints: [] } },
      graph, constraints, generate: gen,
    });
    if (proposal.status !== "proposal") throw new Error("blocked");

    // A concurrent edit removes the "tue" day, but the content hash is preserved
    // by re-stamping it so we exercise the target-not-found path specifically (a
    // structural deletion, not a hash mismatch).
    const mutated = plan(block("old", [day("mon", [exInstance("i1", safeId)])]));
    // Force the staleness guard to pass so the target-not-found guard is reached.
    const forced = { ...proposal, baseHash: contentHash(mutated) };
    const res = applyCascade({ plan: mutated, proposal: forced });
    expect(res.status).toBe("rejected");
    expect(res.reason).toMatch(/not found/i);
  });
});
