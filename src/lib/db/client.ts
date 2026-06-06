import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";

/**
 * Synchronous, embedded SQLite via better-sqlite3 — no daemon, single file.
 * Any route or server action that imports this MUST run on the Node.js runtime
 * (`export const runtime = "nodejs"`); the native binding fails on Edge.
 *
 * A single shared connection is reused across the process (Next dev/prod server).
 */

const DB_PATH = process.env.DATABASE_URL ?? "./coachos.db";

let _db: ReturnType<typeof drizzle<typeof schema>> | null = null;
let _sqlite: Database.Database | null = null;

export function getSqlite(): Database.Database {
  if (!_sqlite) {
    _sqlite = new Database(DB_PATH);
    _sqlite.pragma("journal_mode = WAL");
    _sqlite.pragma("foreign_keys = ON");
    registerShutdownCheckpoint(_sqlite);
  }
  return _sqlite;
}

/**
 * On a clean shutdown (Railway sends SIGTERM before SIGKILL on redeploy), fold
 * the WAL back into the main DB file and close the handle. Without this the WAL
 * can hold the most recent writes when the process dies, and on a fresh container
 * pointed at the same volume the un-checkpointed WAL is replayed lazily — usually
 * fine, but a truncating checkpoint here makes the on-disk file self-contained
 * (cleaner backups/snapshots) and releases the lock promptly. Idempotent + guarded
 * so repeated signals or a missing handle never throw during teardown.
 */
let _shutdownHooked = false;
function registerShutdownCheckpoint(sqlite: Database.Database): void {
  if (_shutdownHooked) return;
  _shutdownHooked = true;
  const checkpointAndClose = () => {
    try {
      if (_sqlite && _sqlite.open) {
        _sqlite.pragma("wal_checkpoint(TRUNCATE)");
        _sqlite.close();
      }
    } catch {
      // teardown is best-effort — never let a checkpoint error mask the exit.
    }
  };
  process.once("SIGTERM", () => {
    checkpointAndClose();
    process.exit(0);
  });
  process.once("SIGINT", () => {
    checkpointAndClose();
    process.exit(0);
  });
  // Covers a normal event-loop drain (not signal-driven).
  process.once("beforeExit", checkpointAndClose);
}

export function getDb() {
  if (!_db) {
    _db = drizzle(getSqlite(), { schema });
  }
  return _db;
}

/**
 * Create an isolated in-memory DB (for tests). Caller owns migration + seeding.
 */
export function createMemoryDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  return { db: drizzle(sqlite, { schema }), sqlite };
}

export { schema };
