---
title: "feat: Coach clients roster + per-client member side-panel"
type: feat
status: completed
created: 2026-06-08
depth: standard
---

# feat: Coach clients roster + per-client member side-panel

## Summary

Add a **Clients** tab: a roster of the coach's clients that, when a client is clicked, shows **the same member side-panel the Build tab already renders** (`MemberSpine` — anatomy/flags, labs, signals, history, KG subgraph) for that client.

Today the entire app assumes **one member, Jordan**. The roster needs more than one client to be meaningful, so the plan seeds 2–3 additional sample clients (each with their own injuries/labs/history) and — critically — **generalizes the member-view builder away from Jordan's hardcoded literals** so any client's panel renders faithfully. The Build/Programs/agent/safety flow keeps operating on the active (Jordan) member and is otherwise unchanged.

The center of gravity is **not** the tab/list (that's straightforward) — it's two hardcoded-to-Jordan seams: `buildMemberView` (hardcodes Jordan's injury node id + SNOMED knee ids) and the seed's member-building. The labs/signals/history already read from the member JSON blob, so those generalize cheaply; the **flags + KG subgraph** are the hardcoded parts.

---

## Problem Frame & Scope

**Problem.** A coach has many clients, but the app exposes exactly one (Jordan). There is no way to see a list of clients or open a different client's member profile. The member side-panel (`MemberSpine`) that the coach relies on for injuries/labs/signals only knows how to render Jordan.

**In scope.**
- A new **Clients** nav tab + roster list of the coach's clients.
- Clicking a client shows **the existing `MemberSpine` side-panel** (the same one on `/build`) rendered for that client.
- Seed 2–3 additional sample clients (distinct injuries/labs/history) so the roster and panels visibly differ.
- Generalize `buildMemberView` (and the panel's graph-derived bits) so any client renders correctly, not just Jordan.

**Out of scope (true non-goals).**
- Switching the whole app (Build / Programs / Coach agent / safety filter) to operate per-client. The active member for planning stays Jordan. (Confirmed by user — "Roster + panel viewer", not "Full per-client app".)
- Per-client knowledge graphs, plans, or safety gating.
- Creating / editing / deleting clients through the UI (the roster is read from seeded data).
- Real auth / coach accounts / per-coach data isolation (single shared-password app; all clients belong to the one coach).

### Deferred to Follow-Up Work
- Making a selected client the *active* member for Build/agent (the "Full per-client app" path) — a much larger re-architecture of the kernel's single-DB/single-member assumption.
- Client search/filter/sort on the roster once the list grows beyond a handful.
- A real `coach → clients` relationship (today every seeded member is implicitly this coach's client via `profile.coach_id`).

---

## Key Technical Decisions

**KTD-1 — Additional clients are `members`-table rows, and must NOT pollute the shared safety graph.**
This is the load-bearing constraint. `resolveMemberOwnership` (`src/lib/safety/constraints.ts`) resolves "the member" by scanning **all** `available_to_member` edges and taking the first; `buildMemberConstraints` collects injuries from **all** `sourced: "member-context"` injury nodes in the graph. If additional clients' injuries/equipment were seeded as graph nodes the same way Jordan's are, the safety constraints would **merge every client's injuries together** and corrupt Jordan's gating. Therefore: seed extra clients as **`members` rows only** (their member-context JSON, which is all `buildMemberView` needs for labs/signals/history/flags once generalized). Do **not** add their injuries/equipment to the shared knowledge graph. Jordan remains the sole graph-resident member, so safety/constraints are untouched.

**KTD-2 — `buildMemberView` becomes member-agnostic; its graph-derived parts degrade gracefully for non-graph clients.**
`buildMemberView(graph, member)` currently (a) stamps every flag with the literal `nodeId: "injury-knee-left-pfp"`, and (b) builds the KG subgraph by traversing from `"injury-knee-left-pfp"` and a hardcoded SNOMED knee-id set. Generalize:
- **Flags** derive their `nodeId`, region, joint, status, note from each injury record in the member JSON (no Jordan literal).
- **KG subgraph**: for the graph-resident member (Jordan) keep the real injury→anatomy→exercise spine. For a member with **no** matching injury node in the shared graph (the new sample clients), build a **member-JSON-derived** subgraph (injury node + its joint + goals from the member JSON) instead of traversing the shared graph — or render the KG flyover in a "no graph spine for this client" state. The panel must never show *Jordan's* knee spine for a different client. (Exact derivation is an implementation detail; the contract is: the subgraph reflects the rendered member, or is empty — never another member's.)

**KTD-3 — The Clients tab reuses `MemberSpine` verbatim, driven by a server-built `MemberView` per client.**
`MemberSpine` already takes a `view: MemberView` prop and supports the full `railOpen` rail. The Clients page is a server component that lists members and, for the selected client, builds that client's `MemberView` (via the generalized `buildMemberView`) and passes it to the *same* `MemberSpine` component. No new panel component, no fork of the spine. This honors the user's clarification: "the same one from the build tab."

**KTD-4 — Selection is URL-driven (`/clients?client=<id>`), server-rendered.**
The roster + the selected panel both render server-side from the seeded data (consistent with `/build`, `/programs`, `/exercises` being `force-dynamic` server components reading the kernel/DB). Clicking a client sets the `?client=` param; the server rebuilds that client's `MemberView`. This keeps the heavy `MemberView`/graph work on the server (where the kernel lives) and avoids shipping every client's full view to the browser. The roster row is a client component only insofar as it needs to be a link/highlight the active row.

**KTD-5 — The roster reads the `members` table directly; no per-coach scoping yet.**
List all rows in `members` (id, name, + a thin summary like primary injury + tier from the JSON). Since there's one coach and every seeded member is their client (`profile.coach_id`), "the coach's clients" = "all members". A real coach→client filter is deferred (Scope Boundaries).

**KTD-6 — Pin Jordan as the active member explicitly; do NOT rely on `SELECT … LIMIT 1` once multiple rows exist.**
**This is a regression the rest of the plan would otherwise introduce.** `app/api/chat/route.ts` and `app/(app)/build/page.tsx` both read the active member with `SELECT data FROM members LIMIT 1` — an **unordered** query. With one row that always returns Jordan; with multiple rows SQLite may satisfy the scan via the `id` text-PK index and return rows in lexicographic `id` order. Jordan is `mbr_01HX9JORDAN` — a new client whose `profile.id` sorts before that (e.g. `mbr_01HX9DANA`) would silently become the active member for Build and the chat agent, while the safety graph/constraints (correctly Jordan-only per KTD-1) stay on Jordan. That mismatch is *worse* than a clean switch: the agent would reason over another client's labs/adherence while gating against Jordan's injuries. Fix: pin the active member by id at both call sites (`WHERE id = '<jordan-id>'`, with the id as a shared constant) — and/or choose the new clients' `profile.id`s so they sort after Jordan, as belt-and-suspenders. The plan keeps Build/agent on Jordan; this makes that guarantee real instead of an accident of single-row state. (Captured as U5.)

---

## High-Level Technical Design

This illustrates the intended data flow and is directional guidance for review, not implementation specification.

```
  seed: members table
   ├─ Jordan  (JSON)  + graph injury/anatomy nodes   ← the ONLY graph-resident member
   ├─ Marcus  (JSON only)                            ← roster + panel, NOT in safety graph
   └─ Dana    (JSON only)
                    │
                    ▼
   /clients (server component, force-dynamic)
     ├─ list all members  → roster (id, name, primary injury, tier)
     └─ ?client=<id> selected:
            member JSON ─┐
            graph ───────┴─►  buildMemberView(graph, member)   ← GENERALIZED (KTD-2)
                                     │  flags from member.injuries (no Jordan literal)
                                     │  KG subgraph reflects THIS member (or empty)
                                     ▼
                              <MemberSpine view={memberView} />   ← SAME component as /build
                                (anatomy · labs · signals · history · KG flyovers)

   safety graph / constraints / Build / agent  ── UNCHANGED (Jordan only) ──
```

The roster + panel are a new read surface; the only shared-code change is generalizing `buildMemberView`. Safety stays Jordan-only by keeping extra clients out of the graph (KTD-1).

---

## Implementation Units

### U1. Seed additional sample clients as `members` rows (JSON only)

**Goal.** 2–3 more clients in the `members` table, each with distinct injuries/labs/history, WITHOUT adding them to the shared safety graph.

**Requirements.** Foundation for the roster (KTD-1, KTD-5).

**Dependencies.** None.

**Files.**
- `docs/source-assessment/data/clients/` (new) — `marcus.json`, `dana.json` (member-context shape, mirroring `member-context.json`).
- `src/lib/db/seed.ts` — load the extra client files and write a `members` row for each (the existing `INSERT OR REPLACE INTO members` path), but **do NOT call `buildMember`** (the graph-node builder) for them.
- `test/seed.test.ts` — assert member-row count + that the safety graph is unaffected.

**Approach.** Each client file is the same JSON shape as `member-context.json` (profile, injuries, labs, biomarkers, adherence, coach_brief, workout_history). Give each a distinct primary injury (e.g. Marcus → right shoulder, Dana → low back) so panels differ. In the seed, after Jordan's full build, loop the extra client files and write only their `members` rows. **Critical:** do not seed their injuries/equipment as graph nodes — `buildMember` stays Jordan-only (KTD-1). Distinct `profile.id` per client.

**Patterns to follow.** `member-context.json` for the JSON shape; `seed.ts` `loadMember` + the `INSERT OR REPLACE INTO members` write (~line 541); `dataPath()` for file loading.

**Test scenarios.**
- After seed, `members` table has 3 rows (Jordan + 2 new), each with the expected `id`/`name`.
- Each new client's `data` JSON round-trips (parse → has `profile`, `injuries`, `labs`).
- **Safety isolation (load-bearing):** `buildMemberConstraints(graph)` still resolves exactly Jordan's injuries — the injury count and `memberId` are unchanged by adding the new clients (proves they're not in the graph).
- `resolveMemberOwnership` still returns Jordan's `memberId` (the new clients added no `available_to_member` edges).
- Each new client file has all required member-context fields (no missing `injuries`/`labs`).

---

### U2. Generalize `buildMemberView` to render any client (not just Jordan)

**Goal.** The member-view builder derives flags + KG subgraph from the passed member, never from Jordan's hardcoded literals.

**Requirements.** KTD-2. The heart of the feature.

**Dependencies.** None (pure function; consumes graph + member JSON). Pairs with U1 but doesn't import it.

**Files.**
- `src/lib/artifact/member-view.ts` — generalize `buildMemberView`.
- `test/artifact/member-view.test.ts` (new, or extend if one exists) — coverage for Jordan AND a non-graph client.

**Approach.**
- **Flags:** map each `member.injuries[]` record to a `SpineFlag` using the injury's own `id`/`region`/`joint`/`status`/`notes` — drop the literal `nodeId: "injury-knee-left-pfp"` (member-view.ts:70, which stamps EVERY injury of EVERY member with Jordan's knee node id). For the graph-resident member, the flag's `nodeId` should still match the seeded graph injury node id so evidence chips/pulse keep working; for a JSON-only client, use the injury record's id (the panel still renders, evidence-highlight simply has no graph target).
- **KG subgraph — fix the WHOLE build, not just the called-out literal.** Three separate Jordan leaks live here, all of which must be guarded together (a surgical patch of only the first one still leaks the others): (a) the hardcoded `anatomySet` of SNOMED knee ids + the `graph.outEdges("injury-knee-left-pfp")` traversal (member-view.ts:113-117); (b) `viewIds.add("injury-knee-left-pfp")` (line 117); **(c) the unconditional `for (const n of graph.nodesOfType("goal" | "signal")) viewIds.add(n.id)` loops (lines 118-119), which inject Jordan's goals/signals regardless of which member is being rendered.** The clean fix is to branch the entire subgraph build on "is this member graph-resident?": for Jordan keep the real spine traversal; for a JSON-only client build a member-JSON subgraph (injury node + joint + that member's own goals from the JSON) or return an empty subgraph — and in the non-resident branch do NOT run the shared-graph goal/signal loops. **Never** emit Jordan's `injury-knee-left-pfp`, her SNOMED ids, OR her goal/signal node ids for a different member.
- **Labs/signals — NOT a free generalization (review correction).** The numeric VALUES read from the member JSON, but the qualitative STATUS strings are hardcoded Jordan-decline literals: lab statuses (`"in range"`/`"low-normal"`/`"normal"`/`"baseline"`, lines 82-85) and signal severity/trend (`"decline"`/`"declining"`/`"elevated"`, lines 94-98). For a client seeded as healthy/improving (which U1 WANTS, so panels visibly differ), a 100%-adherence client would render an "DECLINE" chip and deficient labs would still read "IN RANGE". Two acceptable resolutions — pick one and state it: **(i)** compute status from the value with simple thresholds (more correct), or **(ii)** read the status from the member JSON if present and fall back to a neutral label (`""`/`"—"`) rather than Jordan's decline word. Do NOT leave the hardcoded decline literals — they mislabel any non-declining client. (history already generalizes correctly — it maps from `member.injuries`.)

