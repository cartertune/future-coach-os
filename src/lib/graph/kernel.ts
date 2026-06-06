/**
 * B-U1 — the cached graph kernel.
 *
 * Closes gap G1: the graph + resolver + vector index were rebuilt from SQLite on
 * EVERY request, at four call sites (build page, chat route, programs, exercises).
 * That is a full table scan + Fuse index build + alias-map build + embedding read
 * per page load and per chat turn. The seed is the only writer, so the reasoning
 * surface is constant between seed runs — a process-lifetime cache is correct and
 * is the single highest-leverage change in this plan.
 *
 * `getGraphKernel(sqlite)` builds once and returns the memoized instance for the
 * life of the process; `resetGraphKernel()` drops the memo so a re-seed (or a
 * test) gets a fresh build.
 *
 * SINGLE-DB ASSUMPTION: the kernel is keyed by process, not by member or by DB
 * handle — this app has one shared better-sqlite3 connection and one seeded
 * member. Per-member / multi-tenant isolation (a tenant key on the memo) is the
 * documented production-scale follow-up, not built here.
 */

import type Database from "better-sqlite3";
import { KnowledgeGraph } from "./knowledge-graph";
import { buildMemberConstraints, type MemberConstraints } from "../safety/constraints";
import { createResolver, type ConceptEmbedding, type Resolver } from "./resolver";
import { getEmbedder, blobToVector, type Embedder } from "./embeddings";
import { buildVectorIndex, type VectorIndex } from "./vector-index";

/** The reasoning surface, built once and shared across every request. */
export interface GraphKernel {
  graph: KnowledgeGraph;
  resolver: Resolver;
  vectorIndex: VectorIndex;
  embeddings: ConceptEmbedding[];
  constraints: MemberConstraints;
  embedder: Embedder;
}

let _kernel: GraphKernel | null = null;
let _kernelDb: Database.Database | null = null;

/**
 * Build the kernel from the DB ONCE, then return the memoized instance. The
 * first call reads all nodes/edges/embeddings, builds the vector index, and
 * creates the resolver; subsequent calls return the same object.
 *
 * Single-handle guard: the kernel is keyed by process, NOT by the `sqlite` arg.
 * If a second call passes a DIFFERENT handle, that is a programming error (it
 * would silently get the first handle's graph) — we throw rather than return the
 * wrong data. Every production call site passes the singleton `getSqlite()`, so
 * this never fires in practice; it guards a future multi-DB caller.
 */
export function getGraphKernel(sqlite: Database.Database): GraphKernel {
  if (_kernel) {
    if (_kernelDb !== sqlite) {
      throw new Error(
        "getGraphKernel: kernel already built from a different DB handle. " +
          "Call resetGraphKernel() before building from another database.",
      );
    }
    return _kernel;
  }

  const graph = KnowledgeGraph.fromDb(sqlite);
  const constraints = buildMemberConstraints(graph);
  const rows = sqlite
    .prepare("SELECT node_id, vector FROM embeddings")
    .all() as { node_id: string; vector: Buffer }[];
  const embeddings: ConceptEmbedding[] = rows.map((r) => ({
    nodeId: r.node_id,
    vector: blobToVector(r.vector),
  }));
  const vectorIndex = buildVectorIndex(embeddings);
  const embedder = getEmbedder();
  const resolver = createResolver({ graph, embeddings, embedder, vectorIndex });

  _kernel = { graph, resolver, vectorIndex, embeddings, constraints, embedder };
  _kernelDb = sqlite;
  return _kernel;
}

/**
 * Drop the memoized kernel so the next `getGraphKernel` rebuilds. Called by
 * tests (to isolate the module-global cache) and available for any future
 * in-process re-seed. NOTE: the dev/prod seed runs as a SEPARATE `tsx` process
 * and does not import this module, so a CLI re-seed is picked up by restarting
 * the server (a fresh process), not by this reset — there is no TTL to reason
 * about; a re-seed is an explicit, rare developer action.
 */
export function resetGraphKernel(): void {
  _kernel = null;
  _kernelDb = null;
}
