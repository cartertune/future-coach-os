import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { blobToVector, getOfflineEmbedder } from "@/src/lib/graph/embeddings";
import { createResolver, type ConceptEmbedding, type Resolver } from "@/src/lib/graph/resolver";
import {
  NoopTraceSink,
  RecordingTraceSink,
  safeEmit,
  type TraceSink,
} from "@/src/lib/graph/trace";

/**
 * B-U6 trace-seam tests. The two properties that let us ship a default-on seam:
 *   1. a recording sink captures resolve.result events;
 *   2. a THROWING sink does NOT break the resolve (Risk R5 — never throws into
 *      the request path).
 * Plus: the Noop default adds no observable behavior.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

let resolver: Resolver;

beforeAll(async () => {
  const { db, sqlite } = createMemoryDb();
  migrate(db, { migrationsFolder: MIGRATIONS });
  await seedInto(db, sqlite, { offline: true });
  const graph = KnowledgeGraph.fromDb(sqlite);
  const rows = sqlite
    .prepare("SELECT node_id, vector FROM embeddings")
    .all() as { node_id: string; vector: Buffer }[];
  const embeddings: ConceptEmbedding[] = rows.map((r) => ({
    nodeId: r.node_id,
    vector: blobToVector(r.vector),
  }));
  resolver = createResolver({ graph, embeddings, embedder: getOfflineEmbedder() });
});

describe("safeEmit", () => {
  it("swallows a throwing sink (never propagates)", () => {
    const throwing: TraceSink = {
      event() {
        throw new Error("sink boom");
      },
    };
    expect(() => safeEmit(throwing, "x", {})).not.toThrow();
  });

  it("is a no-op for an undefined sink", () => {
    expect(() => safeEmit(undefined, "x", {})).not.toThrow();
  });
});

describe("resolver tracing", () => {
  it("records a resolve.result event with the outcome", () => {
    const sink = new RecordingTraceSink();
    const r = resolver.resolve("kettlebell", { sink });
    expect(r.status).toBe("resolved");
    const events = sink.named("resolve.result");
    expect(events.length).toBe(1);
    expect(events[0].data.term).toBe("kettlebell");
    expect(events[0].data.status).toBe("resolved");
    expect(events[0].data.pass).toBe("exact");
  });

  it("records on resolveAsync too", async () => {
    const sink = new RecordingTraceSink();
    await resolver.resolveAsync("quadricep", { sink });
    expect(sink.named("resolve.result").length).toBe(1);
  });

  it("a throwing sink does NOT break the resolve (the result is returned)", () => {
    const throwing: TraceSink = {
      event() {
        throw new Error("sink boom");
      },
    };
    const r = resolver.resolve("kettlebell", { sink: throwing });
    expect(r.status).toBe("resolved"); // resolve succeeded despite the throw
  });

  it("the Noop default records nothing and changes no behavior", () => {
    const withNoop = resolver.resolve("kettlebell", { sink: NoopTraceSink });
    const without = resolver.resolve("kettlebell");
    expect(withNoop.status).toBe(without.status);
  });
});
