---
title: "feat: Make APPLY persist — wire the proposal write-path"
type: feat
status: completed
depth: standard
created: 2026-06-05
origin: docs/coachos-gap-walkthrough.html (§03 Real vs Façade)
---

# feat: Make APPLY Persist — Wire the Proposal Write-Path

> **Origin:** The gap walkthrough (`docs/coachos-gap-walkthrough.html`, §03) identified the single biggest production gap: the **APPLY button on a proposal card updates local React state only**. `applyCascade()` exists and is tested with 30+ cases but is *never called from the live app*; the `plans` and `provenance` tables are schema-correct but *never written*; every page load rebuilds the plan fresh via `buildJordanPlan()`. The card even shows "PROVENANCE WRITTEN," which is misleading — reload and the edit is gone. This plan connects the wire.

---

## Problem Frame

A coach proposes a change through the agent (or directly), reviews it on the proposal card, and clicks **APPLY**. They reasonably expect the edit to be durable — visible across reloads, with provenance recorded. Today it is not: the click flips a React state flag and nothing reaches the database. The headline CTA of the entire product is a façade.

The reassuring part: the *hard* logic is already built and tested. `applyCascade()` performs an atomic, staleness-guarded apply and returns the new plan; `rollbackCascade()` replays inverse ops; `proposeCascade()` produces the reviewable child-diff set with the per-child safety gate. The `plans`/`provenance` tables exist with the right columns. **What's missing is a server write-path and a read-path** — a Server Action that persists, and a build page that reads the saved plan instead of always rebuilding.

This plan makes a single, coherent capability real: **propose → APPLY → execute → persist → reconcile → survives reload**, with provenance written and staleness handled.

---

## Scope & Key Decisions

**In scope:**
- A persistence layer that reads/writes the periodized artifact to the `plans` table and appends to `provenance`.
- Server Actions for `applyProposal` (and `rejectProposal`, `refreshArtifact`) that call the existing cascade functions and persist atomically.
- The build page reads a saved plan when one exists; falls back to `buildJordanPlan()` (the generator) to create + persist the *initial* plan once.
- Wiring the proposal card's APPLY/REJECT through the Server Action with real loading/error/staleness states; "PROVENANCE WRITTEN" only shows on a confirmed write.
- The two `propose_edit` ops — `swap` and `generate` — both execute and persist.

### Deferred to Follow-Up Work
- Multi-member persistence (one plan per member). This plan persists the single seeded member's plan; the schema already carries `memberId`, so this is a thin extension, not a redesign.
- Full optimistic-UI with per-proposal inverse-patch revert in the client (the cascade harness supports rollback server-side; the client can start with a simpler "pending → confirmed/failed" flow).
- An undo/history UI over the `provenance` audit log.

