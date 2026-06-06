/**
 * Self-healing id migration for persisted plans.
 *
 * An earlier build of the plan generator emitted NON-globally-unique ids: day ids
 * scoped only to the weekday (`wk3-mon`) and exercise ids scoped only to the day
 * (`gen-1`). Both repeat across blocks/days, so:
 *   - `findNode` can resolve a targeted day/exercise to the WRONG instance, and
 *   - the agent has no stable way to address "Thursday in week 3 of block 02".
 *
 * `build-plan.ts` was fixed to emit block-scoped ids (`block-02-…-wk3-mon`,
 * `…-wk3-mon-gen-1`), but a plan PERSISTED under the old scheme is served forever
 * — `ensurePlan` returns the stored row and never re-derives. This module detects
 * a stale-id plan and rewrites its ids IN PLACE (structure + applied edits
 * preserved), so the fix reaches already-seeded databases without a manual wipe.
 *
 * The remap is deterministic and mirrors `build-plan.ts`'s scheme exactly, so a
 * migrated plan is id-identical to a freshly built one — an apply targeting the
 * migrated id hits the same node a fresh build would.
 */

import type { Plan } from "./model";

/**
 * A plan needs migration when any day id is NOT prefixed by its block id. The old
 * scheme produced `wk3-mon`; the new scheme produces `${block.id}-wk3-mon`. The
 * block-prefix test is sufficient and cheap — it also implies the exercise ids
 * (which derive from the day id) are stale. Empty plans (no days) never qualify.
 */
export function planNeedsIdMigration(plan: Plan): boolean {
  for (const block of plan.blocks) {
    for (const week of block.weeks) {
      for (const day of week.days) {
        if (!day.id.startsWith(`${block.id}-`)) return true;
      }
    }
  }
  return false;
}

/**
 * Return a new plan with every week/day/exercise id rewritten to the
 * globally-unique block-scoped scheme. Pure — does not mutate the input.
 *
 * The id derivation MUST stay in lockstep with `build-plan.ts`:
 *   week:     `${block.id}-wk-${week.index}`
 *   day:      `${block.id}-wk${week.index}-${weekday3}`   (weekday lowercased)
 *   exercise: `${dayId}-${oldExerciseId}`                  (prefix, idempotent)
 *
 * Exercise ids are PREFIXED with the new day id rather than regenerated, so a
 * stable per-day suffix (`gen-1`) is preserved and the prefix makes it globally
 * unique. Prefixing is guarded to be idempotent: an exercise id already carrying
 * the day-id prefix is left as-is, so re-running the migration is a no-op.
 */
export function migratePlanIds(plan: Plan): Plan {
  return {
    ...plan,
    blocks: plan.blocks.map((block) => ({
      ...block,
      weeks: block.weeks.map((week) => {
        const weekId = `${block.id}-wk-${week.index}`;
        return {
          ...week,
          id: weekId,
          days: week.days.map((day) => {
            const weekday3 = day.weekday.slice(0, 3).toLowerCase();
            const dayId = `${block.id}-wk${week.index}-${weekday3}`;
            return {
              ...day,
              id: dayId,
              exercises: day.exercises.map((ex) => ({
                ...ex,
                id: ex.id.startsWith(`${dayId}-`) ? ex.id : `${dayId}-${ex.id}`,
              })),
            };
          }),
        };
      }),
    })),
  };
}
