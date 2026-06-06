/**
 * Concept-label embeddings (U2 + resolver Pass 3 in U4).
 *
 * The default provider is local Transformers.js (`@xenova/transformers`,
 * `Xenova/all-MiniLM-L6-v2`, 384-dim) so there is no API key and no per-request
 * cost. The provider is swappable behind the `Embedder` interface — an OpenAI
 * impl could be dropped in later (Open Question in the plan) without touching
 * callers.
 *
 * IMPORTANT offline behavior: `@xenova/transformers` downloads the model on
 * first use. In offline CI (and in our tests, which must never hit the network)
 * that download fails. Rather than break the seed, the embedder catches the
 * failure ONCE, logs a warning, and switches to a deterministic hashed
 * bag-of-chars fallback for the rest of the process. The fallback is a real,
 * stable 384-dim vector so downstream cosine math works; it is just not
 * semantically rich. The seed always completes.
 */

export const EMBED_DIM = 384;

export interface Embedder {
  /**
   * Embed a batch of DOCUMENTS (concept labels) into unit-norm Float32 vectors of
   * length EMBED_DIM. This is the seed-time/document side.
   */
  embed(texts: string[]): Promise<Float32Array[]>;
  /**
   * Embed a single QUERY into a unit-norm Float32 vector of length EMBED_DIM.
   *
   * Names the query side of the document/query asymmetry (adopted from
   * futurefit's embed_documents/embed_query). Today it produces the same vectors
   * as `embed([text])[0]` — both sides are the same model — but the named seam is
   * where a query-specific provider (or instruction-prefixed query embedding)
   * plugs in later without touching callers. `resolveAsync` (U4) calls this for
   * the semantic Pass-3 query vector.
   */
  embedQuery(text: string): Promise<Float32Array>;
  /** Which backend actually produced the most recent embeddings. */
  readonly backend: "transformers" | "hashed-fallback";
}

/**
 * A deterministic, network-free fallback embedding. Hashes character n-grams
 * into a fixed-width vector and L2-normalizes it. Not semantic, but stable and
 * good enough for the seed to complete + for tests to run offline.
 */
export function hashedEmbed(text: string): Float32Array {
  const v = new Float32Array(EMBED_DIM);
  const norm = text.toLowerCase().trim();
  // Bag of unigrams + bigrams hashed into buckets.
  const tokens: string[] = [];
  for (let i = 0; i < norm.length; i++) {
    tokens.push(norm[i]);
    if (i + 1 < norm.length) tokens.push(norm.slice(i, i + 2));
  }
  for (const tok of tokens) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % EMBED_DIM;
    v[idx] += 1;
  }
  // L2 normalize.
  let mag = 0;
  for (let i = 0; i < EMBED_DIM; i++) mag += v[i] * v[i];
  mag = Math.sqrt(mag) || 1;
  for (let i = 0; i < EMBED_DIM; i++) v[i] /= mag;
  return v;
}

/** Minimal shape of the Transformers.js feature-extraction pipeline output. */
interface FeatureExtractionOutput {
  data: Float32Array | number[];
}
type FeatureExtractor = (
  text: string,
  opts: { pooling: "mean"; normalize: boolean },
) => Promise<FeatureExtractionOutput>;

/**
 * The default embedder. Lazily loads the Transformers.js model; on any load or
 * inference failure it permanently degrades to the hashed fallback (logging
 * once) so the rest of the process never retries the network.
 */
class LocalEmbedder implements Embedder {
  public backend: "transformers" | "hashed-fallback" = "transformers";
  private pipelinePromise: Promise<FeatureExtractor> | null = null;
  private warned = false;

  private async getPipeline(): Promise<FeatureExtractor> {
    if (!this.pipelinePromise) {
      this.pipelinePromise = (async () => {
        // Dynamic import so the (heavy) dep is only pulled when actually used.
        const mod = (await import("@xenova/transformers")) as unknown as {
          pipeline: (task: string, model: string) => Promise<FeatureExtractor>;
        };
        return mod.pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2");
      })();
    }
    return this.pipelinePromise;
  }

  private fallbackToHash(reason: unknown): void {
    if (!this.warned) {
      this.warned = true;
      // eslint-disable-next-line no-console
      console.warn(
        `[embeddings] Transformers.js unavailable (${
          reason instanceof Error ? reason.message : String(reason)
        }); using deterministic hashed-fallback embeddings. ` +
          "Resolver Pass-3 recall will be reduced but the seed completes offline.",
      );
    }
    this.backend = "hashed-fallback";
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (this.backend === "hashed-fallback") {
      return texts.map(hashedEmbed);
    }
    try {
      const extractor = await this.getPipeline();
      const out: Float32Array[] = [];
      for (const text of texts) {
        const res = await extractor(text, { pooling: "mean", normalize: true });
        out.push(res.data instanceof Float32Array ? res.data : Float32Array.from(res.data));
      }
      return out;
    } catch (err) {
      this.fallbackToHash(err);
      return texts.map(hashedEmbed);
    }
  }

  async embedQuery(text: string): Promise<Float32Array> {
    // Same model as the document side today — the asymmetry is a named seam, not
    // yet a behavioral split. Guard the dimension so a provider that returns a
    // wrong-width vector fails loud rather than producing garbage cosine.
    const [v] = await this.embed([text]);
    return assertDim(v);
  }
}

/** Assert a produced vector is EMBED_DIM-wide (fail loud at the embedder edge). */
function assertDim(v: Float32Array): Float32Array {
  if (v.length !== EMBED_DIM) {
    throw new Error(
      `embedding dimension mismatch: got ${v.length}, expected ${EMBED_DIM}`,
    );
  }
  return v;
}

let _default: Embedder | null = null;

/** The process-wide default embedder (local Transformers.js, hash fallback). */
export function getEmbedder(): Embedder {
  if (!_default) _default = new LocalEmbedder();
  return _default;
}

/**
 * A purely offline embedder (always the hashed fallback). Used by tests so the
 * seed never attempts a model download. Implements the same interface.
 */
export function getOfflineEmbedder(): Embedder {
  return {
    backend: "hashed-fallback",
    embed: async (texts: string[]) => texts.map(hashedEmbed),
    embedQuery: async (text: string) => hashedEmbed(text),
  };
}

/** Top-level convenience matching the plan's `embed(texts)` signature. */
export async function embed(texts: string[]): Promise<Float32Array[]> {
  return getEmbedder().embed(texts);
}

/** Serialize a Float32Array to a Buffer for the `embeddings.vector` blob. */
export function vectorToBlob(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

/** Inverse of `vectorToBlob`. */
export function blobToVector(buf: Buffer): Float32Array {
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}
