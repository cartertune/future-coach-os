import { convertToModelMessages, type UIMessage } from "ai";
import { getSqlite } from "@/src/lib/db/client";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { buildMemberConstraints } from "@/src/lib/safety/constraints";
import { createResolver } from "@/src/lib/graph/resolver";
import { getEmbedder, blobToVector } from "@/src/lib/graph/embeddings";
import { runCoach } from "@/src/lib/agent/coach-agent";
import type { AgentContext } from "@/src/lib/agent/tools";

// better-sqlite3 + the agent are native/server-only — pin the Node runtime.
export const runtime = "nodejs";

/** Build the per-request agent context from the seeded DB. */
function buildContext(): AgentContext {
  const sqlite = getSqlite();
  const graph = KnowledgeGraph.fromDb(sqlite);
  const constraints = buildMemberConstraints(graph);
  const rows = sqlite
    .prepare("SELECT node_id, vector FROM embeddings")
    .all() as { node_id: string; vector: Buffer }[];
  const resolver = createResolver({
    graph,
    embeddings: rows.map((r) => ({ nodeId: r.node_id, vector: blobToVector(r.vector) })),
    embedder: getEmbedder(),
  });
  const memberRow = sqlite.prepare("SELECT data FROM members LIMIT 1").get() as
    | { data: string }
    | undefined;
  const member = memberRow ? JSON.parse(memberRow.data) : {};
  return { graph, constraints, resolver, member };
}

export async function POST(req: Request) {
  const { messages, viewContext }: { messages: UIMessage[]; viewContext?: string } =
    await req.json();
  const ctx = buildContext();
  const modelMessages = await convertToModelMessages(messages);
  const result = runCoach({ ctx, messages: modelMessages, viewContext });
  return result.toUIMessageStreamResponse();
}
