/**
 * Catalog on/off toggle persistence (U2).
 *
 * Thin, synchronous helpers over the `exercise_settings` table — the durable
 * backing for which exercises the agent may use. Pure server module: imports
 * nothing from Next/React, fully Vitest-importable, takes the shared
 * better-sqlite3 handle (`getSqlite()`).
 *
 * Two deliberate properties (see the plan's KTD-5 and R6):
 *   - DEFAULT IS ENABLED. The disabled set is exactly the rows with `enabled = 0`;
 *     an exercise with no row (every freshly-seeded one) is enabled. So the
 *     catalog and the toggle feature are independent.
 *   - THE READ TOLERATES A MISSING TABLE. If the app boots before the migration
 *     ran (e.g. `next dev` bypassing `predev`), the read degrades to "no disabled
 *     ids" rather than throwing inside every agent action — feature inert, all
 *     enabled, never a 500.
 *
 * Validating that an id is a real, non-synthetic exercise node is NOT this
 * module's job — the toggle server action (U6) does that. These are dumb
 * persistence.
 */

import type Database from "better-sqlite3";

/**
 * The set of exercise ids the coach has turned OFF (`enabled = 0`). The safety
 * filter consults this per call to drop disabled exercises from the candidate
 * pool. Read fresh per request — never cached in the graph kernel.
 *
 * Tolerates the table not existing yet (returns an empty set), so a not-yet
 * migrated DB simply behaves as "nothing disabled".
 */
export function readDisabledExerciseIds(sqlite: Database.Database): Set<string> {
  if (!tableExists(sqlite)) return new Set();
  const rows = sqlite
    .prepare("SELECT exercise_id FROM exercise_settings WHERE enabled = 0")
    .all() as { exercise_id: string }[];
  return new Set(rows.map((r) => r.exercise_id));
}

/**
 * Flip a single exercise on/off. A single atomic `INSERT ... ON CONFLICT DO
 * UPDATE` — never a read-then-write — so two racing toggles can't lose an
 * update.
 */
export function setExerciseEnabled(
  sqlite: Database.Database,
  exerciseId: string,
  enabled: boolean,
): void {
  sqlite
    .prepare(
      `INSERT INTO exercise_settings (exercise_id, enabled, updated_at)
       VALUES (?, ?, current_timestamp)
       ON CONFLICT(exercise_id) DO UPDATE SET
         enabled = excluded.enabled,
         updated_at = current_timestamp`,
    )
    .run(exerciseId, enabled ? 1 : 0);
}

/**
 * Does the `exercise_settings` table exist? Guards the read against a DB that
 * hasn't applied the catalog-toggles migration yet (R6). A `sqlite_master`
 * lookup is cheap and avoids relying on catching a driver-specific error string.
 */
function tableExists(sqlite: Database.Database): boolean {
  const row = sqlite
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'exercise_settings'",
    )
    .get();
  return row !== undefined;
}
