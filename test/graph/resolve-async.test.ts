import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import {
  blobToVector,
  getOfflineEmbedder,
  type Embedder,
} from "@/src/lib/graph/embeddings";
import {
  createResolver,
  type ConceptEmbedding,
  type Resolver,
} from "@/src/lib/graph/resolver";
import { buildVectorIndex } from "@/src/lib/graph/vector-index";

/**
 * B-U4 resolveAsync tests. The async path runs Pass 1/2 identically to the sync
 * resolve (a SHARED helper — Risk R4) and uses the real embedQuery + the vector
 * index for Pass 3. The two MUST agree in decisions; only the Pass-3 vector
 * source differs by design.
 *
 * The single most important test: a safety-critical term that lands only on the
 * embedding tier must NEVER auto-resolve via the async path either —
 * SAFETY_BLOCK_EMBEDDING_RESOLVE survives the refactor.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

let graph: KnowledgeGraph;
let embedder: Embedder;
let embeddings: ConceptEmbedding[];
let resolver: Resolver;
let aliasTerms: string[];

beforeAll(async () => {
  const { db, sqlite } = createMemoryDb();
  migrate(db, { migrationsFolder: MIGRATIONS });
  await seedInto(db, sqlite, { offline: true });
  graph = KnowledgeGraph.fromDb(sqlite);
  embedder = getOfflineEmbedder();
  const rows = sqlite
    .prepare("SELECT node_id, vector FROM embeddings")
    .all() as { node_id: string; vector: Buffer }[];
  embeddings = rows.map((r) => ({ nodeId: r.node_id, vector: blobToVector(r.vector) }));
  resolver = createResolver({
    graph,
    embeddings,
    embedder,
    vectorIndex: buildVectorIndex(embeddings),
  });

  // A spread of real terms exercising exact, fuzzy, and miss paths.
  aliasTerms = [
    "kettlebell",
    "dumbbell",
    "quadricep",
    "hamstring",
    "glutes",
    "knee",
    "left knee",
    "flux capacitor", // a deliberate miss → ABSTAIN
    "zzzznotaterm",
  ];
});

describe("resolveAsync — parity with sync resolve", () => {
  it("agrees on status + resolved node for every term (offline embedder)", async () => {
    for (const term of aliasTerms) {
      const sync = resolver.resolve(term);
      const async = await resolver.resolveAsync(term);
      expect(async.status, `status mismatch for "${term}"`).toBe(sync.status);
      if (sync.status === "resolved" && async.status === "resolved") {
        expect(async.node.id, `node mismatch for "${term}"`).toBe(sync.node.id);
        expect(async.pass).toBe(sync.pass);
      }
    }
  });
});

describe("resolveAsync — Pass 1/2 are unchanged", () => {
  it('"kettlebell" resolves exactly, async', async () => {
    const r = await resolver.resolveAsync("kettlebell");
    expect(r.status).toBe("resolved");
    if (r.status === "resolved") expect(r.pass).toBe("exact");
  });

  it('"quadricep" resolves to muscle:quads at the fuzzy tier, async', async () => {
    const r = await resolver.resolveAsync("quadricep");
    expect(r.status).toBe("resolved");
    if (r.status === "resolved") expect(r.node.id).toBe("muscle:quads");
  });
});

describe("resolveAsync — the safety invariant (paramount)", () => {
  it("a safety-critical term never auto-resolves on the embedding tier", async () => {
    // "knee" and knee-adjacent injury/joint terms are safety-critical. If the
    // fuzzy tier misses and only Pass 3 fires, the result must be unresolved
    // (candidates surfaced), NEVER a silent embedding resolve.
    const active = new Set(["joint:knee"]);
    for (const term of ["knee", "kneecap", "patellar"]) {
      const r = await resolver.resolveAsync(term, { activeConstraintNodes: active });
      if (r.status === "resolved") {
        // If it resolved, it must NOT have been the embedding tier.
        expect(r.pass, `"${term}" must not embedding-resolve`).not.toBe("embedding");
      } else {
        expect(["ambiguous", "unresolved"]).toContain(r.status);
      }
    }
  });

  it("a deliberate nonsense term ABSTAINs, async", async () => {
    const r = await resolver.resolveAsync("flux capacitor");
    expect(r.status).toBe("unresolved");
  });
});

describe("resolveAsync — empty index", () => {
  it("falls back gracefully when no vector index is provided", async () => {
    const noIndex = createResolver({ graph, embeddings, embedder });
    const r = await noIndex.resolveAsync("kettlebell");
    expect(r.status).toBe("resolved"); // exact tier needs no index
  });
});

describe("resolver — sync Pass-3 scan is dimension-guarded (fail loud)", () => {
  it("createResolver throws on a wrong-dimension concept vector", () => {
    const badEmbeddings: ConceptEmbedding[] = [
      { nodeId: "muscle:quads", vector: new Float32Array(8) }, // not EMBED_DIM
    ];
    // The guard fires at construction (embById build), before any resolve can
    // silently cosine a mismatched vector on the LIVE sync path.
    expect(() =>
      createResolver({ graph, embeddings: badEmbeddings, embedder }),
    ).toThrow();
  });
});
