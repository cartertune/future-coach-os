/**
 * U4 — the 3-pass concept resolver (exact → fuzzy → embedding → ABSTAIN).
 *
 * The front door to all graph reasoning: free coach text → a canonical graph
 * node, with explicit confidence thresholds and a fail-safe ABSTAIN path. The
 * resolver NEVER silently guesses — a term it cannot confidently place is
 * returned as `unresolved` (top-3 candidates for the coach to pick from) rather
 * than a low-confidence resolve. (PRD Success #7, Risk R12.)
 *
 * Three passes, all on a similarity scale where 1.0 = identical, 0.0 = unrelated:
 *   Pass 1 EXACT     — normalized string equality against the alias lookup.
 *   Pass 2 FUZZY     — Fuse.js over alias labels; Fuse score is INVERTED
 *                      (0 = perfect), so we compare `(1 - fuseScore)`.
 *   Pass 3 EMBEDDING — cosine of the query embedding vs the seeded concept
 *                      embeddings; only runs on a fuzzy miss (the recall tier).
 *
 * Safety-critical bias: injuries/joints — and any node in an active member
 * constraint — must clear HIGHER bars (`SAFETY_*` in resolver-config). A
 * medically-loaded term we are not confident about is surfaced to the coach,
 * never auto-resolved. Equipment/movement terms use the normal (lower) bars.
 *
 * Pure module: imports nothing from Next/React, fully Vitest-importable.
 */

import Fuse from "fuse.js";
import type { KnowledgeGraph } from "./knowledge-graph";
import { hashedEmbed as hashedEmbedFn, EMBED_DIM, type Embedder } from "./embeddings";
import { SKOS_MAPS } from "./ontology/skos-maps";
import type { GraphNode, NodeType } from "./types";
import { RESOLVER_CONFIG, type ResolverConfig } from "./resolver-config";
import { cosine } from "./vector-math";
import { guardDim, type VectorIndex } from "./vector-index";
import { safeEmit, type TraceSink } from "./trace";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** A precomputed concept embedding (one row of the `embeddings` table). */
export interface ConceptEmbedding {
  nodeId: string;
  vector: Float32Array;
}

/** A scored candidate surfaced for coach disambiguation. */
export interface Candidate {
  node: GraphNode;
  /** Similarity in [0, 1] (1 = best). */
  score: number;
  /** Which pass produced this candidate's score. */
  pass: ResolvePass;
}

export type ResolvePass = "exact" | "fuzzy" | "embedding";

/**
 * Discriminated union return. The caller narrows on `status`:
 *   - resolved          — a confident single match.
 *   - ambiguous         — two+ concepts within the margin; ask the coach.
 *   - unresolved        — nothing cleared the bar (ABSTAIN); top-3 to choose from.
 *   - failed_to_resolve — bounded disambiguation gave up after N attempts.
 */
export type ResolveResult =
  | { status: "resolved"; node: GraphNode; pass: ResolvePass; confidence: number; safetyCritical: boolean }
  | { status: "ambiguous"; candidates: Candidate[]; safetyCritical: boolean }
  | { status: "unresolved"; candidates: Candidate[]; safetyCritical: boolean }
  | { status: "failed_to_resolve"; term: string; attempts: number };

export interface ResolveOptions {
  /**
   * Node ids that are part of an active member constraint (e.g. the injured
   * joint). Terms resolving to these are treated as safety-critical regardless
   * of node type.
   */
  activeConstraintNodes?: ReadonlySet<string>;
  /**
   * Optional observability sink (B-U6). When present, the resolver emits a
   * `resolve.result` event with the outcome. Emits are wrapped (`safeEmit`) so a
   * throwing sink can never break a resolve. Defaults to no tracing.
   */
  sink?: TraceSink;
}

