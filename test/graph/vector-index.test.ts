import { describe, expect, it } from "vitest";
import { EMBED_DIM } from "@/src/lib/graph/embeddings";
import {
  buildVectorIndex,
  guardDim,
  VectorDimError,
  type VectorIndex,
} from "@/src/lib/graph/vector-index";
import type { ConceptEmbedding } from "@/src/lib/graph/resolver";

/**
 * B-U2 vector-index tests. The seam (a VectorIndex behind which a brute-force
 * scan lives today and an HNSW/Qdrant backend could live later) plus the
 * fail-loud dimension guard adopted from futurefit's guard_dim. The brute-force
 * impl must agree with the resolver's old inline cosine scan on top-1, so
 * swapping it in is a no-behavior-change refactor.
 */

/** A unit vector of length EMBED_DIM with a single 1.0 at `slot`. */
function basis(slot: number): Float32Array {
  const v = new Float32Array(EMBED_DIM);
  v[slot % EMBED_DIM] = 1;
  return v;
}

/** A blend of two basis vectors, L2-normalized. */
function blend(a: number, b: number, wa: number, wb: number): Float32Array {
  const v = new Float32Array(EMBED_DIM);
  v[a % EMBED_DIM] = wa;
  v[b % EMBED_DIM] = wb;
  let mag = 0;
  for (let i = 0; i < EMBED_DIM; i++) mag += v[i] * v[i];
  mag = Math.sqrt(mag) || 1;
  for (let i = 0; i < EMBED_DIM; i++) v[i] /= mag;
  return v;
}

const rows: ConceptEmbedding[] = [
  { nodeId: "a", vector: basis(0) },
  { nodeId: "b", vector: basis(1) },
  { nodeId: "c", vector: basis(2) },
];

describe("guardDim", () => {
  it("passes a correct-length vector through unchanged", () => {
    const v = basis(0);
    expect(guardDim(v, EMBED_DIM)).toBe(v);
  });

  it("throws VectorDimError naming the offending node + both dims", () => {
    const bad = new Float32Array(EMBED_DIM - 1);
    try {
      guardDim(bad, EMBED_DIM, "muscle:quads");
      expect.unreachable("guardDim should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(VectorDimError);
      const err = e as VectorDimError;
      expect(err.got).toBe(EMBED_DIM - 1);
      expect(err.expected).toBe(EMBED_DIM);
      expect(err.message).toContain("muscle:quads");
      expect(err.message).toContain(String(EMBED_DIM));
    }
  });
});

describe("buildVectorIndex", () => {
  it("reports dim === EMBED_DIM and size === row count", () => {
    const idx = buildVectorIndex(rows);
    expect(idx.dim).toBe(EMBED_DIM);
    expect(idx.size()).toBe(3);
  });

  it("throws at build if any row has the wrong dimension (fail loud, not skip)", () => {
    const badRows: ConceptEmbedding[] = [
      ...rows,
      { nodeId: "bad", vector: new Float32Array(EMBED_DIM + 1) },
    ];
    expect(() => buildVectorIndex(badRows)).toThrow(VectorDimError);
  });

  it("queries the k nearest by cosine, ordered, scores in [0,1]", () => {
    const idx = buildVectorIndex(rows);
    // A query close to 'a' but slightly toward 'b'.
    const q = blend(0, 1, 0.9, 0.1);
    const hits = idx.query(q, 2);
    expect(hits.length).toBe(2);
    expect(hits[0].nodeId).toBe("a"); // nearest
    expect(hits[1].nodeId).toBe("b"); // 2nd
    expect(hits[0].score).toBeGreaterThan(hits[1].score);
    for (const h of hits) {
      expect(h.score).toBeGreaterThanOrEqual(0);
      expect(h.score).toBeLessThanOrEqual(1 + 1e-6);
    }
  });

  it("returns all rows when k exceeds size, without crashing", () => {
    const idx = buildVectorIndex(rows);
    const hits = idx.query(basis(0), 99);
    expect(hits.length).toBe(3);
  });

  it("handles an empty index", () => {
    const idx: VectorIndex = buildVectorIndex([]);
    expect(idx.size()).toBe(0);
    expect(idx.query(basis(0), 3)).toEqual([]);
  });

  it("top-1 agrees with a direct cosine argmax (parity with the old inline scan)", () => {
    const idx = buildVectorIndex(rows);
    const q = blend(2, 0, 0.8, 0.2); // closest to 'c'
    // Direct argmax over the same rows.
    let bestId = "";
    let best = -Infinity;
    for (const r of rows) {
      let dot = 0;
      for (let i = 0; i < EMBED_DIM; i++) dot += q[i] * r.vector[i];
      if (dot > best) {
        best = dot;
        bestId = r.nodeId;
      }
    }
    expect(idx.query(q, 1)[0].nodeId).toBe(bestId);
  });
});
