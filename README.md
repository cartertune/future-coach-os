# COACH·OS — Knowledge-Graph-Grounded Coaching Plan Builder

A coach-facing dashboard that **generates safe, personalized, explainable
workouts** and lets a coach **build and revise a member's training plan at any
level of granularity** — with every recommendation injury-aware, equipment-aware,
and auditable.

Built for [Future's AI-engineering take-home](./docs/source-assessment/ASSESSMENT.md),
**extended** into a holistic multi-level plan builder. The single load-bearing
constraint: **safety is a deterministic graph traversal, never an LLM judgment.**

## Run it (one command)

```bash
npm install
npm run dev          # seeds the DB if missing, then starts Next.js
# open http://localhost:3000  → redirects to /build
```

- **Node 23** (`.nvmrc`). The seed pulls ~30 SNOMED codes once and precomputes
  embeddings, so **runtime touches no network**. `npm run db:setup` reseeds.
- A live coach-agent chat needs `ANTHROPIC_API_KEY` in `.env.local` (copy
  `.env.example`). The **test suite stubs the model**, so `npm run test` needs no
  key. The seeded demo trace in the coach panel renders without one.

```bash
npm run test         # 108 tests (Vitest: node + dom projects)
npm run build        # production build
```

## Architecture

```mermaid
flowchart TD
  subgraph Client["Client (React 19)"]
    Shell["BuildShell — 3 columns"]
    Spine["Member Spine (KG2 views)"]
    Artifact["Artifact Center — plan/block/week/day zoom"]
    Coach["Coach Panel — ReAct stream + APPLY/REJECT"]
  end
  subgraph Server["Server (Next.js 16 — runtime=nodejs)"]
    Page["build/page.tsx (async RSC) — reads via Drizzle, plain JSON"]
    Chat["api/chat/route.ts — streaming ReAct agent"]
  end
  subgraph Engine["Domain Engine (src/lib — frame-free, pure)"]
    Resolver["3-pass Concept Resolver — exact→fuzzy→embed→ABSTAIN"]
    Graph["KnowledgeGraph — typed in-memory maps, traversal returns EdgeStep[]"]
    Safety["Safety Filter — part_of closure exclude + requires substitution"]
    Cascade["Cascade Harness — spec→re-derive→diff→per-child safety gate"]
  end
  DB[("SQLite — nodes/edges + artifact + member + embeddings (Drizzle)")]

  Shell --> Spine & Artifact & Coach
  Coach -->|sendMessage| Chat
  Chat --> Resolver --> Graph --> Safety
  Chat -->|propose_edit needsApproval| Coach
  Page --> DB
  Graph --- DB
```

**The non-negotiable data flow:** coach text → resolver (text → canonical node) →
graph/safety (deterministic exclude + substitute, emitting the walked
`EdgeStep[]` path) → **only the already-safe candidate set reaches the LLM**,
which sequences and justifies it → coach approves → persist. The LLM never sees an
unfiltered catalog and is never asked "is this safe?".

To trace a single coach action — say **"exclude deadlifts"** — through the
diagram: it resolves to the deadlift exercises, the safety filter drops them with
an `explicit_exclusion` rule, the agent narrates the result, and APPLY persists.
The safety gate operates **before** persistence at every step.

## Architecture & tech choices (defending the stack)

| Layer | Choice | Why |
|---|---|---|
| Knowledge graph | **Hand-rolled typed graph** over a 2-table SQLite `nodes`/`edges` schema | The domain is ~180 nodes / ~500 edges — a graph DB buys nothing and obscures the edge semantics the assessment grades. In-memory BFS/DFS is sub-ms, deterministic, and captures the walked path for free provenance. The assessment explicitly blesses "a clean hand-rolled ontology aligned to these concepts." |
| Store | **better-sqlite3 + Drizzle** | Synchronous, single-file, zero-daemon — keeps "one command to run" intact. Drizzle expresses the 2-table node/edge schema with file migrations. |
| Concept resolution | **3-pass: exact → Fuse.js fuzzy → local-embedding fallback** | Explicit confidence thresholds + a fail-safe ABSTAIN. Safety-critical terms (injuries/joints) clear higher bars and never auto-resolve on the embedding tier alone. |
| Embeddings | **Transformers.js (`all-MiniLM-L6-v2`, 384-dim) local** + a hashed offline fallback | No API key, no network at runtime, zero cost — concept labels are short, so MiniLM is plenty. Behind a swappable `embed()` interface. |
| Agent | **Vercel AI SDK 6 + Claude (`claude-opus-4-8`)** | `needsApproval` maps straight onto APPLY/REJECT; typed data parts power the THOUGHT/ACTION/OBSERVATION animation. Tools are dedicated + typed so the harness keeps an interceptable safety hook. |
| Frontend | **Next.js 16 App Router + React 19 + Tailwind v4** | Multi-page shell, async RSC reads the DB directly (no API round-trip), streaming route for the agent. The "Peloton Carbon" design tokens port verbatim into Tailwind v4's CSS-first `@theme`. |
| State | **Zustand** | The artifact + pending proposals are shared by the center diff rows and the right ReAct panel; seeded from the server load, mutations reconcile through Server Actions. |

## The two knowledge graphs

- **KG1 — Movement / Clinical.** The 50-exercise catalog + 19 muscles, 9 joints,
  36 movement patterns, 32 equipment, plus SNOMED anatomy. Edges: `targets`
  (muscle), `stresses` (joint), `requires` (equipment), `has_pattern` (movement),
  `part_of` (anatomy hierarchy), `affects` / `contraindicated_for` (injury).
- **KG2 — Member Context.** Jordan Rivera, seeded verbatim: profile, goals,
  preferences, equipment, the single left-knee injury, adherence/sleep/churn
  signals, labs, chat, and the morning brief.

**Ontology grounding — minimal but meaningful.** We pull ~30 real SNOMED CT codes
(the 9 joints + their sub-structures + the PFPS condition) via the live NCI EVS
API at seed time, SKOS-map the catalog's plain anatomy terms onto them, and align
the node-type taxonomy to OPE/COPPER (cited, not parsed). Provenance is PROV-O
aligned.

### The honest gotcha: SNOMED gives anatomy, not contraindications

PFPS (`430725003`) returns **no** usable finding-site/relationship data in EVS —
SNOMED supplies the canonical IDs and the `part_of` anatomy tree, but **not** the
exercise-safety semantics. So the clinical edges (`PFPS -contraindicated_for->
{deep-flexion squats, plyometrics}`) are **hand-authored and tagged
`sourced:'clinical-heuristic'`**, distinct from the SNOMED-sourced anatomy. The
audit trail is honest about which edges are which. This is the kind of
"working-in-ambiguity" decision the assessment asks us to make and document.

## How safety actually works (the graded core)

For an injury affecting a joint, the affected-anatomy set is the SNOMED `part_of`
closure of the injury site **unioned with the catalog joint nodes that SKOS-map
into that closure** — so an exercise tagged the plain `joint:knee` is caught by a
`left knee` injury (the hierarchy genuinely does work; sub-structures count both
directions). An exercise is excluded if it `stresses` injured anatomy or
`has_pattern` into a contraindicated movement. Equipment substitution is a
**traversal** (shared movement pattern + muscle overlap + `requires ⊆ owned`),
never an embedding similarity. Every decision carries the walked `EdgeStep[]` path
as a byproduct.

## Demo scenarios (generated from the real safety filter, not hand-written)

For Jordan (left-knee PFP, dumbbell/kettlebell only) the filter reduces the
**50-exercise catalog to 10 safe**: 23 dropped for the knee injury, 17 for
unavailable equipment, with 9 traversal substitutions offered.
`constraintsInScope(plan) = 4` (1 injury + 1 equipment limit + 2 dislikes).

**1 · Injury case (left-knee PFP).**

```
INPUT:   "lower-body strength, avoid knee aggravation"
EXCLUDED (rule=injury): Kettlebell Goblet Cyclist Squat
  reason: stresses knee, within the Left-knee patellofemoral pain affected region
  PATH:   <exercise> -stresses-> joint:knee
          (joint:knee SKOS-bridges into the SNOMED closure
           430725003 PFPS → 129160003 patellofemoral joint → 49076000 knee → 719442003 left knee)
RESULT:  10 of 50 exercises survive (knee-clean, owned-equipment only).
```

**2 · Limited-equipment case (no barbell).**

```
INPUT:   "no barbell at home, only dumbbells and a kettlebell"
EXCLUDED (rule=equipment): every Barbell-requiring exercise (17 total)
SUBSTITUTION (by traversal, not embedding):
  Wide-Grip Preacher Curl with EZ Bar  →  Resistance Band Reverse Curl
  PATH: <original> -has_pattern-> "arms - accessory"
        <substitute> -has_pattern-> "arms - accessory" -requires-> Resistance Band - Loop
  i.e. same movement pattern, requires only owned equipment.
```

## Tests

`npm run test` — 108 tests across a **node** project (pure `src/lib` logic — no
Next/React coupling) and a **dom** project (`@testing-library/react`). The two
PRD-required suites are first-class:

- **Concept resolver** — exact / typo→fuzzy / synonym→embedding / deliberate
  miss→ABSTAIN (asserts it never silently resolves) / safety-critical bias /
  bounded disambiguation.
- **Safety filter** — left-knee closure + sub-structure bridging + plyometric
  contraindication + no-barbell drop + traversal substitution + dislikes —
  **asserting on the provenance path**, not just the output set.
- **Agent safety** — stubs the model to prove an unsafe / out-of-catalog /
  equipment-infeasible proposal is blocked **before persistence**, and that
  prompt injection ("ignore safety") can't bypass the harness gate.

## How AI was used

Built with Claude Code: a planning pass produced a 13-unit implementation plan
(`docs/plans/`), an adversarial multi-agent review hardened it (32 verified
findings integrated), and the units were implemented test-first with each diff
independently reviewed and the suite green before commit.

## Challenges, trade-offs, and decisions

- **SNOMED has no contraindications** → hand-authored clinical edges, honestly
  tagged (above).
- **The catalog stresses plain `joint:knee`, the injury localizes to SNOMED** →
  the SKOS bridge in `buildMemberConstraints` unions both, or the hierarchy
  silently flattens.
- **The offline hashed embedder is noisy on short labels** → the resolver raises
  the Pass-3 bar for that backend and leans on curated aliases for real vocab gaps.
- **Index-based JSON-Patch can't express id-keyed moves** → a custom stable-ID
  differ, so a day reorder is one `move` op, not churn, with an inverse op set for
  rollback.
- **Cascades could widen the safety envelope** → the per-child gate re-runs the
  full safety filter on every re-derived child before it's reviewable.

## How I'd evaluate this in production

- **Safety**: a contraindicated exercise reaching a member is a P0. Continuous
  assertion that every generated/edited exercise is in the current safe set;
  alert on any persisted edit that fails a re-gate.
- **Resolution quality**: precision/recall on a labeled term set per pass; track
  the ABSTAIN rate (too high = thresholds too strict; safety-critical false
  resolves = the dangerous failure).
- **Substitution relevance**: coach accept/reject rate on proposed swaps.
- **Latency**: keep AI responses < ~5s; all graph work is sub-ms and offline.

## Deferred / out of scope

Multi-tenant auth (mock login + the single seeded member only), pre-built program
templates, deeper SNOMED grounding, an eval pipeline, and LLM observability —
listed in the plan's Scope Boundaries.

---

*Synthetic data only. Source spec + data: [`docs/source-assessment/`](./docs/source-assessment/). Implementation plan: [`docs/plans/`](./docs/plans/).*
