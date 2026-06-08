/**
 * A-U1 — the plan persistence layer.
 *
 * The single source of truth for plan durability. Reads the current periodized
 * artifact from the `plans` table and writes a new version atomically alongside
 * a `provenance` row. Before this module the `plans`/`provenance` tables were
 * schema-correct but never written — the APPLY façade. This is the read/write
 * path the Server Action (A-U2) and the build page (A-U3) wire.
 *
 * Pure server module: imports nothing from Next/React, fully Vitest-importable.
 * Takes the shared better-sqlite3 handle (`getSqlite()`); transactions are
 * synchronous and atomic (better-sqlite3 rolls back if the function throws).
 */

import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { contentHash } from "../artifact/cascade";
import type { Plan } from "../artifact/model";
import { migratePlanIds, planNeedsIdMigration } from "../artifact/migrate-ids";

/** A provenance activity, matching the `provenance.activity` enum in schema.ts. */
export type ProvenanceActivity =
  | "generate"
  | "apply"
  | "reject"
  | "cascade"
  | "rollback";

/** The loaded plan row: the parsed document plus its durability metadata. */
export interface LoadedPlan {
  document: Plan;
  contentHash: string;
  version: number;
}

interface PlanRow {
  document: string;
  content_hash: string;
  version: number;
}

/**
 * Read the current plan by id. Returns null when no row exists. The stored
 * `document` is JSON text (drizzle `json` mode is a TEXT column under SQLite).
 */
export function loadPlan(
  sqlite: Database.Database,
  planId: string,
): LoadedPlan | null {
  const row = sqlite
    .prepare(
      "SELECT document, content_hash, version FROM plans WHERE id = ?",
    )
    .get(planId) as PlanRow | undefined;
  if (!row) return null;
  return {
    document: JSON.parse(row.document) as Plan,
    contentHash: row.content_hash,
    version: row.version,
  };
}

export interface SavePlanArgs {
  /** The new plan document to persist (its `id` is the row key). */
  plan: Plan;
  /** The provenance activity this save records. */
  activity: ProvenanceActivity;
  /** The provenance payload (op detail, reason, etc.). Must be JSON-serializable. */
  payload: unknown;
  /** Optional parent provenance id (wasDerivedFrom). */
  parentId?: string;
}

/**
 * Persist a plan version AND append a provenance row in ONE transaction.
 *
 * Upserts the `plans` row (new document, recomputed `contentHash`, bumped
 * `version`, fresh `updatedAt`) and inserts exactly one `provenance` row. The
 * two writes are all-or-nothing: if the provenance insert throws (e.g. an
 * un-serializable payload), the plan upsert rolls back too. Returns the new
 * version + contentHash.
 */
export function savePlan(
  sqlite: Database.Database,
  { plan, activity, payload, parentId }: SavePlanArgs,
): { version: number; contentHash: string } {
  const hash = contentHash(plan);
  // The payload is JSON-serialized INSIDE the transaction (line below), so an
  // un-serializable payload (e.g. a circular object) throws mid-tx and rolls the
  // plan upsert back too — keeping the failure atomic with the plan write.
  const tx = sqlite.transaction(() => {
    const prev = sqlite
      .prepare("SELECT version FROM plans WHERE id = ?")
      .get(plan.id) as { version: number } | undefined;
    const version = (prev?.version ?? 0) + 1;

    sqlite
      .prepare(
        `INSERT INTO plans (id, member_id, title, document, content_hash, version, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, current_timestamp)
         ON CONFLICT(id) DO UPDATE SET
           member_id = excluded.member_id,
           title = excluded.title,
           document = excluded.document,
           content_hash = excluded.content_hash,
           version = excluded.version,
           updated_at = current_timestamp`,
      )
      .run(
        plan.id,
        plan.memberId,
        plan.title,
        JSON.stringify(plan),
        hash,
        version,
      );

    sqlite
      .prepare(
        `INSERT INTO provenance (id, plan_id, parent_id, activity, payload, created_at)
         VALUES (?, ?, ?, ?, ?, current_timestamp)`,
      )
      .run(
        randomUUID(),
        plan.id,
        parentId ?? null,
        activity,
        // JSON.stringify throws on a circular payload — inside the tx, so the
        // whole save rolls back (the atomicity guarantee).
        JSON.stringify(payload),
      );

    return version;
  });

  const version = tx();
  return { version, contentHash: hash };
}

