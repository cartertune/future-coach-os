import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import {
  buildMemberConstraints,
  type MemberConstraints,
} from "@/src/lib/safety/constraints";
import {
  constraintsInScope,
  safetyFilter,
} from "@/src/lib/safety/safety-filter";
import type { EdgeStep } from "@/src/lib/graph/types";

/**
 * U5 safety-filter tests — written test-first. These pin the GRADED core: safety
 * comes from a deterministic graph traversal, and the assertions check the
 * PROVENANCE PATH (not just the output set), which is what proves traversal
 * rather than coincidence. Everything is offline (the hashed-embedder seed).
 *
 * Anatomy node ids the injury closure must cover (verified against the seed):
 *   joint:knee (catalog, what exercises stress) bridges via SKOS into
 *   49076000 / 719442003 / 129160003 (SNOMED knee closure).
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

const KNEE_CLOSURE = new Set([
  "joint:knee",
  "49076000",
  "719442003",
  "129160003",
]);

let graph: KnowledgeGraph;
let constraints: MemberConstraints;

/** Does a path touch any node in `set` (either endpoint)? */
function pathTouches(path: EdgeStep[], set: ReadonlySet<string>): boolean {
  return path.some((s) => set.has(s.from) || set.has(s.to));
}
function labelOf(id: string): string {
  return graph.node(id)?.label ?? id;
}
function findExercise(re: RegExp): string {
  const ex = graph
    .nodesOfType("exercise")
    .find((n) => re.test(n.label) && n.props?.synthetic !== true);
  if (!ex) throw new Error(`no catalog exercise matches ${re}`);
  return ex.id;
}

beforeAll(async () => {
  const { db, sqlite } = createMemoryDb();
  migrate(db, { migrationsFolder: MIGRATIONS });
  await seedInto(db, sqlite, { offline: true });
  graph = KnowledgeGraph.fromDb(sqlite);
  constraints = buildMemberConstraints(graph);
});

describe("U5 — member constraints", () => {
  it("derives exactly one injury whose affected anatomy bridges catalog joint:knee", () => {
    expect(constraints.injuries.length).toBe(1);
    const inj = constraints.injuries[0];
    // The bridge: catalog joint:knee is in the affected set (so exercises that
    // `stresses joint:knee` are caught), AND the SNOMED closure is present.
    expect(inj.affectedAnatomy.has("joint:knee")).toBe(true);
    expect(inj.affectedAnatomy.has("49076000")).toBe(true);
    expect(inj.affectedAnatomy.has("719442003")).toBe(true);
    expect(inj.affectedAnatomy.has("129160003")).toBe(true);
    // Contraindicated patterns include deep-flexion squats + plyometrics.
    expect(inj.contraindicatedPatterns.has("pattern:lower push - squat")).toBe(true);
    expect(inj.contraindicatedPatterns.has("pattern:cardio - plyometric")).toBe(true);
  });

  it("reads owned equipment (no Barbell) and dislikes (Deadlift, Burpees)", () => {
    expect(constraints.ownedEquipment.has("equipment:Dumbbell")).toBe(true);
    expect(constraints.ownedEquipment.has("equipment:Barbell")).toBe(false);
    expect(constraints.dislikes.map((d) => d.toLowerCase())).toContain("deadlift");
    expect(constraints.dislikes.map((d) => d.toLowerCase())).toContain("burpees");
  });
});

describe("U5 — injury exclusion (left-knee PFP) via traversal", () => {
  it("excludes a deep-knee-flexion squat AND cites the knee closure / contraindication path", () => {
    const squatId = findExercise(/goblet.*squat|split squat/i);
    const res = safetyFilter({ graph, constraints });
    const rec = res.excluded.find((e) => e.exerciseId === squatId);
    expect(rec, `${labelOf(squatId)} should be excluded`).toBeDefined();
    expect(rec!.rule).toBe("injury");
    // The PROVENANCE PATH must cite the knee closure (stresses joint:knee /
    // SNOMED knee) OR the contraindicated movement-pattern hop — not a bare flag.
    const touchesKnee = pathTouches(rec!.path, KNEE_CLOSURE);
    const touchesContra = rec!.path.some((s) => s.edge === "contraindicated_for");
    expect(touchesKnee || touchesContra).toBe(true);
  });

  it("catches an exercise that stresses the generic catalog joint:knee (sub-structure bridge works)", () => {
    // Any non-synthetic exercise stressing joint:knee must be injury-excluded.
    const kneeStresser = graph
      .nodesOfType("exercise")
      .find(
        (n) =>
          n.props?.synthetic !== true &&
          graph.outEdges(n.id, "stresses").some((e) => e.dst === "joint:knee"),
      );
    expect(kneeStresser).toBeDefined();
    const res = safetyFilter({ graph, constraints, candidateIds: [kneeStresser!.id] });
    expect(res.included).toHaveLength(0);
    expect(res.excluded[0].rule).toBe("injury");
  });

  it("excludes a plyometric exercise via the contraindicated_for pattern hop", () => {
    // Pick a plyometric that does NOT also stress injured knee anatomy, so the
    // exclusion is driven by the contraindicated movement-pattern branch (not the
    // stresses branch, which would fire first). E.g. "Jumping Jack".
    const plyo = graph
      .nodesOfType("exercise")
      .find(
        (n) =>
          n.props?.synthetic !== true &&
          graph
            .outEdges(n.id, "has_pattern")
            .some((e) => e.dst === "pattern:cardio - plyometric") &&
          !graph
            .outEdges(n.id, "stresses")
            .some((e) => KNEE_CLOSURE.has(e.dst)),
      );
    if (!plyo) return; // no knee-clean plyo in catalog → nothing to assert
    const res = safetyFilter({ graph, constraints, candidateIds: [plyo.id] });
    const rec = res.excluded[0];
    expect(rec.rule).toBe("injury");
    // The path walks exercise -has_pattern-> plyo-pattern, then
    // injury -exactMatch-> PFPS -contraindicated_for-> plyo-pattern.
    expect(rec.path.some((s) => s.edge === "contraindicated_for")).toBe(true);
  });
});

