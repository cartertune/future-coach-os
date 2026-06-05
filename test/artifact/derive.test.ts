import { describe, expect, it } from "vitest";
import { deriveBlock, deriveWeek, type DayGenerator } from "@/src/lib/artifact/derive";
import type { Block, Day, Week } from "@/src/lib/artifact/model";

/**
 * U6 — re-derivation tests. The derive seam re-builds derived day content from
 * (possibly edited) specs via an injected generator, leaving spec layers
 * untouched. U7 provides the real generator under the safety gate; here we stub.
 */

function day(id: string, weekday: string): Day {
  return {
    id,
    weekday,
    spec: { intent: null },
    type: "strength",
    sessionType: "strength_lower",
    primary: `${weekday.toUpperCase()} · LOWER`,
    durationMin: 50,
    targetMuscleGroups: [],
    isFlagged: false,
    chip: null,
    note: null,
    exercises: [],
    provenance: null,
  };
}

function week(id: string, days: Day[]): Week {
  return {
    id,
    index: 1,
    label: "WK 1",
    spec: { intent: null },
    summary: "",
    densityBars: [],
    status: "planned",
    isCurrent: false,
    days,
    provenance: null,
  };
}

function block(intent: string, weeks: Week[]): Block {
  return {
    id: "block-1",
    index: 1,
    name: "01 BASE",
    spec: { intent, constraints: [] },
    weekRange: "WK 1-4",
    durationWeeks: 4,
    status: "planned",
    progressPct: 0,
    isCurrent: false,
    weeks,
    provenance: null,
  };
}

// A stub generator that "derives" by tagging the day with the block intent and
// adding one placeholder exercise. Mirrors how U7 will fill the derived layer.
const stubGenerator: DayGenerator = ({ day, block }) => ({
  ...day,
  note: `derived for: ${block.spec.intent}`,
  exercises: [
    {
      id: `${day.id}-ex1`,
      order: 1,
      exerciseId: "ex-placeholder",
      displayName: "Placeholder",
      phase: "main",
      sets: 3,
      reps: "3 × 8",
      loadOrRpe: "@ RPE 7",
      restSeconds: 90,
      note: null,
      supersetGroup: null,
      diffState: "current",
      provenance: null,
    },
  ],
});

describe("U6 derive — week re-derivation", () => {
  it("re-derives every day's content while leaving the day spec untouched", () => {
    const d = day("mon", "mon");
    d.spec.intent = "keep me";
    const w = week("wk-1", [d]);
    const b = block("progressive volume", [w]);

    const derived = deriveWeek(w, b, stubGenerator);
    expect(derived.days[0].exercises).toHaveLength(1);
    expect(derived.days[0].note).toBe("derived for: progressive volume");
    // Spec is preserved (re-derivation never rewrites the editable "why").
    expect(derived.days[0].spec.intent).toBe("keep me");
    // Original is not mutated.
    expect(w.days[0].exercises).toHaveLength(0);
  });
});

describe("U6 derive — block-intent edit cascades to all days", () => {
  it("editing the block spec then re-deriving updates every descendant day", () => {
    const b = block("old intent", [
      week("wk-1", [day("mon", "mon"), day("wed", "wed")]),
      week("wk-2", [day("mon2", "mon")]),
    ]);

    // Edit the block spec (the cascade entry point), then re-derive.
    const edited: Block = { ...b, spec: { ...b.spec, intent: "add posterior-chain volume" } };
    const derived = deriveBlock(edited, stubGenerator);

    const allDays = derived.weeks.flatMap((w) => w.days);
    expect(allDays).toHaveLength(3);
    for (const d of allDays) {
      expect(d.note).toBe("derived for: add posterior-chain volume");
      expect(d.exercises).toHaveLength(1);
    }
  });
});
