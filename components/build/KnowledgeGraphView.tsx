"use client";

import { useMemo } from "react";
import type { GraphViewNode, GraphViewEdge } from "@/src/lib/artifact/member-view";
import { useHighlight } from "./highlight-context";

/**
 * The knowledge-graph view (U11). Renders the REAL member subgraph (injury +
 * anatomy + goals + signals from member-view.ts) — not the mockup's hand-placed
 * SVG. The node matching the highlight context's `data-target` gets the `.hl`
 * accent stroke. A simple deterministic radial layout keeps it stable.
 */
export function KnowledgeGraphView({
  nodes,
  edges,
}: {
  nodes: GraphViewNode[];
  edges: GraphViewEdge[];
}) {
  const { highlightedNodeId } = useHighlight();

  const positions = useMemo(() => {
    const pos = new Map<string, { x: number; y: number }>();
    const cx = 120;
    const cy = 105;
    const r = 78;
    nodes.forEach((n, i) => {
      const angle = (i / Math.max(nodes.length, 1)) * Math.PI * 2 - Math.PI / 2;
      pos.set(n.id, { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) });
    });
    return pos;
  }, [nodes]);

  return (
    <svg viewBox="0 0 240 210" width="100%" xmlns="http://www.w3.org/2000/svg">
      <g style={{ stroke: "var(--pill-br)" }} strokeWidth="0.9">
        {edges.map((e, i) => {
          const a = positions.get(e.src);
          const b = positions.get(e.dst);
          if (!a || !b) return null;
          return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
        })}
      </g>
      {nodes.map((n) => {
        const p = positions.get(n.id)!;
        const hl = highlightedNodeId === n.id;
        const stroke = hl ? "var(--accent)" : "var(--mono2)";
        const label = n.label.length > 14 ? n.label.slice(0, 13) + "…" : n.label;
        return (
          <g key={n.id} data-node={n.id}>
            {n.shape === "goal" && (
              <circle cx={p.x} cy={p.y} r="13" strokeWidth={hl ? 1.4 : 1} style={{ stroke, fill: "var(--panel)" }} />
            )}
            {(n.shape === "injury" || n.shape === "anatomy") && (
              <polygon
                points={`${p.x},${p.y - 12} ${p.x + 12},${p.y} ${p.x},${p.y + 12} ${p.x - 12},${p.y}`}
                strokeWidth={hl ? 1.4 : 1}
                style={{ stroke, fill: "var(--panel)" }}
              />
            )}
            {n.shape === "signal" && (
              <rect x={p.x - 12} y={p.y - 10} width="24" height="20" strokeWidth={hl ? 1.4 : 1} style={{ stroke, fill: "var(--panel)" }} />
            )}
            <text
              x={p.x}
              y={p.y + 22}
              textAnchor="middle"
              style={{ fontFamily: "var(--font-mono)", fontSize: "5.6px", letterSpacing: "0.03em", fill: hl ? "var(--accent-ink)" : "var(--ink3)", textTransform: "uppercase" }}
            >
              {label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
