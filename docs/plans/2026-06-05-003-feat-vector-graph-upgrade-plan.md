---
title: "Vector / Knowledge-Graph Index Upgrade (MVP-local)"
status: completed
created: 2026-06-05
plan_id: 2026-06-05-003
type: feat
slug: vector-graph-upgrade
origin: docs/coachos-gap-walkthrough.html
depends_on: []
related:
  - docs/plans/2026-06-05-002-feat-apply-persistence-plan.md
---

# Vector / Knowledge-Graph Index Upgrade (MVP-local)

## 1. Problem Frame

COACH·OS reasons over a typed knowledge graph and a 3-pass concept resolver
(exact → fuzzy → embedding → ABSTAIN). The reasoning is correct and tested — but
the **runtime plumbing around it is built for a seed script, not for serving
requests**. Four production gaps, all surfaced in the gap walkthrough
(`docs/coachos-gap-walkthrough.html`, "KG / vector deep dive" lens):

| # | Gap | Where it lives today | Cost |
|---|-----|----------------------|------|
| G1 | **Graph + resolver rebuilt from SQLite on every request** | `app/(app)/build/page.tsx:34-43`, `app/api/chat/route.ts:16-24`, `app/(app)/programs/page.tsx:16-25`, `app/(app)/exercises/page.tsx:13` — each does `KnowledgeGraph.fromDb(sqlite)` + `SELECT … FROM embeddings` + `createResolver(...)` inline | Full table scan + Fuse index build + alias map build on *every* page load and *every* chat turn. Scales O(requests × graph size). |
| G2 | **Query embedding is never semantic at query time** | `src/lib/graph/resolver.ts:342-423` — Pass 3 calls `trySyncEmbed()` which is hardwired to `hashedEmbed` (char-n-gram), even when the seeded concept vectors are real MiniLM embeddings. The file itself documents this as a known TODO ("Online callers that need semantic Pass 3 should use resolveAsync — see below", line 359; `void embedder; // embedder is retained for the async upgrade path`, line 416). | Pass 3 recall is degraded to a string-similarity proxy. The semantic recall tier — the whole point of having embeddings — is effectively off in production. |
| G3 | **No vector index — Pass 3 is a linear cosine scan** | `src/lib/graph/resolver.ts:361-374` — `for (const [nodeId, vec] of embById) { cosine(queryVec, vec) }` over every concept embedding | O(N) per resolve. Fine at seed scale (~hundreds of nodes), but it is the structure that will not survive catalog growth, and there is no dimension guard before a vector is trusted. |
| G4 | **No observability seam** | nowhere — there is no per-request trace tying "coach said X" → "resolved to node Y via pass Z" → "traversal walked these edges" → "these exercises were gated" | When a resolve is wrong or a gate fires unexpectedly, there is no record to debug it. The graph reasons; it does not explain *at runtime*. |

The `futurefit` sibling repo (a production-shaped GraphRAG service) solves all
four with patterns we can adopt directly — see §3.

## 2. Scope

### Active scope — MVP-local (zero new infrastructure)

Everything in this plan runs **in-process**, against the existing better-sqlite3
database, with **no new services, no Docker, no external vector DB, no hosted
embedding API**. The upgrades are:

1. **A cached graph/resolver kernel** built once per process and shared across
   all four call sites (closes G1).
2. **An async, semantic query path** (`resolveAsync`) that finally uses the real
   embedder for Pass 3 when the transformers backend is live (closes G2).
3. **An in-process vector index** (small, dependency-light HNSW or a tidy
   brute-force wrapper) behind an interface, with a **fail-loud dimension guard**
   at write/load time (closes G3).
4. **A trace seam** — a per-request, swappable, never-throws observability hook
   that records the resolve → traverse → gate chain (closes G4).

### Out of scope — captured as "Production Scale" follow-up (§9)

External vector DB (Qdrant / pgvector), per-member graph isolation, hosted
embeddings (Voyage / OpenAI), multi-tenant index partitioning, and a real
trace backend (OTel / Langfuse). These are **documented as a forward path** in
§9 so the interfaces we build now are the right seams to grow into — but **none
are built in this plan**. The MVP-local work is deliberately the largest subset
of the production architecture that needs zero new infra.

### Non-goals

