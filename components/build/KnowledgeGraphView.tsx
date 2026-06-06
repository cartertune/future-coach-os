"use client";

import { useMemo, useState } from "react";
import type { GraphViewNode, GraphViewEdge, GraphViewKind } from "@/src/lib/artifact/member-view";
import { useHighlight } from "./highlight-context";

/**
 * The member knowledge-graph view (U11), upgraded to a FutureFit-shaped
 * hierarchical spine — but in OUR v3c aesthetic (soft light theme, sage/signal
 * tokens, NOT FutureFit's dark blue/purple). It renders the real member subgraph
 * (member-view.ts): injury → joint/anatomy → exercise, plus goals + signals,
 * laid out left-to-right by node kind (ranked columns), with the injury → joint →
 * exercise SAFETY SPINE highlighted. Curved edges + arrowheads + a legend; the
 * node matching the highlight context's `data-target` gets the accent ring.
 * Click the expand control for a fullscreen modal.
 */

/** v3c node-kind color mapping (our tokens, not FutureFit's). */
const KIND_COLOR: Record<GraphViewKind, string> = {
  injury: "var(--red)",
  anatomy: "var(--amber)",
  exercise: "var(--accent)", // sage
  goal: "var(--green)",
  signal: "var(--ink3)",
};

/** Left-to-right rank (column) per kind: roots → anatomy → exercises. */
const KIND_RANK: Record<GraphViewKind, number> = {
  injury: 0,
  goal: 0,
  signal: 0,
  anatomy: 1,
  exercise: 2,
};

const KIND_LABEL: Record<GraphViewKind, string> = {
  injury: "Injury",
  anatomy: "Joint / anatomy",
  exercise: "Exercise",
  goal: "Goal",
  signal: "Signal",
};

interface Positioned extends GraphViewNode {
  x: number;
  y: number;
}

/** Deterministic ranked layout: columns by kind-rank, rows within a column. */
function layout(
  nodes: GraphViewNode[],
  width: number,
  height: number,
): { positioned: Positioned[]; byId: Map<string, Positioned> } {
  const cols = new Map<number, GraphViewNode[]>();
  for (const n of nodes) {
    const r = KIND_RANK[n.shape];
    (cols.get(r) ?? cols.set(r, []).get(r)!).push(n);
  }
  const rankKeys = [...cols.keys()].sort((a, b) => a - b);
  const colCount = rankKeys.length || 1;
  const padX = 30;
  const colW = (width - padX * 2) / Math.max(colCount - 1, 1);

  const positioned: Positioned[] = [];
  const byId = new Map<string, Positioned>();
  // Within a column, cluster by kind (injury → goal → signal) so same-color dots
  // group together instead of interleaving — the left "roots" column reads as
  // three distinct concepts, not one mixed run.
  const kindOrder: Record<GraphViewKind, number> = { injury: 0, goal: 1, signal: 2, anatomy: 3, exercise: 4 };
  rankKeys.forEach((rank, ci) => {
    const colNodes = [...cols.get(rank)!].sort(
      (a, b) => kindOrder[a.shape] - kindOrder[b.shape] || (a.label < b.label ? -1 : 1),
    );
    const padY = 18;
    const rowH = (height - padY * 2) / Math.max(colNodes.length, 1);
    colNodes.forEach((n, ri) => {
      const x = colCount === 1 ? width / 2 : padX + ci * colW;
      const y = padY + rowH * ri + rowH / 2;
      const p: Positioned = { ...n, x, y };
      positioned.push(p);
      byId.set(n.id, p);
    });
  });
  return { positioned, byId };
}

