import { describe, expect, it } from "vitest";
import {
  EMBED_DIM,
  getOfflineEmbedder,
  hashedEmbed,
} from "@/src/lib/graph/embeddings";

/**
 * B-U3 — the query-side embedding path. `embedQuery(text)` names the query side
 * of the document/query asymmetry (adopted from futurefit's
 * embed_documents/embed_query). Today both sides are the same model, so the
 * parity test pins that `embedQuery(t)` equals `embed([t])[0]` — the seam exists
 * without divergence. The output is dimension-guarded.
 */

describe("embedQuery (offline embedder)", () => {
  const embedder = getOfflineEmbedder();

  it("returns an EMBED_DIM vector", async () => {
    const v = await embedder.embedQuery("left knee");
    expect(v).toBeInstanceOf(Float32Array);
    expect(v.length).toBe(EMBED_DIM);
  });

  it("is deterministic and equals hashedEmbed for the offline backend", async () => {
    const v = await embedder.embedQuery("kettlebell swing");
    expect([...v]).toEqual([...hashedEmbed("kettlebell swing")]);
  });

  it("equals embed([t])[0] — query and document sides agree (no divergence yet)", async () => {
    const t = "romanian deadlift";
    const q = await embedder.embedQuery(t);
    const [d] = await embedder.embed([t]);
    expect([...q]).toEqual([...d]);
  });

  it("handles an empty string without throwing, returning a valid vector", async () => {
    const v = await embedder.embedQuery("");
    expect(v.length).toBe(EMBED_DIM);
  });
});