**Execution note.** Characterization-first: pin the CURRENT Jordan output with a test before refactoring, so generalization provably doesn't change Jordan's panel. Then add the non-graph-client tests.

**Patterns to follow.** The existing `buildMemberView` structure (flags/labs/signals/history/graphView sections); `member-context.json` injury + labs (`blood_panel`/`dexa_scan`) shape — U1's client files must mirror these keys or labs render as four "—" rows.

**Test scenarios.**
- **Characterization:** `buildMemberView(graph, jordanJSON)` produces the same flags (one knee PFP, correct `nodeId`), labs, signals, history, and KG subgraph as today (refactor preserves Jordan).
- A client whose injury is NOT in the shared graph (Marcus): flags reflect Marcus's injury (region/joint/note), NOT Jordan's; `flags[0].region` matches Marcus's injury region.
- The same non-graph client's `graphView` does NOT contain `injury-knee-left-pfp`, Jordan's SNOMED knee ids, **NOR Jordan's goal/signal node ids** (`goal_strength`/`goal_knee`/`goal_sleep` and the signal nodes) — covers leak (c).
- **Status correctness:** a client with healthy data (high adherence, in-range labs) does NOT render an adherence severity of `"decline"` or a lab status of the wrong Jordan literal — the status reflects the client's actual values (or is neutral), never Jordan's hardcoded decline framing.
- A client with multiple injuries → one flag + one history row per injury.
- A client with zero injuries → empty flags/history, panel still builds (no crash), labs/signals still render.
- Edge: missing `labs`/`biomarkers`/`adherence` keys degrade to the "—" placeholders without throwing.

