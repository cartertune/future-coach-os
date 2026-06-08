/**
 * Build a minimal Plan wrapping a single generated workout.
 *
 * A "single workout" is represented as Plan → one Block → one Week → one Day
 * (the training day) plus six rest days — so every existing render/edit/agent
 * surface (ArtifactCenter, apply-core ops, CoachPanel) works unchanged. The
 * training day is `isFlagged` so the editor opens on it directly.
 *
 * Node ids follow the globally-unique block-scoped scheme so findNode and agent
 * targeting work identically to Jordan's periodized plan.
 */

import type { KnowledgeGraph } from "../graph/knowledge-graph";
import type { MemberConstraints } from "../safety/constraints";
import type { Resolver } from "../graph/resolver";
import { generateSession } from "./generator";
import type { Block, Day, ExerciseInstance, Plan, Week } from "./model";
import { DAY_FOCUS, resolveDayFocus } from "./day-focus";

const ALL_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const TRAINING_WEEKDAY = "Mon";

export interface BuildSingleWorkoutArgs {
  graph: KnowledgeGraph;
  constraints: MemberConstraints;
  resolver: Resolver;
  focus: string;
  durationMin: number;
  planId: string;
  /** Catalog-disabled exercise ids; forwarded to the generator so a turned-off
   * exercise is never in a create-from-scratch workout. */
  disabledIds?: ReadonlySet<string>;
}

export interface BuildSingleWorkoutResult {
  ok: true;
  plan: Plan;
}
export interface BuildSingleWorkoutRefused {
  ok: false;
  reason: "blocked_unresolved";
  message: string;
}

export function buildSingleWorkout(
  args: BuildSingleWorkoutArgs,
): BuildSingleWorkoutResult | BuildSingleWorkoutRefused {
  const { graph, constraints, resolver, focus, durationMin, planId, disabledIds } = args;

  const dayFocus = resolveDayFocus(focus);
  if (!dayFocus) {
    return {
      ok: false,
      reason: "blocked_unresolved",
      message: `Unknown focus "${focus}". Valid options: ${Object.keys(DAY_FOCUS).join(", ")}.`,
    };
  }

  const gen = generateSession({
    prompt: dayFocus.label,
    focusTerms: dayFocus.targetMuscleGroups,
    timeWindowMinutes: durationMin,
    graph,
    constraints,
    resolver,
    disabledIds,
  });

  if (gen.status !== "generated") {
    return {
      ok: false,
      reason: "blocked_unresolved",
      message: gen.reason ?? "No safe exercises found for that focus under the current constraints.",
    };
  }

  const hasMain = gen.exercises.some((e) => e.phase === "main");
  if (gen.exercises.length === 0 || !hasMain) {
    return {
      ok: false,
      reason: "blocked_unresolved",
      message: "No safe main exercises remain under the current constraints.",
    };
  }

  const blockId = `${planId}-block`;
  const weekId = `${blockId}-wk-1`;

  const days: Day[] = ALL_DAYS.map((wd) => {
    const dayId = `${blockId}-wk1-${wd.toLowerCase()}`;
    if (wd !== TRAINING_WEEKDAY) {
      return {
        id: dayId,
        weekday: wd,
        spec: { intent: "rest" },
        type: "rest" as const,
        sessionType: "rest" as const,
        primary: `${wd.toUpperCase()} · REST`,
        durationMin: 0,
        targetMuscleGroups: [],
        isFlagged: false,
        chip: null,
        note: null,
        exercises: [],
        provenance: null,
      };
    }

    const exercises: ExerciseInstance[] = gen.exercises.map((e) => ({
      ...e,
      id: `${dayId}-${e.id}`,
    }));

    return {
      id: dayId,
      weekday: wd,
      spec: { intent: dayFocus.label },
      ...dayFocus.patch,
      type: (dayFocus.patch.type ?? "strength") as Day["type"],
      sessionType: (dayFocus.patch.sessionType ?? "strength_upper") as Day["sessionType"],
      primary: `${wd.toUpperCase()} · ${dayFocus.labelSuffix}`,
      durationMin,
      targetMuscleGroups: dayFocus.targetMuscleGroups,
      isFlagged: true,
      chip: null,
      note: null,
      exercises,
      provenance: null,
    };
  });

  const week: Week = {
    id: weekId,
    index: 1,
    label: "WK 1",
    spec: { intent: dayFocus.label },
    summary: `Single ${dayFocus.labelSuffix.toLowerCase()} workout · ${durationMin} min · knee-safe.`,
    densityBars: [8, 0, 0, 0, 0, 0, 0],
    status: "current",
    isCurrent: true,
    days,
    provenance: null,
  };

  const block: Block = {
    id: blockId,
    index: 1,
    name: "SINGLE WORKOUT",
    spec: { intent: dayFocus.label, constraints: [] },
    weekRange: "WK 1",
    durationWeeks: 1,
    status: "current",
    progressPct: 0,
    isCurrent: true,
    weeks: [week],
    provenance: null,
  };

  const plan: Plan = {
    id: planId,
    memberId: constraints.memberId,
    title: `${dayFocus.labelSuffix} WORKOUT · ${durationMin} MIN`,
    spec: { goalSummary: dayFocus.label },
    blocks: [block],
    provenance: null,
  };

  return { ok: true, plan };
}
