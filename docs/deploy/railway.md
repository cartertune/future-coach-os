# Deploying COACH·OS to Railway

A runbook for deploying COACH·OS as a single-instance, stateful container with a
persistent volume. Plan: `docs/plans/2026-06-06-001-deploy-coachos-railway-plan.md`.

The build artifacts (`Dockerfile`, `scripts/docker-entrypoint.sh`,
`src/lib/db/migrate.ts`, `app/healthz/route.ts`, `railway.json`) are committed and
**verified locally end-to-end with Docker** — the image builds, the entrypoint
migrates + seeds against a volume, `/healthz` returns 200, and an applied edit
survives a container restart (see [Validation](#post-deploy-validation)).

---

## The one constraint that shapes everything

COACH·OS uses a **file-based SQLite database** (`better-sqlite3`, WAL mode). That
means:

- **Persistent, writable disk required** — the DB lives on a Railway **volume**,
  not the ephemeral container filesystem. Writing to the ephemeral FS loses every
  applied edit on restart/redeploy.
- **Exactly one instance** — the write-path and the process-cached graph kernel
  assume one process owns the DB. **Never scale replicas > 1 or enable
  autoscaling.** Two writers on one SQLite file corrupt the model.
- **Node.js runtime** — `better-sqlite3` and `@xenova/transformers` are native;
  Edge/serverless can't load them.

A serverless / horizontally-scalable deployment requires swapping SQLite for an
external DB (Turso/libSQL or Postgres) — a documented follow-up, not this deploy.

---

## Prerequisites

- A Railway account + the Railway CLI (`npm i -g @railway/cli`) or the dashboard.
- An **Anthropic API key** (`ANTHROPIC_API_KEY`) — required for the coach agent.
- (Optional) A **LangSmith API key** for agent tracing.
- Docker locally if you want to re-verify the image before pushing (optional —
  Railway builds the Dockerfile for you).

---

## Step 1 — Create the project + service

From the repo root:

```sh
railway login
railway init                 # create a new project (or `railway link` an existing one)
```

Railway detects `railway.json` and builds from the `Dockerfile`. The
`startCommand`, `/healthz` healthcheck, and **`numReplicas: 1`** are already set
there — do not override the replica count.

## Step 2 — Attach a persistent volume

In the service settings, **add a volume** and mount it at `/data`. This is where
the SQLite DB + its WAL sidecars live, and the only durable copy of applied
edits + provenance.

> The Dockerfile defaults `DATABASE_URL=/data/coachos.db`. Keep the volume mount
> and `DATABASE_URL` in agreement.

## Step 3 — Set environment variables

In the service **Variables**:

| Variable | Required | Value |
|---|---|---|
| `ANTHROPIC_API_KEY` | **Yes** | your Anthropic key — the coach agent fails without it |
| `DATABASE_URL` | Recommended | `/data/coachos.db` (must point inside the mounted volume) |
| `NODE_ENV` | Auto | `production` (set by the image) |
| `PORT` | Auto | Railway injects it; the server reads it |
| `LANGSMITH_API_KEY` | Optional | enables agent tracing |
| `LANGSMITH_TRACING` | Optional | `true` to turn tracing on (off → no tracing, key-free) |
| `LANGSMITH_PROJECT` | Optional | `coachos` |

**Never commit these.** `.env.local` stays gitignored; set them as Railway
variables only.

## Step 4 — ⚠️ Mock-auth gate (decide before exposing publicly)

**COACH·OS has no real authentication.** It ships a mock `/login` page and a
single synthetic member (Jordan Rivera). Anyone with the URL can drive the coach
agent — which **spends your Anthropic budget**.

Before sharing a public URL, choose one:

1. **Keep it private** — share the URL only with trusted users / use Railway
   private networking, OR put basic-auth at the edge.
2. **Accept the risk for a demo** — set a **spend cap** on the Anthropic key and
   monitor usage.

Record the decision here when you deploy: `Auth decision: ____________________`

Real authentication is a separate plan; this deploy only flags the exposure.

## Step 5 — Deploy

```sh
railway up                   # builds the Dockerfile + deploys
```

On first deploy the entrypoint runs (against the mounted volume):

```
[entrypoint] DATABASE_URL=/data/coachos.db
[entrypoint] migrating…        → applies the schema
[entrypoint] seeding (if missing)…  → [seed] ok — 50 exercises, 180 nodes, …
[entrypoint] starting server on port 3000…  → ✓ Ready
```

On every subsequent restart/redeploy it short-circuits — migrate is a no-op and
the seed prints `[seed] already seeded — skipping (--if-missing)`, **preserving
applied edits.**

---

## Post-Deploy Validation

Run this checklist against the live URL after the first deploy and after any
image/config change. (Each item was verified locally in a container; reproduce
it in production.)

1. **Reachable** — `GET /healthz` → `200 {"ok":true}`; `/build`, `/exercises`,
   `/programs` render.
2. **Durable (the critical one)** — open `/build`, have the coach **APPLY** a
   swap, confirm "PROVENANCE WRITTEN", then **restart the Railway service**;
   reload `/build` and confirm the edit is still there (read from the volume DB).
3. **Seed-once** — the restart logs show `[seed] already seeded — skipping`; no
   data loss.
4. **Agent** — send a coach message → grounded response; an unsafe edit is
   blocked by the harness.
5. **Tracing** (if enabled) — runs appear in LangSmith project `coachos` when
   `LANGSMITH_TRACING=true`; the app runs fine with it off.
6. **Single instance** — the dashboard shows exactly **1 replica**, no
   autoscaling.

### Healthy vs failure signals

| Signal | Means | Fix |
|---|---|---|
| `/healthz` → 503 | volume/DB unreachable | check the volume is mounted at the DB dir + `DATABASE_URL` |
| applied edit gone after restart | DB on ephemeral FS | the volume isn't mounted at the DB path (R2) |
| `better-sqlite3` load error in logs | Node ABI / prebuilt mismatch | the image pins `node:22` with a prebuilt; rebuild |
| seed `ENOENT` | a seed data file is missing | the Dockerfile must include `docs/source-assessment/data` (R1) |
| agent 500s | `ANTHROPIC_API_KEY` unset/invalid | set the variable |

---

## Operational notes

- **Backups:** schedule periodic snapshots of the `/data` volume — it's the only
  copy of applied edits + provenance. (Not automated here; recommended before
  real use.)
- **Reset from scratch:** clear/detach the volume (or delete `coachos.db*` on it)
  and redeploy; the entrypoint re-creates + re-seeds. This is the only intentional
  data-wipe path.
- **Image size (~1.8 GB):** driven by the full `node_modules` (needed so the seed
  runs outside Next) + the `@xenova/transformers` ONNX runtime. Functionally
  correct; a size-optimization pass (compile the seed to JS to drop `tsx`/dev
  deps, prune the embedder if Pass-3 recall isn't needed) is a follow-up.
- **Embeddings:** the deploy seeds with `--offline` (hashed-fallback embedder) so
  no model downloads at boot. Resolver Pass-3 recall is reduced but the app is
  fully functional; warming the real MiniLM model is a follow-up.
- **CI/CD (follow-up):** a GitHub Actions workflow could run `npm test` +
  `next build`, then `railway up` on merge to main. The manual `railway up` path
  above is the starting point.

---

## Local verification (optional — reproduce what was tested)

To re-prove the image before pushing:

```sh
docker build -t coachos:local .
docker volume create coachos-vol
docker run -d --name coachos -p 3000:3000 \
  -v coachos-vol:/data \
  -e DATABASE_URL=/data/coachos.db \
  -e ANTHROPIC_API_KEY=sk-ant-... \
  coachos:local
# wait ~20s for migrate+seed+boot, then:
curl -s http://localhost:3000/healthz        # {"ok":true}
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/build   # 200
docker restart coachos                        # logs: "already seeded — skipping"
```
