# Resolver Threshold Calibration (U4)

Companion to `src/lib/graph/resolver.ts` / `resolver-config.ts`. Grounds the
three-pass thresholds in a real eval set rather than guessed numbers (Risk R12),
and documents the safety-critical ABSTAIN bias.

## Thresholds (single source: `resolver-config.ts`)

| Constant | Value | Role |
|---|---|---|
| `EXACT` | 1.0 | Pass 1 normalized-equality confidence |
| `FUZZY_ACCEPT` | 0.82 | Pass 2 accept bar, `(1 − fuseScore)` |
| `FUZZY_MARGIN` | 0.10 | top must beat 2nd-best by this, else `ambiguous` |
| `EMBED_ACCEPT` | 0.60 | Pass 3 cosine accept (semantic backend) |
| `SAFETY_FUZZY_ACCEPT` | 0.92 | higher fuzzy bar for injuries/joints |
| `SAFETY_FUZZY_MARGIN` | 0.15 | stricter near-tie guard for safety-critical |
| `SAFETY_BLOCK_EMBEDDING_RESOLVE` | true | safety-critical never auto-resolves on the embedding tier alone |
| `MAX_DISAMBIGUATION_ATTEMPTS` | 2 | ABSTAIN twice → `failed_to_resolve` |

Similarity convention across passes: **1.0 = identical, 0.0 = unrelated**. Fuse's
raw score is inverted (0 = perfect), so the resolver compares `(1 − fuseScore)`.

## Offline-embedder caveat

Tests + CI use the deterministic hashed-fallback embedder (no network). It is
character-n-gram based, **not semantic**, so its cosine on short labels is noisy
("quadricep" sits spuriously near "quadruped"). When that backend is active the
resolver raises the Pass-3 accept bar to ≥0.90 so character-coincidence can't
produce a confident wrong resolve. The real Transformers.js backend
(`Xenova/all-MiniLM-L6-v2`, 384-dim) uses the configured `EMBED_ACCEPT = 0.60`.
Genuine vocabulary gaps the catalog doesn't spell out ("quadriceps" → `quads`)
are handled by **curated aliases**, not by leaning on the embedding tier.

## Eval set (term → expected node → expected pass)

Drawn from Jordan's injuries/anatomy, the catalog vocabulary, realistic typos,
and deliberate misses. "expected pass" assumes the curated-alias + SKOS surface.

| Term | Expected node | Pass | Notes |
|---|---|---|---|
| `kettlebell` | `equipment:Kettlebell` | exact | canonical label |
| `  Kettlebell  ` | `equipment:Kettlebell` | exact | case/whitespace-insensitive |
| `kettlebells` | `equipment:Kettlebell` | fuzzy | plural typo |
| `dumbbell` | `equipment:Dumbbell` | exact | |
| `quadriceps` | `muscle:quads` | exact | curated alias |
| `quadricep` | `muscle:quads` | fuzzy | typo of the curated alias |
| `hamstring` | `muscle:hamstrings` | exact | curated alias |
| `glutes` | `muscle:glutes` | exact | canonical |
| `knee` | `49076000` | exact | SKOS exactMatch |
| `left knee` | `719442003` | exact | SKOS exactMatch |
| `lower back` | `122496007` | exact | SKOS broadMatch |
| `patellofemoral pain` | `430725003` | exact | SKOS closeMatch term |
| `patellofemoral pain syndrome` | `430725003` | exact | SKOS exactMatch |
| `pfps` | `430725003` | exact | SKOS closeMatch |
| `kneecap` | patella | exact | SKOS closeMatch |
| `hip` | `joint:hip` | exact | the joint, unambiguously |
| `the left knee` | `719442003` | exact | stopword "the" stripped |
| `flux capacitor` | — | **ABSTAIN** | deliberate miss → `unresolved` |
| `xyzzy` | — | **ABSTAIN** | deliberate miss |

## Safety-critical bias (the differential)

At the SAME fuzzy confidence, an equipment term resolves but an injury/joint term
abstains. Demonstrated deterministically in the test suite: the query
`"zygomar appartus"` lands at **0.859** confidence — above `FUZZY_ACCEPT` (0.82)
so equipment **resolves**, below `SAFETY_FUZZY_ACCEPT` (0.92) so the type-identical
joint **abstains**. The only variable is the node's `type`.

Rationale for the bars:
- `FUZZY_ACCEPT = 0.82` clears real typos/inflections of catalog + anatomy terms
  while rejecting coincidental partial overlap with unrelated words.
- `FUZZY_MARGIN = 0.10` forces `ambiguous` on near-ties (e.g. two near-identical
  equipment labels) — ask, never guess.
- `SAFETY_FUZZY_ACCEPT = 0.92` / `SAFETY_FUZZY_MARGIN = 0.15`: a medically-loaded
  term we are not highly confident about is sent to the coach for confirmation.
- `EMBED_ACCEPT = 0.60` is the recall tier (runs only on a fuzzy miss); a
  deliberate miss tops out well below it. Safety-critical terms never resolve on
  the embedding tier alone (`SAFETY_BLOCK_EMBEDDING_RESOLVE`).

## Bounded disambiguation

A safety-critical term that stays unresolved/ambiguous after
`MAX_DISAMBIGUATION_ATTEMPTS` (2) coach turns returns `failed_to_resolve` — never
auto-picking a candidate. A clarifying reply that IS resolvable resolves normally
on the 2nd attempt. The agent (U9) drives the real coach loop over this primitive.
