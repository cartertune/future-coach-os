---
title: "deploy: COACH·OS to Railway (single-instance container + persistent volume)"
type: feat
status: completed
depth: standard
created: 2026-06-06
plan_id: 2026-06-06-001
slug: deploy-coachos-railway
related:
  - docs/plans/2026-06-05-002-feat-apply-persistence-plan.md
  - docs/plans/2026-06-05-003-feat-vector-graph-upgrade-plan.md
---

# deploy: COACH·OS to Railway (single-instance container + persistent volume)

> **Deliverable:** a running, reachable COACH·OS instance on Railway. This plan is a deployment plan, not a feature plan — the units below are infra/config artifacts (Dockerfile, env, seed-at-deploy, health check), not product code.

---

## Problem Frame

COACH·OS runs locally via `npm run dev` against a file-based SQLite database (`./coachos.db`). To deploy it we must honor the architecture's hard constraints — none of which are negotiable without a refactor:

1. **File-based SQLite, single writer (WAL).** `src/lib/db/client.ts` opens one `better-sqlite3` connection at `DATABASE_URL ?? "./coachos.db"` with `journal_mode = WAL`. WAL requires a real local filesystem (not network/ephemeral FS) and tolerates exactly one writing process. The APPLY persistence write-path (`src/lib/db/plan-store.ts`) and the process-cached graph kernel (`src/lib/graph/kernel.ts`, memoized per process) both assume **one process** owns the DB.
2. **Node.js runtime required.** Two native/heavy server-only deps — `better-sqlite3` (native binding) and `@xenova/transformers` (ONNX runtime) — are kept out of the bundle via `serverExternalPackages` in `next.config.ts`. Edge runtime cannot load them.
3. **The DB is gitignored and created at deploy.** `.gitignore` excludes `coachos.db*` and `*.db`. The schema lives in a drizzle migration (`src/lib/db/migrations/0000_oval_the_executioner.sql`); the data comes from `src/lib/db/seed.ts`. Nothing exists until migrate + seed run against the volume.

**The net constraint: a stateful, single-instance, persistent-disk, Node-runtime container.** This rules out serverless / multi-replica hosting for the current architecture (each replica would get its own divergent SQLite file, and the cached kernel would serve stale data). Railway with an attached **persistent volume**, pinned to **one instance**, is the chosen target (confirmed by the user).

A serverless/horizontally-scalable deployment is possible but requires swapping SQLite for an external database (Postgres/Turso) and per-member isolation — captured in §Deferred, not built here.

---

## Scope & Key Decisions

