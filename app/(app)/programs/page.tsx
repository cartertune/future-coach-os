import { getSqlite } from "@/src/lib/db/client";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { buildMemberConstraints } from "@/src/lib/safety/constraints";
import { createResolver } from "@/src/lib/graph/resolver";
import { getEmbedder, blobToVector } from "@/src/lib/graph/embeddings";
import { buildJordanPlan } from "@/src/lib/artifact/build-plan";

export const runtime = "nodejs";

/**
 * Programs page (U13) — a thin but real read: lists the member's plan and its
 * blocks from the built artifact. (Pre-built programs are deferred follow-up work.)
 */
export default function ProgramsPage() {
  const sqlite = getSqlite();
  const graph = KnowledgeGraph.fromDb(sqlite);
  const constraints = buildMemberConstraints(graph);
  const rows = sqlite.prepare("SELECT node_id, vector FROM embeddings").all() as {
    node_id: string;
    vector: Buffer;
  }[];
  const resolver = createResolver({
    graph,
    embeddings: rows.map((r) => ({ nodeId: r.node_id, vector: blobToVector(r.vector) })),
    embedder: getEmbedder(),
  });
  const plan = buildJordanPlan({ graph, constraints, resolver });

  return (
    <div className="flex-1 overflow-y-auto bg-center-bg p-6">
      <span className="text-[9px] uppercase text-mono2" style={{ letterSpacing: "0.2em", fontFamily: "var(--font-mono)" }}>02 / PROGRAMS</span>
      <h1 className="mb-1 mt-2 text-[18px] font-extrabold text-ink">{plan.title}</h1>
      <p className="mb-5 max-w-[60ch] text-[11px] text-ink2">{plan.spec.goalSummary}</p>
      <div className="flex flex-col border border-seam" style={{ borderWidth: "var(--seam-w)" }}>
        {plan.blocks.map((b) => (
          <div key={b.id} className="grid grid-cols-[160px_1fr] border-b border-seam bg-panel" style={{ borderBottomWidth: "var(--seam-w)" }}>
            <div className="border-r border-seam2 p-3">
              <div className={`text-[13px] font-medium ${b.isCurrent ? "text-accent-ink" : "text-ink"}`}>{b.name}</div>
              <div className="text-[9px] uppercase text-ink3" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.1em" }}>{b.durationWeeks} WK · {b.weekRange}</div>
            </div>
            <div className="p-3 text-[11px] leading-[1.4] text-ink2">{b.spec.intent}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
