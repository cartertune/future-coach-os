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

# 1. The DB directory must exist and be writable (it's the mounted volume in prod).
mkdir -p "$DB_DIR"
if [ ! -w "$DB_DIR" ]; then
  echo "[entrypoint] FATAL: $DB_DIR is not writable — is the persistent volume mounted there?" >&2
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