- Changing the resolver's *decision logic* (the 3-pass thresholds, the
  safety-critical bias, ABSTAIN behavior). Those are correct and tested — this
  plan changes *how fast and how observably* they run, not *what they decide*.
- Touching the safety filter's determinism. The graph traversal stays exactly as
  deterministic as it is today (Risk R1).
- Re-embedding or re-seeding. Concept vectors are produced at seed time as they
  are now; this plan changes the *query-time* path only.

## 3. Reference Patterns (from `futurefit`)

The `futurefit` repo (`/Users/cartertune/gauntletai/futurefit`, read for this
plan) is a Neo4j + GraphRAG service. Five patterns map directly onto our
MVP-local upgrade. **We adopt the shape, not the infrastructure** — Neo4j's
native vector index becomes our in-process index; Voyage embeddings stay our
local MiniLM; the GraphRAG retriever's "vector-as-door, graph-as-reasoner" split
is *already* how our resolver+traversal split works, which is the encouraging
part.

| futurefit pattern | File | What we adopt |
|-------------------|------|---------------|
| **Embeddings Protocol with `embed_documents`/`embed_query` asymmetry** | `api/app/embeddings/base.py` | Our `Embedder.embed(texts)` is symmetric. We add an explicit `embedQuery(text)` path so the *query* side can differ from the *document* side later (and so the async semantic path has a named home). Same vectors today; named seam for tomorrow. |
| **`guard_dim(vectors, expected=EMBED_DIM)` — fail loud** | `api/app/embeddings/base.py` | We have `EMBED_DIM = 384` (`src/lib/graph/embeddings.ts:19`) but **never check it**. Adopt a `guardDim()` that throws if a vector's length ≠ `EMBED_DIM` before it enters the index. A dimension mismatch becomes a loud startup error, not silent garbage cosine. |
| **GraphRAG: vector-anchors are best-effort; misses don't gate** | `api/app/retrieval/graphrag.py` | This is *already* our architecture — the resolver finds anchors (vector is the recall tier), the graph does the safety reasoning with a fixed predicate, and a resolve miss surfaces as ABSTAIN rather than an unsafe guess. We preserve this invariant explicitly while making the anchor step faster. **The vector index never gates safety** (Risk R1). |
| **Per-request `trace_id` contextvar tying LLM + graph + transitions; never raises into the request path** | `api/app/observability/trace.py` | Adopt a `TraceSink` interface with a no-op default. The resolve/traverse/gate path records to it. It is swappable (a real backend later) and **wrapped so it can never throw into the request** (Risk R5). |
| **`EMBED_DIM` as the single cross-cutting constant; idempotent vector-index creation with explicit `vector.dimensions` + cosine** | `api/app/config.py`, `api/app/graph/schema.py` | `EMBED_DIM` is already our constant; we thread it through the index as the declared dimension and the guard's expected value. The index build is idempotent (rebuilt from the cached embeddings; same input → same index). |

## 4. Architecture Decisions

### D1 — A single cached kernel, not four inline rebuilds

**Decision:** Introduce `src/lib/graph/kernel.ts` exporting `getGraphKernel()`
that lazily builds `{ graph, resolver, vectorIndex, embeddings }` **once per
process** and returns the memoized instance. All four call sites replace their
inline `fromDb` + `SELECT` + `createResolver` block with one `getGraphKernel()`
call.

**Rationale:** The seed is the only writer; nodes/edges/embeddings do not change
between seed runs. A process-lifetime cache is correct and is the single
highest-leverage change (closes G1 for all four routes at once). Mirrors how
`futurefit` builds its retriever once and reuses it, not per-request.

**Invalidation:** A module-level `resetGraphKernel()` (called by the seed script
and by tests) drops the memo so a re-seed is picked up. In dev, Next's module
reloading already gives a fresh process on server restart. No file-watch, no TTL
— re-seed is an explicit, rare, developer action (see Risk R3).

### D2 — `resolveAsync` is the semantic query path; `resolve` stays sync

**Decision:** Add `resolveAsync(term, opts)` to the `Resolver` interface. It runs
Pass 1 (exact) and Pass 2 (fuzzy) identically to `resolve`, then for Pass 3 it
`await`s `embedder.embedQuery(term)` (the **real** backend when live) and queries
the **vector index** instead of the inline linear scan. The existing **sync
`resolve` stays exactly as-is** (hashed query embed) as the offline/test/sync
fallback.

