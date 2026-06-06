#!/bin/sh
# COACH·OS container entrypoint (deploy plan U3).
#
# Runs at container start, against the mounted volume (DATABASE_URL):
#   1. ensure the DB directory exists + is writable (fail loud if not)
#   2. apply pending migrations (idempotent)
#   3. seed --if-missing --offline (idempotent: short-circuits when already seeded;
#      offline = hashed embedder, no model download)
#   4. exec the Next standalone server (so Node is PID 1 and receives signals)
#
# All steps run BEFORE the server binds, so a request never hits an unmigrated or
# empty DB. The seed/migrate steps are idempotent, so restarts are cheap and
# never clobber applied edits.

set -e

DB_PATH="${DATABASE_URL:-/data/coachos.db}"
DB_DIR="$(dirname "$DB_PATH")"

echo "[entrypoint] DATABASE_URL=$DB_PATH"

# 1. The DB directory must exist and be writable. Use a real write PROBE, not
#    `[ -w ]`: the container runs as root, and root bypasses DAC permission bits,
#    so `[ -w ]` false-passes a non-writable-as-root dir. A touch-then-remove
#    actually fails on a read-only mount and gives a loud, specific error instead
#    of an opaque crash mid-migrate.
mkdir -p "$DB_DIR" 2>/dev/null || true
if ! ( touch "$DB_DIR/.write-probe" && rm -f "$DB_DIR/.write-probe" ) 2>/dev/null; then
  echo "[entrypoint] FATAL: $DB_DIR is not writable — is the persistent volume mounted there (read-write)?" >&2
  exit 1
fi

# 2. Apply pending migrations (no-op when already up to date).
echo "[entrypoint] migrating…"
npm run migrate:prod

# 3. Seed only if the DB has not been seeded yet (offline = no model download).
echo "[entrypoint] seeding (if missing)…"
npm run seed:prod

# 4. Hand off to the Next standalone server as PID 1.
echo "[entrypoint] starting server on port ${PORT:-3000}…"
exec node server.js
