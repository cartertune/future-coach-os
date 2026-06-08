/**
 * Global catalog mode persistence + the disabled-set it implies (M1).
 *
 * Replaces the per-exercise toggle store. A single global switch decides which
 * catalog the agent may draw from:
 *   - "core"     — only the original 50 exercises;
 *   - "expanded" — the full catalog (core + everything added, incl. running).
 *
 * The safety layer already consults a `disabledIds` set at its single chokepoint;
 * this module just computes that set FROM the mode (every non-core id when core,
 * empty when expanded) instead of from per-exercise rows. Pure server module:
 * synchronous, takes the shared better-sqlite3 handle, no Next/React coupling.
 *
 * Two deliberate properties (carried over from the old store):
 *   - DEFAULT IS "core". A fresh / never-opted-in / pre-migration DB gives the
 *     agent only the curated original set — it never silently unlocks the larger
 *     unvetted pool. The schema column default and the read fallback both agree.
 *   - THE READ TOLERATES A MISSING TABLE. If the app boots before the migration
 *     ran, readCatalogMode degrades to "core" rather than throwing inside every
 *     agent action.
 */

import type Database from "better-sqlite3";
import type { KnowledgeGraph } from "../graph/knowledge-graph";

export type CatalogMode = "core" | "expanded";

const DEFAULT_MODE: CatalogMode = "core";

/**
 * The active catalog mode. Read fresh per request by the safety layer — never
 * cached in the graph kernel — so a flip takes effect on the next action.
 * Degrades to the default mode on a missing table, a missing row, or an
 * unrecognized value (defensive); never throws.
 */
export function readCatalogMode(sqlite: Database.Database): CatalogMode {
  if (!tableExists(sqlite)) return DEFAULT_MODE;
  const row = sqlite
    .prepare("SELECT mode FROM catalog_settings WHERE id = 'global'")
    .get() as { mode?: string } | undefined;
  return row?.mode === "expanded" || row?.mode === "core"
    ? row.mode
    : DEFAULT_MODE;
}

/**
 * Set the global catalog mode. A single atomic INSERT … ON CONFLICT DO UPDATE on
 * the fixed `id = 'global'` row — never a read-then-write — so racing writes
 * can't lose an update.
 */
export function setCatalogMode(
  sqlite: Database.Database,
  mode: CatalogMode,
): void {
  sqlite
    .prepare(
      `INSERT INTO catalog_settings (id, mode, updated_at)
       VALUES ('global', ?, current_timestamp)
       ON CONFLICT(id) DO UPDATE SET
         mode = excluded.mode,
         updated_at = current_timestamp`,
    )
    .run(mode);
}

/**
 * The disabledIds set implied by the mode — the value the safety layer's
 * `disabledIds` chokepoint consumes. Pure graph computation, no DB.
 *   - "expanded" → empty set (nothing excluded; full catalog).
 *   - "core"     → every real exercise node whose `props.tier` is NOT "core".
 *
 * Using `!== "core"` (not `=== "expanded"`) is deliberate: any future exercise
 * that somehow lacks a tier tag is treated as non-core, i.e. it fails CLOSED to
 * the restrictive catalog rather than silently leaking into core mode.
 */
export function computeModeDisabledIds(
  graph: KnowledgeGraph,
  mode: CatalogMode,
): Set<string> {
  if (mode === "expanded") return new Set();
  return new Set(
    graph
      .nodesOfType("exercise")
      .filter((n) => n.props?.synthetic !== true && n.props?.tier !== "core")
      .map((n) => n.id),
  );
}

/**
 * Does the `catalog_settings` table exist? Guards the read against a DB that
 * hasn't applied the migration yet — a cheap `sqlite_master` lookup that avoids
 * relying on catching a driver-specific error string.
 */
function tableExists(sqlite: Database.Database): boolean {
  const row = sqlite
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'catalog_settings'",
    )
    .get();
  return row !== undefined;
}