**Rationale:** The resolver file *already* anticipates this exact split (lines
352-359, 406-423). Async at the I/O boundary (chat route, build page — both
already async) is free; the sync path remains for callers that cannot await and
for the offline embedder where hashed-vs-semantic is moot. **Decision logic is
byte-identical** between the two — same thresholds, same safety bias, same
ABSTAIN. Only the Pass-3 vector source differs (Risk R1, R4).

**Safety invariant preserved:** `resolveAsync` keeps
`SAFETY_BLOCK_EMBEDDING_RESOLVE` — a safety-critical term still NEVER
auto-resolves on the embedding tier alone, semantic or not. Better recall must
not become a path to silently picking a medical concept.

### D3 — Vector index behind an interface, brute-force first

**Decision:** Define `VectorIndex` interface in `src/lib/graph/vector-index.ts`:

```ts
// DIRECTIONAL — communicates the seam, not the final signature.
interface VectorIndex {
  readonly dim: number;                       // === EMBED_DIM, declared once
  query(vec: Float32Array, k: number): Array<{ nodeId: string; score: number }>;
  size(): number;
}
function buildVectorIndex(rows: ConceptEmbedding[]): VectorIndex; // guardDim each row
```

The **first implementation is an explicit brute-force cosine** wrapper (same math
as today, but built once and behind the interface) — *not* a new dependency. The
interface is shaped so an HNSW backend (`hnswlib-node`, in-process, no service)
can be dropped in behind it **only if/when catalog size justifies it**, with zero
caller changes.

**Rationale:** At seed scale the linear scan is genuinely fine — the gap is not
"too slow today," it is "wrong structure + no dim guard + rebuilt per request."
Building the *interface* and the *guard* now is the durable win; swapping in HNSW
is a later, isolated, behind-the-seam change (YAGNI on HNSW itself — see §9).
This is the honest MVP-local scope: **the seam and the guard, not premature
HNSW.** `futurefit` declares `vector.dimensions` + cosine explicitly at index
creation; `dim` + `guardDim` is our equivalent.

> **Scope honesty:** the active plan ships brute-force-behind-interface +
> `guardDim`. HNSW is named as the drop-in but is **deferred to §9** unless U-tests
> show the scan is a real bottleneck at current scale (it is not, today).

### D4 — `guardDim` fail-loud at the index boundary

**Decision:** `buildVectorIndex` calls `guardDim(vec, EMBED_DIM)` on every row;
`embedQuery`'s output is guarded before it queries. A length mismatch throws
immediately with the offending `nodeId` and both dimensions in the message.

**Rationale:** Directly adopted from `futurefit`'s `guard_dim`. A wrong-dimension
vector currently produces a *silently meaningless* cosine (`resolver.ts:181-194`
already defensively returns 0 on zero-magnitude, but a 384-vs-512 mismatch would
just truncate via `Math.min`). Fail loud at the boundary, not silently wrong at
the math.

### D5 — `TraceSink` seam, no-op by default, never throws

**Decision:** `src/lib/graph/trace.ts` exports a `TraceSink` interface and a
default `NoopTraceSink`. The resolve/traverse/gate path takes an optional sink
and records structured events (`resolve.start`, `resolve.pass`, `resolve.result`,
`traverse.walk`, `gate.decision`). Every sink call is wrapped so a throwing sink
**cannot** break the request. A per-request trace id threads the events.

**Rationale:** Directly adopted from `futurefit`'s trace contextvar. The default
is genuinely free (no-op). It gives us the runtime explainability the graph
currently lacks (G4) and is the seam a real backend (OTel/Langfuse) grows into
(§9). **Wrapped-never-throws is the non-negotiable property** (Risk R5).

## 5. Requirements Traceability

| Req | Source | Satisfied by |
|-----|--------|--------------|
| Graph/resolver built once, shared across routes | Gap G1 | U1 (kernel) + U5 (call-site wiring) |
| Semantic query embedding at query time | Gap G2 | U3 (`embedQuery`) + U4 (`resolveAsync`) |
| Vector index behind interface + dim guard | Gap G3 | U2 (`VectorIndex` + `guardDim`) |
| Runtime observability of resolve→traverse→gate | Gap G4 | U6 (`TraceSink`) |
| Safety determinism unchanged | PRD non-negotiable; Risk R1 | Every unit — verified by re-running existing safety tests |
| Zero new infrastructure | Confirmed scope | All units (in-process only) |
| Production-scale path documented, not built | Confirmed scope | §9 |

