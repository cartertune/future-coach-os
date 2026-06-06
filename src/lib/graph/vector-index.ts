/**
 * B-U2 — the vector index seam + fail-loud dimension guard.
 *
 * Closes the structural half of gap G3 (the resolver's Pass-3 linear cosine
 * scan, rebuilt per request, with no dimension check). The index lives behind an
 * interface so a later in-process HNSW (`hnswlib-node`) or an external Qdrant /
 * pgvector backend can drop in with ZERO caller changes — that swap is the
 * documented production-scale follow-up, not this unit.
 *
 * The active implementation is an explicit brute-force cosine scan (the same math
 * the resolver did inline) — built ONCE behind the interface and returning the
 * top-k so the resolver keeps its margin/ambiguity logic. At seed scale a linear
 * scan is genuinely fine; the durable wins here are the SEAM and the GUARD.
 *
 * `guardDim` is adopted from futurefit's `guard_dim`: a wrong-dimension vector
 * currently produces a silently meaningless cosine (cosine compares over the
 * shorter length). We fail loud at the index boundary instead — a dimension
 * mismatch becomes a named startup error, not garbage similarity.
 */

import { cosine } from "./vector-math";
import { EMBED_DIM } from "./embeddings";
import type { ConceptEmbedding } from "./resolver";

/** A scored nearest-neighbor hit (similarity in [0, 1], 1 = best). */
export interface VectorHit {
  nodeId: string;
  score: number;
}

/**
 * The vector-search seam. Today a brute-force cosine scan; tomorrow an HNSW or
 * external-DB backend implementing the same three members.
 */
export interface VectorIndex {
  /** The declared embedding dimension — always EMBED_DIM. */
  readonly dim: number;
  /** The top-k nearest neighbors of `vec` by cosine, best first. */
  query(vec: Float32Array, k: number): VectorHit[];
  /** The number of indexed vectors. */
  size(): number;
}

/** Thrown when a vector's length does not match the expected dimension. */
export class VectorDimError extends Error {
  constructor(
    readonly got: number,
    readonly expected: number,
    readonly nodeId?: string,
  ) {
    super(
      `vector dimension mismatch${nodeId ? ` for "${nodeId}"` : ""}: ` +
        `got ${got}, expected ${expected}`,
    );
    this.name = "VectorDimError";
  }
}

/**
 * Fail-loud dimension check. Returns the vector unchanged when its length equals
 * `expected`; throws `VectorDimError` (naming the offending node + both dims)
 * otherwise. Called on every row at index build and on every query embedding
 * before it touches the index.
 */
export function guardDim(
  vec: Float32Array,
  expected: number = EMBED_DIM,
  nodeId?: string,
): Float32Array {
  if (vec.length !== expected) {
    throw new VectorDimError(vec.length, expected, nodeId);
  }
  return vec;
}

/** The brute-force-over-all-rows implementation. Built once; behind the seam. */
class BruteForceVectorIndex implements VectorIndex {
  readonly dim = EMBED_DIM;
  private readonly rows: ConceptEmbedding[];

  constructor(rows: ConceptEmbedding[]) {
    // Guard every row at build time — fail loud before any query trusts a vector.
    for (const r of rows) guardDim(r.vector, EMBED_DIM, r.nodeId);
    this.rows = rows;
  }

  size(): number {
    return this.rows.length;
  }

  query(vec: Float32Array, k: number): VectorHit[] {
    if (k <= 0 || this.rows.length === 0) return [];
    const scored: VectorHit[] = this.rows.map((r) => ({
      nodeId: r.nodeId,
      score: cosine(vec, r.vector),
    }));
    // Sort by score desc, then nodeId asc for a stable, deterministic order.
    scored.sort((a, b) => b.score - a.score || (a.nodeId < b.nodeId ? -1 : 1));
    return scored.slice(0, k);
  }
}

/**
 * Build a vector index from concept embeddings. Throws `VectorDimError` if any
 * row has the wrong dimension (fail loud, never silently skip).
 */
export function buildVectorIndex(rows: ConceptEmbedding[]): VectorIndex {
  return new BruteForceVectorIndex(rows);
}
