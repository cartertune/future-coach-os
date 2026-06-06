import { getSqlite } from "@/src/lib/db/client";

/**
 * Health check (deploy plan U5). Railway wires its healthcheck to this path; the
 * DB-reachability probe distinguishes "process up" from "process up but the
 * volume/DB is broken", so a bad deploy (missing/unwritable volume) is caught
 * before traffic shifts. Read-only, unauthenticated, side-effect-free.
 */

// better-sqlite3 is native — pin the Node runtime (Edge can't load the binding).
export const runtime = "nodejs";
// Never cache a health probe.
export const dynamic = "force-dynamic";

export function GET() {
  try {
    // Cheap liveness touch of the volume-backed DB.
    getSqlite().prepare("SELECT 1 AS ok").get();
    return Response.json({ ok: true }, { status: 200 });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 503 },
    );
  }
}