## 6. Implementation Units

> Dependency order: **U2 → U3 → U1 → (U4, U6) → U5**. U2 (index) and U3
> (embedQuery) are independent and can go in parallel; U1 (kernel) composes them;
> U4 (resolveAsync) and U6 (trace) both build on U1 and are independent of each
> other; U5 (wiring) is last because it depends on the kernel surface being final.

### U1 — Graph kernel (cached, shared)

- **Goal:** One process-lifetime `{ graph, resolver, vectorIndex, embeddings }`,
  built once, returned everywhere. Closes G1.
- **Files:**
  - Create: `src/lib/graph/kernel.ts`
  - Create (test): `src/lib/graph/kernel.test.ts`
- **Approach:** `getGraphKernel(sqlite)` memoizes at module scope. First call:
  `KnowledgeGraph.fromDb(sqlite)`, read embeddings, `buildVectorIndex(rows)`
  (U2), `createResolver({ graph, embeddings, embedder, vectorIndex })` (U4
  surface). Subsequent calls return the memo. `resetGraphKernel()` clears it.
  Memo keyed only by process (single DB) — document the single-DB assumption
  inline (the multi-tenant key is a §9 concern).
- **Patterns to follow:** The exact construction block currently inlined at
  `app/(app)/build/page.tsx:33-43` — lift it verbatim, then memoize. `futurefit`
  builds-once-reuse for its retriever.
- **Test scenarios:**
  - Happy: two `getGraphKernel()` calls return the **same** object reference
    (identity check proves caching).
  - Happy: kernel's `graph.node(...)` and `resolver.resolve(...)` behave
    identically to a freshly-built graph/resolver on the same DB (parity).
  - Edge: `resetGraphKernel()` then `getGraphKernel()` returns a **new** object
    reference (invalidation works).
  - Edge: kernel built on an empty embeddings table yields a `vectorIndex` of
    `size() === 0` and resolve still works (falls through to ABSTAIN, no crash).
- **Verification:** New test passes; the four call sites (after U5) produce
  byte-identical plans/resolves to pre-change (snapshot the build-page plan).

### U2 — `VectorIndex` interface + brute-force impl + `guardDim`

- **Goal:** The index seam and the fail-loud dimension guard. Closes G3
  (structurally) without a new dependency.
- **Files:**
  - Create: `src/lib/graph/vector-index.ts`
  - Create (test): `src/lib/graph/vector-index.test.ts`
- **Approach:** Define `VectorIndex` (D3). Implement `BruteForceVectorIndex`:
  store rows, `query(vec, k)` does the cosine scan currently in
  `resolver.ts:361-374` but returns the **top-k** (not just top-1) so the resolver
  keeps its margin/ambiguity logic. Export `guardDim(vec, expected)` that throws
  `VectorDimError` (carries `nodeId?`, `got`, `expected`). `buildVectorIndex`
  guards every row. Reuse the existing `cosine()` — extract it from `resolver.ts`
  into a shared util or re-export, do not duplicate the math (Risk R6).
- **Patterns to follow:** `futurefit` `guard_dim` (fail loud, named dims in the
  error) and explicit `vector.dimensions` at index creation. Existing `cosine`
  at `src/lib/graph/resolver.ts:181-194`.
- **Test scenarios:**
  - Happy: index over 3 known unit vectors; `query(q, 2)` returns the 2 nearest
    by cosine, correctly ordered, scores in [0,1].
  - Happy: `dim === EMBED_DIM`; `size()` equals row count.
  - Edge: `query(vec, k)` with `k > size()` returns all rows, no crash.
  - Error: `guardDim` on a 383- or 385-length vector throws `VectorDimError`
    naming the offending `nodeId` and both dims.
  - Error: `buildVectorIndex` with one bad-length row throws at build (fail loud,
    not silently skip).
  - Parity: `query(q, 1)` agrees with the old inline linear scan's top-1 on the
    seed embeddings (proves no behavior change).
