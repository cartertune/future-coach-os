/**
 * Production migration runner (deploy plan U3).
 *
 * Applies any pending drizzle migrations against the configured database
 * (DATABASE_URL — the volume-backed SQLite file in production). Uses the
 * programmatic migrator from drizzle-orm so the runtime image does NOT need the
 * drizzle-kit CLI or drizzle.config.ts — only the migrations `.sql` files (which
 * the Dockerfile copies). Idempotent: re-running applies only what's pending, so
 * it is safe on every container start.
 *
 * Run via: `tsx src/lib/db/migrate.ts` (npm run migrate:prod).
 */

import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { getDb, getSqlite } from "./client";

/** The migrations folder ships next to this file's source (src/lib/db/migrations). */
const MIGRATIONS_FOLDER = fileURLToPath(new URL("./migrations", import.meta.url));

export function runMigrations(): void {
  const db = getDb();
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}

// Run when invoked directly.
const isMain =
  typeof process !== "undefined" &&
  process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  try {
    runMigrations();
    // eslint-disable-next-line no-console
    console.log(`[migrate] applied pending migrations at ${getSqlite().name}`);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[migrate] failed:", err);
    process.exit(1);
  }
}