**In scope:**
- A production Dockerfile (Node base, prebuilt `better-sqlite3`, the seed's data files included).
- `output: "standalone"` in `next.config.ts` for a lean runtime image.
- An idempotent **seed-at-deploy** entrypoint (migrate + `seed --if-missing --offline`) that runs against the mounted volume before the server starts.
- Railway service config: persistent volume mounted at the DB path, single instance, env/secrets, the start command, and a health check.
- A `/healthz` (or reuse of an existing route) health endpoint and Railway healthcheck wiring.
- The **mock-auth caveat** surfaced as a deploy gate (see Decisions) — the app must not be exposed on a public URL without acknowledging there is no real auth.
- Post-deploy validation: the APPLY round-trip survives a restart (the headline durability guarantee), the agent responds, tracing is on if configured.

### Deferred to Follow-Up Work
- **Serverless / multi-replica refactor.** Swap `better-sqlite3` for an external DB (Turso/libSQL keeps the SQLite dialect + drizzle; Postgres is the heavier alternative), add per-member data isolation, and make the graph kernel cache external/stateless. Only then can the app scale horizontally or run on Vercel/serverless. This is a real architecture change, out of scope here. (See origin: `docs/plans/2026-06-05-003-feat-vector-graph-upgrade-plan.md` §Production-Scale Follow-Up, which already shapes the seams.)
- **Real authentication.** The app ships mock auth (a `/login` page, no real identity). Building auth (and gating writes per real user) is a separate plan — this deployment plan only *flags* the exposure, it does not fix it.
- **CI/CD pipeline.** Automated build/test/deploy on push (GitHub Actions → Railway) is a natural next step but not built here; the plan documents the manual `railway up` path and notes where CI would slot in.
- **Backups / volume snapshots policy.** Noted as an operational follow-up (§Operational Notes), not implemented.

### Non-Goals
- No change to product behavior, the agent, the graph, or the persistence logic. This plan only packages and runs what exists.
- No multi-region, no read replicas, no autoscaling (incompatible with single-writer SQLite by design).

### Key Technical Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Platform | **Railway**, single service, one replica, attached volume | User-chosen. Git-push or `railway up` deploy, first-class volumes, simple secrets. The plan keeps the Dockerfile portable so Fly/Render remain fallbacks. |
| DB location | Point `DATABASE_URL` at a path **inside the mounted volume** (e.g. `/data/coachos.db`) | The volume is the only durable, writable, WAL-capable filesystem. Writing to the image's ephemeral FS loses every applied edit on redeploy/restart. |
| Single instance | Pin replicas = 1; no autoscaling | Two processes on one SQLite file = WAL contention + divergent cached kernels. The architecture is single-writer by design (see Problem Frame #1). |
| Build output | Add `output: "standalone"` to `next.config.ts` | Ships a minimal `server.js` + traced deps instead of the full `node_modules`. Smaller image, faster cold start. Requires explicitly copying the seed's data files (they are NOT traced — see U2). |
| Native dep | Use a Node base image with prebuilt `better-sqlite3`; keep `python3/make/g++` available only if a node-gyp fallback is needed | `better-sqlite3@12` ships prebuilt binaries for common Node ABIs. Pin the Node major to one with a prebuilt to avoid a source compile; have build tools as a fallback. |
| Embeddings at deploy | Seed with `--offline` (hashed-fallback embedder) | `@xenova/transformers` downloads the MiniLM model on first use; in a fresh container with no model cache that download is slow/may fail. `--offline` (`src/lib/db/seed.ts` honors it) produces deterministic hashed vectors so the seed always completes. Resolver Pass-3 recall is reduced but the app is fully functional; a later unit can warm the model. |
| Seed idempotency | `seed --if-missing` (writes/reads `seed_meta`) runs every boot | `isSeeded()`/`markSeeded()` in `src/lib/db/seed.ts` short-circuit when the volume already holds a seeded DB, so restarts are cheap and never clobber applied edits. |
| Migrations at deploy | `drizzle-kit migrate` (or the programmatic migrator) before seed, every boot | Idempotent — applies only pending migrations. Safe to run on every container start against the persistent volume. |
| Health check | A tiny `/healthz` route returning 200 + DB-reachable check | Railway needs a healthcheck path to gate traffic and restarts; a DB-touch check catches a corrupt/missing volume early. |

---

## Success Criteria

1. **Reachable.** The Railway service serves `/build` over HTTPS and renders the plan.
2. **Durable.** Apply an edit via the coach (APPLY), then **restart the service** — the edit is still there (read from the volume-backed DB, the headline persistence guarantee from plan 002).
3. **Seed-once.** First deploy creates + seeds the DB on the volume; subsequent restarts skip re-seeding (`--if-missing`) and never wipe applied edits.
4. **Agent works.** The coach chat responds (requires `ANTHROPIC_API_KEY`); an unsafe edit is still blocked by the harness.
5. **Single instance.** The service runs exactly one replica; the dashboard confirms no autoscaling.
6. **Secrets safe.** `ANTHROPIC_API_KEY` (and optional `LANGSMITH_*`) are set as Railway variables, never committed; `.env.local` stays gitignored.
7. **Mock-auth acknowledged.** The deploy is gated on an explicit acknowledgement that there is no real auth (private URL / allowlist / or a documented accepted-risk), since synthetic data + mock login means anyone with the URL can drive the agent and spend API budget.

---

## High-Level Technical Design

> *Directional — the intended deploy-time flow for review, not implementation specification.*

```mermaid
sequenceDiagram
  participant Dev as Developer
  participant RW as Railway (build)
  participant Vol as Persistent Volume (/data)
  participant App as Container (1 instance)

  Dev->>RW: railway up  (Dockerfile build)
  RW->>RW: npm ci → next build (output: standalone)
  RW->>App: start container, mount Vol at /data
  App->>Vol: entrypoint: drizzle migrate (idempotent)
  App->>Vol: entrypoint: seed --if-missing --offline
  Note over App,Vol: DATABASE_URL=/data/coachos.db (WAL)
  App->>App: next start (single process owns the DB)
  RW->>App: GET /healthz  →  200 (DB reachable)
  RW-->>Dev: service live (HTTPS)
```

**The load-bearing rule:** migrate + seed run in the **entrypoint** (container start), against the **mounted volume**, *before* `next start` — not at build time (the volume isn't mounted during build, and the build image is ephemeral). The seed is idempotent so this is safe on every boot.

---

## Implementation Units

> Dependency order: **U1 → U2 → U3 → U4 → U5 → U6**. U1 (standalone) and U2 (Dockerfile) are the build foundation; U3 (entrypoint) needs both; U4 (Railway config) wires the volume + env; U5 (health) gates traffic; U6 (validation) proves it.

### U1. Enable standalone output + verify the data-file dependency

**Goal:** Produce a lean, self-contained server build and confirm what the seed needs at runtime so it isn't silently missing from the image.
**Requirements:** Success #1.
**Dependencies:** none.
**Files:**
- `next.config.ts` (modify — add `output: "standalone"`)
**Approach:**
- Add `output: "standalone"` alongside the existing `serverExternalPackages`. This emits `.next/standalone/server.js` + a traced subset of `node_modules` (including the external native deps, which standalone copies because they're in `serverExternalPackages`).
- **Critical discovery to verify:** `src/lib/db/seed.ts` loads its source data via `new URL("../../../docs/source-assessment/data/${file}", import.meta.url)` (around line 171). Standalone tracing does **not** include arbitrary `docs/` data files — they will be absent in the runtime image and the seed will throw `ENOENT`. The Dockerfile (U2) must copy `docs/source-assessment/data/` (and any other seed inputs) explicitly. Enumerate every path the seed reads at runtime so U2's COPY list is complete.
- Confirm `drizzle-kit` + the migrations folder (`src/lib/db/migrations/`) are reachable at runtime for the migrate step (drizzle-kit is a dev-time CLI; the entrypoint may instead use the programmatic `migrate()` from `drizzle-orm/better-sqlite3/migrator`, which only needs the `.sql` files copied into the image — decide in U3).
**Patterns to follow:** the existing `next.config.ts`; the Next.js standalone-output docs (the `vercel:nextjs` self-hosting reference).
**Test scenarios:**
- `npm run build` succeeds and produces `.next/standalone/server.js`.
- A grep/audit of `seed.ts` (and anything it imports) enumerates every runtime-read file path under `docs/` or elsewhere; the list is recorded for U2.
- `node .next/standalone/server.js` boots locally against a copied `coachos.db` (smoke).
**Verification:** standalone build artifact exists; the complete seed-input path list is documented for the Dockerfile.

---

### U2. Production Dockerfile (multi-stage, prebuilt native dep, seed inputs included)

**Goal:** A reproducible image that builds the app and ships the standalone server, the migrations, and the seed's data files — with `better-sqlite3` working.
**Requirements:** Success #1, #2, #3.
**Dependencies:** U1.
**Files:**
- `Dockerfile` (new)
- `.dockerignore` (new)
**Approach:**
- **Multi-stage**: (a) a `deps` stage that `npm ci` (with build tools `python3 make g++` available so `better-sqlite3` compiles if no prebuilt matches the base image's Node ABI); (b) a `build` stage that runs `next build`; (c) a slim `runner` stage on the same Node major that copies `.next/standalone`, `.next/static`, `public/` (if any), the migrations (`src/lib/db/migrations/`), and the seed inputs enumerated in U1 (`docs/source-assessment/data/`, etc.).
- Pin the **Node major to one with a prebuilt `better-sqlite3@12` binary** (avoid a source compile in the runner). Keep the runner minimal but ensure the native `.node` binding for `better-sqlite3` is copied (standalone + `serverExternalPackages` handles this; verify the file is present).
- `.dockerignore` excludes `node_modules`, `.next`, `coachos.db*`, `.env*`, `.git`, `test/` — so the build context is small and no local DB/secret leaks into the image.
- Do **not** run migrate/seed in the Dockerfile (the volume isn't mounted at build; the image is ephemeral). Those run in the entrypoint (U3).
- Expose the port Next listens on; default the start to the entrypoint script (U3).
**Patterns to follow:** the Next.js standalone Dockerfile pattern from the self-hosting docs; the `serverExternalPackages` already-declared native deps.
**Test scenarios:**
- `docker build` completes; the resulting image starts and `better-sqlite3` loads without `MODULE_NOT_FOUND`/ABI errors (`require('better-sqlite3')` succeeds inside the container).
- The image contains the migrations `.sql` and the seed data files (inspect the layer / `docker run ... ls`).
- The image does NOT contain `coachos.db*` or `.env*` (`.dockerignore` works).
- Image size is materially smaller than a naive full-`node_modules` copy (standalone win).
**Verification:** a container built from the image boots far enough to attempt migrate/seed (proven in U3) and `better-sqlite3` is functional.

---

### U3. Idempotent seed-at-deploy entrypoint (migrate → seed → start)

**Goal:** On every container start, bring the volume's DB to the current schema and ensure it's seeded, then start the server — safely repeatable, never clobbering applied edits.
**Requirements:** Success #2, #3.
**Dependencies:** U1, U2.
**Files:**
- `scripts/docker-entrypoint.sh` (new) — or a small `scripts/start.ts` if a TS entrypoint is cleaner
- `package.json` (modify — add a `start:prod`/`migrate:prod` script if helpful; do not change existing scripts' meaning)
**Approach:**
- Entrypoint sequence: (1) run migrations against `DATABASE_URL` — prefer the **programmatic** `migrate()` from `drizzle-orm/better-sqlite3/migrator` pointed at the copied migrations folder (avoids needing the `drizzle-kit` CLI + `drizzle.config.ts` + devDeps in the runner). (2) Run `seed --if-missing --offline` (a thin node invocation of `seedInto`/the CLI) — idempotent via `seed_meta`, offline so no model download. (3) `exec` the standalone `node server.js` (so the Node process is PID 1 and receives signals).
- `DATABASE_URL` must resolve to the volume path (e.g. `/data/coachos.db`); the entrypoint should create the parent dir if absent (first boot) and fail loudly if the volume isn't writable.
- The seed/migrate steps must run **before** the server binds, so a request never hits an unmigrated/empty DB.
- Keep it boringly idempotent: a redeploy that reuses the volume runs migrate (no-op if up to date) + seed-if-missing (short-circuits) in well under a second, then starts.
**Execution note:** validate the idempotency path explicitly — run the entrypoint twice against the same volume and confirm the second run does not re-seed or alter applied edits.
**Patterns to follow:** `src/lib/db/seed.ts` `--if-missing`/`--offline` handling + `isSeeded()`/`markSeeded()`; the migrator usage already in the test suite (`migrate(db, { migrationsFolder })`).
**Test scenarios:**
- First run on an empty volume: migrate creates the schema, seed populates it, `seed_meta` is written, server starts; `/build` renders.
- Second run on the same volume: migrate is a no-op, seed short-circuits ("already seeded — skipping"), server starts; any previously-applied edit is intact.
- Volume not writable / wrong path: the entrypoint fails fast with a clear error (does not start a server against a missing DB).
- `--offline` seed completes with the hashed-fallback embedder (no network); the embeddings table is populated.
- SIGTERM to the container is received by the Node process (graceful shutdown; PID 1 / `exec`).
**Verification:** running the container twice against one volume yields a seeded, migrated DB that preserves applied edits across the second start.

---

### U4. Railway service: volume, single instance, env/secrets, start command

**Goal:** Provision the Railway service so the container runs once, with the DB on a persistent volume and all secrets injected.
**Requirements:** Success #1, #2, #5, #6, #7.
**Dependencies:** U2, U3.
**Files:**
- `railway.json` or `railway.toml` (new, optional — config-as-code for the build/deploy/healthcheck; otherwise configured in the Railway dashboard and documented here)
- `docs/deploy/railway.md` (new — the runbook: variables, volume mount path, deploy commands, the mock-auth gate)
**Approach:**
- Create a Railway project + service from the Dockerfile (`railway up` or GitHub-connected).
- **Attach a volume** and mount it at the directory that holds the DB (e.g. mount at `/data`); set `DATABASE_URL=/data/coachos.db` so WAL files live on the volume.
- **Pin replicas = 1** and disable autoscaling (single-writer requirement). Document where this is set (service settings / `railway.json`).
- **Variables:** `ANTHROPIC_API_KEY` (required), `DATABASE_URL` (volume path), `NODE_ENV=production`, `PORT` (Railway provides), and optional `LANGSMITH_API_KEY` / `LANGSMITH_TRACING=true` / `LANGSMITH_PROJECT=coachos`. Reuse the key already in local `.env.local` but set it as a Railway secret, never commit it.
- **Mock-auth gate (Success #7):** the runbook must state, prominently, that the app has *no real authentication* (mock `/login`, synthetic member). Until real auth exists, restrict exposure — Railway private networking / a known URL shared only with trusted users / basic-auth at the edge — OR explicitly record accepted risk (a public demo with a spend cap on the Anthropic key). The deploy is not "done" until this is decided.
- The start command is the entrypoint from U3 (migrate → seed → server).
**Patterns to follow:** Railway volume + variables docs; the env vars enumerated in this plan's Problem Frame.
**Test scenarios:**
- `Test expectation: covered via U6 integration` — this unit is provisioning/config, validated end-to-end in U6. Add to the runbook a checklist the operator verifies: volume mounted at the DB path, replicas = 1, all required variables present, healthcheck path set.
- Negative: deploying with `ANTHROPIC_API_KEY` unset → the coach chat fails clearly (documented expectation), other pages still render.
**Verification:** the service shows one running replica, a mounted volume, the required variables, and a public/protected URL; the runbook captures the mock-auth decision.

---

### U5. Health check endpoint + Railway healthcheck wiring

**Goal:** Give Railway a liveness/readiness signal that also catches a missing/corrupt volume DB.
**Requirements:** Success #1, #2.
**Dependencies:** U3.
**Files:**
- `app/healthz/route.ts` (new — a Node-runtime Route Handler)
- `railway.json`/`railway.toml` or dashboard healthcheck (configure the path)
**Approach:**
- A minimal `GET /healthz` Route Handler with `export const runtime = "nodejs"` that does a cheap DB-reachable check (e.g. `getSqlite().prepare("SELECT 1").get()` or a count on `seed_meta`) and returns `200 {ok:true}`; returns `503` if the DB read throws. This distinguishes "process up" from "process up but volume/DB broken."
- Wire Railway's healthcheck to `/healthz` so a bad deploy (unmigrated/missing volume) is caught before traffic shifts, and restarts are gated on real readiness.
- Keep it unauthenticated and side-effect-free (no writes).
**Patterns to follow:** the existing Node-runtime route `app/api/chat/route.ts` (`export const runtime = "nodejs"`); the `getSqlite()` accessor in `src/lib/db/client.ts`.
**Test scenarios:**
- DB present + seeded → `GET /healthz` returns 200 `{ok:true}`.
- DB unreachable (simulate by pointing `DATABASE_URL` at an unwritable/empty path) → returns 503, not 200.
- The route runs on the Node runtime (does not error on the native `better-sqlite3` import).
- No write occurs (the health check is read-only).
**Verification:** Railway marks the service healthy only after migrate/seed completes and the DB answers `SELECT 1`.

---

### U6. Post-deploy validation: durability across restart, agent, tracing

**Goal:** Prove the deployment honors the headline guarantees, especially that an applied edit survives a restart (the whole point of the persistence work).
**Requirements:** Success #2, #3, #4, #6.
**Dependencies:** U4, U5.
**Files:**
- `docs/deploy/railway.md` (modify — append the validation checklist + the `## Post-Deploy Monitoring & Validation` content)
**Approach:** a scripted/manual checklist the operator runs against the live URL:
1. **Reachable:** `/build` renders over HTTPS; `/exercises`, `/programs` render (they are `force-dynamic`, so they read the live DB).
2. **Durability (the critical one):** open `/build`, have the coach APPLY a swap, confirm "PROVENANCE WRITTEN", then **restart the Railway service**; reload `/build` and confirm the edit persisted (read from the volume DB). This is Success #2 + the plan-002 guarantee, validated in production.
3. **Seed-once:** confirm the restart logs show "already seeded — skipping" (no re-seed, no data loss).
4. **Agent:** send a coach message; confirm a grounded response; confirm an unsafe edit is blocked.
5. **Tracing (if enabled):** confirm runs appear in LangSmith (project `coachos`) when `LANGSMITH_TRACING=true`; confirm the app runs fine with it off.
6. **Single instance:** dashboard shows 1 replica.
**Test scenarios:**
- The restart-durability check passes (apply → restart → edit still there).
- The same edit is NOT duplicated or reverted after restart (idempotent seed didn't clobber it).
- With `ANTHROPIC_API_KEY` set, the agent responds; with it unset (negative, in a throwaway env), the chat fails gracefully and the rest of the app works.
**Verification:** the durability-across-restart check passes on the live service — the deployment is accepted only when an applied edit survives a real restart.

---

## Dependencies / Sequencing

```mermaid
flowchart LR
  U1[U1 standalone + data-file audit] --> U2[U2 Dockerfile]
  U2 --> U3[U3 entrypoint migrate+seed]
  U3 --> U4[U4 Railway volume+env]
  U3 --> U5[U5 healthz]
  U4 --> U6[U6 validation]
  U5 --> U6
```

---

## Risk Analysis & Mitigation

| # | Risk | Severity | Mitigation | Unit |
|---|---|---|---|---|
| R1 | **Seed data files missing in the standalone image** (`docs/source-assessment/data/*` not traced) → seed `ENOENT` on first boot | High | U1 enumerates every runtime-read path; U2 COPYs them explicitly. Validated by a fresh-container first boot. | U1, U2 |
| R2 | **Writing the DB to ephemeral FS** (volume not mounted at the DB path) → every applied edit lost on restart/redeploy | High | `DATABASE_URL` points inside the mounted volume; U6's restart-durability check is the gate. Entrypoint fails fast if the volume isn't writable. | U3, U4, U6 |
| R3 | **Two replicas on one SQLite file** (autoscaling or a manual scale-up) → WAL contention + divergent cached kernels | High | Pin replicas = 1, document the single-writer constraint; the cached kernel (`kernel.ts`) and APPLY path both assume one process. | U4 |
| R4 | **`better-sqlite3` ABI/compile failure** in the container (no prebuilt for the base image's Node ABI) | Med | Pin a Node major with a prebuilt binary; keep `python3/make/g++` in the build stage as a node-gyp fallback; smoke-test `require('better-sqlite3')` in the image. | U2 |
| R5 | **Model download at seed time** (`@xenova/transformers`) slow/fails in a fresh container | Med | Seed with `--offline` (hashed embedder) — the seed always completes; resolver Pass-3 recall is reduced but the app works. Warming the real model is a follow-up. | U3 |
| R6 | **Public exposure with mock auth** — anyone with the URL can drive the agent and spend the Anthropic key | High | The deploy is gated on the mock-auth acknowledgement (Success #7): restrict the URL or accept the risk with a spend cap. Real auth is a separate plan. | U4 |
| R7 | **Migrate/seed at build time instead of entrypoint** → runs against an ephemeral, volume-less FS; the result is discarded | Med | Explicitly run migrate/seed in the entrypoint (container start), never in the Dockerfile; documented in U2/U3. | U2, U3 |
| R8 | **Secret leakage** — `.env.local` or `coachos.db` baked into the image | Med | `.dockerignore` excludes them; secrets are Railway variables only; verified in U2's image-content test. | U2 |

---

## System-Wide Impact

- **New files only + one config flag.** This plan adds infra files (Dockerfile, entrypoint, healthz route, runbook) and sets `output: "standalone"`. It changes **no product code, no schema, no agent/graph/persistence logic** — it packages and runs what exists.
- **The volume becomes the source of truth.** Once deployed, the durable plan/provenance data lives on the Railway volume, not in any repo. Backups/snapshots of that volume become an operational concern (noted as a follow-up).
- **The single-instance constraint is now load-bearing in prod.** Anyone scaling the service up (or enabling autoscaling) breaks the SQLite assumption. The runbook must call this out prominently.
- **Affected parties:** the operator (new runbook + the mock-auth decision), future scaling work (must go through the external-DB refactor in §Deferred), and the cost owner (the Anthropic key is now reachable from a deployed URL — spend cap recommended).

---

## Operational Notes

- **Backups:** schedule periodic snapshots of the Railway volume (the only copy of applied edits + provenance). Not implemented here; recommended before real use.
- **Restart cost:** restarts run migrate (no-op) + seed-if-missing (short-circuit) + model-free start — sub-second; safe and frequent.
- **Re-seed from scratch:** to reset, detach/clear the volume (or delete `coachos.db*` on it) and redeploy; the entrypoint re-creates and re-seeds. Document this as the only intentional data-wipe path.
- **CI/CD (follow-up):** a GitHub Actions workflow could run `npm test` + `next build` then `railway up` on merge to main; the manual `railway up` path documented here is the starting point.

---

## Post-Deploy Monitoring & Validation

- **Healthy signals:** `GET /healthz` → 200; `/build` renders; logs show "already seeded — skipping" on restarts; one replica in the dashboard.
- **Failure signals + triggers:** `/healthz` 503 (volume/DB broken → check the mount + `DATABASE_URL`); applied edit gone after restart (→ DB is on ephemeral FS, R2 — fix the volume mount); `better-sqlite3` load error in logs (R4 — Node ABI/prebuilt); seed `ENOENT` (R1 — missing data files); agent 500s (`ANTHROPIC_API_KEY` unset/invalid).
- **Validation window/owner:** run the U6 checklist (especially the apply→restart→persisted durability check) immediately after the first deploy and after any image/config change; the deployer owns sign-off.
- **Cost watch:** monitor Anthropic spend once the URL is reachable; set a cap given the mock-auth exposure (R6).

---

## Deferred to Implementation

- **Programmatic migrate vs `drizzle-kit` CLI in the entrypoint** — decide in U3 based on what's cleanest to ship in the runner image (lean toward the programmatic `migrate()` to avoid shipping dev tooling). Either is idempotent.
- **Exact volume mount path + `DATABASE_URL`** — pick the concrete path in U4 (`/data/coachos.db` is the working assumption); ensure the entrypoint and the variable agree.
- **`railway.json` vs dashboard config** — config-as-code is nicer for reproducibility but the dashboard is faster to start; choose in U4 and document whichever in the runbook.
- **Whether to warm the real MiniLM model post-deploy** (restore full Pass-3 recall) — a follow-up unit could bake the model into the image or warm it on first boot; deferred since `--offline` keeps the app fully functional.

---

## Origin Traceability

- **App constraints** gathered from `src/lib/db/client.ts` (DB path + WAL), `next.config.ts` (`serverExternalPackages`), `src/lib/db/seed.ts` (`--if-missing`/`--offline`, `seed_meta`, data-file reads), `src/lib/graph/kernel.ts` (process-cached, single-process assumption), `.gitignore` (DB + env excluded).
- **Persistence durability guarantee** that U6 validates in prod traces to `docs/plans/2026-06-05-002-feat-apply-persistence-plan.md` (the APPLY write-path).
- **The serverless/external-DB follow-up** is already seam-shaped in `docs/plans/2026-06-05-003-feat-vector-graph-upgrade-plan.md` §Production-Scale Follow-Up (the `VectorIndex`/kernel seams that a Turso/Postgres swap would grow into).
