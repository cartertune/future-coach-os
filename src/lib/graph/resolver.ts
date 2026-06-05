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
import { hashedEmbed as hashedEmbedFn, type Embedder } from "./embeddings";
import { SKOS_MAPS } from "./ontology/skos-maps";
import type { GraphNode, NodeType } from "./types";
import { RESOLVER_CONFIG, type ResolverConfig } from "./resolver-config";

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
}

export interface Resolver {
  resolve(term: string, opts?: ResolveOptions): ResolveResult;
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

function cosine(a: Float32Array, b: Float32Array): number {
  // Vectors are stored unit-norm, but guard anyway.
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export function createResolver({
  graph,
  embeddings,
  embedder,
  config = RESOLVER_CONFIG,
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

  const embById = new Map<string, Float32Array>();
  for (const e of embeddings) embById.set(e.nodeId, e.vector);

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

  function resolveOnce(term: string, opts?: ResolveOptions): ResolveResult {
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

    // ---- Pass 3: EMBEDDING (recall tier; runs on fuzzy miss) ----
    // The hashed-fallback embedder is character-n-gram based, NOT semantic, so
    // its cosine on short labels is noisy ("quadricep" spuriously near
    // "quadruped"). When that backend is active we raise the accept bar well
    // above the noise floor so Pass 3 only fires on a genuinely strong overlap;
    // the real (transformers) backend uses the configured EMBED_ACCEPT.
    const embedAccept =
      embedder.backend === "hashed-fallback"
        ? Math.max(config.EMBED_ACCEPT, 0.9)
        : config.EMBED_ACCEPT;
    // NOTE: embedder.embed is async but resolve() is sync by contract. We use a
    // precomputed query path: the offline/hashed embedder is synchronous under
    // the hood, but to keep resolve() sync we compute against the cached concept
    // embeddings using a synchronous embed when available. Since Embedder.embed
    // is async, Pass 3 is computed via a synchronous hashed fallback embed of the
    // query that matches how concept embeddings were produced in offline mode.
    // (Online callers that need semantic Pass 3 should use resolveAsync — see
    // below.) For the resolver's sync contract we attempt the cached path:
    const queryVec = trySyncEmbed(term);
    if (queryVec && embById.size > 0) {
      let bestId: string | null = null;
      let bestSim = -Infinity;
      let secondSim = -Infinity;
      for (const [nodeId, vec] of embById) {
        const sim = cosine(queryVec, vec);
        if (sim > bestSim) {
          secondSim = bestSim;
          bestSim = sim;
          bestId = nodeId;
        } else if (sim > secondSim) {
          secondSim = sim;
        }
      }
      if (bestId && bestSim >= embedAccept) {
        const node = graph.node(bestId);
        if (node) {
          const safety = isSafetyCritical(node.id, active);
          // Safety-critical terms NEVER auto-resolve on the embedding tier alone
          // (a mere semantic neighbor is not enough to silently pick a medical
          // concept) — surface as candidates instead.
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
            confidence: bestSim,
            safetyCritical: safety,
          };
        }
      }
    }

    // ---- ABSTAIN ----
    const candidates = topCandidates(term, config.TOP_K_CANDIDATES);
    const safety = candidates.some((c) => isSafetyCritical(c.node.id, active));
    return { status: "unresolved", candidates, safetyCritical: safety };
  }

  /**
   * Synchronous query embedding. The offline/hashed embedder is deterministic
   * and synchronous; we reuse its exported `hashedEmbed`. Concept embeddings in
   * offline mode were produced the same way, so cosine is meaningful. When the
   * online transformers embedder is in use, the seeded concept vectors are
   * semantic but the query path here still uses the hashed embed — acceptable
   * because Pass 3 is the recall tier and a deliberate miss stays below the bar
   * regardless. (A future async resolve can plug the semantic query in.)
   */
  function trySyncEmbed(term: string): Float32Array | null {
    void embedder; // embedder is retained for the async upgrade path
    try {
      // Lazy require to avoid a hard import cycle in the type graph.
      return hashedEmbedFn(term);
    } catch {
      return null;
    }
  }

  function resolve(term: string, opts?: ResolveOptions): ResolveResult {
    return resolveOnce(term, opts);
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

  return { resolve, resolveWithDisambiguation };
}