### Key Technical Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Write mechanism | **Server Actions** (not API routes) | The proposal data lives in the client (Zustand + the proposal card); a Server Action is the idiomatic Next 16 write path, co-located with the build route, and avoids a bespoke API layer (matches the plan's original C5/R18 intent). |
| What `applyProposal` calls | The **existing** `applyCascade()` / `handleProposeEdit` execution, never re-implemented | The cascade logic (atomic apply, staleness via `contentHash`, per-child gate) is built and tested. The Server Action is a thin marshaller: load plan → apply → persist. |
| Initial plan creation | Generate once via `buildJordanPlan()`, then **persist it**; subsequent loads read the row | Keeps the "one command to run" seed flow intact (no plan row needed at seed time) while making edits durable. The first build-page load materializes the plan into the `plans` table. |
| Staleness | Reuse `contentHash` (already in `cascade.ts` + the `plans.contentHash` column) | `applyCascade` already rejects on hash mismatch with `reason:'stale'`; the Server Action surfaces that to the client as a refresh signal (the plan's U8 bound 5). |
| Provenance | Append one `provenance` row per applied/rejected/rolled-back activity | The table + `activity` enum (`generate \| apply \| reject \| cascade \| rollback`) already exist; this fills them. |
| "generate" op execution | The `generate` proposal runs `generateSession()` (U7) at apply time, gated by `gateChildExercises` | A `generate` proposal carries `{prompt, timeWindowMinutes}`; the day's new exercises are produced at apply time so the safe set is fresh, then persisted. |

---

## Success Criteria

1. **Durable across reload.** Apply an edit, reload `/build`, and the edit is still there (read from the `plans` table, not regenerated).
2. **Provenance is real.** Each apply writes a `provenance` row; "PROVENANCE WRITTEN" only renders after a confirmed DB write.
3. **Both ops work.** A `swap` and a `generate` proposal both execute, persist, and re-render.
4. **Staleness is handled.** If the plan changed since the proposal was read, APPLY is rejected with a refresh signal — never a silent clobber.
5. **Reject is clean.** REJECT discards the proposal with no DB mutation; the artifact is unchanged.
6. **Atomic.** A multi-child cascade apply is all-or-nothing; a mid-apply failure leaves the plan untouched.
7. **Tests pin it.** New tests cover the persistence layer (round-trip), the Server Action (apply persists + writes provenance; stale rejects), and the client wiring (APPLY calls the action, shows confirmed state only on success).

---

## High-Level Technical Design

> *This illustrates the intended data flow and is directional guidance for review, not implementation specification.*

```mermaid
sequenceDiagram
  participant C as CoachPanel (client)
  participant A as Server Action (applyProposal)
  participant P as plan-store (persistence)
  participant K as cascade.ts (applyCascade)
  participant DB as SQLite (plans + provenance)

  C->>A: applyProposal(proposalId, targetIds, baseHash)
  A->>P: loadPlan(planId)        // current document + contentHash
  A->>K: applyCascade({plan, proposal, acceptTargetIds})
  K-->>A: {status:'applied', plan, newHash} | {status:'rejected', reason:'stale'}
  alt applied
    A->>P: savePlan(plan) + appendProvenance('apply', payload)   // one transaction
    A-->>C: {ok:true, plan}      // reconcile store
  else stale
    A-->>C: {ok:false, reason:'stale'}   // client refreshes
  end
```

**The load-bearing rule:** the Server Action is the *only* place edits persist. The client never writes; it sends a request and reconciles from the returned plan (Risk R18). The cascade safety gate has already run inside `proposeCascade` (proposals are pre-gated), and `applyCascade` re-checks staleness — so the write-path adds persistence, not new safety logic.

---

## Implementation Units

### U1. Plan persistence layer (read/write the artifact + provenance)

**Goal:** A small, typed persistence module that reads the current plan from the `plans` table and writes a new version atomically alongside a `provenance` row. The single source of truth for plan durability.
**Requirements:** Success #1, #2, #6.
**Dependencies:** none (the `plans`/`provenance` schema already exists in `src/lib/db/schema.ts`).
**Files:**
- `src/lib/db/plan-store.ts` (new)
- `test/db/plan-store.test.ts` (new)
**Approach:**
- `loadPlan(planId): { document: Plan; contentHash: string; version: number } | null` — reads the row, parses the JSON document. Returns null if absent.
- `savePlan({ plan, activity, payload, parentId? })` — in **one transaction**: upsert the `plans` row (new `document`, recomputed `contentHash` via the existing `contentHash()` from `cascade.ts`, `version + 1`, `updatedAt`), AND insert a `provenance` row (`activity`, `payload` JSON, `planId`, optional `parentId`, `createdAt`). Better-sqlite3 transactions are synchronous — wrap with `sqlite.transaction(...)`.
- `ensurePlan(planId, build: () => Plan)` — if no row exists, generate via `build()` (the U7/build-plan generator), persist it with `activity:'generate'`, and return it. This is how the build page materializes the initial plan once.
- All functions take the shared `getDb()`/`getSqlite()` from `src/lib/db/client.ts`. Pure server module (no Next/React imports) so it is unit-testable.
**Patterns to follow:** mirror `src/lib/db/seed.ts`'s transaction usage and the `cascade.ts` `contentHash()` helper (reuse it — do not re-implement hashing).
**Execution note:** test-first — the round-trip + provenance-append contract is the foundation the Server Action depends on.
**Test scenarios:**
- *Round-trip:* `savePlan` then `loadPlan` returns the same document; `contentHash` matches `contentHash(document)`; `version` incremented.
- *Provenance append:* a `savePlan` with `activity:'apply'` inserts exactly one `provenance` row with that activity + payload + planId.
- *ensurePlan creates once:* first call with no row generates + persists (one `generate` provenance row); second call reads the existing row and does NOT regenerate or write again.
- *Atomicity:* a `savePlan` whose provenance insert is forced to throw rolls back the plan upsert too (the row is unchanged) — exercised on a `:memory:` db.
- *Absent plan:* `loadPlan('nope')` returns null.
**Verification:** plan-store tests green; a manual round-trip on a `:memory:` db shows the document + a provenance row persisted.

---

### U2. Server Actions: applyProposal / rejectProposal / refreshArtifact

**Goal:** The server write-path. Thin Server Actions that marshal a proposal into the existing cascade functions, persist via U1, and return the reconciled plan (or a staleness signal). This is the wire that was missing.
**Requirements:** Success #1, #2, #3, #4, #5, #6.
**Dependencies:** U1.
**Files:**
- `app/(app)/build/actions.ts` (new — `"use server"`)
- `test/actions/apply-proposal.test.ts` (new)
**Approach:**
- `applyProposal({ planId, op, target, exerciseId?, prompt?, timeWindowMinutes?, baseHash })`:
  1. `loadPlan(planId)` → current document + hash. If `baseHash !== current.contentHash` → return `{ ok:false, reason:'stale' }` (don't clobber).
  2. Build the edit: for `swap`, construct the day-level child diff (replace the targeted exercise instance); for `generate`, call `generateSession()` (U7) for the target day under the current constraints, producing the new exercises.
  3. Run it through the existing safety gate (`gateChildExercises` / `proposeCascade` → `applyCascade`) so an unsafe or out-of-catalog edit is blocked server-side even if the client is compromised (defense in depth — the harness, not the client, is the authority).
  4. On `applied`: `savePlan({ plan, activity:'apply', payload:{ op, target, … } })`; return `{ ok:true, plan }`.
  5. On gate/`rejected`: return `{ ok:false, reason }`.
- `rejectProposal({ planId, payload })`: append a `provenance` row `activity:'reject'` (no plan mutation); return `{ ok:true }`.
- `refreshArtifact({ planId })`: `loadPlan` → return the current `{ plan }` for the client to reconcile after a staleness rejection (U8 bound 5).
- Pin `runtime` concerns: Server Actions run on the Node server (better-sqlite3 is native); the build route is already `runtime='nodejs'`.
**Patterns to follow:** the agent tool handler `handleProposeEdit` (`src/lib/agent/tools.ts`) already gates a proposal — reuse that gating shape; `cascade.ts` `applyCascade`/`proposeCascade` are the execution primitives (do not re-implement).
**Execution note:** test-first on the stale-reject and the unsafe-block paths — these are the integrity guarantees.
**Test scenarios:**
- *Apply persists (swap):* a valid swap returns `{ok:true, plan}` with the swapped exercise; `loadPlan` afterward shows the change; a `provenance` apply row exists.
- *Apply persists (generate):* a `generate` proposal produces a new safe session for the day, persisted; the new exercises are all in the safe set.
- *Stale reject:* calling `applyProposal` with a `baseHash` that no longer matches returns `{ok:false, reason:'stale'}` and does NOT mutate the plan.
- *Unsafe blocked server-side:* a swap to a contraindicated/out-of-catalog `exerciseId` is rejected by the gate and never persisted (even though the client "approved" it).
- *Reject writes provenance, not the plan:* `rejectProposal` appends a reject row; the plan document is byte-identical.
- *Atomic multi-child:* a cascade apply that touches 3 days persists all or none.
- *refreshArtifact:* returns the current persisted plan.
**Verification:** action tests green; the stubbed-flow proves apply persists + provenance written + stale rejects + unsafe blocked.

---

### U3. Build page reads the saved plan (durability across reload)

**Goal:** Make the persisted plan the source of truth for the build page — read it when it exists, materialize + persist it once when it doesn't — so edits survive reload.
**Requirements:** Success #1.
**Dependencies:** U1.
**Files:**
- `app/(app)/build/page.tsx` (modify)
**Approach:**
- Replace the unconditional `const plan = buildJordanPlan(...)` with `const plan = ensurePlan(PLAN_ID, () => buildJordanPlan({ graph, constraints, resolver }))` (U1). First load materializes + persists; later loads read the row.
- Recompute the per-zoom `constraintCounts` and `memberView`/`charts` from the *loaded* plan (they already derive from the plan object — just feed the loaded one).
- Keep the async RSC + plain-JSON boundary intact (the loaded document is already plain JSON; no `Map`/`Date`/class crosses to the client — Risk R9).
- A stable `PLAN_ID` constant for the single seeded member (e.g. `plan-jordan-q3`, the id `buildJordanPlan` already assigns) so reads/writes target the same row.
**Patterns to follow:** the existing build page RSC read shape; `build-plan.ts` already names the plan id.
**Test scenarios:** `Test expectation: covered via U1 (ensurePlan) + an integration check.` Add one integration-style test (or a documented manual check) that loading the page twice reads the same persisted plan id and does not regenerate (assert `ensurePlan` reads on the second call). A behavioral page test is optional given U1/U2 coverage; if added, it asserts the page renders the persisted document.
**Verification:** apply an edit (via U4), reload `/build`, the edit persists; the DB shows one plan row, not a regenerated one.

---

### U4. Wire APPLY/REJECT through the Server Action (real states, honest "written")

**Goal:** Connect the proposal card's APPLY/REJECT to the U2 Server Actions, with genuine loading/error/staleness states, and only show "PROVENANCE WRITTEN" after a confirmed DB write. Reconcile the store from the returned plan.
**Requirements:** Success #1, #2, #4, #5.
**Dependencies:** U2, U3.
**Files:**
- `components/build/CoachPanel.tsx` (modify — the `onApply`/`onReject` handlers)
- `components/build/ProposalCard.tsx` (modify — pending/applied/failed/stale visual states)
- `store/artifact-store.ts` (modify — a `reconcile(plan)` action that replaces the artifact from a server response)
- `test/components/apply-persist.test.tsx` (new)
**Approach:**
- `onApply` calls `applyProposal(...)` (Server Action) inside a transition. While pending → the card shows an "applying…" state. On `{ok:true, plan}` → mark applied, show "PROVENANCE WRITTEN", and `reconcile(plan)` into the Zustand store so the center artifact + constraint counts refresh. On `{ok:false, reason:'stale'}` → show "The plan changed — refreshing…", call `refreshArtifact`, reconcile, and clear the card without auto-retry (U8 bound 5). On other failure → a dismissible error with retry.
- `onReject` calls `rejectProposal(...)`; on success mark rejected (no store mutation).
- **Remove the unconditional "PROVENANCE WRITTEN"** — it now renders only in the confirmed-applied state returned by the server, fixing the misleading-façade behavior.
- `reconcile(plan)` in the store replaces `plan` (the server response is authoritative); the center diff rows + breadcrumb + constraint counts derive from it (Risk R18 — store never drifts from DB).
**Patterns to follow:** the existing `useChat`/streaming patterns in `CoachPanel.tsx`; the existing `ProposalCard` state machine (`pending | applied | rejected`) — extend it with `applying | stale | failed`.
**Test scenarios:**
- *APPLY persists + confirmed:* clicking APPLY calls the (mocked) Server Action; on `{ok:true}` the card shows applied + "PROVENANCE WRITTEN", and the store reconciles to the returned plan.
- *No premature "written":* before the action resolves (pending), "PROVENANCE WRITTEN" is NOT shown.
- *Stale → refresh:* an action returning `{ok:false, reason:'stale'}` shows the refresh message, calls `refreshArtifact`, and clears the card without retrying.
- *Failure → retry:* a thrown/`{ok:false}` action shows a dismissible error; the artifact is unchanged.
- *REJECT:* clicking REJECT calls `rejectProposal`, marks rejected, does not mutate the store's plan.
**Verification:** apply-persist tests green; in the live app, APPLY shows "applying…" then "PROVENANCE WRITTEN" only after the write, the change reconciles into the center panel, and survives reload.

---

## Dependencies / Sequencing

```mermaid
flowchart LR
  U1[U1 plan-store] --> U2[U2 Server Actions]
  U1 --> U3[U3 build page reads]
  U2 --> U4[U4 wire APPLY/REJECT]
  U3 --> U4
```

U1 first (the persistence primitive), then U2 (server write-path) and U3 (read-path) in parallel, then U4 (client wiring) once both exist.

---

## Risk Analysis & Mitigation

| # | Risk | Severity | Mitigation | Unit |
|---|---|---|---|---|
| R1 | **Client-trusted edit bypasses safety** | High | The Server Action re-runs the safety gate (`gateChildExercises`) before persisting — the harness, not the client, is the authority. An unsafe edit is blocked even if the client "approved" it. | U2 |
| R2 | **Lost-update / concurrent edit clobber** | High | `contentHash` staleness check in `applyCascade` + `baseHash` on the action → stale apply rejected, never silently overwrites a concurrent change. | U1, U2 |
| R3 | **Partial write (plan saved, provenance not, or vice-versa)** | Med | Single better-sqlite3 transaction wraps both writes (U1 `savePlan`) — all or none. | U1 |
| R4 | **Store drifts from DB** | Med | The client never writes; it reconciles from the server-returned plan (`reconcile`). | U4 |
| R5 | **RSC serialization break** | Low | The persisted document is already plain JSON (it was a plain `Plan` going in); the read-path passes plain JSON to the client. | U3 |
| R6 | **"generate" op produces an unsafe session at apply time** | Med | `generateSession()` draws only from the safe set, and the per-child gate re-validates at apply — same guarantee as the live propose path. | U2 |

---

## System-Wide Impact

- **The `plans` and `provenance` tables go from unused to load-bearing.** No schema change is needed — the columns already exist. This is purely filling them.
- **The build page's data source changes** from "regenerate every load" to "read persisted, generate-once." The generator (`buildJordanPlan`) remains the bootstrap, not the per-load source.
- **No safety logic changes.** The cascade gate, generator, and resolver are untouched; this plan adds a persistence + marshalling layer around them. The safety invariant is preserved (and reinforced — the server re-gates).
- **Affected parties:** the coach (edits now stick), the reviewer (provenance becomes a real audit trail), future multi-member work (the `memberId` column is now exercised end-to-end for one member).

---

## Open Questions (deferred to implementation)

- **Reject provenance granularity** — whether to record rejected *proposals* in `provenance` at all, or only applied changes. Lean: record them (cheap, useful audit), but it's a one-line call either way.
- **`generate`-op diff representation** — whether the persisted apply stores the full new day or a diff against the old. Lean: store the resulting plan document (simplest, the table holds the whole tree); the `provenance.payload` carries the op detail for audit.
- **Initial-plan idempotency under concurrent first-loads** — two simultaneous first loads could both try to `ensurePlan`. Lean: an `INSERT OR IGNORE` on the plan id makes it safe; confirm the better-sqlite3 upsert shape at implementation.

---

## Origin Traceability

- **Gap walkthrough §03 (Real vs Façade):** the APPLY-façade finding → U2, U3, U4; the "never written" plans/provenance tables → U1; "show PROVENANCE WRITTEN only on confirmed write" → U4.
- **Original build plan (U6/U8):** `cascade.ts` `applyCascade`/`proposeCascade`/`contentHash`/`rollbackCascade` and the `plans`/`provenance` schema are the existing primitives this plan wires; the U8 "client reconciliation on staleness rejection" bound → U4's stale-refresh flow.
