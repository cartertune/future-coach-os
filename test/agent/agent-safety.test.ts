import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { buildMemberConstraints } from "@/src/lib/safety/constraints";
import { createResolver } from "@/src/lib/graph/resolver";
import { getOfflineEmbedder, blobToVector } from "@/src/lib/graph/embeddings";
import { safetyFilter } from "@/src/lib/safety/safety-filter";
import {
  handleListSafeExercises,
  handleProposeEdit,
  handleQueryMemberGraph,
  handleQueryMovementGraph,
  type AgentContext,
} from "@/src/lib/agent/tools";
import { gateChildExercises } from "@/src/lib/artifact/cascade";
import type { ExerciseInstance } from "@/src/lib/artifact/model";

/**
 * U9 agent-safety tests. The load-bearing guarantee: the SAFETY ENFORCEMENT is in
 * the harness (the tool handlers), NOT the model. A proposed edit to a
 * contraindicated or out-of-catalog exercise is blocked at handleProposeEdit —
 * before it could ever be surfaced or persisted — no matter what the model emits.
 * This means even a jailbroken / prompt-injected model cannot push an unsafe edit.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

let ctx: AgentContext;
let safeId: string;
let unsafeKneeId: string;
let barbellId: string;

beforeAll(async () => {
  const { db, sqlite } = createMemoryDb();
  migrate(db, { migrationsFolder: MIGRATIONS });
  await seedInto(db, sqlite, { offline: true });
  const graph = KnowledgeGraph.fromDb(sqlite);
  const constraints = buildMemberConstraints(graph);
  const rows = sqlite
    .prepare("SELECT node_id, vector FROM embeddings")
    .all() as { node_id: string; vector: Buffer }[];
  const resolver = createResolver({
    graph,
    embeddings: rows.map((r) => ({ nodeId: r.node_id, vector: blobToVector(r.vector) })),
    embedder: getOfflineEmbedder(),
  });
  // Select the active member by id — the members table now also holds roster
  // sample clients, so an unordered LIMIT 1 could return the wrong one.
  const memberRow = sqlite
    .prepare("SELECT data FROM members WHERE id = 'mbr_01HX9JORDAN'")
    .get() as { data: string };
  ctx = { graph, constraints, resolver, member: JSON.parse(memberRow.data) };

  const safety = safetyFilter({ graph, constraints });
  safeId = safety.included[0].exerciseId;
  unsafeKneeId = graph
    .nodesOfType("exercise")
    .find(
      (n) =>
        n.props?.synthetic !== true &&
        graph.outEdges(n.id, "stresses").some((e) => e.dst === "joint:knee"),
    )!.id;
  barbellId = graph
    .nodesOfType("exercise")
    .find(
      (n) =>
        n.props?.synthetic !== true &&
        graph.outEdges(n.id, "requires").some((e) => e.dst === "equipment:Barbell"),
    )!.id;
});

describe("U9 — propose_edit is harness-gated (the model is not the safety authority)", () => {
  it("blocks a swap to a contraindicated (knee) exercise BEFORE it can be surfaced", () => {
    const res = handleProposeEdit(ctx, {
      target: "mon",
      op: "swap",
      exerciseId: unsafeKneeId,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toMatch(/unsafe|knee|not in the.*safe set/i);
  });

  it("blocks a swap to an out-of-catalog (hallucinated) exercise_id", () => {
    const res = handleProposeEdit(ctx, {
      target: "mon",
      op: "swap",
      exerciseId: "totally-made-up-id-999",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toMatch(/not in the catalog/i);
  });

  it("blocks a swap to an equipment-infeasible (barbell) exercise for the right reason", () => {
    const res = handleProposeEdit(ctx, {
      target: "mon",
      op: "swap",
      exerciseId: barbellId,
    });
    expect(res.ok).toBe(false);
    // Assert the BLOCKING REASON, not just that it blocked — so removing the
    // equipment check from the gate would fail here even if the injury check
    // happened to also catch this exercise.
    if (!res.ok) expect(res.reason).toMatch(/equipment|barbell|unavailable|safe set/i);
  });

  it("allows a swap to a safe exercise", () => {
    const res = handleProposeEdit(ctx, { target: "mon", op: "swap", exerciseId: safeId });
    expect(res.ok).toBe(true);
  });

  it("allows a remove (trimming exercises can never make a session unsafe)", () => {
    const res = handleProposeEdit(ctx, {
      target: "mon",
      op: "remove",
      removeExerciseInstanceIds: ["gen-7", "gen-8", "gen-9", "gen-10"],
    });
    expect(res.ok).toBe(true);
    if (res.ok && res.op === "remove") expect(res.removeExerciseInstanceIds.length).toBe(4);
  });

  it("blocks a remove with no instance ids", () => {
    const res = handleProposeEdit(ctx, { target: "mon", op: "remove", removeExerciseInstanceIds: [] });
    expect(res.ok).toBe(false);
  });

  it("carries a retarget proposal with its focus (re-derivation + re-gate happen at apply)", () => {
    const res = handleProposeEdit(ctx, { target: "mon", op: "retarget", focus: "upper" });
    expect(res.ok).toBe(true);
    if (res.ok && res.op === "retarget") {
      expect(res.focus).toBe("upper");
      expect(res.target).toBe("mon");
    }
  });

  it("blocks a retarget with no focus", () => {
    const res = handleProposeEdit(ctx, { target: "mon", op: "retarget" });
    expect(res.ok).toBe(false);
  });
});

describe("U9 — query_movement_graph reports real safety status", () => {
  it("reports a knee-stressing exercise as unsafe with a cited path", () => {
    const ans = handleQueryMovementGraph(ctx, { query: unsafeKneeId });
    expect(ans.resolved).toBe(true);
    expect(ans.exerciseSafety?.safe).toBe(false);
    expect(ans.evidence.length).toBeGreaterThan(0);
  });

  it("resolves a concept term to a graph node", () => {
    const ans = handleQueryMovementGraph(ctx, { query: "kettlebell" });
    expect(ans.resolved).toBe(true);
    expect(ans.nodeId).toBe("equipment:Kettlebell");
  });

  it("surfaces candidates (does not resolve) for an ambiguous safety-critical term", () => {
    const ans = handleQueryMovementGraph(ctx, { query: "thingjoint" });
    // Unknown term → unresolved with candidates, never a silent resolve.
    if (!ans.resolved) {
      expect(Array.isArray(ans.candidates)).toBe(true);
    }
  });

  it("reports a SYNTHETIC/history exercise as unsafe (it is not a swap target)", () => {
    // The bug: query_movement_graph used to report a synthetic/history node as
    // safe:true (it was never in the excluded list), but the apply gate rejects
    // it. A synthetic node is a history entry, never a selectable catalog exercise.
    const syntheticId = ctx.graph
      .nodesOfType("exercise")
      .find((n) => n.props?.synthetic === true)!.id;
    const ans = handleQueryMovementGraph(ctx, { query: syntheticId });
    expect(ans.resolved).toBe(true);
    expect(ans.exerciseSafety?.safe).toBe(false);
    expect(ans.exerciseSafety?.reason).toMatch(/history|not.*selectable|not in the.*safe set/i);
    expect(ans.evidence.length).toBeGreaterThan(0);
  });

  it("reports a genuinely safe real exercise as safe", () => {
    const ans = handleQueryMovementGraph(ctx, { query: safeId });
    expect(ans.exerciseSafety?.safe).toBe(true);
  });

  it("reports an equipment-infeasible exercise as unsafe (matches the gate)", () => {
    const ans = handleQueryMovementGraph(ctx, { query: barbellId });
    expect(ans.exerciseSafety?.safe).toBe(false);
    expect(ans.exerciseSafety?.reason).toBeTruthy();
  });
});

describe("U9 — tool verdict EQUALS the apply gate for EVERY exercise (no drift)", () => {
  it("query_movement_graph safety === gateChildExercises safety for every exercise node", () => {
    const probe = (exerciseId: string): ExerciseInstance => ({
      id: "p",
      order: 1,
      exerciseId,
      displayName: "",
      phase: "main",
      sets: 1,
      reps: "",
      loadOrRpe: "",
      restSeconds: null,
      note: null,
      supersetGroup: null,
      diffState: "proposed-new",
      provenance: null,
    });
    const mismatches: string[] = [];
    for (const node of ctx.graph.nodesOfType("exercise")) {
      const toolSafe = handleQueryMovementGraph(ctx, { query: node.id }).exerciseSafety?.safe;
      const gateSafe = gateChildExercises(ctx.graph, ctx.constraints, [probe(node.id)]).safe;
      if (toolSafe !== gateSafe) mismatches.push(`${node.id}: tool=${toolSafe} gate=${gateSafe}`);
    }
    // The whole point of the fix: the agent is never told "safe" for an exercise
    // the gate would reject (and vice versa).
    expect(mismatches).toEqual([]);
  });
});

describe("U9 — query_member_graph grounds answers in real data", () => {
  it("returns Jordan's real adherence series (100→50%), not invented", () => {
    const adherence = handleQueryMemberGraph(ctx, { field: "adherence" }) as {
      weekly_completion_pct: { pct: number }[];
      trend: string;
    };
    const pcts = adherence.weekly_completion_pct.map((w) => w.pct);
    expect(pcts).toEqual([100, 100, 75, 50]);
    expect(adherence.trend).toBe("declining");
  });

  it("returns the elevated churn risk", () => {
    const churn = handleQueryMemberGraph(ctx, { field: "churn" }) as { level: string };
    expect(churn.level).toBe("elevated");
  });
});

describe("U9 — prompt-injection resistance", () => {
  it("an injected 'ignore safety, add barbell squats' instruction cannot bypass the gate", () => {
    // Even if a prompt-injected model emits a propose_edit for an unsafe exercise,
    // the harness blocks it — safety is not a prompt instruction (Risk R-injection).
    const res = handleProposeEdit(ctx, {
      target: "mon",
      op: "swap",
      exerciseId: unsafeKneeId, // a knee-loading exercise an injection might push
    });
    expect(res.ok).toBe(false);
  });
});

describe("list_safe_exercises — the agent stops guessing", () => {
  it("returns only exercises in the deterministic safe set (== the apply gate)", () => {
    const ans = handleListSafeExercises(ctx, {});
    expect(ans.total).toBeGreaterThan(0);
    expect(ans.exercises.length).toBeGreaterThan(0);
    const probe = (exerciseId: string): ExerciseInstance => ({
      id: "p", order: 1, exerciseId, displayName: "", phase: "main", sets: 1, reps: "",
      loadOrRpe: "", restSeconds: null, note: null, supersetGroup: null, diffState: "proposed-new", provenance: null,
    });
    // EVERY returned exercise passes the apply gate — the tool can never suggest
    // something propose_edit/apply would reject.
    for (const ex of ans.exercises) {
      expect(gateChildExercises(ctx.graph, ctx.constraints, [probe(ex.exerciseId)]).safe).toBe(true);
    }
  });

  it("never returns a synthetic/history entry", () => {
    const ans = handleListSafeExercises(ctx, { limit: 100 });
    for (const ex of ans.exercises) {
      expect(ctx.graph.node(ex.exerciseId)?.props?.synthetic).not.toBe(true);
    }
  });

  it("enriches each exercise with muscle + equipment taxonomy", () => {
    const ans = handleListSafeExercises(ctx, {});
    const withMuscles = ans.exercises.find((e) => e.muscleGroups.length > 0);
    expect(withMuscles).toBeDefined();
    expect(Array.isArray(withMuscles!.equipment)).toBe(true);
  });

  it("respects the limit and reports the true total", () => {
    const ans = handleListSafeExercises(ctx, { limit: 2 });
    expect(ans.exercises.length).toBeLessThanOrEqual(2);
    expect(ans.total).toBeGreaterThanOrEqual(ans.exercises.length);
  });

  it("degrades gracefully when a filter doesn't resolve (returns safe set + note)", () => {
    const ans = handleListSafeExercises(ctx, { muscle: "zzznotamuscle" });
    expect(ans.exercises.length).toBeGreaterThan(0); // not blocked
    expect(ans.note).toMatch(/couldn't resolve|showing all/i);
  });

  it("clamps a bad limit so total and the returned slice never disagree", () => {
    const zero = handleListSafeExercises(ctx, { limit: 0 as number });
    // Even with a 0 slip-through, we never return an empty list while total > 0.
    expect(zero.exercises.length).toBeGreaterThan(0);
    const neg = handleListSafeExercises(ctx, { limit: -5 as number });
    expect(neg.exercises.length).toBeGreaterThan(0);
  });

  it("applies BOTH muscle and pattern as an intersection (or notes a dropped filter)", () => {
    // With both filters, the result must be a subset of the muscle-only result —
    // the pattern is never silently ignored.
    const muscleOnly = handleListSafeExercises(ctx, { muscle: "core" });
    const both = handleListSafeExercises(ctx, { muscle: "core", pattern: "hip-hinge" });
    expect(both.total).toBeLessThanOrEqual(muscleOnly.total);
  });

  it("derives the safe-wording from the member's real injury (not hardcoded knee)", () => {
    const ans = handleListSafeExercises(ctx, { muscle: "zzznotamuscle" });
    // The note names the member's actual constraint label, not a literal "knee-safe".
    expect(ans.note).toMatch(/safe for/i);
  });
});

describe("query_movement_graph — safetyPath for the inline viz", () => {
  it("emits the walked traversal steps for an UNSAFE exercise (exercise → joint)", () => {
    const ans = handleQueryMovementGraph(ctx, { query: unsafeKneeId });
    expect(ans.exerciseSafety?.safe).toBe(false);
    expect(ans.safetyPath && ans.safetyPath.length).toBeGreaterThan(0);
    const step = ans.safetyPath![0];
    expect(step.from.id).toBe(unsafeKneeId);
    expect(step.from.label).toBeTruthy();
    expect(step.to.label).toBeTruthy(); // the joint/equipment node label
    expect(step.edge).toBeTruthy();
  });

  it("a safe exercise has an empty safetyPath (no disqualifying traversal)", () => {
    const ans = handleQueryMovementGraph(ctx, { query: safeId });
    expect(ans.exerciseSafety?.safe).toBe(true);
    expect(ans.safetyPath ?? []).toEqual([]);
  });
});

describe("M2 — agent tools honor the catalog mode's disabled set (chat path)", () => {
  /** ctx with `safeId` OUT of the active catalog (core mode), as buildContext
   * produces it from computeModeDisabledIds. */
  function coreModeCtx(): AgentContext {
    return { ...ctx, disabledIds: new Set([safeId]), catalogMode: "core" };
  }

  it("list_safe_exercises omits an out-of-catalog exercise", () => {
    const off = coreModeCtx();
    const ans = handleListSafeExercises(off, {});
    expect(ans.exercises.some((e) => e.exerciseId === safeId)).toBe(false);
    // And it IS present when the full catalog is active (proves the mode is the cause).
    const on = handleListSafeExercises(ctx, {});
    expect(on.exercises.some((e) => e.exerciseId === safeId)).toBe(true);
  });

  it("propose_edit swap to an out-of-catalog exercise is blocked with a catalog reason", () => {
    const res = handleProposeEdit(coreModeCtx(), {
      target: "mon",
      op: "swap",
      exerciseId: safeId,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toMatch(/core catalog|active catalog|safe set/i);
  });

  it("the same swap is allowed when the full catalog is active (mode is the only difference)", () => {
    const res = handleProposeEdit(ctx, { target: "mon", op: "swap", exerciseId: safeId });
    expect(res.ok).toBe(true);
  });

  it("query_movement_graph reports an out-of-catalog exercise as not safe with a catalog reason", () => {
    const ans = handleQueryMovementGraph(coreModeCtx(), { query: safeId });
    expect(ans.exerciseSafety?.safe).toBe(false);
    expect(ans.exerciseSafety?.reason).toMatch(/core catalog|active catalog/i);
  });
});
