---
title: "feat: Expand exercise catalog + on/off toggles that gate the agent"
type: feat
status: completed
created: 2026-06-08
depth: standard
---

# feat: Expand exercise catalog + on/off toggles that gate the agent

## Summary

Two changes, one feature:

1. **Grow the catalog** — expand `docs/source-assessment/data/exercises.json` from 50 to a much larger set (target ~150+), in the existing schema, so the seed builds a richer movement graph with zero new ingestion code.
2. **Per-exercise on/off toggles** — add a persisted `enabled` flag per exercise, surfaced as a toggle in the `/exercises` page, that controls whether the agent may use that exercise when it builds or edits plans. Toggling takes effect **live** on the next chat/build action (no re-seed, no restart). New exercises default to enabled.

The leverage point is already in the codebase: every consumer that decides "what exercise can the agent use" routes through one function — `safetyFilter()` in `src/lib/safety/safety-filter.ts`, which defaults its candidate pool to `realExerciseIds()`. `list_safe_exercises`, `propose_edit`'s gate (`gateChildExercises`), and the session generator all call `safetyFilter({ graph, constraints })`. If `safetyFilter` excludes disabled exercises as a first-class exclusion rule, **every** downstream path honors the toggle for free, and a disabled exercise reports as explicitly "not available" rather than silently vanishing.

The toggle state is **persisted in a new `exercise_settings` table** (survives restarts) and read **per call** by `safetyFilter`, so it is decoupled from the process-cached, read-only-between-seeds knowledge graph (`getGraphKernel`). No kernel invalidation is required.

---

## Problem Frame & Scope

**Problem.** The catalog is small (50 exercises) and entirely static — the only way to change what the agent draws from is a developer-authored JSON edit plus a re-seed. There is no runtime control over which exercises are in play. A coach should be able to (a) work from a larger library and (b) switch individual exercises on/off and have the agent immediately respect that when building or editing plans.

**In scope.**
- More exercises in `exercises.json`, flowing through the existing `buildCatalog` seed path.
- A persisted `enabled`/`disabled` state per exercise.
- A live gate so the agent's candidate pool (and every consumer of it) excludes disabled exercises.
- A toggle UI on the existing `/exercises` page + a server action to flip state.