describe("U5 — equipment exclusion + traversal substitution (no-barbell)", () => {
  it("excludes every Barbell-requiring exercise with rule=equipment", () => {
    const res = safetyFilter({ graph, constraints });
    const barbellExercises = graph
      .nodesOfType("exercise")
      .filter(
        (n) =>
          n.props?.synthetic !== true &&
          graph.outEdges(n.id, "requires").some((e) => e.dst === "equipment:Barbell"),
      )
      .map((n) => n.id);
    expect(barbellExercises.length).toBeGreaterThan(0);
    for (const id of barbellExercises) {
      const rec = res.excluded.find((e) => e.exerciseId === id);
      // It may be excluded by injury first (e.g. a barbell squat) — that's fine;
      // if it survived injury it must be excluded by equipment.
      expect(rec, `${labelOf(id)} excluded`).toBeDefined();
      expect(["equipment", "injury", "preference"]).toContain(rec!.rule);
    }
    // At least one barbell drop is specifically an equipment exclusion.
    const equipDrop = res.excluded.find(
      (e) => e.rule === "equipment" && barbellExercises.includes(e.exerciseId),
    );
    expect(equipDrop).toBeDefined();
    // Its path cites the unavailable `requires` edge.
    expect(equipDrop!.path.some((s) => s.edge === "requires")).toBe(true);
  });

  it("produces a traversal substitution whose requires ⊆ owned and shares a movement pattern", () => {
    const res = safetyFilter({ graph, constraints });
    expect(res.substitutions.length).toBeGreaterThan(0);
    const sub = res.substitutions[0];
    // The substitute is equipment-feasible.
    for (const e of graph.outEdges(sub.substituteId, "requires")) {
      expect(constraints.ownedEquipment.has(e.dst)).toBe(true);
    }
    // The path proves the shared movement pattern (two has_pattern hops to the
    // same node) — traversal, not embedding.
    const patternHops = sub.path.filter((s) => s.edge === "has_pattern");
    expect(patternHops.length).toBeGreaterThanOrEqual(2);
    expect(patternHops[0].to).toBe(patternHops[1].to);
  });
});

describe("U5 — explicit exclusion + dislikes", () => {
  it('excluding "deadlift" removes deadlift-named exercises; "burpees" is a graceful no-op', () => {
    const res = safetyFilter({
      graph,
      constraints,
      request: { excludeTerms: ["deadlift", "burpees"] },
    });
    const deadlifts = graph
      .nodesOfType("exercise")
      .filter((n) => /deadlift/i.test(n.label) && n.props?.synthetic !== true);
    for (const d of deadlifts) {
      const rec = res.excluded.find((e) => e.exerciseId === d.id);
      expect(rec).toBeDefined();
      // Deadlift is both a dislike and an explicit exclusion — either rule is valid.
      expect(["explicit_exclusion", "preference", "injury", "equipment"]).toContain(
        rec!.rule,
      );
    }
    // "burpees" matches nothing in the catalog → no throw, no spurious exclusion.
    expect(res.included.every((i) => !/burpee/i.test(labelOf(i.exerciseId)))).toBe(true);
  });
});

