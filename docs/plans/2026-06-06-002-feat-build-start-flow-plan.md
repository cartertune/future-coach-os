---
title: "feat: Build-start entry flow (create-from-scratch + open-existing; single-workout first)"
type: feat
status: active
depth: standard
created: 2026-06-06
plan_id: 2026-06-06-002
slug: build-start-flow
related:
  - docs/plans/2026-06-05-001-feat-coachos-kg-plan-builder-plan.md
  - docs/plans/2026-06-05-002-feat-apply-persistence-plan.md
---

# Build-start entry flow — create from scratch or open existing

## Summary

Today `/build` auto-loads a single hardcoded plan (Jordan's `plan-jordan-q3`) and drops the user straight into the editor. This plan replaces that with a **start screen**: choose **create from scratch** (single workout / week / block) or **open an existing one**, then enter the editor on the chosen artifact.

The **single-workout create path is the priority** — a **focus + duration form** (a constrained focus selector: upper/lower/push/pull/core, not free-form text) that generates a safe, structured workout through the existing safety-gated generator and persists it as a new editable artifact. This delivers the take-home PRD's **"Workout Generator"** surface (the PRD frames it as "a prompt + time form that calls an agentic runtime and renders a structured workout" — we realize the "prompt" as a constrained focus selector, which is easier to resolve and safety-gate than free text; a free-text prompt is a deferred follow-up). The current app shortcuts this surface by serving a pre-built plan.

Week and block create-from-scratch, plus the existing-plan picker, are included but scoped as lighter follow-on units that build on the same multi-plan persistence + creation seam.

---

## Problem Frame

- **What's wrong:** The PRD asks for a Workout Generator (generate a workout from a prompt + time). The app instead materializes Jordan's whole periodized plan once and serves it forever. There is no way to create a fresh artifact or pick between artifacts — the plan id `plan-jordan-q3` is hardcoded in three places (`app/(app)/build/page.tsx`, `src/lib/artifact/build-plan.ts`, `components/build/CoachPanel.tsx`).
- **What "done" looks like (single-workout slice):** From `/build` with nothing selected, the user sees a start screen, clicks "Single workout", fills a focus + duration form, and lands in the editor on a freshly generated, knee-safe workout that is persisted, reloadable, editable by direct manipulation, and editable by the coach agent — all through the existing gated apply path.
- **Agent-native parity (load-bearing):** Creating a workout is a new *entry point* into the existing generation + safety gate, not a parallel un-gated write. The same `generateSession` + safety filter that the agent and the apply path use produces the new Day, and the new plan persists via `savePlan` (versioned row + provenance), so the agent can subsequently edit it with zero new wiring.

---

## Scope Boundaries

### In scope
- A start-screen UI at `/build` (create-from-scratch vs. open-existing; granularity picker; the single-workout parameters form).
- The **single-workout create path**, end to end: form → generate (safety-gated) → persist a new minimal Plan → enter the editor on it.
- **Multi-plan persistence:** a `listPlans` read, a new-plan id scheme, a create-plan Server Action, and de-hardcoding `plan-jordan-q3` so the active plan id flows from the route/URL rather than a constant.
- The **open-existing picker** (lists persisted plans incl. Jordan's seeded one; selecting one enters the editor).
- Week and block create-from-scratch as lighter units reusing the single-workout creation seam.

### Out of scope (non-goals)
- Real authentication / multi-user / per-user data isolation. Mock auth stays; all plans belong to the single synthetic member (Jordan Rivera).
- Any new heavy dependency or DnD library. Native HTML5 + the existing v3c theme only.
- Real member data. Synthetic only.
- A new lightweight "Workout" artifact type — **explicitly rejected** (see Key Technical Decisions); we reuse Plan→Block→Week→Day.

### Deferred to Follow-Up Work
- Deleting / renaming / duplicating plans from the picker (the picker is read + select + create only in this plan).
- A real "templates" library for from-scratch starts beyond the parameterized generate.
- Multi-tenant graph-kernel keying (the kernel is process-global + single-member today; fine while there is one member).

---

## Key Technical Decisions

1. **A standalone workout is a minimal Plan, not a new artifact type.** A "single workout" is wrapped as `Plan → one Block → one Week → one Day` (with the other six days as empty rest days, mirroring `makeWeek`). Rationale: every existing surface — `ArtifactCenter` render, `apply-core` ops (swap/generate/remove/retarget), `CoachPanel` agent proposals, `plan-store` persistence, the `migrate-ids` safety net — works **unchanged** on a Plan. A new "Workout" type would fork all of those and create a parity-maintenance burden for no user-visible benefit. The day is `isFlagged` + at DAY zoom by default so the editor opens directly on the generated session.

2. **The active plan id flows from the URL (`?plan=<id>`), not a constant.** `/build` with no `plan` param renders the start screen; `/build?plan=<id>` loads that plan. Creation redirects to `/build?plan=<newId>`. This keeps the page a server component (no client routing state for "which plan"), makes plans linkable, and is the smallest change to the existing `searchParams` read.

3. **New plan ids are content-stable and unique:** `workout-<yyyymmdd-hhmmss>-<shortslug>` for single workouts (slug from the focus), `week-…` / `block-…` for the larger granularities. Generated server-side at create time. Node ids inside follow the existing globally-unique block-scoped scheme (`${blockId}-wk${i}-${day}`, `${dayId}-${exId}`) so `findNode` and the agent's targeting work identically.

4. **Creation is a Server Action that funnels through `generateSession` + `savePlan`.** A `createPlan` action (in `app/(app)/build/actions.ts`, beside the existing apply/preview actions) builds the minimal Plan via a new `buildSingleWorkout` (sibling to `buildJordanPlan`), runs the session through the **same safety-gated `generateSession`**, and persists with `savePlan({activity:"generate"})`. No un-gated path. If generation yields no safe main work (the empty/main-less case), the action returns a typed refusal and the form surfaces it — the workout is never created empty.

5. **`buildJordanPlan` keeps its hardcoded `id: "plan-jordan-q3"`; the page stops hardcoding it.** Jordan's seeded plan remains the bootstrap for that specific id (so the existing seeded row + `build-page-read` test are unaffected), but the page no longer *names* it — it loads whatever `?plan=` selects, and `listPlans` surfaces Jordan's plan as one option. On a fresh DB with no `?plan=`, the start screen offers "open existing → Jordan's plan" (materialized on demand) and "create from scratch".

6. **Lift the `DAY_FOCUS` map out of `apply-core.ts` into a shared `src/lib/artifact/` module.** `DAY_FOCUS` (the focus → label/sessionType/targets map, currently a private const in `app/(app)/build/apply-core.ts`) is needed by both the retarget op (in `apply-core.ts`) and `buildSingleWorkout` (in `src/lib/artifact/`). Having `src/lib/artifact/build-single-workout.ts` import *up* from `app/(app)/build/apply-core.ts` would create a `src → app` dependency edge that doesn't exist today (today arrows point `app → src` only). Move `DAY_FOCUS` + `resolveDayFocus` into e.g. `src/lib/artifact/day-focus.ts`; both `apply-core.ts` and `build-single-workout.ts` import it. This is a small, mechanical refactor done as the first step of U2.

---

## High-Level Technical Design

```
/build  (server component)
  ├─ no ?plan  ──────────────►  <PlanStartScreen>
  │                               ├─ "Create from scratch" → granularity: [Single workout] [Week] [Block]
  │                               │     └─ Single workout → <WorkoutForm focus+duration>
  │                               │            └─ submit → createPlan() ─┐
  │                               └─ "Open existing"  → listPlans() list ─┤
  │                                                                       │
  │                                              redirect /build?plan=<id>┘
  └─ ?plan=<id> ─────────────►  ensurePlan(id, builderFor(id)) → <BuildShell plan=…>
                                   (existing editor: render + direct-edit + agent, all unchanged)

createPlan(focus, durationMin)  [Server Action]
  └─ buildSingleWorkout(graph, constraints, resolver, focus, durationMin, newId)
        └─ generateSession(...)            ← SAME safety-gated generator the agent/apply use
        └─ minimal Plan{ Block{ Week{ Day(generated) , …rest days } } }
  └─ savePlan({ plan, activity:"generate" })   ← versioned row + provenance, atomic
  └─ returns { ok:true, planId } | { ok:false, reason }   ← empty/main-less ⇒ refusal
```

*This illustrates the intended approach and is directional guidance for review, not implementation specification. The implementing agent should treat it as context, not code to reproduce.*

---

## Implementation Units

Sequencing: **U1 → U2 → U3 → U4** deliver the complete, testable single-workout slice (the priority). **U5** (existing-picker hardening, depends on U1 + U3) and **U6** (week/block from scratch, depends on U2 + U3) are follow-on — both build on the U3 start screen, so they land after the priority slice.

### U1. Multi-plan persistence: `listPlans` + de-hardcode the active plan id

**Goal:** Make persistence multi-plan-aware: add a read that lists all plans for the member, and stop hardcoding `plan-jordan-q3` at the page + panel so the active id flows from the route.

**Requirements:** Foundational for both create and open-existing (Decisions 2, 5).

**Dependencies:** none.

**Files:**
- `src/lib/db/plan-store.ts` (add `listPlans`)
- `app/(app)/build/page.tsx` (read `?plan=`; load the selected id; render the start screen when absent — placeholder until U3; **pass the active `planId` to `<BuildShell>`**)
- `components/build/BuildShell.tsx` (**add a `planId` prop** to its props interface; thread it to `CoachPanel`)
- `components/build/CoachPanel.tsx` (accept `planId` as a prop; replace the `const PLAN_ID = "plan-jordan-q3"`)
- `test/db/plan-store.test.ts` (add `listPlans` cases)

**Approach:**
- `listPlans(sqlite, memberId)` → `{ id, title, updatedAt }[]` ordered by `updated_at` desc, filtered by `member_id`. Pure read, no mutation.
- `page.tsx`: add `plan?: string` to the awaited `searchParams`. If present, `ensurePlan(sqlite, plan, builder)` where `builder` is `buildJordanPlan` only for the `plan-jordan-q3` id (else a no-op builder that should never fire, since non-seeded ids are always created via U2 before redirect). If absent, render the start-screen branch (placeholder until U3).
- **Thread the active id as a prop through the full chain:** `page.tsx` passes `planId={plan}` to `<BuildShell>`; `BuildShell` (which has NO `planId` prop today — this is new wiring, not just re-sourcing) passes it to `<CoachPanel planId={…}>`. `CoachPanel`'s module-level `const PLAN_ID = "plan-jordan-q3"` becomes a required prop. The four action calls already pass a `planId` field to the Server Actions — but its *value* is the hardcoded const today; this change makes the value flow from the route. (So: the action-layer contract is unchanged; the component-layer prop is new.)

**Patterns to follow:** `loadPlan`/`ensurePlan` in `src/lib/db/plan-store.ts`; the `searchParams` await + zoom validation already in `page.tsx`.

**Test scenarios:**
- `listPlans` returns every persisted plan for the member, newest first; empty array when none.
- `listPlans` filters by `member_id` (a plan for a different member id is not returned).
- After `savePlan` of two plans, `listPlans` returns both with correct `title`/`updatedAt`.
- `CoachPanel` apply call uses the injected `planId` (prop), not a constant — a render with `planId="x"` calls `applyProposal` with `planId:"x"` (component test, mock the action).

**Verification:** `listPlans` returns the seeded Jordan plan after a normal load; the editor still applies edits to the correct plan with the prop-driven id.

---

### U2. `buildSingleWorkout` + `createPlan` Server Action (the generator path)

**Goal:** Generate a safe single-workout artifact from a focus + duration and persist it as a new minimal Plan, through the existing safety gate.

**Requirements:** The PRD Workout Generator; agent-native parity (Decision 4).

**Dependencies:** U1.

**Files:**
- `src/lib/artifact/day-focus.ts` (new — lift `DAY_FOCUS` + `resolveDayFocus` here per Decision 6; re-export or update imports in `app/(app)/build/apply-core.ts`)
- `src/lib/artifact/build-single-workout.ts` (new — `buildSingleWorkout`)
- `app/(app)/build/actions.ts` (add `createPlan`)
- `app/(app)/build/apply-core.ts` (add the pure `createPlan` core logic beside the existing apply/preview cores; `actions.ts` stays the thin `"use server"` shell — same test-isolation reason the apply-core split already serves. **Do not introduce a separate `create-core.ts`**: a new file earns its keep only if the logic grows large enough to warrant it, which is an implementation-time call, not a plan-time named artifact.)
- `test/artifact/build-single-workout.test.ts` (new)
- `test/actions/create-plan.test.ts` (new)

**Approach:**
- **First, lift `DAY_FOCUS`** (Decision 6) so both `apply-core.ts` and `buildSingleWorkout` import it from `src/lib/artifact/day-focus.ts` — avoids a `src → app` dependency edge.
- `buildSingleWorkout({graph, constraints, resolver, focus, durationMin, planId})` returns a `Plan`: one Block (`${planId}-block`, name e.g. "SINGLE WORKOUT"), one Week (`${planId}-wk-1`, `isCurrent`), seven Days where **one training Day** carries the generated session and the rest are empty rest days (reuse `makeDay`'s rest shape or inline minimal rest days). The training Day uses the lifted `DAY_FOCUS` focus → `targetMuscleGroups` + label mapping so focus semantics match the retarget op exactly.
- Node ids follow the globally-unique scheme so `findNode`/agent targeting work unchanged.
- `createPlan({focus, durationMin})` core: generate the id, call `buildSingleWorkout`, then — critically — re-run the **same empty/main-less guard** `applyProposalCore` uses: if the generated session has no safe main work, return `{ok:false, reason:"blocked_unresolved", message}` and persist nothing. Otherwise `savePlan({plan, activity:"generate", payload:{source:"createPlan", focus, durationMin}})` and return `{ok:true, planId}`.
- The generation MUST go through `generateSession` (not a bespoke path), so injury/equipment safety + scarcity handling are identical to the agent/apply flow.

**Execution note:** Start with a failing test for the createPlan contract (focus → safe persisted workout; unsafe focus → refusal, nothing persisted).

**Patterns to follow:** `buildJordanPlan` / `makeDay` / `makeWeek` in `src/lib/artifact/build-plan.ts`; the empty/main-less guard + `savePlan` call in `applyProposalCore` (`app/(app)/build/apply-core.ts`); the thin-action pattern in `actions.ts`.

**Test scenarios:**
- `buildSingleWorkout` with focus "upper" produces a Plan whose single training Day is labeled UPPER, `sessionType: strength_upper`, with a non-empty generated session; ids are globally unique (no duplicate day/exercise ids).
- `buildSingleWorkout` with focus "lower" → lower label + lower targets **AND a non-empty, safe generated session** (not refused). This is the headline focus for the knee-injured member and is the one most likely to hit a thin safe set — assert it generates safe main work rather than returning `blocked_unresolved`. (The shipped retarget tests only cover "upper"/"push"; "lower" through `generateSession` is currently unexercised.)
- Every exercise in the generated workout is in the safety-filter's safe set (re-gate parity).
- `createPlan` persists exactly one new `plans` row + one `provenance` row with `activity:"generate"`; `listPlans` then includes the new id.
- `createPlan` with a focus that yields no safe main work returns `ok:false` (`blocked_unresolved`) and persists **nothing** (row count unchanged).
- `createPlan` returns a new unique id each call (two creates → two rows).
- The created plan loads via `loadPlan` and `findNode` resolves its day id (so the editor + agent can target it).

**Verification:** Calling `createPlan({focus:"upper", durationMin:40})` yields a persisted, reloadable workout whose day renders in the editor and is editable by the apply path + agent with no extra wiring.

---

### U3. The start screen UI (create-from-scratch vs. open-existing; single-workout form)

**Goal:** Render the entry chooser and the single-workout parameters form; wire submit/select to navigation.

**Requirements:** The start-screen UX; single-workout priority.

**Dependencies:** U1 (the page branch + `listPlans`), U2 (`createPlan`).

**Files:**
- `components/build/PlanStartScreen.tsx` (new — the chooser + granularity + single-workout form)
- `app/(app)/build/page.tsx` (render `PlanStartScreen` in the no-`plan`-param branch, passing the `listPlans` result)
- `test/components/plan-start-screen.test.tsx` (new)

**Approach:**
- Two top-level choices: **Create from scratch** and **Open existing**. Create-from-scratch reveals a granularity picker: **Single workout** (primary, fully wired here), **Week**, **Block** (present but disabled/"coming soon" until U6 lands — do NOT wire them here; U6 enables them).
- The **single-workout form**: a focus selector (upper/lower/push/pull/core — matching `DAY_FOCUS`) and a duration input (e.g. 20–60 min). Submit calls the `createPlan` action; on `ok` navigate to `/build?plan=<id>`; on refusal show the message inline (e.g. "No safe exercises for that focus under the current constraints").
- **Open existing**: render the `listPlans` rows (title + updated time); selecting one navigates to `/build?plan=<id>`.
  - **Fresh-DB caveat (settle here, not in U5):** Jordan's seeded plan is NOT pre-persisted (the seed writes no `plans` row; it materializes lazily on first `/build?plan=plan-jordan-q3` load). So on a fresh DB `listPlans` is empty and "open existing" shows nothing until something materializes Jordan. Resolve this in U3 by always surfacing a **synthetic "Jordan's plan (seeded)" entry** that navigates to `/build?plan=plan-jordan-q3` (which materializes it on load) — independent of `listPlans`. The fuller picker hardening (relative timestamps, ordering with many plans) stays in U5; only the Jordan-reachability fix lands here so U3's "open existing" is demoable on a fresh DB.
- v3c theme; native form controls; no new deps. Navigation via `next/navigation` `useRouter().push` (client) or a server action redirect — pick the simpler given the page is a server component (a small client island for the form is fine).

**Patterns to follow:** the v3c styling + component structure in `components/build/` (e.g. `ZoomControl`, `ConstraintsButton`, `QuickPrompts`); `useRouter` navigation conventions used elsewhere in `app/`.

**Test scenarios:**
- Renders both "Create from scratch" and "Open existing" entry points.
- Choosing "Single workout" reveals the focus + duration form.
- Submitting the form calls `createPlan` with the chosen focus + duration (mock the action) and navigates to `/build?plan=<returned id>` on success.
- A refusal result (`ok:false`) renders the inline message and does NOT navigate.
- "Open existing" lists the plans from `listPlans` (passed as a prop), and selecting one navigates to its `?plan=` URL.
- On an empty `listPlans` (fresh DB), the synthetic "Jordan's plan (seeded)" entry is still shown and navigates to `/build?plan=plan-jordan-q3`.
- Week/Block granularity options render as disabled/"coming soon" (not wired) and do not call `createPlan`.

**Verification:** From `/build` with no param, a user can create a single workout and land in the editor on it, or open Jordan's plan — entirely via the screen — **even on a fresh DB** (via the synthetic Jordan entry).

---

### U4. End-to-end single-workout wiring + agent/editor parity check

**Goal:** Confirm the created workout is a first-class artifact: it renders at DAY zoom, direct-edits (swap/remove/retarget) work, and the coach agent can target its day — with the active plan id threaded everywhere.

**Requirements:** Agent-native parity (Decision 1, 4); the single-workout slice is "complete".

**Dependencies:** U1, U2, U3.

**Files:**
- `app/(app)/build/page.tsx` (ensure `constraintCounts`, `memberView`, `charts` compute correctly for a one-Block plan; default zoom to `day` for a single-workout plan)
- `components/build/BuildShell.tsx` (no structural change expected; verify the store seeds + the active day resolves to the generated day — relies on the scope.dayId nav fix already shipped)
- `test/components/build-single-workout-e2e.test.tsx` (new — render BuildShell with a minimal single-workout plan; assert the generated session renders and an apply targets the right day)
- `test/db/create-then-edit.test.ts` (new — create via `createPlan`, then `applyProposalCore` a retarget/remove on the created day, assert it persists)

**Approach:**
- Verify the per-zoom `constraintCounts` computation in `page.tsx` doesn't assume ≥4 blocks/weeks (a single-workout plan has one of each). Adjust the `curBlock/curWeek/curDay` fallbacks if needed (they already use `find(isCurrent) ?? [0]`, so likely fine — confirm with a test).
- Confirm the editor opens on the generated day: the single training day is `isFlagged` and the page's `initialZoom` should be `day` for a single-workout plan (or the user drills in). Lean on the already-shipped `scope.dayId` navigation + `selectedId` preference.
- Parity check: a `createPlan`-made workout, loaded by id, accepts an `applyProposalCore` retarget/remove on its day and persists (proves the agent/edit path needs zero new wiring).

**Test scenarios:**
- Rendering `BuildShell` with a minimal single-workout plan at `day` zoom shows the generated exercises (not an empty table).
- `constraintCounts` computes without error for a one-Block/one-Week plan (no out-of-bounds on `blocks[0]/weeks[0]/days[0]`).
- `createPlan` → `loadPlan` → `applyProposalCore({op:"remove", target:<day id>, …})` persists the smaller day (integration; real objects, no mocks).
- `createPlan` → `applyProposalCore({op:"retarget", focus:"lower", target:<day id>})` flips the created day's label/targets and persists.

**Verification:** The single-workout artifact behaves identically to a day in Jordan's plan — renders, direct-edits, retargets, and is agent-targetable — proving the minimal-wrapper decision holds.

---

### U5. Open-existing picker hardening (follow-on)

**Goal:** Make "open existing" robust as more plans accumulate — clear titles, relative timestamps, and a stable ordering. (The fresh-DB Jordan-reachability fix already landed in U3; this unit is pure presentation hardening for the many-plans case.)

**Requirements:** The open-existing half of the start screen.

**Dependencies:** U1, U3.

**Files:**
- `components/build/PlanStartScreen.tsx` (the existing-list section)
- `test/components/plan-start-screen.test.tsx` (extend)

**Approach:**
- Display title + relative updated time ("2h ago"); order newest-first; single-workout plans and Jordan's synthetic entry coexist cleanly in the list.
- Group or label so created workouts are distinguishable from the seeded plan; avoid an unbounded list growing off-screen (scroll or cap with a "show more").

**Test scenarios:**
- With several created workouts, the list shows all of them plus Jordan's, newest first, each with a title + relative time.
- The list stays usable (scrolls / caps) with many plans.

**Verification:** The picker is legible and usable with 1 and many plans; ordering and timestamps are correct. (0-plan / Jordan-reachability is covered by U3.)

---

### U6. Week & block create-from-scratch (follow-on)

**Goal:** Extend create-from-scratch to a full week or block, reusing the single-workout creation seam.

**Requirements:** The week/block granularities of "create from scratch".

**Dependencies:** U2, U3.

**Files:**
- `src/lib/artifact/build-single-workout.ts` (add `buildBlankWeek` / `buildBlankBlock`, or generalize)
- `app/(app)/build/actions.ts` + `apply-core.ts` (extend `createPlan` to accept a `granularity`)
- `components/build/PlanStartScreen.tsx` (enable the Week/Block options + their forms)
- `test/artifact/build-single-workout.test.ts` (extend) and `test/actions/create-plan.test.ts` (extend)

**Approach:**
- A "week" is one Block → one Week → seven Days, where the training days carry generated sessions per a per-day focus (or a single repeated focus to start). A "block" is one Block → N Weeks. Reuse `makeWeek`/`makeBlock` shapes and the same gated `generateSession`.
- The create action takes a `granularity: "workout" | "week" | "block"` and dispatches to the right builder; the empty/main-less guard applies per generated day.

**Test scenarios:**
- `createPlan({granularity:"week", focus, durationMin})` persists a one-Block/one-Week plan with multiple generated training days; all exercises safe.
- `createPlan({granularity:"block", weeks:N})` persists N weeks; ids globally unique across the block.
- The Week/Block options in the start screen navigate to the created plan.

**Verification:** A user can create a blank week or block from scratch and land in the editor on it, with every generated day safety-gated.

---

## System-Wide Impact

- **Entry/routing:** `/build` gains a `?plan=` param and a no-param start-screen branch. Existing deep links without `?plan=` now hit the start screen instead of auto-loading Jordan — acceptable (the picker reaches Jordan in one click), but note it in the runbook/demo script.
- **Persistence:** `plans` table now holds multiple rows. `listPlans` is a new read; no schema change (the table already supports multiple ids). The `migrate-ids` self-heal applies to any created plan with stale ids — but new plans use the correct scheme from birth, so it's a no-op for them.
- **Agent / apply path:** No change — they already take a `planId`. The only shift is the source of that id (route, not constant).
- **Tests:** `test/db/build-page-read.test.ts` keeps using `plan-jordan-q3` and is unaffected (Decision 5). New tests cover create + list + e2e.

---

## Risks & Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| A created workout's focus has no safe exercises (e.g. an all-knee-loading focus under Jordan's injury) | Empty/un-applyable workout | Re-run the **same empty/main-less guard** `applyProposalCore` uses in `createPlan`; refuse + surface the message; never persist an empty workout (U2). |
| `constraintCounts` / `currentDay` assume ≥4 blocks/weeks | Crash on a one-Block plan | The fallbacks already use `find(isCurrent) ?? [0]`; U4 adds a test that pins one-Block correctness. |
| De-hardcoding `plan-jordan-q3` breaks the seeded read or its test | Regression on the existing plan | `buildJordanPlan` keeps the literal id; only the *page* stops naming it; `build-page-read.test.ts` is untouched (Decision 5). |
| Start screen replaces the old "straight to editor" demo flow | Demo muscle-memory | Document the new flow; the picker reaches Jordan in one click; consider a `?plan=plan-jordan-q3` deep link for the old behavior. |
| Two creates in the same second collide on a timestamp id | Lost/overwritten plan | Id includes a short slug + (if needed) a disambiguating suffix; `savePlan` upsert is by id, so distinct ids never collide. Timestamps come from the server at create time (not from disallowed `Date.now()` in restricted contexts — this is a normal Server Action, so `new Date()` is fine). |

---

## Verification Strategy

The single-workout slice (U1–U4) is "done" when, against a real DB:
1. `/build` with no param shows the start screen (U3).
2. Creating a single workout (focus + duration) persists a new plan and navigates to `/build?plan=<id>` (U2, U3).
3. The editor opens on the generated, knee-safe session at DAY zoom (U4).
4. Direct edits (swap/remove/retarget) and a coach-agent edit both apply to the created workout and survive reload (U4) — proving agent-native parity with zero new wiring.
5. An unsafe focus is refused with a message and creates nothing (U2).
6. The existing-picker lists the new workout alongside Jordan's plan (U1, U5).

Full suite stays green; typecheck + build clean.

---

## Deferred to Implementation

- Exact navigation mechanism for the form submit (client `useRouter().push` vs. a server-action `redirect`) — pick the simpler once the page's server/client split is in hand.
- Whether Jordan's plan is listed as a synthetic entry (materialize-on-select) vs. eagerly materialized on first start-screen load (U5) — decide when wiring the picker.
- The exact focus → label/targets for week/block multi-day generation (U6) — single focus vs. per-day focus.
- Duration input bounds + default — settle against the generator's time-fit behavior during U2.
