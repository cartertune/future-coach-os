import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { buildMemberConstraints, type MemberConstraints } from "@/src/lib/safety/constraints";
import { safetyFilter } from "@/src/lib/safety/safety-filter";
import { createResolver, type Resolver } from "@/src/lib/graph/resolver";
import { getOfflineEmbedder } from "@/src/lib/graph/embeddings";
import { buildJordanPlan } from "@/src/lib/artifact/build-plan";
import { savePlan, loadPlan } from "@/src/lib/db/plan-store";
import { contentHash } from "@/src/lib/artifact/cascade";
import { findNode, type Plan } from "@/src/lib/artifact/model";
import {
  applyProposalCore,
  rejectProposalCore,
  refreshArtifactCore,
  previewProposalCore,
  type ApplyEnv,
} from "@/app/(app)/build/apply-core";

/**
 * A-U2 Server Action core tests. The integrity guarantees (test-first):
 *   - apply persists a swap + writes a provenance row;
 *   - apply persists a generate (new safe session);
 *   - a stale baseHash is rejected and does NOT mutate the plan;
 *   - an unsafe / out-of-catalog swap is blocked server-side and never persists,
 *     even when the client "approved" it;
 *   - reject writes a provenance row and leaves the plan byte-identical;
 *   - refresh returns the current persisted plan.
 *
 * The core functions are pure (no Next runtime) so they run in the node project,
 * exactly like the handleProposeEdit tests. The thin "use server" exports in
 * actions.ts wrap these with getGraphKernel/getSqlite.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

const PLAN_ID = "plan-jordan-q3";

let sqlite: Database.Database;
let graph: KnowledgeGraph;
let constraints: MemberConstraints;
let resolver: Resolver;
let env: ApplyEnv;
let safeId: string;
let unsafeKneeId: string;
let targetDayId: string;

beforeEach(async () => {
  const mem = createMemoryDb();
  sqlite = mem.sqlite;
  migrate(mem.db, { migrationsFolder: MIGRATIONS });
  await seedInto(mem.db, sqlite, { offline: true });
  graph = KnowledgeGraph.fromDb(sqlite);
  constraints = buildMemberConstraints(graph);
  resolver = createResolver({ graph, embeddings: [], embedder: getOfflineEmbedder() });
  env = { sqlite, graph, constraints, resolver };

  const safety = safetyFilter({ graph, constraints });
  safeId = safety.included[0].exerciseId;
  unsafeKneeId = graph
    .nodesOfType("exercise")
    .find(
      (n) =>
        n.props?.synthetic !== true &&
        graph.outEdges(n.id, "stresses").some((e) => e.dst === "joint:knee"),
    )!.id;

  // Materialize + persist the initial plan, then pick a training day with
  // exercises as the swap/generate target.
  const plan = buildJordanPlan({ graph, constraints, resolver });
  savePlan(sqlite, { plan, activity: "generate", payload: {} });
  targetDayId = findTrainingDay(plan).id;
});

function findTrainingDay(plan: Plan): { id: string } {
  // Prefer a day with a main-phase exercise so a swap exercises the REPLACE path
  // (computeSwap replaces the first main exercise; with none it appends).
  for (const b of plan.blocks)
    for (const w of b.weeks)
      for (const d of w.days)
        if (d.exercises.some((e) => e.phase === "main")) return d;
  for (const b of plan.blocks)
    for (const w of b.weeks)
      for (const d of w.days) if (d.exercises.length > 0) return d;
  throw new Error("no training day with exercises in the seeded plan");
}

function findDayWithMultipleMains(plan: Plan): { id: string; mains: { id: string; exerciseId: string }[] } {
  for (const b of plan.blocks)
    for (const w of b.weeks)
      for (const d of w.days) {
        const mains = d.exercises.filter((e) => e.phase === "main");
        if (mains.length >= 2) return { id: d.id, mains };
      }
  throw new Error("no day with 2+ main exercises in the seeded plan");
}

function currentHash(): string {
  return loadPlan(sqlite, PLAN_ID)!.contentHash;
}

describe("applyProposalCore — swap", () => {
  it("persists a safe swap and writes a provenance apply row", async () => {
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: targetDayId,
      exerciseId: safeId,
      baseHash: currentHash(),
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // The persisted plan now contains the swapped-in exercise on the target day.
    const loaded = loadPlan(sqlite, PLAN_ID)!;
    const day = findNode(loaded.document, targetDayId);
    expect(day?.kind).toBe("day");
    if (day?.kind === "day") {
      expect(day.node.exercises.some((e) => e.exerciseId === safeId)).toBe(true);
    }
    // A provenance apply row exists.
    const n = sqlite
      .prepare("SELECT COUNT(*) AS n FROM provenance WHERE plan_id = ? AND activity = 'apply'")
      .get(PLAN_ID) as { n: number };
    expect(n.n).toBe(1);
  });

  it("blocks an unsafe (knee-stressing) swap server-side and persists nothing", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: targetDayId,
      exerciseId: unsafeKneeId, // the client "approved" it; the harness must not
      baseHash: before.contentHash,
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("unsafe");

    const after = loadPlan(sqlite, PLAN_ID)!;
    expect(after.contentHash).toBe(before.contentHash); // unchanged
    expect(after.version).toBe(before.version);
  });

  it("blocks an out-of-catalog swap", async () => {
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: targetDayId,
      exerciseId: "exercise:does-not-exist",
      baseHash: currentHash(),
    });
    expect(res.ok).toBe(false);
  });

  it("refuses an unknown op instead of silently regenerating the day", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      // a forged/malformed op must not fall through to the generate branch.
      op: "delete" as unknown as "swap",
      target: targetDayId,
      baseHash: before.contentHash,
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("invalid");
    // the day is untouched.
    expect(loadPlan(sqlite, PLAN_ID)!.contentHash).toBe(before.contentHash);
  });

  it("swaps the TARGETED exercise instance, not just the first main one", async () => {
    // The bug: a swap always replaced the first main-phase exercise, ignoring
    // which slot the coach selected. Now it targets the named instance.
    const before = loadPlan(sqlite, PLAN_ID)!;
    const { id: dayId, mains } = findDayWithMultipleMains(before.document);
    const firstMain = mains[0];
    const lastMain = mains[mains.length - 1];
    expect(firstMain.id).not.toBe(lastMain.id);

    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: dayId,
      exerciseId: safeId,
      targetExerciseInstanceId: lastMain.id, // target the LAST slot, not the first
      baseHash: before.contentHash,
    });
    expect(res.ok).toBe(true);

    const after = findNode(loadPlan(sqlite, PLAN_ID)!.document, dayId);
    if (after?.kind === "day") {
      // The targeted (last) slot now carries the new exercise.
      expect(after.node.exercises.find((e) => e.id === lastMain.id)!.exerciseId).toBe(safeId);
      // The first main slot is UNCHANGED (the bug would have swapped this one).
      expect(after.node.exercises.find((e) => e.id === firstMain.id)!.exerciseId).toBe(
        firstMain.exerciseId,
      );
    }
  });

  it("falls back to the first main exercise when no instance is targeted", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const { id: dayId, mains } = findDayWithMultipleMains(before.document);
    const firstMain = mains[0];
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: dayId,
      exerciseId: safeId,
      baseHash: before.contentHash,
    });
    expect(res.ok).toBe(true);
    const after = findNode(loadPlan(sqlite, PLAN_ID)!.document, dayId);
    if (after?.kind === "day") {
      expect(after.node.exercises.find((e) => e.id === firstMain.id)!.exerciseId).toBe(safeId);
    }
  });

  it("removes the targeted exercise instances and re-numbers order", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const { id: dayId, mains } = findDayWithMultipleMains(before.document);
    const drop = mains.slice(-2).map((m) => m.id); // remove the last 2 mains
    const dayBefore = findNode(before.document, dayId);
    const countBefore = dayBefore?.kind === "day" ? dayBefore.node.exercises.length : 0;

    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "remove",
      target: dayId,
      removeExerciseInstanceIds: drop,
      baseHash: before.contentHash,
    });
    expect(res.ok).toBe(true);

    const after = findNode(loadPlan(sqlite, PLAN_ID)!.document, dayId);
    if (after?.kind === "day") {
      expect(after.node.exercises.length).toBe(countBefore - 2);
      for (const id of drop) {
        expect(after.node.exercises.some((e) => e.id === id)).toBe(false);
      }
      // order is contiguous 1..N after the removal.
      after.node.exercises.forEach((e, i) => expect(e.order).toBe(i + 1));
    }
  });

  it("a remove with no ids is refused (invalid)", async () => {
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "remove",
      target: targetDayId,
      removeExerciseInstanceIds: [],
      baseHash: currentHash(),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("invalid");
  });

  it("rejects a stale apply and does not mutate the plan", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: targetDayId,
      exerciseId: safeId,
      baseHash: "deadbeef", // no longer matches
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("stale");

    const after = loadPlan(sqlite, PLAN_ID)!;
    expect(after.contentHash).toBe(before.contentHash);
    expect(after.version).toBe(before.version);
  });
});

describe("applyProposalCore — weekday-name target fallback", () => {
  // Belt-and-suspenders for the `wk3-thursday` hallucination: even if the agent
  // passes a weekday NAME instead of the exact day id, the apply resolves it to
  // the real day rather than 404-ing with "day not found".
  function thursdayDay(plan: Plan): { id: string } {
    for (const b of plan.blocks)
      for (const w of b.weeks)
        for (const d of w.days)
          if (d.weekday === "Thu" && d.exercises.some((e) => e.phase === "main")) return d;
    throw new Error("no Thursday training day in the seeded plan");
  }

  it("resolves a 'wk3-thursday' style target to the real block-scoped day id", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const realThu = thursdayDay(before.document);
    // The agent's hallucinated form — weekday spelled out, week index present,
    // but NOT the real block-scoped id.
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: "wk3-thursday",
      exerciseId: safeId,
      baseHash: before.contentHash,
    });
    expect(res.ok).toBe(true);
    // The swap landed on the REAL Thursday day.
    const day = findNode(loadPlan(sqlite, PLAN_ID)!.document, realThu.id);
    if (day?.kind === "day") {
      expect(day.node.exercises.some((e) => e.exerciseId === safeId)).toBe(true);
    }
  });

  it("resolves a bare 'thursday' target within the current week", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const realThu = thursdayDay(before.document);
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: "thursday",
      exerciseId: safeId,
      baseHash: before.contentHash,
    });
    expect(res.ok).toBe(true);
    const day = findNode(loadPlan(sqlite, PLAN_ID)!.document, realThu.id);
    if (day?.kind === "day") {
      expect(day.node.exercises.some((e) => e.exerciseId === safeId)).toBe(true);
    }
  });

  it("still 404s a target that names no day at all", async () => {
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: "not-a-day-or-weekday",
      exerciseId: safeId,
      baseHash: currentHash(),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("not_found");
  });

  it("a weekday-name target previews against the resolved day", async () => {
    const preview = await previewProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: "wk3-thursday",
      exerciseId: safeId,
    });
    expect(preview).not.toBeNull();
    if (preview?.kind === "swap") {
      // The preview's dayId is the RESOLVED real id, not the guessed token.
      expect(preview.dayId).toMatch(/-wk\d+-thu$/);
    }
  });
});

describe("applyProposalCore — retarget (change WHAT a day is)", () => {
  function lowerDay(plan: Plan): { id: string; primary: string } {
    for (const b of plan.blocks)
      for (const w of b.weeks)
        for (const d of w.days)
          if (d.sessionType === "strength_lower" && d.exercises.some((e) => e.phase === "main")) return d;
    throw new Error("no lower-body training day in the seeded plan");
  }

  it("flips the day's label + sessionType + targets AND regenerates the session", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const lower = lowerDay(before.document);
    expect(lower.primary).toMatch(/LOWER/);

    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "retarget",
      target: lower.id,
      focus: "upper",
      baseHash: before.contentHash,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const after = findNode(loadPlan(sqlite, PLAN_ID)!.document, lower.id);
    if (after?.kind === "day") {
      // The VISIBLE identity changed — this is what "make it upper" means.
      expect(after.node.primary).toMatch(/UPPER/);
      expect(after.node.primary).not.toMatch(/LOWER/);
      expect(after.node.sessionType).toBe("strength_upper");
      expect(after.node.targetMuscleGroups).toEqual(["chest", "back", "shoulders"]);
      // The session was regenerated (has main work) and the weekday prefix is kept.
      expect(after.node.exercises.some((e) => e.phase === "main")).toBe(true);
      expect(after.node.primary.split("·")[0].trim()).toBe(lower.primary.split("·")[0].trim());
    }
  });

  it("re-gates the regenerated session — every exercise is in the safe set", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const lower = lowerDay(before.document);
    const res = await applyProposalCore(env, {
      planId: PLAN_ID, op: "retarget", target: lower.id, focus: "push", baseHash: before.contentHash,
    });
    expect(res.ok).toBe(true);
    const safeSet = new Set(safetyFilter({ graph, constraints }).included.map((i) => i.exerciseId));
    const after = findNode(loadPlan(sqlite, PLAN_ID)!.document, lower.id);
    if (after?.kind === "day") {
      for (const ex of after.node.exercises) expect(safeSet.has(ex.exerciseId)).toBe(true);
    }
  });

  it("refuses retarget with an unknown focus", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const lower = lowerDay(before.document);
    const res = await applyProposalCore(env, {
      planId: PLAN_ID, op: "retarget", target: lower.id,
      focus: "sideways" as unknown as string, baseHash: before.contentHash,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("invalid");
    // The day is untouched.
    expect(loadPlan(sqlite, PLAN_ID)!.contentHash).toBe(before.contentHash);
  });

  it("retarget preview reports the from→to labels and matches apply", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const lower = lowerDay(before.document);
    const preview = await previewProposalCore(env, {
      planId: PLAN_ID, op: "retarget", target: lower.id, focus: "upper",
    });
    expect(preview?.kind).toBe("retarget");
    if (preview?.kind === "retarget") {
      expect(preview.fromLabel).toMatch(/LOWER/);
      expect(preview.toLabel).toMatch(/UPPER/);
      // Apply and confirm the persisted label equals the preview's toLabel.
      const res = await applyProposalCore(env, {
        planId: PLAN_ID, op: "retarget", target: lower.id, focus: "upper", baseHash: before.contentHash,
      });
      expect(res.ok).toBe(true);
      const after = findNode(loadPlan(sqlite, PLAN_ID)!.document, lower.id);
      if (after?.kind === "day") expect(after.node.primary).toBe(preview.toLabel);
    }
  });
});

describe("applyProposalCore — generate", () => {
  it("persists a regenerated safe session; all exercises are in the safe set", async () => {
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "generate",
      target: targetDayId,
      prompt: "lower-body strength session",
      timeWindowMinutes: 50,
      baseHash: currentHash(),
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const safeSet = new Set(
      safetyFilter({ graph, constraints }).included.map((i) => i.exerciseId),
    );
    const loaded = loadPlan(sqlite, PLAN_ID)!;
    const day = findNode(loaded.document, targetDayId);
    if (day?.kind === "day") {
      expect(day.node.exercises.length).toBeGreaterThan(0);
      for (const ex of day.node.exercises) {
        expect(safeSet.has(ex.exerciseId)).toBe(true);
      }
    }
  });
});

describe("applyProposalCore — empty/main-less guard", () => {
  it("refuses to persist a generate that yields no safe main work", async () => {
    // A graph with NO exercises → the safety filter's safe set is empty → the
    // generator returns an empty session that passes the per-child gate
    // vacuously. The guard must refuse it rather than gut the day.
    const emptyGraph = KnowledgeGraph.fromArrays([], []);
    const emptyConstraints: MemberConstraints = {
      ...constraints,
      injuries: [],
    };
    const emptyEnv: ApplyEnv = {
      sqlite,
      graph: emptyGraph,
      constraints: emptyConstraints,
      resolver: createResolver({ graph: emptyGraph, embeddings: [], embedder: getOfflineEmbedder() }),
    };
    const before = loadPlan(sqlite, PLAN_ID)!;
    const res = await applyProposalCore(emptyEnv, {
      planId: PLAN_ID,
      op: "generate",
      target: targetDayId,
      prompt: "anything",
      timeWindowMinutes: 50,
      baseHash: before.contentHash,
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("blocked_unresolved");
    // The day was NOT emptied — the plan is untouched.
    expect(loadPlan(sqlite, PLAN_ID)!.contentHash).toBe(before.contentHash);
  });
});

describe("previewProposalCore — the preview MATCHES what apply persists", () => {
  it("swap preview's `after` equals the exercise apply actually swaps in", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const preview = await previewProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: targetDayId,
      exerciseId: safeId,
    });
    expect(preview).not.toBeNull();
    if (!preview || preview.kind !== "swap") throw new Error("expected a swap preview");

    // The preview claims this exercise + position will be the result.
    expect(preview.after.displayName).toBe(graph.node(safeId)!.label);

    // Now actually apply and confirm the persisted day matches the preview.
    const res = await applyProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: targetDayId,
      exerciseId: safeId,
      baseHash: before.contentHash,
    });
    expect(res.ok).toBe(true);
    const day = findNode(loadPlan(sqlite, PLAN_ID)!.document, targetDayId);
    if (day?.kind === "day") {
      const swapped = day.node.exercises.find((e) => e.exerciseId === safeId)!;
      // The preview's after line describes the SAME instance apply produced.
      expect(swapped.displayName).toBe(preview.after.displayName);
      expect(swapped.order).toBe(preview.after.order);
      expect(swapped.reps).toBe(preview.after.reps);
      expect(swapped.loadOrRpe).toBe(preview.after.loadOrRpe);
      // For an in-place replace, computeSwap reuses the replaced instance's id,
      // so the named removedInstanceId is exactly the instance now carrying the
      // new exercise (the center overlay diffs against this id pre-apply). For an
      // append (no main exercise to replace) removedInstanceId is null.
      if (preview.removedInstanceId !== null) {
        expect(swapped.id).toBe(preview.removedInstanceId);
        const atPosition = day.node.exercises.find((e) => e.id === preview.removedInstanceId)!;
        expect(atPosition.exerciseId).toBe(safeId);
      }
    }
  });

  it("preview is read-only (does not mutate the plan)", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    await previewProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: targetDayId,
      exerciseId: safeId,
    });
    const after = loadPlan(sqlite, PLAN_ID)!;
    expect(after.contentHash).toBe(before.contentHash);
    expect(after.version).toBe(before.version);
  });

  it("generate preview reports the real exercise count (honest — runs generateSession)", async () => {
    const preview = await previewProposalCore(env, {
      planId: PLAN_ID,
      op: "generate",
      target: targetDayId,
      timeWindowMinutes: 35,
    });
    expect(preview?.kind).toBe("generate");
    if (preview?.kind === "generate") {
      expect(preview.summary).toMatch(/regenerate/i);
      expect(preview.summary).toMatch(/\d+ exercises/); // a concrete count, not a canned promise
    }
  });

  it("returns null for a non-existent day (no meaningful preview)", async () => {
    const preview = await previewProposalCore(env, {
      planId: PLAN_ID,
      op: "swap",
      target: "no-such-day",
      exerciseId: safeId,
    });
    expect(preview).toBeNull();
  });
});

describe("rejectProposalCore", () => {
  it("writes a reject provenance row and leaves the plan unchanged", async () => {
    const before = loadPlan(sqlite, PLAN_ID)!;
    const res = await rejectProposalCore(env, {
      planId: PLAN_ID,
      payload: { op: "swap", target: targetDayId },
    });
    expect(res.ok).toBe(true);

    const after = loadPlan(sqlite, PLAN_ID)!;
    expect(after.contentHash).toBe(before.contentHash);
    expect(after.version).toBe(before.version); // no plan version bump
    const n = sqlite
      .prepare("SELECT COUNT(*) AS n FROM provenance WHERE plan_id = ? AND activity = 'reject'")
      .get(PLAN_ID) as { n: number };
    expect(n.n).toBe(1);
  });
});

describe("refreshArtifactCore", () => {
  it("returns the current persisted plan", async () => {
    const res = await refreshArtifactCore(env, { planId: PLAN_ID });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.plan.id).toBe(PLAN_ID);
    // The returned document hashes to the persisted plan's content hash.
    expect(contentHash(res.plan)).toBe(loadPlan(sqlite, PLAN_ID)!.contentHash);
  });
});
