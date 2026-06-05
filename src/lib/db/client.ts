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
  }
  return _sqlite;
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