- **Verification:** Tests pass; resolver Pass-3 top-1 unchanged on seed data.

### U3 — `embedQuery` on the `Embedder` interface

- **Goal:** Name the query-side embedding path (vs document-side), so the async
  resolver can use the real backend. Closes G2 (the embedder half).
- **Files:**
  - Modify: `src/lib/graph/embeddings.ts`
  - Modify (test): `src/lib/graph/embeddings.test.ts`
- **Approach:** Add `embedQuery(text: string): Promise<Float32Array>` to
  `Embedder`. Default impl on `LocalEmbedder` = `embed([text])[0]` (same vectors
  as documents today — the asymmetry seam exists but both sides are MiniLM for
  now, mirroring `futurefit`'s structure before they diverged providers).
  `getOfflineEmbedder()` and any test doubles get the same method
  (hashed). Guard the output length via `guardDim` (U2) before returning.
- **Patterns to follow:** `futurefit` `embed_documents`/`embed_query` asymmetry
  in `api/app/embeddings/base.py` — adopt the *named split*, keep one model.
- **Test scenarios:**
  - Happy: `embedQuery("left knee")` returns an `EMBED_DIM` unit vector.
  - Happy (offline): offline embedder's `embedQuery` is deterministic and equals
    `hashedEmbed` of the same text (test path unchanged).
  - Edge: empty string → a valid (zero-or-defined) `EMBED_DIM` vector, no throw.
  - Parity: `embedQuery(t)` equals `embed([t])[0]` for the local backend (proves
    no divergence introduced yet).
- **Verification:** Tests pass; existing embeddings tests still green.

### U4 — `resolveAsync` (semantic Pass 3 via the index)

- **Goal:** The async resolve path that uses the real query embedding + the
  vector index. Closes G2 (the resolver half).
- **Files:**
  - Modify: `src/lib/graph/resolver.ts`
  - Modify (test): `src/lib/graph/resolver.test.ts`
- **Approach:** `createResolver` accepts an optional `vectorIndex`. Add
  `resolveAsync(term, opts)` to the `Resolver` interface: Pass 1 + Pass 2 share
  the existing `resolveOnce` internals (refactor the exact/fuzzy logic into a
  shared helper so there is **one** copy — Risk R6). Pass 3: `await
  embedder.embedQuery(term)`, then `vectorIndex.query(vec, TOP_K_CANDIDATES)`
  instead of the inline scan. Apply the **same** accept bar, margin, and
  `SAFETY_BLOCK_EMBEDDING_RESOLVE` logic. When the backend is `hashed-fallback`,
  keep the raised-bar behavior (`resolver.ts:348-351`). Sync `resolve` is left
  intact for sync callers and offline tests.
- **Execution note:** test-first. Write the parity test (sync vs async agree on
  seed terms with the offline embedder) before refactoring Pass 1/2 into the
  shared helper, so the refactor is provably behavior-preserving.
- **Patterns to follow:** The existing `resolveOnce` (`resolver.ts:273-404`) — do
  not change its decisions, only its Pass-3 vector source in the async variant.
  `futurefit` GraphRAG: vector anchors are best-effort and never gate.
- **Test scenarios:**
  - Happy: `resolveAsync("quadricep")` resolves to `muscle:quads` (fuzzy tier,
    same as sync — proves Pass 1/2 untouched).
  - Happy (semantic): with a real-backend stub returning known vectors, a term
    that *only* Pass 3 can catch resolves via the index (recall tier works).
  - **Safety:** a safety-critical term (e.g. a knee synonym) that lands only on
    the embedding tier returns `unresolved`/candidates — **never** auto-resolves
    (verifies `SAFETY_BLOCK_EMBEDDING_RESOLVE` survives the async path). This is
    the single most important test in the plan.
  - Parity: for every seed alias, `resolveAsync` (offline embedder) === `resolve`
    status+node (no regression on the existing decision set).
  - Edge: `resolveAsync` with `vectorIndex` of size 0 → ABSTAIN, no crash.
- **Verification:** Full existing resolver suite green; new async tests green;
  **all existing safety-filter tests green** (the non-negotiable).

### U5 — Wire the four call sites through the kernel + async path

- **Goal:** Replace the four inline rebuild blocks with `getGraphKernel()`; use
  `resolveAsync` where the caller is already async. Closes G1 at the callers.
- **Files:**
  - Modify: `app/(app)/build/page.tsx` (lines 33-43 block)
  - Modify: `app/api/chat/route.ts` (lines 16-24 block)
  - Modify: `app/(app)/programs/page.tsx` (lines 16-25 block)
  - Modify: `app/(app)/exercises/page.tsx` (line 13 + any resolver use)
- **Approach:** Each call site: `const { graph, resolver, vectorIndex } =
  getGraphKernel(getSqlite())`. The chat route (agent tool calls) and any
  resolver use on the already-async server components switch to `resolveAsync`.
  Build page's `buildJordanPlan` keeps using the sync `resolver` unless its
  resolve calls are trivially awaitable — **prefer the smallest diff**; the
  kernel hands back both `resolve` and `resolveAsync` so callers choose. No
  behavior change to the rendered plan (snapshot guard).
- **Patterns to follow:** The current construction in each page; keep the plain-
  JSON RSC boundary intact (Risk R9 from plan 001 — graph stays server-side).
- **Test scenarios:**
  - Integration: build page renders an identical plan (snapshot) before/after.
  - Integration: chat route resolves a coach term and the agent gates identically
    to pre-change (the agent's gate decisions are unchanged).
  - Perf (smoke): second request in the same process does **not** rebuild the
    graph (assert via a kernel build-count spy === 1 after N requests).
- **Verification:** App boots, all four routes render; existing route/integration
  tests green; kernel built exactly once across multiple requests.

### U6 — `TraceSink` seam (no-op default, never throws)

- **Goal:** Runtime explainability of the resolve→traverse→gate chain. Closes G4.
- **Files:**
  - Create: `src/lib/graph/trace.ts`
  - Create (test): `src/lib/graph/trace.test.ts`
  - Modify: `src/lib/graph/resolver.ts` (emit resolve events — optional sink arg)
  - Modify: `src/lib/agent/tools.ts` (emit gate events around `gateChildExercises`)
- **Approach:** `TraceSink` interface (`event(name, data)`), `NoopTraceSink`
  default, a `withTrace(sink, fn)` wrapper that swallows sink errors. Thread an
  optional `sink` through `resolve`/`resolveAsync` and the gate call. Emit:
  `resolve.result {term, status, node, pass, confidence, safetyCritical}`,
  `traverse.walk {start, edgeType, steps}`, `gate.decision {exerciseId, allowed,
  reason}`. **Every emit is inside the never-throws wrapper.**
- **Patterns to follow:** `futurefit` `api/app/observability/trace.py` — per-
  request id, swappable, never raises into the request path.
- **Test scenarios:**
  - Happy: a recording sink captures `resolve.result` + `gate.decision` for a
    known resolve+gate.
  - **Safety/reliability:** a sink whose `event()` **throws** does NOT break the
    resolve — the result is returned normally and the throw is swallowed. This is
    the property that lets us ship a default-on seam safely.
  - Default: `NoopTraceSink` records nothing and adds no observable behavior.
- **Verification:** Tests pass; with the noop default, every existing test is
  unchanged (the seam is invisible when unused).

## 7. Risks

| # | Risk | Likelihood | Mitigation |
|---|------|-----------|------------|
| R1 | **Vector changes leak into safety decisions** (the cardinal sin) | Med | The vector index is *only* the resolver's Pass-3 recall source. The safety filter is a deterministic graph traversal that never consults the index. `SAFETY_BLOCK_EMBEDDING_RESOLVE` is preserved in `resolveAsync` (U4) and explicitly tested. **Every existing safety test must stay green** — this is the gating verification for the whole plan. |
| R2 | Stale cache serves an old graph after re-seed | Low | `resetGraphKernel()` is called by the seed script; dev server restart gives a fresh process. Documented single-writer assumption. No silent TTL to reason about. |
| R3 | Memoized kernel in dev hides a seed change mid-session | Low | Seed script calls `resetGraphKernel()`; document "re-seed → the running process must `resetGraphKernel()` or restart." Surfaced in the kernel module doc-comment. |
| R4 | `resolveAsync` and `resolve` silently diverge in decisions | Med | Pass 1/2 logic is refactored into **one** shared helper (not copied). A parity test asserts sync === async (status+node) across every seed alias with the offline embedder. Only the Pass-3 vector source differs by design. |
| R5 | A trace sink throws and breaks a request | Med | `withTrace` wraps every emit; a throwing sink is explicitly unit-tested to not break resolve (U6). Default is no-op. |
| R6 | `cosine` / Pass-1-2 logic duplicated between resolver and index | Med | Extract `cosine` to a shared util (or re-export); refactor exact/fuzzy into one helper used by both `resolve` and `resolveAsync`. No copy-paste of decision logic. |
| R7 | Building HNSW now would be premature complexity | High (if pursued) | **Not building it.** D3 ships brute-force-behind-interface; HNSW is §9. The interface makes it a later isolated swap. |
| R8 | Async resolve adds latency on the chat path | Low | `embedQuery` is local MiniLM (already loaded for seed) or hashed (instant). The index query is top-k over a small set. Net: one model inference per resolve, on an already-async route. Trace timing (U6) can confirm. |

## 8. Dependency Graph

```mermaid
graph TD
  U2["U2: VectorIndex + guardDim"] --> U1["U1: Graph kernel (cached)"]
  U3["U3: embedQuery"] --> U4["U4: resolveAsync"]
  U2 --> U4
  U1 --> U4
  U1 --> U5["U5: Wire 4 call sites"]
  U1 --> U6["U6: TraceSink seam"]
  U4 --> U5
  U6 --> U5
```

Parallelizable: **U2 ∥ U3** first. Then **U1** (needs U2). Then **U4 ∥ U6**
(both need U1; U4 also needs U2+U3). **U5** last (needs the final kernel surface +
resolveAsync + trace).

## 9. Production-Scale Follow-Up (documented, NOT built here)

These are the seams this plan deliberately *shapes* so the production path is a
swap, not a rewrite. Each maps to a `futurefit` pattern we've mirrored at MVP
scale.

| Future capability | The seam this plan leaves | futurefit reference |
|-------------------|---------------------------|---------------------|
| **External vector DB (Qdrant / pgvector)** | `VectorIndex` interface (U2). A `QdrantVectorIndex` implements the same `query(vec,k)` — no resolver/kernel changes. | `db.index.vector.queryNodes` in `api/app/graph/queries.py` |
| **In-process HNSW** (`hnswlib-node`) | Same `VectorIndex` seam. Swap `BruteForceVectorIndex` → `HnswVectorIndex` when scan latency (traced via U6) justifies it. | native Neo4j vector index |
| **Hosted embeddings (Voyage / OpenAI)** | `Embedder` + the `embed_documents`/`embed_query` split (U3). A new provider implements `embed`/`embedQuery`; `guardDim` already enforces the dim contract. | `get_embeddings(settings)` factory in `api/app/embeddings/__init__.py` |
| **Per-member graph isolation / multi-tenant** | `getGraphKernel(sqlite)` is keyed by process today; the documented single-DB assumption is the explicit place to add a tenant key. | per-tenant index partitioning |
| **Real trace backend (OTel / Langfuse)** | `TraceSink` interface (U6). Implement `OtelTraceSink`; the never-throws wrapper and event shape are already in place. | `api/app/observability/trace.py` |
| **`EMBED_DIM` provider switch** | `EMBED_DIM` is the single declared constant threaded through `guardDim`, the index `dim`, and the seed. Changing providers is changing one constant + re-seed. | `EMBED_DIM` in `api/app/config.py` |

**Explicit non-promise:** none of the above is in this plan's scope or test
matrix. They are listed to prove the MVP-local seams are the *right* seams — so a
reviewer can confirm we are not building a dead-end.

## 10. Deferred to Implementation

- Whether `buildJordanPlan` (U5) is worth converting to `resolveAsync` or should
  keep the sync `resolver` — decide by the diff size at implementation time; both
  are exposed by the kernel.
- Exact `TraceSink` event field set — start with the §6/U6 list, extend only if a
  real debugging session wants more.
- Whether `cosine` extraction lands in a new `src/lib/graph/vector-math.ts` or is
  re-exported from `resolver.ts` — implementer's call (Risk R6 is satisfied
  either way as long as there is one copy).