**Out of scope (true non-goals).**
- Per-member / per-tenant toggle state — the app is single-member, single-DB (the kernel's documented `SINGLE-DB ASSUMPTION`). Toggle state is global, matching that posture.
- Editing exercise taxonomy (muscles/joints/equipment) through the UI — toggles are on/off only.
- Bulk import from an external dataset — the source is the hand-authored `exercises.json`.
- Re-ranking, favoriting, or any preference weighting beyond a hard on/off.

### Deferred to Follow-Up Work
- A "disabled" visual treatment in `/programs` or `/build` if a previously-applied plan references a now-disabled exercise (today disabling only affects *future* picks; an already-applied instance is untouched — see Key Technical Decisions). Surface this as a later polish if it matters.
- Category/group bulk toggles ("disable all barbell exercises") — the per-row toggle is the primitive; group operations are an additive follow-up.
- **Known interaction (whole-day swap gate):** `gateChildExercises` validates the *entire* day's exercise list, so if a coach disables an exercise that is currently live in a day, a `swap` on a *different* slot of that day is blocked until the disabled exercise is also removed/replaced (generate/retarget/remove rebuild the whole day and are unaffected). This is the existing whole-day gate semantics — the same thing already happens for an injury/equipment-unsafe exercise sitting in a day — the toggle just makes it reachable by an ordinary coach action. If this surprises coaches, the follow-up is a slot-scoped swap gate (gate only the changed instance), which is a deliberate semantics change, not a bug fix.

---

## Key Technical Decisions

**KTD-1 — Toggle state lives in a new `exercise_settings` table, read per `safetyFilter` call.**
The knowledge graph is process-cached (`getGraphKernel`) and treated as read-only between seeds. Storing the flag in node `props` would force a node mutation **and** a `resetGraphKernel()` (full graph rebuild) on every toggle. A separate tiny table, read fresh inside `safetyFilter`, keeps the graph immutable and makes the toggle take effect on the very next action with no cache dance. (Confirmed by user.)

**KTD-2 — Disabled = a first-class exclusion rule inside `safetyFilter`, not a silent pool subtraction.**
`safetyFilter` already classifies each candidate into `included` or `excluded[{rule, reason, path}]` with rules like `synthetic`, `explicit_exclusion`, `preference`, `injury`, `equipment`. Add a `disabled` rule that fires **early** (alongside `synthetic`). This matters because `query_movement_graph` and `gateChildExercises` distinguish "excluded with a reason" from "never a candidate" — a disabled exercise must read as *"disabled by the coach, not available"*, not as a confusing not-in-safe-set silence. The gate's verdict and the tool's verdict stay identical (the existing single-source-of-truth contract).

**KTD-3 — The disabled set is injected, not read globally inside the pure filter.**
`safetyFilter` is a pure function imported by Vitest with zero Next/DB coupling. Keep it pure: add an optional `disabledIds?: Set<string>` (or `disabledIds?: ReadonlySet<string>`) to `SafetyFilterArgs`. The **caller** (the kernel / a thin helper) reads `exercise_settings` from sqlite and passes the set in. Tests pass a literal set; production reads the table. This preserves the "pure, DB-free, unit-testable" property the module advertises.

**KTD-4 — `realExerciseIds()` stays the catalog definition; disabling happens in the classification loop.**
`realExerciseIds()` answers "what real exercises exist" and is also used (indirectly) for the generator's `catalogCount` scarcity math. Do **not** make it subtract disabled — that would conflate "exists" with "enabled". Instead, the classification loop excludes disabled candidates. Separately, the generator's "thin set" math (`generator.ts` ~line 139) computes `catalogCount` from `nodesOfType("exercise")` filtered by `synthetic`; decide there whether the scarcity denominator should be *enabled* catalog count (recommended: yes — "5 of 12 enabled exercises are safe" is the honest signal) and adjust that one call to subtract the disabled set. This is the one place the toggle must be threaded a second time.

**KTD-5 — New exercises default to enabled; absence of a row = enabled.**
`exercise_settings` only stores rows for exercises that have been toggled (or only stores `enabled=0` rows — implementer's choice). The disabled set is "exercise ids with `enabled = 0`". Any exercise without a row — including every newly-seeded one — is enabled. This makes the catalog expansion and the toggle feature independent: adding exercises never requires touching settings.

**KTD-6 — Disabling affects future picks only; applied plan instances are untouched.**
The safety gate runs when the agent proposes and when a proposal is applied. An already-applied `ExerciseInstance` in a saved plan is a historical fact, not a live candidate, so disabling its exercise does not retroactively rewrite saved plans. (A future "flag stale instances" polish is deferred above.)

**KTD-7 — Catalog expansion keeps stable ids and the exact existing schema.**
Each new entry needs a stable unique `id` (UUID, like the existing rows) so re-seeds are idempotent and toggle rows keyed by id stay valid. Every field present on existing rows must be present on new ones (`muscle_groups`, `joints_loaded`, `movement_patterns`, `equipment_required`, `is_bilateral`, `side`, `priority_tier`, `is_reps`, `is_duration`, `supports_weight`, `estimated_rep_duration`, `bilateral_pair_id`). Reuse existing muscle/joint/pattern/equipment label strings where possible so new exercises wire into the *same* concept nodes (the seed dedupes nodes by id derived from label) rather than spawning near-duplicate concepts.

---

## High-Level Technical Design

This illustrates the intended data flow and is directional guidance for review, not implementation specification. The implementing agent should treat it as context, not code to reproduce.

```
            exercises.json (50 → 150+)            exercise_settings table
                    │  seed (buildCatalog)               │  (enabled flag, persisted)
                    ▼                                     │
            nodes / edges (SQLite)                        │
                    │  getGraphKernel (cached, read-only) │
                    ▼                                     │
            KnowledgeGraph ──────────┐                    │
                                     ▼                    ▼
                          safetyFilter({ graph, constraints, disabledIds })
                                     │   ← disabledIds read PER CALL from the table
                    ┌────────────────┼─────────────────────────┐
                    ▼                ▼                          ▼
         list_safe_exercises   gateChildExercises          generator
         (agent tool)          (propose_edit / apply)      (session build)
                    └──────────── all see the same included/excluded ───────────┘

   /exercises page  ──toggle──►  toggleExercise() server action  ──writes──►  exercise_settings
        (read enabled state)                                                   (next safetyFilter call sees it)
```

The single insertion point is `safetyFilter`. The toggle write path is one server action; the toggle read path is one table read folded into the existing kernel/env assembly.

---

## Implementation Units

### U1. Add the `exercise_settings` table + migration

**Goal.** A persisted store for per-exercise on/off state.

**Requirements.** Foundation for KTD-1, KTD-5.

**Dependencies.** None.

**Files.**
- `src/lib/db/schema.ts` — add `exerciseSettings` table.
- `src/lib/db/migrations/` — generated migration (via `npm run db:generate`).
- `test/db/exercise-settings.test.ts` — table read/write behavior.

**Approach.** Mirror the existing Drizzle table style. Columns: `exerciseId text primary key` (FK-by-convention to a `nodes.id` of type `exercise`; no enforced FK, matching the node store's untyped-string convention), `enabled integer` (sqlite boolean, default `1`), optional `updatedAt text default current_timestamp` for parity with `plans`. Generate the migration with `drizzle-kit` — do **not** hand-edit migration SQL.

**Migration reach (important — verified against the seed flow).** The new `0001_*` migration reaches the *already-seeded* `coachos.db` in the repo root through the normal dev flow: `predev` runs `seed.ts`, and `runSeed` calls `migrate()` (`src/lib/db/seed.ts:637`) **before** the `--if-missing` short-circuit, so the migration applies even when re-seeding is skipped. It also applies via `npm run db:migrate` (drizzle-kit) and `npm run migrate:prod` (prod). **The gap to close:** nothing runs migrations at Next.js request/boot time — only `seed.ts` / `migrate.ts` do. If the app is started with `next dev`/`next start` directly (bypassing `predev`), the table won't exist and the first settings read would throw inside every agent action. Mitigation lives in U2 (the read tolerates a missing table). U1's job: name the apply command explicitly in the implementation notes (`npm run db:migrate` for the existing repo DB) and confirm it applies cleanly on the existing `coachos.db` AND on a fresh seed. Tests need no action — `test/seed.test.ts` and `test/db/plan-store.test.ts` migrate `:memory:` dbs directly, so a new migration auto-applies there.

**Patterns to follow.** `plans` / `seedMeta` table definitions in `src/lib/db/schema.ts`; migration generation via the `db:generate` script in `package.json`.

**Test scenarios.**
- Inserting an `enabled=0` row and reading it back returns the disabled id.
- A row defaults to `enabled=1` when not specified.
- Upsert on the same `exerciseId` flips state without creating a duplicate row (`ON CONFLICT(exercise_id) DO UPDATE`).
- Querying disabled ids on an empty table returns an empty set (the default-enabled invariant).

---

### U2. Settings store helpers (read disabled set, set enabled state)

**Goal.** A thin, typed module to read the disabled-id set and to flip a single exercise's state.

**Requirements.** KTD-3 (injection), KTD-5 (absence = enabled).

**Dependencies.** U1.

**Files.**
- `src/lib/db/exercise-settings.ts` — `readDisabledExerciseIds(sqlite): Set<string>` and `setExerciseEnabled(sqlite, exerciseId, enabled): void`.
- `test/db/exercise-settings.test.ts` — extend with store-helper coverage.

**Approach.** Pure-ish DB helpers in the `plan-store.ts` spirit: prepared statements over the singleton sqlite handle, no React/Next coupling. `readDisabledExerciseIds` returns the set of ids where `enabled = 0`. `setExerciseEnabled` upserts. Keep these synchronous (better-sqlite3 is sync), matching `plan-store`. Validating that the `exerciseId` corresponds to a real exercise node is **not** this module's job (the server action in U6 does the existence/real-not-synthetic check) — these helpers are dumb persistence.

**Two integrity requirements (from review):**
1. **`readDisabledExerciseIds` MUST tolerate a missing `exercise_settings` table** — return an empty set instead of throwing. This is the safety net for the migration-ordering gap (U1): if the app boots without the migration having run, the read degrades to "no disabled ids" (i.e. feature inert, everything enabled — consistent with KTD-5's "absence = enabled") rather than 500-ing every agent action. Detect via a guarded query (catch the `no such table` error, or pre-check `sqlite_master`) and return `new Set()`.
2. **`setExerciseEnabled` MUST be a single atomic `INSERT ... ON CONFLICT(exercise_id) DO UPDATE` statement**, never a read-then-write — to avoid a lost-update window if two toggles race (better-sqlite3 is single-connection/sync, but a select-then-insert still has a logical gap). Mirror the seed's discipline of folding the decision into one statement.

**Patterns to follow.** `src/lib/db/plan-store.ts` prepared-statement style and its `ON CONFLICT(id) DO UPDATE` upsert (`savePlan`); `better-sqlite3` synchronous calls.

**Test scenarios.**
- `readDisabledExerciseIds` returns only `enabled=0` ids; enabled and absent ids are excluded.
- `readDisabledExerciseIds` against a DB **without** the `exercise_settings` table returns an empty set (no throw) — the missing-table safety net.
- `setExerciseEnabled(id, false)` then `readDisabledExerciseIds` includes `id`.
- `setExerciseEnabled(id, true)` removes `id` from the disabled set (whether by deleting the row or setting `enabled=1` — either is acceptable; test the observable disabled-set result, not the row shape).
- Toggling the same id twice ends in the expected final state (idempotent flips), with exactly one row (proves the single-statement upsert, no duplicate insert).

---

### U3. Thread `disabledIds` through `safetyFilter` as a `disabled` exclusion rule

**Goal.** The single chokepoint excludes disabled exercises with a clear, first-class reason.

**Requirements.** KTD-2, KTD-3. This is the heart of the feature.

**Dependencies.** None (pure; consumes a passed-in set). Logically pairs with U2 but does not import it.

**Files.**
- `src/lib/safety/safety-filter.ts` — add `disabledIds?` to `SafetyFilterArgs`; add the `disabled` branch in the classification loop.
- `src/lib/provenance/prov-o.ts` — **required**: `ExclusionRule` (`prov-o.ts:27-32`) is a closed string-literal union (`"injury" | "equipment" | "explicit_exclusion" | "preference" | "synthetic"`); pushing `rule: "disabled"` is a compile error until `"disabled"` is added to it.
- `test/safety/safety-filter.test.ts` — extend with disabled-rule coverage.

**Approach.** Add `disabledIds?: ReadonlySet<string>` to `SafetyFilterArgs`, defaulting to an empty set. In the per-candidate loop, after the `synthetic` check and before (or alongside) `explicit_exclusion`, add: if `disabledIds.has(exId)`, push an `ExcludedRecord` with `rule: "disabled"`, `reason: '<label> is turned off in the catalog'`, `path: []`, add to `excludedIds`, and `continue`. Because `gateChildExercises` (cascade) computes its safe set from `safety.included`, and `query_movement_graph` looks up `safety.excluded` for the not-safe reason, both inherit the new rule with **no change to those files** — verify this in U4 rather than editing them. Keep the function pure: it never reads the DB.

**Patterns to follow.** The existing `synthetic`/`preference`/`injury`/`equipment` branches in `safetyFilter` — same `ExcludedRecord` shape, same early-`continue` structure.

**Test scenarios.**
- A `disabledIds` set containing one safe exercise id moves it from `included` to `excluded` with `rule: "disabled"`.
- The same exercise with an empty `disabledIds` set is `included` (proves the default-enabled path).
- A disabled exercise that *also* fails an injury gate: assert the classification is deterministic and the exercise is excluded (document which rule wins — recommend `disabled` fires first so the coach-intent reason surfaces; lock the order in the test).
- `disabledIds` referencing a synthetic id is a no-op (synthetic already excluded; no double-push).
- Edge: `disabledIds` referencing an unknown id never appears in `included` or `excluded` (it was never a candidate) — no crash.

---

### U4. Wire the disabled set into every live caller (kernel/env + tools + generator scarcity)

**Goal.** Production reads `exercise_settings` and passes `disabledIds` into `safetyFilter` everywhere it runs; the generator's scarcity denominator subtracts disabled.

**Requirements.** KTD-3, KTD-4. Closes the loop from table → agent.

**Dependencies.** U2, U3.

> **Review correction (load-bearing).** The original mental model — "the apply path is `build/actions.ts`" — was too shallow. `actions.ts` is a 4-line marshaller (`buildEnv()`) that delegates every integrity decision to **`app/(app)/build/apply-core.ts`**, which is the *real* server-side safety re-gate and calls `generateSession`/`gateChildExercises` five times (apply-core.ts:129, 160, 178, 357, 388, 415). Two more live consumers were also missing: **`build-single-workout.ts`** (create-from-scratch — the very flow this `feat/build-start-flow` branch ships) and **`build-plan.ts`** (`buildJordanPlan`, re-run live on every `/programs` load). The single-chokepoint thesis is correct, but the chokepoint is reached through more call sites than the first draft listed. Threading `disabledIds` onto the two function signatures (`gateChildExercises`, `generateSession`) makes the TypeScript compiler enumerate every caller — use that: after the signature change, fix every compile error, and ensure each call site reads/forwards `disabledIds` from its env.

**Files (corrected, complete set).**

*Signature changes (force the compiler to find all callers):*
- `src/lib/safety/safety-filter.ts` — already gains `disabledIds?` in U3.
- `src/lib/artifact/cascade.ts` — `gateChildExercises(graph, constraints, exercises, disabledIds?)` forwards to its internal `safetyFilter` (cascade.ts:72). (`proposeCascade` at cascade.ts:186 inherits the signature for free; it's dormant — not wired into any live route — so no behavior change.)
- `src/lib/artifact/generator.ts` — `generateSession` takes `disabledIds`, passes it to `safetyFilter` (generator.ts:132), AND subtracts disabled from `catalogCount` (generator.ts:138-140, KTD-4) so the `thin` scarcity flag stays honest.

*Env-assembly sites that READ the disabled set per request and pass it down:*
- `app/api/chat/route.ts` (`buildContext`, ~line 15) — chat/agent path.
- `app/(app)/build/actions.ts` (`buildEnv`, lines 40-44) — adds `disabledIds` to the `ApplyEnv` it returns.
- `app/(app)/build/apply-core.ts` — **the omitted keystone**: add `disabledIds` to the `ApplyEnv` interface (apply-core.ts:46) and forward it into the five `generateSession`/`gateChildExercises` calls (129, 160, 178, 357, 388, 415). This is the server-side re-gate (R1 authority) + generate/retarget/preview ops.

*Other live `generateSession` callers (must forward `disabledIds`):*
- `src/lib/artifact/build-single-workout.ts` (build-single-workout.ts:56) — create-from-scratch.
- `src/lib/artifact/build-plan.ts` (build-plan.ts:76, `buildJordanPlan`) — re-run live on `/programs` (and as the build-page `ensurePlan` factory). Thread `disabledIds` through its `BuildArgs`; both `app/(app)/programs/page.tsx` and `app/(app)/build/page.tsx` read the set and pass it.

*Agent context:*
- `src/lib/agent/tools.ts` — `AgentContext` gains `disabledIds` so `handleListSafeExercises` / `handleQueryMovementGraph` / `handleProposeEdit` reach it (tools.ts:147, 164, 243, 367).

*Tests:*
- `test/agent/agent-safety.test.ts`, `test/artifact/cascade.test.ts`, `test/artifact/generator.test.ts`, plus an apply-core / create-from-scratch integration test — integration coverage across all paths below.

**Approach.** Read the live set with `readDisabledExerciseIds(sqlite)` (U2) **per request, OUTSIDE the kernel memo** — confirmed safe: `getGraphKernel` (kernel.ts:52-79) memoizes only the immutable graph/resolver/vector index/constraints and never reads settings, so a fresh per-request read is decoupled and a toggle write is visible on the very next action with no `resetGraphKernel()`. Do **not** fold the disabled read into the kernel cache (that would re-freeze it). Each env-assembly site (`buildContext`, `buildEnv`/`ApplyEnv`, the two page components) reads the set and passes it down; `gateChildExercises` and `generateSession` take it as a parameter and forward it. Every `safetyFilter({ graph, constraints })` in a live path becomes `safetyFilter({ graph, constraints, disabledIds })`.

**Patterns to follow.** `buildEnv()` in `build/actions.ts` and `buildContext()` in `chat/route.ts` (per-request env assembly from the kernel); the `ApplyEnv` field-threading already used by `apply-core.ts`; the existing `AgentContext` field-passing style.

**Test scenarios.**
- Integration (chat): with X disabled, `handleListSafeExercises` does not return X; `handleProposeEdit` swap→X is **blocked** with a disabled reason; `handleQueryMovementGraph` on X reports `safe: false` with a **disabled** reason (not synthetic/equipment).
- Integration (apply re-gate): `applyProposalCore` / `previewProposalCore` with a generate or retarget op never produces or persists X when X is disabled — proves the server-side authority (apply-core.ts:178) honors the toggle, not just the agent proposal.
- Integration (create-from-scratch): `createPlanCore` → `buildSingleWorkout` with X disabled never includes X — proves this branch's headline flow is gated.
- Integration (programs): `buildJordanPlan` with X disabled never includes X in the live-regenerated session.
- Generator: disabling several exercises shrinks the candidate pool and `scarcity.catalogCount` reflects the *enabled* count (KTD-4); assert `thin` flips when enough are disabled.
- Regression: with no disabled rows, every behavior above is byte-identical to today (the feature is inert when unused).

---

### U5. Expand `exercises.json` to ~150+ entries

**Goal.** A substantially larger catalog in the existing schema, wired into the same concept nodes.

**Requirements.** KTD-7. The "add a lot more exercises" half of the request.

**Dependencies.** None (independent of U1–U4; can land in parallel). Verified by U7 after the seed runs.

**Files.**
- `docs/source-assessment/data/exercises.json` — append new entries.
- `test/seed.test.ts` — assert the higher catalog count and field-completeness invariants.

**Approach.** Append entries in the exact existing object shape, each with a fresh stable UUID `id`. **Never mutate an existing entry's `id`** — only append (KTD-7; a changed id silently orphans its toggle row, re-enabling that exercise). Reuse existing label strings for `muscle_groups`, `joints_loaded`, `movement_patterns`, `equipment_required` wherever the exercise legitimately uses them, so new exercises connect to the *same* muscle/joint/pattern/equipment nodes the seed already creates (the `GraphBuilder` dedupes nodes by label-derived id). Introduce new equipment/pattern labels only when genuinely needed. Keep taxonomy honest — these flow straight into the safety traversal, so a wrong `joints_loaded` or `equipment_required` produces a wrong safety verdict. No code change to `buildCatalog` is required; it iterates whatever is in the file.

**Two silent-corruption traps the tests must guard (from review):**
1. **Duplicate ids are dropped silently, not errored.** `GraphBuilder.node` is first-writer-wins (`seed.ts:147-148`): a second entry with a duplicate `id` never reaches SQL (it's dropped at the graph layer, not caught by `INSERT OR REPLACE`). So a dup means the file has N entries but the catalog has N−1 nodes, with no error. The "node count == file count" test below is therefore *load-bearing*, not cosmetic — it is the only guard against a silently-dropped exercise.
2. **Concept-node dedup is exact-string, with NO normalization.** `"Barbell"` ≠ `"barbell"` ≠ `"Barbell "` produce *different* equipment nodes (`ids.equipment(label)` = `equipment:${label}`). With 100+ hand-authored entries, casing/whitespace drift is the most likely real defect — and it corrupts the **safety verdict**: a new exercise requiring `"barbell"` (lowercase) won't match Jordan's owned `"Barbell"` node and gets wrongly excluded; a drifted joint label can wrongly *include* an unsafe exercise. One wrong canonical string mis-routes safety for *every* exercise using it. Mitigate with a canonical-label assertion (test below), higher-value than per-exercise spot-checks.

**Execution note.** This is content authoring with a correctness surface (safety depends on taxonomy). Treat new entries as data under review, not filler — spot-check that each new exercise's `stresses`/`requires` edges produce the expected safety behavior for the seeded member.

**Patterns to follow.** The 50 existing entries in `exercises.json`; the field set enumerated in KTD-7.

**Test scenarios.**
- `test/seed.test.ts`: catalog count equals the new total (no dropped/duplicate ids).
- Every entry has all required fields present and correctly typed (arrays are arrays, booleans are booleans).
- No duplicate `id` values across the file.
- After seed, `nodesOfType("exercise")` non-synthetic count matches the file count — **load-bearing**: this is the only guard against a silently-dropped duplicate (trap 1 above).
- **Canonical-label assertion (trap 2 above):** the set of distinct `equipment_required` / `joints_loaded` / `muscle_groups` / `movement_patterns` label strings across the expanded file is a subset of the existing canonical label set (or an explicitly-approved additions list), **case- and whitespace-sensitive**. Catches the casing/whitespace drift that silently forks concept nodes and mis-routes safety.
- Spot-check: at least one new exercise that should be unsafe for the seeded member's injury is correctly excluded by `safetyFilter`, and at least one requiring owned equipment is correctly included (taxonomy actually wires through the safety traversal).

---

### U6. `toggleExercise` server action

**Goal.** A `"use server"` write path the `/exercises` UI calls to flip an exercise on/off.

**Requirements.** KTD-2 (real, non-synthetic only), KTD-5.

**Dependencies.** U2.

**Files.**
- `app/(app)/exercises/actions.ts` — `toggleExercise({ exerciseId, enabled })` server action.
- `test/actions/exercise-toggle.test.ts` — action behavior.

**Approach.** Thin marshaller in the `build/actions.ts` spirit: validate the input (Zod or a guard), confirm the id is a real, non-synthetic `exercise` node via the kernel graph (reject synthetic/history ids and unknown ids — they can never be a candidate, so toggling them is meaningless), then call `setExerciseEnabled`. Return a typed `{ ok: true, enabled } | { ok: false, reason }`. Call `revalidatePath('/exercises')` (or rely on the page being `force-dynamic`) so the UI reflects the new state. No kernel reset is needed — the disabled set is read live by `safetyFilter` (U4).

**Patterns to follow.** `app/(app)/build/actions.ts` server-action marshaller pattern; the typed-result return shape used by `applyProposal` et al.

**Test scenarios.**
- Toggling a real enabled exercise off persists `enabled=0` and returns `{ ok: true, enabled: false }`.
- Toggling it back on persists the enabled state and returns `{ ok: true, enabled: true }`.
- Toggling a synthetic/history id is rejected with a clear reason (never written).
- Toggling an unknown id is rejected with a clear reason.

---

### U7. `/exercises` page toggle UI + enabled-state column

**Goal.** Each catalog row shows its on/off state and a control to flip it; the larger catalog renders.

**Requirements.** The coach-facing surface for the whole feature.

**Dependencies.** U6 (action), U5 (so the bigger list is what renders), U2 (to read current state).

**Files.**
- `app/(app)/exercises/page.tsx` — read disabled ids, render per-row state.
- `components/exercises/ExerciseToggle.tsx` (new) — client toggle calling `toggleExercise`.
- `test/components/exercise-toggle.test.tsx` — component behavior (existing `test/components` dir + testing-library are set up).

**Approach.** The page is a server component that already reads the catalog from the kernel graph and is `force-dynamic`. Read `readDisabledExerciseIds(sqlite)` server-side and pass each row an `enabled` prop. Add a column with a small client `ExerciseToggle` (a button/switch) that calls the `toggleExercise` server action and reflects the result (optimistic or await-then-update — keep it simple; on failure, revert and surface the reason). Preserve the existing table styling/tokens. Update the header count copy if it implies a fixed "50" (it currently renders `{exercises.length}`, so it is already dynamic — verify). Consider a subtle disabled-row treatment (dimmed) so off exercises read as off at a glance.

**Patterns to follow.** Existing `app/(app)/exercises/page.tsx` table markup and design tokens; the client-component + server-action interaction in `components/build/CoachPanel.tsx` (which calls `applyProposal`/`previewProposal`).

**Test scenarios.**
- A disabled exercise renders in its off/dimmed state with the toggle reflecting "off".
- Clicking the toggle invokes `toggleExercise` with the right `exerciseId` and target `enabled` value.
- On a failed action result, the UI does not show the flipped state and surfaces the reason (no silent success).
- The page renders the full expanded catalog (row count matches the enabled+disabled total), proving U5 + the read path compose.
- `Covers` the end-to-end intent: toggling an exercise off in the UI → a subsequent `list_safe_exercises` (exercised via U4's integration test) no longer returns it. (This page test asserts the UI half; the agent half is U4.)

---

### U8. Catalog-size copy + agent prompt sanity pass

**Goal.** Remove now-false "the catalog is small" assumptions that could degrade agent behavior with a bigger library.

**Requirements.** Keeps the agent's tool-use guidance accurate post-expansion.

**Dependencies.** U5.

**Files.**
- `src/lib/agent/coach-agent.ts` — the system prompt mentions "the catalog is small" (~line 45) as the rationale for calling `list_safe_exercises` first.
- `src/lib/agent/tools.ts` — `TOOL_DESCRIPTIONS.list_safe_exercises` says "the catalog is small".

**Approach.** Light touch. The *behavioral* guidance ("call `list_safe_exercises` first; don't guess names") is still correct and arguably **more** important with a larger catalog — keep it. Re-justify it on "you can't reliably guess ids" rather than "the catalog is small", so the prompt doesn't assert something now false. Do not restructure the tool flow. This is a wording correctness pass, not a behavior change.

**Test expectation: none — prompt/copy wording change with no new behavior.** (Existing agent-safety tests must still pass; run them to confirm no regression.)

---

## System-Wide Impact

| Surface | Impact |
|---|---|
| `safetyFilter` (`src/lib/safety/safety-filter.ts`) | New `disabled` exclusion rule + `disabledIds` arg. The one true insertion point. |
| `gateChildExercises` (`cascade.ts`) | Inherits the rule via `safety.included`; gains a `disabledIds` parameter forwarded to its internal `safetyFilter` (U4). |
| Generator (`generator.ts`) | Candidate pool inherits the rule; `generateSession` gains `disabledIds`; scarcity `catalogCount` must subtract disabled (KTD-4). |
| **Apply path (`apply-core.ts`)** | **The server-side re-gate authority** — `ApplyEnv` gains `disabledIds`, forwarded into all 5 `generateSession`/`gateChildExercises` calls. Gates apply / generate / retarget / preview. (U4) |
| **Create-from-scratch (`build-single-workout.ts`)** | `generateSession` call forwards `disabledIds` — this branch's headline flow. (U4) |
| **Programs (`build-plan.ts` / `programs/page.tsx`)** | `buildJordanPlan` re-runs live per request; threads `disabledIds`. (U4) |
| Agent tools (`tools.ts`) | `list_safe_exercises` / `propose_edit` / `query_movement_graph` all honor toggles via the gate; `AgentContext` gains the set. |
| Kernel (`kernel.ts`) | **Unchanged contract** — graph stays immutable/cached; disabled set is read live, per request, OUTSIDE the memo. |
| `/exercises` page | Gains state + toggle UI. |
| DB | One new table + migration; `readDisabledExerciseIds` tolerates the table being absent (migration-ordering safety net). |
| Seed | No code change; larger input file (with duplicate-id + canonical-label guards in tests). |

**Single-source-of-truth invariant to preserve:** the verdict from `safetyFilter.included/excluded`, `gateChildExercises`, and `query_movement_graph` must stay identical for any given exercise. The plan adds the `disabled` rule in `safetyFilter` only and lets the other two inherit it — do not add an independent disabled-check in the tools or the cascade, or they can drift.

---

## Sequencing & Dependencies

```
U1 (table) ─► U2 (store helpers) ─► U4 (wire live callers) ─► (agent honors toggles)
                          └─► U6 (toggle action) ─► U7 (toggle UI)
U3 (safetyFilter rule) ──────────────► U4
U5 (expand catalog) ─────────────────► U7 (UI renders it) , verified by U7/U8
U8 (prompt copy) depends on U5
```

- **U3 and U5 are independent** and can start immediately / in parallel.
- **U4 is the integration keystone** — it needs U2 (read) and U3 (rule).
- **U7 is the last UI step** — it needs U6 (action), U2 (read), and U5 (bigger list).

---

## Risks & Mitigations

- **R1 — A disabled exercise reads as silently "not safe" and confuses the coach.** Mitigation: KTD-2's first-class `disabled` rule with explicit reason copy; tested in U3/U4.
- **R2 — Toggle doesn't take effect without a restart.** Mitigation: KTD-1/KTD-3 read the set live per `safetyFilter` call, outside the kernel cache; the "no disabled rows ⇒ identical to today" regression test plus an integration test that disables then re-queries proves liveness (U4).
- **R3 — Generator scarcity math double-counts disabled exercises in the denominator.** Mitigation: KTD-4 calls out the second thread point explicitly; U4 tests the `thin`/`catalogCount` behavior.
- **R4 — New exercises have wrong taxonomy → wrong safety verdicts.** Mitigation: U5's execution note + the spot-check test that a new should-be-unsafe exercise is excluded and an owned-equipment one is included. Plus the canonical-label assertion (casing/whitespace drift silently forks concept nodes and mis-routes safety for every exercise using the drifted string) and the count-match test (duplicate ids are dropped *silently* by first-writer-wins, `seed.ts:147`).
- **R5 — Toggle state orphaned when an exercise id changes.** Mitigation: KTD-7 keeps ids stable across re-seeds (ids are file UUIDs read verbatim at `seed.ts:189`, never regenerated) and U5 forbids mutating an existing entry's id; an orphaned settings row (id no longer in the catalog) is harmless — `safetyFilter` only consults `disabledIds` for ids that are candidates, so a stale row is simply never read.
- **R6 — `exercise_settings` table missing at runtime → every agent action throws.** A direct `next dev`/`next start` (bypassing `predev`, which is what runs `migrate()`) on code that has the new migration but a DB that hasn't applied it would 500 on the first settings read. Mitigation: U2's `readDisabledExerciseIds` tolerates the missing table and returns an empty set (feature inert, all-enabled — KTD-5 default), and U1 names the explicit apply command (`npm run db:migrate`). Worst case degrades to "no toggles yet", never a crash.

---

## Verification (feature-level)

The feature is done when:
1. The seed builds the expanded catalog and `/exercises` renders all of it.
2. Toggling an exercise off in `/exercises` persists across a server restart (and the migration has been applied to the DB — see U1).
3. After disabling exercise X, with no re-seed or restart: a fresh chat turn's `list_safe_exercises` no longer returns X; `propose_edit` to X is blocked with a disabled reason; the **server-side apply re-gate** (generate/retarget/apply via `apply-core.ts`) never produces or persists X; a **create-from-scratch** workout never includes X; and the live-regenerated `/programs` session never includes X. (Every gated path, not just the chat proposal.)
4. Re-enabling X restores all of the above.
5. With zero exercises disabled, every existing test passes unchanged (the feature is inert when unused).
