/**
 * Shared day-focus map: the named focuses a day can be targeted to.
 *
 * Lifted from apply-core.ts so both the retarget op (app-layer) and
 * buildSingleWorkout (src-layer) can import it without creating a src→app
 * dependency edge. All arrows point src→src or app→src.
 */

import type { Day } from "./model";

export interface DayFocus {
  /** Concept muscle terms the regenerate focuses on. */
  targetMuscleGroups: string[];
  /** A human label for the generate prompt (not safety-bearing). */
  label: string;
  /** The DISPLAY suffix appended after the weekday, e.g. "UPPER" → "THU · UPPER". */
  labelSuffix: string;
  /** The spec patch applied to the day (its visible identity, minus `primary`). */
  patch: Partial<Day>;
}

export const DAY_FOCUS: Record<string, DayFocus> = {
  upper: {
    targetMuscleGroups: ["chest", "back", "shoulders", "arms"],
    label: "upper-body strength session",
    labelSuffix: "UPPER",
    patch: { type: "strength", sessionType: "strength_upper", targetMuscleGroups: ["chest", "back", "shoulders"] },
  },
  lower: {
    targetMuscleGroups: ["glutes", "hamstrings", "quads", "core"],
    label: "lower-body strength session",
    labelSuffix: "LOWER",
    patch: { type: "strength", sessionType: "strength_lower", targetMuscleGroups: ["glutes", "hamstrings", "core"] },
  },
  push: {
    targetMuscleGroups: ["chest", "shoulders", "triceps"],
    label: "upper-body push session",
    labelSuffix: "PUSH",
    patch: { type: "strength", sessionType: "strength_upper", targetMuscleGroups: ["chest", "shoulders", "triceps"] },
  },
  pull: {
    targetMuscleGroups: ["back", "biceps"],
    label: "upper-body pull session",
    labelSuffix: "PULL",
    patch: { type: "strength", sessionType: "strength_upper", targetMuscleGroups: ["back", "biceps"] },
  },
  core: {
    targetMuscleGroups: ["core", "obliques"],
    label: "core session",
    labelSuffix: "CORE",
    patch: { type: "strength", sessionType: "strength_upper", targetMuscleGroups: ["core", "obliques"] },
  },
};

/** Map an agent-supplied focus word ("upper", "upper body", "PUSH") to a DayFocus. */
export function resolveDayFocus(focus: string | undefined): DayFocus | null {
  if (!focus) return null;
  const key = focus.toLowerCase().replace(/[\s_-]*body\b/, "").trim();
  return DAY_FOCUS[key] ?? DAY_FOCUS[key.split(/\s+/)[0]] ?? null;
}

/** The named focuses available to retarget — for the agent tool + tests. */
export const DAY_FOCUS_KEYS = Object.keys(DAY_FOCUS);
