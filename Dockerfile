# syntax=docker/dockerfile:1

# ─────────────────────────────────────────────────────────────────────────────
# COACH·OS production image (deploy plan U2).
#
# Single-instance, stateful Node app. The DB lives on a mounted volume at
# DATABASE_URL (set in Railway); migrate + seed run in the entrypoint at start,
# NOT here (the volume isn't mounted at build time). Node 22 (slim) has a
# prebuilt better-sqlite3 binding and supports Next 16; build tools are present
# in the deps stage as a node-gyp fallback.
# ─────────────────────────────────────────────────────────────────────────────

# ── deps: install full node_modules (builds the linux better-sqlite3 binding) ──
FROM node:22-slim AS deps
WORKDIR /app
# node-gyp fallback toolchain in case no prebuilt better-sqlite3 matches the ABI.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci

# ── build: produce the Next standalone server ─────────────────────────────────
FROM node:22-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# ── runner: minimal runtime that can also run the seed/migrate (outside Next) ──
FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000

# The Next standalone server + its static assets.
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static

# The full node_modules — the entrypoint's migrate + seed run OUTSIDE Next (via
# tsx) and need drizzle-orm, fuse.js, the linux better-sqlite3 binding, etc.,
# which the lean standalone node_modules does not fully include.
COPY --from=build /app/node_modules ./node_modules

# Seed/migrate inputs the standalone trace does NOT include (verified in U1):
#   - the TS source the seed/migrate scripts live in (resolved via import.meta.url)
#   - the drizzle migrations (.sql + meta)
#   - the seed's runtime data files
COPY --from=build /app/src ./src
COPY --from=build /app/docs/source-assessment/data ./docs/source-assessment/data
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/tsconfig.json ./tsconfig.json
COPY --from=build /app/next.config.ts ./next.config.ts

# Defense-in-depth: even though .dockerignore keeps secrets/DBs out of the build
# context and the runner copies only named paths, scrub any stray secret or DB
# artifact that could have ridden along inside a copied dir. Belt-and-suspenders
# so a misplaced .env.local or coachos.db can never end up baked into a layer.
RUN find . \( -name '.env' -o -name '.env.*' -o -name 'coachos.db*' -o -name '*.db' \) \
    -not -path './node_modules/*' -delete 2>/dev/null || true

# Entrypoint: migrate → seed --if-missing --offline → exec next standalone server.
COPY scripts/docker-entrypoint.sh ./scripts/docker-entrypoint.sh
RUN chmod +x ./scripts/docker-entrypoint.sh

# DATABASE_URL is provided at runtime and must point inside the mounted volume
# (e.g. /data/coachos.db). Create a default mount dir so a missing volume is
# obvious rather than silently writing to the ephemeral layer.
RUN mkdir -p /data
ENV DATABASE_URL=/data/coachos.db

EXPOSE 3000
ENTRYPOINT ["./scripts/docker-entrypoint.sh"]