function GraphSvg({
  nodes,
  edges,
  width,
  height,
  big,
}: {
  nodes: GraphViewNode[];
  edges: GraphViewEdge[];
  width: number;
  height: number;
  big?: boolean;
}) {
  const { highlightedNodeId } = useHighlight();
  const { byId } = useMemo(() => layout(nodes, width, height), [nodes, width, height]);
  const r = big ? 9 : 6;
  const fontSize = big ? 8 : 6;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={big ? "100%" : undefined} xmlns="http://www.w3.org/2000/svg">
      <defs>
        <marker id="kg-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth={big ? 8 : 6} markerHeight={big ? 8 : 6} orient="auto">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--ink4)" />
        </marker>
        <marker id="kg-arrow-spine" viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth={big ? 9 : 7} markerHeight={big ? 9 : 7} orient="auto">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--red)" />
        </marker>
      </defs>

      {/* Edges — bezier curves with arrowheads at the destination RIM (not the
          node center, which the dot would occlude). The safety spine is drawn
          left-to-right (lower rank → higher rank) so arrows flow injury → joint
          → exercise, matching the column order, regardless of stored edge
          direction; it renders red + thicker. Other edges are faint hairlines. */}
      {edges.map((e, i) => {
        let a = byId.get(e.src);
        let b = byId.get(e.dst);
        if (!a || !b) return null;
        // Orient the drawn arrow toward the higher-ranked column so the flow
        // reads left → right (a `stresses` edge is stored exercise→joint).
        if (KIND_RANK[a.shape] > KIND_RANK[b.shape]) [a, b] = [b, a];
        // Stop the path at the destination dot's rim + a small gap.
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        const gap = r + 3;
        const ex = b.x - (dx / len) * gap;
        const ey = b.y - (dy / len) * gap;
        const sx = a.x + (dx / len) * (r + 1);
        const sy = a.y + (dy / len) * (r + 1);
        const mx = (sx + ex) / 2;
        const d = `M ${sx} ${sy} C ${mx} ${sy}, ${mx} ${ey}, ${ex} ${ey}`;
        return (
          <path
            key={i}
            d={d}
            fill="none"
            stroke={e.spine ? "var(--red)" : "var(--seam)"}
            strokeWidth={e.spine ? 1.4 : 0.9}
            strokeOpacity={e.spine ? 0.85 : 0.7}
            markerEnd={e.spine ? "url(#kg-arrow-spine)" : "url(#kg-arrow)"}
          />
        );
      })}

      {/* Nodes — soft filled dots colored by kind; accent ring on highlight. */}
      {nodes.map((n) => {
        const p = byId.get(n.id)!;
        const hl = highlightedNodeId === n.id;
        const color = KIND_COLOR[n.shape];
        const label = n.label.length > (big ? 22 : 13) ? n.label.slice(0, (big ? 21 : 12)) + "…" : n.label;
        return (
          <g key={n.id} data-node={n.id}>
            {hl && <circle cx={p.x} cy={p.y} r={r + 3} fill="none" stroke="var(--accent)" strokeWidth={1.5} />}
            <circle cx={p.x} cy={p.y} r={r} fill={color} stroke="var(--panel)" strokeWidth={1} />
            <text
              x={p.x}
              y={p.y + r + (big ? 9 : 7)}
              textAnchor="middle"
              style={{
                fontFamily: "var(--font-sans)",
                fontSize: `${fontSize}px`,
                fontWeight: 600,
                fill: hl ? "var(--ink)" : "var(--ink2)",
              }}
            >
              {label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function Legend({ kinds }: { kinds: GraphViewKind[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {kinds.map((k) => (
        <span key={k} className="flex items-center gap-1.5 text-[8px] uppercase text-ink3" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.08em" }}>
          <span className="h-[7px] w-[7px] rounded-full" style={{ background: KIND_COLOR[k] }} />
          {KIND_LABEL[k]}
        </span>
      ))}
      <span className="flex items-center gap-1.5 text-[8px] uppercase text-ink3" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.08em" }}>
        <span className="h-[2px] w-3 rounded-full" style={{ background: "var(--red)" }} />
        Safety spine
      </span>
    </div>
  );
}

export function KnowledgeGraphView({
  nodes,
  edges,
}: {
  nodes: GraphViewNode[];
  edges: GraphViewEdge[];
}) {
  const [full, setFull] = useState(false);
  const kinds = useMemo(() => {
    const order: GraphViewKind[] = ["injury", "anatomy", "exercise", "goal", "signal"];
    const present = new Set(nodes.map((n) => n.shape));
    return order.filter((k) => present.has(k));
  }, [nodes]);

  return (
    <div className="flex flex-col gap-2">
      <div className="relative rounded-md border border-seam bg-panel" style={{ boxShadow: "var(--shadow-card)" }}>
        <button
          onClick={() => setFull(true)}
          title="Expand"
          className="absolute right-1.5 top-1.5 z-10 flex h-5 w-5 cursor-pointer items-center justify-center rounded text-[11px] text-ink3 hover:bg-panel2 hover:text-ink"
        >
          ⤢
        </button>
        <div className="p-1">
          <GraphSvg nodes={nodes} edges={edges} width={280} height={220} />
        </div>
      </div>
      <Legend kinds={kinds} />

      {/* Fullscreen modal — the same spine, room to breathe. */}
      {full && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-8"
          style={{ background: "rgba(40,38,34,0.45)", backdropFilter: "blur(4px)" }}
          onClick={() => setFull(false)}
        >
          <div
            className="flex h-[80vh] w-[80vw] max-w-[1000px] flex-col overflow-hidden rounded-lg border border-seam bg-panel"
            style={{ boxShadow: "var(--shadow-pop)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-seam bg-panel2 px-3 py-2">
              <span className="text-[9px] uppercase text-mono2" style={{ letterSpacing: "0.18em", fontFamily: "var(--font-mono)" }}>
                KNOWLEDGE GRAPH · INJURY → JOINT → EXERCISE
              </span>
              <button className="cursor-pointer px-1 text-[14px] text-mono2 hover:text-ink" onClick={() => setFull(false)}>×</button>
            </div>
            <div className="flex-1 overflow-hidden p-4">
              <GraphSvg nodes={nodes} edges={edges} width={900} height={560} big />
            </div>
            <div className="border-t border-seam px-3 py-2">
              <Legend kinds={kinds} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
