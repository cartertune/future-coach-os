/**
 * U4 — tunable thresholds for the 3-pass concept resolver, in ONE place.
 *
 * Every magic number the resolver compares against lives here so the calibration
 * doc (`docs/eval/resolver-calibration.md`, Risk R12) and any future ablation can
 * import the exact values rather than re-deriving them. `resolver.ts` must never
 * hard-code a threshold — it reads them from this object.
 *
 * Similarity convention across all passes: 1.0 = identical, 0.0 = unrelated.
 *   - Pass 1 (exact):     normalized string equality → similarity 1.0.
 *   - Pass 2 (fuzzy):     Fuse.js score is INVERTED (0 = perfect), so the
 *                         resolver compares `(1 - fuseScore)` against these.
 *   - Pass 3 (embedding): cosine of unit-norm vectors, already in [-1, 1];
 *                         in practice [0, 1] for these label embeddings.
 *
 * Rationale (summarized; full justification + the ~40-term eval table live in
 * docs/eval/resolver-calibration.md):
 *   - FUZZY_ACCEPT = 0.82 — high enough that real typos/inflections of catalog
 *     and anatomy terms ("kettlebells", "quadricep", "dumbell") clear it while a
 *     coincidental partial overlap with an unrelated word does not.
 *   - FUZZY_MARGIN = 0.10 — the top candidate must beat the 2nd-best by this much
 *     or the result is AMBIGUOUS. Guards the near-tie case (e.g. "hip" sitting
 *     equidistant from "hip flexors" and "hip adductors"): we ask, never guess.
 *   - EMBED_ACCEPT = 0.60 — Pass 3 is the recall tier (it only runs on a fuzzy
 *     miss), so the bar is lower; but a deliberate miss ("flux capacitor") tops
 *     out well below 0.60 against the seeded labels, so ABSTAIN still triggers.
 *
 * Safety-critical bias (see SAFETY_* below): injuries/joints — and any node in an
 * active member constraint — must clear a HIGHER bar than equipment/movement
 * terms. A medically-loaded term we are not confident about is sent to the coach
 * for confirmation, never auto-resolved at low confidence.
 */

export interface ResolverConfig {
  /** Pass 1: normalized exact match → this confidence, returned immediately. */
  readonly EXACT: number;
  /** Pass 2: accept a fuzzy match when `(1 - fuseScore) >= FUZZY_ACCEPT`. */
  readonly FUZZY_ACCEPT: number;
  /** Pass 2: the top match must beat the 2nd-best `(1 - fuseScore)` by this much. */
  readonly FUZZY_MARGIN: number;
  /** Pass 3: accept an embedding match when cosine `>= EMBED_ACCEPT`. */
  readonly EMBED_ACCEPT: number;

  /**
   * Safety bias — the HIGHER bars a safety-critical term (injury/joint or a node
   * in an active constraint) must clear. Below these, the resolver prefers
   * ambiguous/unresolved over a low-confidence resolve.
   */
  /** Min fuzzy similarity to ACCEPT a safety-critical term at the fuzzy tier. */
  readonly SAFETY_FUZZY_ACCEPT: number;
  /** Min margin for a safety-critical fuzzy accept (stricter near-tie guard). */
  readonly SAFETY_FUZZY_MARGIN: number;
  /**
   * Safety-critical terms do NOT auto-resolve on the embedding tier alone — a
   * mere semantic-neighbor match is never enough to silently pick a medical
   * concept. An embedding-tier hit on a safety-critical term is surfaced as a
   * candidate (unresolved) for coach confirmation. Set `true` to enforce.
   */
  readonly SAFETY_BLOCK_EMBEDDING_RESOLVE: boolean;

  /** Bounded disambiguation: ABSTAIN this many times → `failed_to_resolve`. */
  readonly MAX_DISAMBIGUATION_ATTEMPTS: number;
  /** How many candidates to surface for coach disambiguation on ABSTAIN. */
  readonly TOP_K_CANDIDATES: number;
}

export const RESOLVER_CONFIG: ResolverConfig = {
  EXACT: 1.0,
  FUZZY_ACCEPT: 0.82,
  FUZZY_MARGIN: 0.1,
  EMBED_ACCEPT: 0.6,

  // Safety-critical bars — strictly tighter than the normal fuzzy bars.
  SAFETY_FUZZY_ACCEPT: 0.92,
  SAFETY_FUZZY_MARGIN: 0.15,
  SAFETY_BLOCK_EMBEDDING_RESOLVE: true,

  MAX_DISAMBIGUATION_ATTEMPTS: 2,
  TOP_K_CANDIDATES: 3,
} as const;