export interface Resolver {
  resolve(term: string, opts?: ResolveOptions): ResolveResult;
  /**
   * The async resolve path (B-U4). Pass 1 (exact) and Pass 2 (fuzzy) are
   * IDENTICAL to `resolve` (a shared helper — no divergence). Pass 3 differs only
   * in its vector source: it `await`s the real `embedder.embedQuery(term)` (a
   * semantic query vector when the transformers backend is live) and queries the
   * vector index, instead of the sync hashed-fallback scan. Every threshold, the
   * safety bias, and SAFETY_BLOCK_EMBEDDING_RESOLVE are unchanged — a
   * safety-critical term still never auto-resolves on the embedding tier.
   */
  resolveAsync(term: string, opts?: ResolveOptions): Promise<ResolveResult>;
  /**
   * Bounded disambiguation primitive (the agent in U9 drives the real coach
   * loop). `attempt` is 1-based. When a safety-critical term is still
   * unresolved/ambiguous AND `attempt >= MAX_DISAMBIGUATION_ATTEMPTS`, returns
   * `failed_to_resolve` — never auto-picking a candidate. If a later attempt's
   * text (the coach's clarifying reply) IS resolvable, it resolves normally.
   */
  resolveWithDisambiguation(
    term: string,
    coachReply: string | undefined,
    attempt: number,
    opts?: ResolveOptions,
  ): ResolveResult;
}

export interface CreateResolverArgs {
  graph: KnowledgeGraph;
  embeddings: ConceptEmbedding[];
  embedder: Embedder;
  config?: ResolverConfig;
  /**
   * Optional vector index for the semantic Pass-3 query path (`resolveAsync`,
   * U4). When omitted, `resolveAsync` falls back to a linear scan over
   * `embeddings`. The sync `resolve` never uses it.
   */
  vectorIndex?: VectorIndex;
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/**
 * Filler words that carry no concept signal. Coaches phrase requests naturally
 * ("the left knee", "my hamstring please") and these stopwords would otherwise
 * tank the fuzzy score against a clean concept label, pushing a legitimate match
 * below the (especially safety-critical) accept bar. We drop them during
 * normalization so phrasing doesn't change which concept resolves.
 */
const STOPWORDS: ReadonlySet<string> = new Set([
  "the",
  "a",
  "an",
  "my",
  "her",
  "his",
  "their",
  "your",
  "please",
  "of",
  "for",
  "to",
  "is",
  "are",
  "it",
  "that",
  "this",
]);

/**
 * Normalize for matching: lowercase, strip punctuation, drop filler stopwords,
 * collapse whitespace. Stopword stripping is skipped if it would empty the
 * string (so a query that is itself a stopword still has something to match).
 */
function normalize(s: string): string {
  const base = s
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!base) return "";
  const kept = base.split(" ").filter((w) => !STOPWORDS.has(w));
  return kept.length > 0 ? kept.join(" ") : base;
}

/** One searchable alias: a surface term pointing at a concept node. */
interface AliasEntry {
  /** The normalized surface form fuzzy/exact match against. */
  norm: string;
  /** The original (pre-normalized) label, for Fuse readability. */
  label: string;
  nodeId: string;
}

/** Node types that are inherently safety-critical (medical). */
const SAFETY_CRITICAL_TYPES: ReadonlySet<NodeType> = new Set<NodeType>([
  "injury",
  "joint",
]);

/**
 * Curated aliases — common coach/member vocabulary that the catalog's canonical
 * labels don't spell out. The catalog says "quads"; people say "quadriceps".
 * These are deliberate domain synonyms (the plan's "canonical label + SNOMED
 * synonyms + curated aliases"), each pointing at a canonical node-id builder so
 * they survive the seed's id scheme. Pure data — easy to extend and audit.
 */
const CURATED_ALIASES: ReadonlyArray<{ term: string; nodeId: string }> = [
  // muscles — full-word synonyms. "quadriceps" is the alias; the common typo
  // "quadricep" (missing s) then resolves to quads at the FUZZY tier off this
  // alias, which is the behavior the resolver tests pin.
  { term: "quadriceps", nodeId: "muscle:quads" },
  { term: "glutes muscle", nodeId: "muscle:glutes" },
  { term: "hamstring", nodeId: "muscle:hamstrings" },
  { term: "calf", nodeId: "muscle:calves" },
  { term: "bicep", nodeId: "muscle:biceps" },
  { term: "tricep", nodeId: "muscle:triceps" },
  { term: "deltoid", nodeId: "muscle:deltoids" },
];

