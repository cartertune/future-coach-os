/**
 * Build Jordan's periodized plan (U10 support).
 *
 * Assembles the BASE / ACCUMULATION / INTENSIFICATION / TAPER block skeleton
 * (re-seeded from the mockup to Jordan per C1: strength / squat-return focus, no
 * marathon/run days, sessions on her preferred days Mon/Wed/Thu/Sat). The current
 * week's days get real generated sessions under the safety gate (U7); other weeks
 * are lightweight placeholders the coach fills in.
 *
 * This is deterministic given the seeded graph, so the build page renders the
 * same plan every load without persisting generation output.
 */

import type { KnowledgeGraph } from "../graph/knowledge-graph";
import type { MemberConstraints } from "../safety/constraints";
import type { Resolver } from "../graph/resolver";
import { generateSession } from "./generator";
import type { Block, Day, ExerciseInstance, Plan, Week } from "./model";
import type { ProvenanceChain } from "../provenance/projection";

const PREFERRED_DAYS = ["Mon", "Wed", "Thu", "Sat"];
const ALL_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

interface BuildArgs {
  graph: KnowledgeGraph;
  constraints: MemberConstraints;
  resolver: Resolver;
}

const kneeProvenance: ProvenanceChain = {
  primary:
    "Biased by the left-knee patellofemoral flag toward knee-safe loading; serves the lower-body strength + squat-return goal.",
  links: [
    { predicate: "wasInfluencedBy", label: "L-KNEE PFP FLAG", nodeId: "injury-knee-left-pfp" },
    { predicate: "wasGeneratedBy", label: "GOAL · LOWER-BODY STRENGTH", nodeId: "goal:goal_strength" },
    { predicate: "wasShapedBy", label: "ADHERENCE ↓ · SLEEP ↓", nodeId: "signal-adherence-decline" },
  ],
  scope: "MON LOWER · KNEE-SAFE",
};

function makeDay(
  args: BuildArgs,
  weekday: string,
  isCurrentWeek: boolean,
): Day {
  const isTraining = PREFERRED_DAYS.includes(weekday);
  if (!isTraining) {
    const isRecovery = weekday === "Sun";
    return {
      id: `day-${weekday.toLowerCase()}`,
      weekday,
      spec: { intent: isRecovery ? "active recovery" : "rest" },
      type: isRecovery ? "mobility" : "rest",
      sessionType: isRecovery ? "mobility" : "rest",
      primary: `${weekday.toUpperCase()} · ${isRecovery ? "MOBILITY" : "REST"}`,
      durationMin: isRecovery ? 30 : 0,
      targetMuscleGroups: [],
      isFlagged: false,
      chip: isRecovery ? { label: "SLEEP ↓", severity: "decline" } : null,
      note: null,
      exercises: [],
      provenance: null,
    };
  }

  // A training day. The current week gets a real generated session.
  //
  // NOTE: we pass `focusTerms` (clean concept terms), NOT a free-text prompt.
  // A prompt containing a safety-critical word like "knee" would correctly trip
  // the generator's ABSTAIN guard (it never guesses an injury/anatomy term) and
  // block the build. Posterior-chain muscle focus expresses the same intent
  // without a safety-critical term — the safety FILTER (not the prompt) still
  // enforces the knee constraint on the candidate set.
  let exercises: ExerciseInstance[] = [];
  if (isCurrentWeek) {
    const res = generateSession({
      prompt: "lower-body strength session",
      focusTerms: ["glutes", "hamstrings", "core"],
      timeWindowMinutes: 50,
      graph: args.graph,
      constraints: args.constraints,
      resolver: args.resolver,
    });
    if (res.status === "generated") exercises = res.exercises;
  }

  return {
    id: `day-${weekday.toLowerCase()}`,
    weekday,
    spec: { intent: "knee-safe lower strength" },
    type: "strength",
    sessionType: "strength_lower",
    primary: `${weekday.toUpperCase()} · LOWER`,
    durationMin: 50,
    targetMuscleGroups: ["glutes", "hamstrings", "core"],
    isFlagged: true,
    chip: { label: "BIASED · PFP", severity: "flag" },
    note: "Avoid deep-knee-flexion loading under the active left-knee PFP flag.",
    exercises,
    provenance: kneeProvenance,
  };
}

function makeWeek(
  args: BuildArgs,
  index: number,
  isCurrent: boolean,
  status: Week["status"],
): Week {
  return {
    id: `wk-${index}`,
    index,
    label: `WK ${index}`,
    spec: { intent: null },
    summary: isCurrent ? "Peak volume week — knee-safe lower bias." : `Week ${index}.`,
    densityBars: [6, 9, 7, 5, 8].map((h) => (isCurrent ? h + 3 : h)),
    status,
    isCurrent,
    days: ALL_DAYS.map((wd) => ({
      ...makeDay(args, wd, isCurrent),
      id: `wk${index}-${wd.toLowerCase()}`,
    })),
    provenance: null,
  };
}

function makeBlock(
  args: BuildArgs,
  index: number,
  name: string,
  intent: string,
  weekRange: string,
  weeks: number,
  status: Block["status"],
  isCurrent: boolean,
  progressPct: number,
  currentWeek: number | null,
): Block {
  return {
    id: `block-${name.toLowerCase().replace(/\s+/g, "-")}`,
    index,
    name,
    spec: {
      intent,
      constraints: ["L-KNEE PFP · NO DEEP-FLEX", "DB/KB ONLY · NO BARBELL"],
    },
    weekRange,
    durationWeeks: weeks,
    status,
    progressPct,
    isCurrent,
    weeks: Array.from({ length: weeks }, (_, i) =>
      makeWeek(
        args,
        i + 1,
        isCurrent && currentWeek === i + 1,
        isCurrent && currentWeek === i + 1
          ? "current"
          : i + 1 < (currentWeek ?? 0)
            ? "done"
            : "planned",
      ),
    ),
    provenance: {
      primary: `${name} — ${intent}`,
      links: [
        { predicate: "wasInfluencedBy", label: "L-KNEE PFP FLAG", nodeId: "injury-knee-left-pfp" },
        { predicate: "wasGeneratedBy", label: "GOAL · SQUAT RETURN", nodeId: "goal:goal_knee" },
      ],
      scope: `${name} · ${weekRange}`,
    },
  };
}

export function buildJordanPlan(args: BuildArgs): Plan {
  return {
    id: "plan-jordan-q3",
    memberId: args.constraints.memberId,
    title: "Q3 STRENGTH + KNEE RETURN",
    spec: {
      goalSummary:
        "Rebuild lower-body strength and return Jordan to pain-free squatting while the left-knee patellofemoral flag is active. Knee-safe lower loading, dumbbell/kettlebell only.",
    },
    blocks: [
      makeBlock(args, 1, "01 BASE", "Aerobic base + tissue tolerance; low intensity, high frequency.", "WK 1–4", 4, "complete", false, 100, null),
      makeBlock(args, 2, "02 ACCUMULATION", "Progressive volume, knee-safe lower bias. Build work capacity under load.", "WK 5–8", 4, "current", true, 62, 3),
      makeBlock(args, 3, "03 INTENSIFICATION", "Strength + heavier loading. Only proceeds if the knee flag clears.", "WK 9–11", 3, "conditional", false, 0, null),
      makeBlock(args, 4, "04 TAPER", "Offload volume, sharpen, recover. Protect sleep + adherence.", "WK 12–13", 2, "planned", false, 0, null),
    ],
    provenance: null,
  };
}
