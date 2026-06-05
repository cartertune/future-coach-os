"use client";

import { useHighlight } from "./highlight-context";

/**
 * An evidence chip (U11). Hovering/clicking highlights the matching graph node
 * via `data-target` and opens the graph view. Shared by the drawer and the coach
 * ReAct panel.
 */
export function EvidenceChip({
  nodeId,
  node,
  edge,
}: {
  nodeId: string;
  node: string;
  edge?: string;
}) {
  const { highlight, ensureGraphVisible } = useHighlight();
  return (
    <div
      data-target={nodeId}
      className="flex cursor-pointer items-center gap-1.5 rounded border border-seam bg-panel px-2 py-[5px] text-[9.5px] text-ink2 hover:border-accent hover:text-accent-ink"
      style={{ fontFamily: "var(--font-mono)", borderWidth: "var(--seam-w)" }}
      onMouseEnter={() => {
        ensureGraphVisible();
        highlight(nodeId);
      }}
      onMouseLeave={() => highlight(null)}
      onClick={() => {
        ensureGraphVisible();
        highlight(nodeId);
      }}
    >
      <span className="text-[8px] text-ink3">◇</span>
      <span className="text-ink" style={{ letterSpacing: "0.04em" }}>{node}</span>
      {edge && <span className="text-ink3">{edge}</span>}
    </div>
  );
}