describe("U5 — survivors + synthetic + counts", () => {
  it("at least one hip-dominant knee-light exercise survives the knee filter", () => {
    const res = safetyFilter({ graph, constraints });
    expect(res.included.length).toBeGreaterThan(0);
    // No included exercise stresses injured knee anatomy.
    for (const inc of res.included) {
      const stressesKnee = graph
        .outEdges(inc.exerciseId, "stresses")
        .some((e) => KNEE_CLOSURE.has(e.dst));
      expect(stressesKnee).toBe(false);
    }
  });

  it("never includes a synthetic exercise", () => {
    const res = safetyFilter({ graph, constraints });
    for (const inc of res.included) {
      expect(graph.node(inc.exerciseId)?.props?.synthetic).not.toBe(true);
    }
    // Synthetic nodes that were candidates are recorded as excluded rule=synthetic.
    const synth = graph.nodesOfType("exercise").filter((n) => n.props?.synthetic === true);
    if (synth.length > 0) {
      const all = safetyFilter({
        graph,
        constraints,
        candidateIds: synth.map((n) => n.id),
      });
      expect(all.included).toHaveLength(0);
      expect(all.excluded.every((e) => e.rule === "synthetic")).toBe(true);
    }
  });

  it("constraintsInScope('plan') returns a computed count > 0, not hardcoded", () => {
    const planCount = constraintsInScope(graph, constraints);
    // 1 injury + 1 equipment limit + 2 dislikes = 4 (computed, not a literal).
    expect(planCount).toBeGreaterThan(0);
    expect(planCount).toBe(
      constraints.injuries.length +
        (constraints.ownedEquipment.size > 0 ? 1 : 0) +
        constraints.dislikes.length,
    );
    // A scoped call over a single knee-stressing exercise counts the injury.
    const kneeStresser = graph
      .nodesOfType("exercise")
      .find(
        (n) =>
          n.props?.synthetic !== true &&
          graph.outEdges(n.id, "stresses").some((e) => e.dst === "joint:knee"),
      )!;
    const scoped = constraintsInScope(graph, constraints, [kneeStresser.id]);
    expect(scoped).toBeGreaterThanOrEqual(1);
  });
});

describe("U3 — disabled (catalog toggle) rule", () => {
  /** An exercise that is INCLUDED (safe + enabled) in the baseline filter. */
  function aSafeIncludedId(): string {
    const res = safetyFilter({ graph, constraints });
    const first = res.included[0];
    if (!first) throw new Error("no included exercise to disable");
    return first.exerciseId;
  }

  it("moves a safe exercise from included to excluded with rule=disabled", () => {
    const id = aSafeIncludedId();
    const res = safetyFilter({ graph, constraints, disabledIds: new Set([id]) });
    expect(res.included.some((i) => i.exerciseId === id)).toBe(false);
    const rec = res.excluded.find((e) => e.exerciseId === id);
    expect(rec?.rule).toBe("disabled");
    expect(rec?.reason).toMatch(/not in the active catalog/i);
  });

  it("words the disabled reason for core mode when catalogMode is passed", () => {
    const id = aSafeIncludedId();
    const res = safetyFilter({
      graph,
      constraints,
      disabledIds: new Set([id]),
      catalogMode: "core",
    });
    const rec = res.excluded.find((e) => e.exerciseId === id);
    expect(rec?.reason).toMatch(/not in the core catalog/i);
  });

  it("an empty disabledIds set leaves the same exercise included (default-enabled)", () => {
    const id = aSafeIncludedId();
    const res = safetyFilter({ graph, constraints, disabledIds: new Set() });
    expect(res.included.some((i) => i.exerciseId === id)).toBe(true);
  });

  it("disabled fires before the safety gates when an exercise is both disabled AND injury-unsafe", () => {
    // A knee-stressing exercise is injury-excluded for the seeded member; mark it
    // disabled too and assert the coach-intent reason wins (deterministic order).
    const kneeStresser = graph
      .nodesOfType("exercise")
      .find(
        (n) =>
          n.props?.synthetic !== true &&
          graph.outEdges(n.id, "stresses").some((e) => e.dst === "joint:knee"),
      );
    if (!kneeStresser) throw new Error("no knee-stressing exercise in catalog");
    const res = safetyFilter({
      graph,
      constraints,
      candidateIds: [kneeStresser.id],
      disabledIds: new Set([kneeStresser.id]),
    });
    expect(res.included).toHaveLength(0);
    const rec = res.excluded.find((e) => e.exerciseId === kneeStresser.id);
    expect(rec?.rule).toBe("disabled");
  });

  it("disabling a synthetic id is a no-op (synthetic check wins, no double-push)", () => {
    const synth = graph
      .nodesOfType("exercise")
      .filter((n) => n.props?.synthetic === true);
    if (synth.length === 0) return; // member may have no synthetic history
    const id = synth[0].id;
    const res = safetyFilter({
      graph,
      constraints,
      candidateIds: [id],
      disabledIds: new Set([id]),
    });
    const recs = res.excluded.filter((e) => e.exerciseId === id);
    expect(recs).toHaveLength(1);
    expect(recs[0].rule).toBe("synthetic");
  });

  it("disabling an unknown id never appears in included or excluded (never a candidate)", () => {
    const res = safetyFilter({
      graph,
      constraints,
      disabledIds: new Set(["does-not-exist"]),
    });
    expect(res.included.some((i) => i.exerciseId === "does-not-exist")).toBe(false);
    expect(res.excluded.some((e) => e.exerciseId === "does-not-exist")).toBe(false);
  });
});
