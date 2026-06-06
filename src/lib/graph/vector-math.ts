/**
 * Shared vector math — the ONE copy of cosine similarity (Risk R6).
 *
 * Previously `cosine` lived privately inside resolver.ts. The vector index (U2)
 * needs the identical computation, so it is extracted here and imported by both
 * the resolver and the index. No behavior change: same formula, same zero-magnitude
 * guard.
 */

/**
 * Cosine similarity of two vectors in [-1, 1] (≈[0, 1] for the unit-norm label
 * embeddings we store). Compares over the shorter length defensively and returns
 * 0 when either vector has zero magnitude.
 */
export function cosine(a: Float32Array, b: Float32Array): number {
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