---

### U3. Clients roster + per-client panel page

**Goal.** A `/clients` page listing the coach's clients; selecting one renders that client's `MemberSpine`.

**Requirements.** KTD-3, KTD-4, KTD-5. The coach-facing surface.

**Dependencies.** U1 (clients exist), U2 (view renders any client), U6 (`MemberSpine` renders a non-Jordan injury correctly). U3 wires the surface; U2 + U6 make the panel *correct* for non-Jordan clients.

**Files.**
- `app/(app)/clients/page.tsx` (new) — server component: list members, build selected client's `MemberView`, render roster + `MemberSpine`.
- `components/clients/ClientRoster.tsx` (new) — the client-side roster list (links/active-row highlight via `?client=`).
- `test/components/client-roster.test.tsx` (new) — roster rendering + selection behavior.

**Approach.** Server component reads `members` (id, name, + a thin summary derived from each row's JSON: primary injury + tier). Renders the roster (reuse `/exercises` table/token styling or a simple list). When `?client=<id>` is set (default to the first/Jordan), load that member's JSON, call the generalized `buildMemberView(graph, member)`, and render the **same `MemberSpine`** the Build tab uses, in a layout that places the roster alongside the panel. `ClientRoster` is a small client component: each row links to `/clients?client=<id>` and highlights the active row (mirror `NavTabs` active-state pattern). Page is `force-dynamic` + `runtime = "nodejs"` like the other app pages (kernel access).

**Patterns to follow.** `app/(app)/exercises/page.tsx` (server component reading the kernel + `force-dynamic`); `components/NavTabs.tsx` (active-row highlight via the current route/param); `components/build/BuildShell.tsx` lines ~115–123 for how `MemberSpine` is wrapped in its column (warm canvas padding, white card). `MemberSpine` `view` + `railOpen` props.

**Test scenarios.**
- The roster renders one row per seeded client with the right name + primary-injury summary.
- With no `?client=` param, a sensible default client is selected (first member) and its panel renders.
- `?client=<marcus-id>` renders Marcus's `MemberSpine` (his injury in the flags), and the Marcus roster row is marked active.
- Clicking a client row navigates to `/clients?client=<id>` (the link carries the right id).
- `?client=<unknown-id>` falls back to the default client (or an empty-state), never a crash.
- The panel rendered is `MemberSpine` (same component as Build) — assert a MemberSpine-specific element (e.g. a glyph/flyover affordance) is present.

---

### U4. Add the Clients nav tab

**Goal.** Surface `/clients` in the app nav.

**Requirements.** The entry point for the whole feature.

**Dependencies.** U3 (the page exists).

**Files.**
- `components/NavTabs.tsx` — add the Clients tab.

**Approach.** Add `{ href: "/clients", label: "Clients", n: "04" }` to the `TABS` array. Decide ordering (e.g. Clients after Exercises as `04`, or earlier if it's the primary surface — implementer's call, default append as `04`). The existing `pathname.startsWith` active logic handles highlighting for free.

**Test expectation: none — pure nav-config addition (one array entry), no behavioral logic.** (Existing `test/components/nav.test.tsx` should still pass and will now include the new tab; update it if it asserts the exact tab count/list.)

**Patterns to follow.** The existing `TABS` array in `NavTabs.tsx`.

---

### U5. Pin Jordan as the active member for Build + chat (don't rely on `LIMIT 1`)

**Goal.** Build and the Coach agent keep operating on Jordan after more `members` rows exist — by selecting her explicitly, not by accident of single-row state.

**Requirements.** KTD-6. Prevents a silent active-member switch regression.

**Dependencies.** U1 (the moment extra rows exist, this is required — land it in the same change as U1 or immediately after).

**Files.**
- `app/api/chat/route.ts` — the `SELECT data FROM members LIMIT 1` active-member read.
- `app/(app)/build/page.tsx` — the same `SELECT data FROM members LIMIT 1` read (and the `SELECT member_id FROM plans LIMIT 1` nearby — verify it's still Jordan-safe or pin it too).
- A shared constant for Jordan's member id (e.g. in `src/lib/db/` or alongside the seed) so both call sites + the roster default agree.
- `test/` — a test asserting the active member is Jordan with multiple rows present.

**Approach.** Replace the unordered `LIMIT 1` reads with an explicit `WHERE id = <jordan-id>` (id as a shared constant, sourced from Jordan's `profile.id` = `mbr_01HX9JORDAN`). Belt-and-suspenders: choose U1's new client `profile.id`s so they sort AFTER Jordan lexicographically too, but the `WHERE` clause is the real fix. Confirm the `plans` `LIMIT 1` read on the build page still resolves Jordan's plan (it filters by the plan's own `member_id`, so it's likely fine, but verify with the new rows present).

**Execution note.** This is a guardrail unit — its test is the point. Add the failing-with-multiple-rows test conceptually first.

**Patterns to follow.** The existing `SELECT … FROM members` reads in `chat/route.ts` and `build/page.tsx`.

**Test scenarios.**
- With 3 `members` rows seeded (including a client whose id sorts BEFORE `mbr_01HX9JORDAN`), the chat route's `buildContext` resolves Jordan's member JSON (name === "Jordan Rivera"), not the alphabetically-first client.
- The build page's active member resolves to Jordan with multiple rows present.
- Regression: with only Jordan seeded, behavior is identical to today.

---

### U6. De-Jordan the `MemberSpine` consumer (flag rendering)

**Goal.** `MemberSpine` renders a non-knee / non-left / non-PFP injury correctly, instead of styling every client's flag as Jordan's pulsing left-knee PFP.

**Requirements.** KTD-2 (the panel must reflect the rendered client). Without this, a correctly-generalized `MemberView` (U2) is still mis-rendered.

**Dependencies.** U2 (the view now carries the real injury). Needed before U3's panel is correct for non-Jordan clients.

**Files.**
- `components/build/MemberSpine.tsx` — `flagKind` (line ~25), the `pulse = kind === "pfp"` default (line ~155), and the `L-${joint}` side prefix (line ~176).
- `test/components/` — a render test with a non-Jordan flag.

**Approach.** Two hardcodes to fix:
- **`flagKind` / pulse:** today `flagKind` returns `"pfp"` for anything not containing "ham", and `pulse = kind === "pfp"` makes every non-hamstring injury a pulsing red "critical PFP" dot. Drive the dot treatment off the injury's actual `status`/`severity` (e.g. recovering vs active) rather than a binary ham-vs-pfp default, so Marcus's *recovering* shoulder doesn't render as an acute red-pulse knee flag. Keep Jordan's current treatment unchanged for her flag.
- **`L-` side prefix:** line ~176 hardcodes `L-${joint.toUpperCase()}` (LEFT) whenever a joint is present — Marcus's right shoulder would read "L-SHOULDER". Derive the side from the injury's `region` (e.g. "right shoulder" → "R-SHOULDER") or drop the side prefix when the region doesn't specify one. `SpineFlag` carries `region`; thread the side from there (may require U2 to surface a `side`/`region` on the flag — coordinate the field).

**Execution note.** Characterization-first: pin Jordan's current flag rendering (L-KNEE, red pulse) before changing, so her panel is provably unchanged.

**Patterns to follow.** The existing `MemberSpine` flag block (the glyph rail dots + the flag label); `SpineFlag` shape in `member-view.ts`.

**Test scenarios.**
- Jordan's left-knee PFP flag still renders as "L-KNEE" with the existing red-pulse treatment (characterization — unchanged).
- A right-shoulder recovering injury renders a side-correct label (not "L-SHOULDER") and is NOT styled as the acute red-pulse PFP dot.
- A low-back injury (no clear left/right) renders the region label without a wrong side prefix.
- A client with zero injuries renders the spine with no flag dots (no crash).

---

## System-Wide Impact

| Surface | Impact |
|---|---|
| `members` table | Gains 2 new rows (sample clients). **No schema change.** |
| Seed (`seed.ts`) | Loads extra client JSON, writes their `members` rows; does NOT graph-build them (KTD-1). |
| `buildMemberView` (`member-view.ts`) | Generalized from Jordan-hardcoded to member-agnostic (flags, KG subgraph incl. goal/signal loops, lab/signal status strings). The main shared-logic change. |
| `MemberSpine` (`MemberSpine.tsx`) | De-Jordan'd: `flagKind`/pulse + `L-` side prefix no longer assume left-knee-PFP (U6). Jordan's rendering preserved. |
| Active-member reads (`chat/route.ts`, `build/page.tsx`) | `LIMIT 1` → explicit `WHERE id = <jordan-id>` so Build/agent stay on Jordan once more rows exist (U5). |
| Safety graph / `constraints.ts` | **UNCHANGED** — extra clients stay out of the graph, so Jordan's gating is untouched (the key invariant). |
| Nav (`NavTabs.tsx`) | One new tab. |
| Programs / Coach agent logic | **UNCHANGED** — still operate on Jordan. |

**Invariants to preserve:** (1) seeding more clients must not change `buildMemberConstraints(graph)`'s output for Jordan (U1 test). (2) Build + the agent must still resolve Jordan as the active member with multiple rows present (U5 test). (3) Jordan's `/build` panel must be byte-identical after the U2 + U6 refactors (characterization tests).

---

## Risks & Mitigations

- **R1 — Extra clients pollute the safety graph → Jordan inherits their injuries.** The central risk. Mitigation: KTD-1 keeps them as `members` rows only (no graph nodes); U1's test asserts `buildMemberConstraints` is unchanged.
- **R2 — A non-Jordan panel silently shows Jordan's knee spine** (because `buildMemberView` hardcodes her node ids AND injects all graph goals/signals). Mitigation: KTD-2 + U2's tests that a non-graph client's `graphView` contains none of Jordan's injury/SNOMED **or goal/signal** ids — the goal/signal-loop leak (member-view.ts:118-119) is separate from the injury literal and must be guarded too.
- **R3 — Generalizing `buildMemberView` (U2) or `MemberSpine` (U6) regresses Jordan's panel.** Mitigation: characterization-first tests in both units pin Jordan's current output before the refactor.
- **R4 — Evidence chips / pulse (which target flag `nodeId`s) break for clients with no graph node.** Mitigation: for the graph-resident member the flag `nodeId` still matches the seeded node; for JSON-only clients evidence-highlight simply has no target (acceptable — the panel still renders). Note this explicitly so it isn't mistaken for a bug.
- **R5 — Adding `members` rows silently switches the active member for Build/agent** (the unordered `LIMIT 1` reads). HIGH — a new client whose id sorts before Jordan's would make the agent reason over their data while gating against Jordan's injuries. Mitigation: U5 pins Jordan by id at both call sites; tested with an alphabetically-earlier client present.
- **R6 — Labs/signals render Jordan's hardcoded decline status for a healthy client** (status strings are literals, only values come from JSON). Mitigation: U2 computes status from values or reads it from the JSON, never the hardcoded decline words; tested with healthy-client data.
- **R7 — `MemberSpine` renders every client's injury as a pulsing left-knee PFP flag** (`flagKind`/pulse + `L-` prefix). Mitigation: U6 drives the dot treatment off the injury status and the side off the region; tested with a right-shoulder injury.
- **R8 — `force-dynamic` + kernel access on a new page.** Low — mirror the exact `runtime`/`dynamic` exports the other app pages use.

---

## Verification (feature-level)

The feature is done when:
1. The seed creates 3 `members` rows; `buildMemberConstraints` still resolves exactly Jordan's injuries (extra clients did not touch the graph).
2. Build + the Coach agent still resolve **Jordan** as the active member with all 3 rows present (the `LIMIT 1` regression is fixed — U5).
3. A **Clients** tab appears; `/clients` lists all seeded clients.
4. Clicking a client shows the **same `MemberSpine` side-panel as `/build`**, rendered for THAT client (their injury in the flags with the correct side + treatment, their labs/signals/history).
5. A non-Jordan client's panel never shows Jordan's knee spine, SNOMED ids, or goal/signal nodes; a healthy client's labs/signals are not mislabeled with Jordan's decline status.
6. Jordan's `/build` panel is byte-identical to before (the U2 + U6 refactors preserved her).
7. The full test suite + typecheck + build pass.