/** A summary row returned by `listPlans`. */
export interface PlanSummary {
  id: string;
  title: string;
  updatedAt: string;
}

/**
 * List all plans for a member, newest first. Used by the start screen to
 * populate the "open existing" picker.
 */
export function listPlans(
  sqlite: Database.Database,
  memberId: string,
): PlanSummary[] {
  return sqlite
    .prepare(
      "SELECT id, title, updated_at AS updatedAt FROM plans WHERE member_id = ? ORDER BY updated_at DESC, rowid DESC",
    )
    .all(memberId) as PlanSummary[];
}

export interface AppendProvenanceArgs {
  planId: string;
  activity: ProvenanceActivity;
  payload: unknown;
  parentId?: string;
}

/**
 * Append a single provenance row WITHOUT touching the `plans` row. Used for
 * activities that record an event but mutate no plan state — e.g. a rejected
 * proposal (A-U2): the audit log grows, the plan version and content hash stay
 * exactly as they were.
 */
export function appendProvenance(
  sqlite: Database.Database,
  { planId, activity, payload, parentId }: AppendProvenanceArgs,
): void {
  sqlite
    .prepare(
      `INSERT INTO provenance (id, plan_id, parent_id, activity, payload, created_at)
       VALUES (?, ?, ?, ?, ?, current_timestamp)`,
    )
    .run(randomUUID(), planId, parentId ?? null, activity, JSON.stringify(payload));
}

/**
 * Materialize the plan once. If a row exists, return its document. Otherwise
 * generate via `build()`, persist it with `activity:'generate'`, and return it.
 * This is how the build page (A-U3) creates the initial plan exactly once while
 * keeping the seed flow free of a plan row.
 *
 * Concurrency: the build page may load twice near-simultaneously. The INSERT in
 * `savePlan` uses ON CONFLICT(id) DO UPDATE, so a racing second generate
 * overwrites with identical content (the generator is deterministic) rather
 * than erroring — the read-after path then returns the persisted document.
 */
export function ensurePlan(
  sqlite: Database.Database,
  planId: string,
  build: () => Plan,
): Plan {
  const existing = loadPlan(sqlite, planId);
  if (existing) {
    // Self-heal a plan persisted under the OLD non-globally-unique id scheme
    // (day `wk3-mon`, exercise `gen-1` repeated across days). Without this, a DB
    // seeded before the id fix serves stale ids forever: the agent can't address
    // a day at week zoom, and a remove/swap can hit the wrong duplicate-id node.
    // Rewrite the ids in place (applied edits preserved) and re-persist ONCE; the
    // remap is deterministic and identical to a fresh build, so a later apply
    // targets the same node a fresh plan would. Idempotent — the predicate is
    // false after the first migration, so subsequent loads skip it.
    if (planNeedsIdMigration(existing.document)) {
      const migrated = migratePlanIds(existing.document);
      savePlan(sqlite, {
        plan: migrated,
        activity: "cascade",
        payload: { source: "ensurePlan", migration: "globally-unique-ids" },
      });
      return loadPlan(sqlite, planId)?.document ?? migrated;
    }
    return existing.document;
  }

  const plan = build();
  savePlan(sqlite, { plan, activity: "generate", payload: { source: "ensurePlan" } });
  // Read back so a concurrent writer's version is the one we return.
  return loadPlan(sqlite, planId)?.document ?? plan;
}