export function createResolver({
  graph,
  embeddings,
  embedder,
  config = RESOLVER_CONFIG,
  vectorIndex,
}: CreateResolverArgs): Resolver {
  // --- Build the alias lookup: every node label + every SKOS surface term. ---
  const aliases: AliasEntry[] = [];
  const exactMap = new Map<string, string>(); // normalized term -> nodeId (first writer wins)

  function addAlias(label: string, nodeId: string): void {
    const norm = normalize(label);
    if (!norm) return;
    aliases.push({ norm, label, nodeId });
    if (!exactMap.has(norm)) exactMap.set(norm, nodeId);
  }

  for (const node of graph.allNodes()) {
    // The resolver resolves CONCEPTS (muscles, joints, equipment, patterns,
    // injuries), not exercises — exercises are looked up by id (handleQuery*
    // checks the literal id) and listed by list_safe_exercises, not fuzzy-matched
    // by name. Indexing exercise labels lets a query like "kettlebells" tie the
    // `Kettlebell` equipment node against "Kettlebell Swing"/"Kettlebell Halo"
    // and flip a clean resolution to ambiguous as the catalog grows. Exclude them
    // from the exact/fuzzy index so concept resolution stays stable regardless of
    // catalog size. (Pass 3 / embeddings still includes exercise vectors, but its
    // 0.9 accept bar makes an exercise winning a concept query a rare tail case.)
    if (node.type === "exercise") continue;
    addAlias(node.label, node.id);
    // Curated aliases / synonyms carried on node props, if any.
    const propAliases = (node.props?.aliases ?? node.props?.synonyms) as
      | string[]
      | undefined;
    if (Array.isArray(propAliases)) {
      for (const a of propAliases) if (typeof a === "string") addAlias(a, node.id);
    }
  }

  // SKOS terms bridge plain anatomy words to SNOMED concept nodes. Only add a
  // term if its target concept node actually exists in the graph.
  for (const m of SKOS_MAPS) {
    if (graph.node(m.snomedCode)) addAlias(m.term, m.snomedCode);
  }

  // Curated domain aliases (coach vocabulary the catalog doesn't spell out).
  for (const a of CURATED_ALIASES) {
    if (graph.node(a.nodeId)) addAlias(a.term, a.nodeId);
  }

  // Fuse over the alias surface forms. Fuse score is inverted (0 = perfect).
  const fuse = new Fuse(aliases, {
    keys: ["norm"],
    includeScore: true,
    threshold: 0.6, // generous recall; we apply the real accept bar ourselves
    ignoreLocation: true,
    minMatchCharLength: 2,
  });

  // Guard every concept vector at construction (fail loud) so the LIVE sync
  // Pass-3 scan (scanBest, which reads embById directly) gets the same
  // dimension safety as the vector index — a wrong-width vector throws a named
  // VectorDimError instead of silently producing garbage cosine.
  const embById = new Map<string, Float32Array>();
  for (const e of embeddings) embById.set(e.nodeId, guardDim(e.vector, EMBED_DIM, e.nodeId));

  // --- helpers ---
  function isSafetyCritical(nodeId: string, active?: ReadonlySet<string>): boolean {
    const node = graph.node(nodeId);
    if (node && SAFETY_CRITICAL_TYPES.has(node.type)) return true;
    if (active?.has(nodeId)) return true;
    return false;
  }

  /** Best-effort candidates for the ABSTAIN/ambiguous display (fuzzy-ranked). */
  function topCandidates(term: string, k: number): Candidate[] {
    const norm = normalize(term);
    const hits = fuse.search(norm).slice(0, k * 2);
    const seen = new Set<string>();
    const out: Candidate[] = [];
    for (const h of hits) {
      const nodeId = h.item.nodeId;
      if (seen.has(nodeId)) continue;
      const node = graph.node(nodeId);
      if (!node) continue;
      seen.add(nodeId);
      out.push({ node, score: 1 - (h.score ?? 1), pass: "fuzzy" });
      if (out.length >= k) break;
    }
    return out;
  }

  /**
   * Passes 1 + 2 (exact, fuzzy) — IDENTICAL across the sync and async paths, so
   * they live in ONE place (Risk R4). Returns a decided ResolveResult, or null
   * to signal "fall through to Pass 3 (embedding)".
   */
  function tryExactFuzzy(term: string, opts?: ResolveOptions): ResolveResult | null {
    const active = opts?.activeConstraintNodes;
    const norm = normalize(term);
    if (!norm) {
      return { status: "unresolved", candidates: [], safetyCritical: false };
    }

    // ---- Pass 1: EXACT ----
    const exactId = exactMap.get(norm);
    if (exactId) {
      const node = graph.node(exactId);
      if (node) {
        return {
          status: "resolved",
          node,
          pass: "exact",
          confidence: config.EXACT,
          safetyCritical: isSafetyCritical(node.id, active),
        };
      }
    }

    // ---- Pass 2: FUZZY ----
    const fuseHits = fuse.search(norm);
    if (fuseHits.length > 0) {
      // Collapse to best score per node so two aliases of the same node don't
      // look like two competing concepts.
      const bestByNode = new Map<string, number>();
      for (const h of fuseHits) {
        const sim = 1 - (h.score ?? 1);
        const prev = bestByNode.get(h.item.nodeId);
        if (prev === undefined || sim > prev) bestByNode.set(h.item.nodeId, sim);
      }
      const ranked = [...bestByNode.entries()]
        .map(([nodeId, sim]) => ({ nodeId, sim }))
        .sort((a, b) => b.sim - a.sim);

      const top = ranked[0];
      const topNode = graph.node(top.nodeId);
      if (topNode) {
        const safety = isSafetyCritical(topNode.id, active);
        const acceptBar = safety ? config.SAFETY_FUZZY_ACCEPT : config.FUZZY_ACCEPT;
        const marginBar = safety ? config.SAFETY_FUZZY_MARGIN : config.FUZZY_MARGIN;
        const second = ranked[1]?.sim ?? 0;
        const margin = top.sim - second;

        if (top.sim >= acceptBar) {
          if (margin >= marginBar) {
            return {
              status: "resolved",
              node: topNode,
              pass: "fuzzy",
              confidence: top.sim,
              safetyCritical: safety,
            };
          }
          // Strong match but a near-tie: ask rather than guess.
          return {
            status: "ambiguous",
            candidates: ranked.slice(0, config.TOP_K_CANDIDATES).flatMap((r) => {
              const n = graph.node(r.nodeId);
              return n ? [{ node: n, score: r.sim, pass: "fuzzy" as const }] : [];
            }),
            safetyCritical: safety,
          };
        }
      }
    }

    return null; // fall through to Pass 3
  }

  /**
   * Pass 3 DECISION — shared by both paths. Given an already-computed nearest
   * neighbor (`bestId`, `bestSim`) it applies the accept bar + the safety block.
   * Only the way the neighbor is FOUND differs between sync (hashed scan) and
   * async (semantic embedQuery + vector index); the decision is one copy.
   */
  function decideFromNeighbor(
    term: string,
    best: { nodeId: string; sim: number } | null,
    embedAccept: number,
    opts?: ResolveOptions,
  ): ResolveResult {
    const active = opts?.activeConstraintNodes;
    if (best && best.sim >= embedAccept) {
      const node = graph.node(best.nodeId);
      if (node) {
        const safety = isSafetyCritical(node.id, active);
        // Safety-critical terms NEVER auto-resolve on the embedding tier alone (a
        // mere semantic neighbor is not enough to silently pick a medical
        // concept) — surface as candidates instead. PRESERVED in both paths.
        if (safety && config.SAFETY_BLOCK_EMBEDDING_RESOLVE) {
          return {
            status: "unresolved",
            candidates: topCandidates(term, config.TOP_K_CANDIDATES),
            safetyCritical: true,
          };
        }
        return {
          status: "resolved",
          node,
          pass: "embedding",
          confidence: best.sim,
          safetyCritical: safety,
        };
      }
    }
    // ---- ABSTAIN ----
    const candidates = topCandidates(term, config.TOP_K_CANDIDATES);
    const safety = candidates.some((c) => isSafetyCritical(c.node.id, active));
    return { status: "unresolved", candidates, safetyCritical: safety };
  }

  /**
   * The Pass-3 accept bar. The hashed-fallback embedder is character-n-gram
   * based, NOT semantic, so its cosine on short labels is noisy; when that
   * backend is active we raise the bar well above the noise floor so Pass 3 only
   * fires on a genuinely strong overlap. The real (transformers) backend uses the
   * configured EMBED_ACCEPT.
   */
  function passThreeBar(): number {
    return embedder.backend === "hashed-fallback"
      ? Math.max(config.EMBED_ACCEPT, 0.9)
      : config.EMBED_ACCEPT;
  }

  /** Argmax cosine of a query vector over the cached concept embeddings. */
  function scanBest(queryVec: Float32Array): { nodeId: string; sim: number } | null {
    let bestId: string | null = null;
    let bestSim = -Infinity;
    for (const [nodeId, vec] of embById) {
      const sim = cosine(queryVec, vec);
      if (sim > bestSim) {
        bestSim = sim;
        bestId = nodeId;
      }
    }
    return bestId ? { nodeId: bestId, sim: bestSim } : null;
  }

  function resolveOnce(term: string, opts?: ResolveOptions): ResolveResult {
    const decided = tryExactFuzzy(term, opts);
    if (decided) return decided;

    // ---- Pass 3 (sync): hashed query embed + linear scan. ----
    const queryVec = trySyncEmbed(term);
    const best = queryVec && embById.size > 0 ? scanBest(queryVec) : null;
    return decideFromNeighbor(term, best, passThreeBar(), opts);
  }

  async function resolveAsyncOnce(
    term: string,
    opts?: ResolveOptions,
  ): Promise<ResolveResult> {
    const decided = tryExactFuzzy(term, opts);
    if (decided) return decided;

    // ---- Pass 3 (async): the REAL semantic query vector + the vector index. ----
    let best: { nodeId: string; sim: number } | null = null;
    if (embById.size > 0) {
      const queryVec = await embedder.embedQuery(term);
      if (vectorIndex && vectorIndex.size() > 0) {
        const [hit] = vectorIndex.query(queryVec, 1);
        best = hit ? { nodeId: hit.nodeId, sim: hit.score } : null;
      } else {
        // No index supplied — fall back to the same linear scan, but over the
        // semantic query vector. Same decision, just no index acceleration.
        best = scanBest(queryVec);
      }
    }
    return decideFromNeighbor(term, best, passThreeBar(), opts);
  }

  /**
   * Synchronous query embedding. The offline/hashed embedder is deterministic
   * and synchronous; we reuse its exported `hashedEmbed`. Concept embeddings in
   * offline mode were produced the same way, so cosine is meaningful. When the
   * online transformers embedder is in use, the seeded concept vectors are
   * semantic but this sync path still uses the hashed embed — acceptable because
   * Pass 3 is the recall tier and a deliberate miss stays below the bar
   * regardless. Online callers wanting semantic Pass 3 use `resolveAsync`.
   */
  function trySyncEmbed(term: string): Float32Array | null {
    try {
      return hashedEmbedFn(term);
    } catch {
      return null;
    }
  }

  /** Emit a `resolve.result` trace event for a finished resolve (never throws). */
  function traceResult(term: string, result: ResolveResult, sink?: TraceSink): void {
    safeEmit(sink, "resolve.result", {
      term,
      status: result.status,
      node: result.status === "resolved" ? result.node.id : undefined,
      pass: result.status === "resolved" ? result.pass : undefined,
      confidence: result.status === "resolved" ? result.confidence : undefined,
      safetyCritical: "safetyCritical" in result ? result.safetyCritical : undefined,
    });
  }

  function resolve(term: string, opts?: ResolveOptions): ResolveResult {
    const result = resolveOnce(term, opts);
    traceResult(term, result, opts?.sink);
    return result;
  }

  async function resolveAsync(
    term: string,
    opts?: ResolveOptions,
  ): Promise<ResolveResult> {
    const result = await resolveAsyncOnce(term, opts);
    traceResult(term, result, opts?.sink);
    return result;
  }

  function resolveWithDisambiguation(
    term: string,
    coachReply: string | undefined,
    attempt: number,
    opts?: ResolveOptions,
  ): ResolveResult {
    // Resolve against the most specific text we have: a clarifying reply, if
    // given, otherwise the original term.
    const text = coachReply && normalize(coachReply) ? coachReply : term;
    const result = resolveOnce(text, opts);

    if (result.status === "resolved") return result;

    // Not resolved. If we are at/over the attempt cap AND the term is
    // safety-critical (or the result flagged it), give up — never auto-pick.
    const safety =
      "safetyCritical" in result ? result.safetyCritical : isSafetyCritical(term, opts?.activeConstraintNodes);
    if (attempt >= config.MAX_DISAMBIGUATION_ATTEMPTS && safety) {
      return { status: "failed_to_resolve", term, attempts: attempt };
    }
    return result;
  }

  return { resolve, resolveAsync, resolveWithDisambiguation };
}
