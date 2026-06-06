"use client";

import type { ProvenanceChain } from "@/src/lib/provenance/projection";
import { projectPairs } from "@/src/lib/provenance/projection";
import { EvidenceChip } from "./EvidenceChip";

/**
 * The bottom provenance drawer (U11). Three states: closed (22px lip), open
 * (212px), min (lip but still filled). Renders the selected cell's provenance via
 * the U6 projection; clickable terms + evidence chips drive the KG highlight.
 */

export type DrawerState = "closed" | "open" | "min";

export function DetailDrawer({
  state,
  scopeLabel,
  provenance,
  onMinimize,
  onClose,
  onLipClick,
}: {
  state: DrawerState;
  scopeLabel: string;
  provenance: ProvenanceChain | null;
  onMinimize: () => void;
  onClose: () => void;
  onLipClick: () => void;
}) {
  const pairs = provenance ? projectPairs(provenance) : [];
  const height = state === "open" ? "212px" : "22px";
  const active = state === "open" || state === "min";

  return (
    <div
      id="drawer"
      className={`absolute bottom-0 left-0 right-0 z-20 flex flex-col overflow-hidden transition-[height] duration-200 ${active ? "bg-panel" : "bg-panel2"}`}
      style={{ height }}
    >
      <div
        className="flex h-[22px] min-h-[22px] cursor-pointer items-center gap-2.5 border-t border-seam bg-panel2 px-3 hover:bg-panel3"
        style={{ borderTopWidth: "var(--seam-w)" }}
        onClick={onLipClick}
      >
        <span className={`text-[9px] ${active ? "text-green-ink" : "text-ink3"}`} style={{ fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.1em" }}>▴</span>
        <span className="text-[9px] uppercase text-ink3" style={{ fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.12em" }}>
          {provenance ? `PROVENANCE · ${scopeLabel}` : "SELECT A CELL FOR PROVENANCE / EVIDENCE"}
        </span>
        {active && (
          <>
            <span
              className="ml-auto cursor-pointer text-[11px] text-ink3 hover:text-ink"
              style={{ fontFamily: "var(--font-mono)" }}
              onClick={(e) => { e.stopPropagation(); onMinimize(); }}
              title="Minimize"
            >
              ▾
            </span>
            <span
              className="ml-2 cursor-pointer text-[11px] text-ink3 hover:text-ink"
              style={{ fontFamily: "var(--font-mono)" }}
              onClick={(e) => { e.stopPropagation(); onClose(); }}
              title="Collapse"
            >
              ✕
            </span>
          </>
        )}
      </div>

      {state === "open" && provenance && (
        <div className="grid flex-1 grid-cols-[1fr_1fr_1.05fr] overflow-y-auto bg-panel p-3">
          <section className="pr-4">
            <span className="mb-2 block text-[8px] uppercase text-ink3" style={{ fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.12em" }}>PROVENANCE · PRIMARY</span>
            <div className="mb-2.5 text-[13px] font-medium leading-[1.35] text-ink">{provenance.primary}</div>
          </section>
          <section className="border-l border-seam px-4" style={{ borderLeftWidth: "var(--seam-w)" }}>
            <span className="mb-2 block text-[8px] uppercase text-ink3" style={{ fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.12em" }}>DERIVED-FROM / BIASED-BY</span>
            <div className="flex flex-col gap-1.5">
              {pairs.map((p, i) => {
                const [pred, label] = p.text.split("|");
                return (
                  <div key={i} className="flex items-baseline gap-2">
                    <span className="text-[8px] uppercase text-ink4" style={{ fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.12em", flex: "0 0 80px" }}>{pred}</span>
                    <span data-target={p.nodeId ?? undefined} className="cursor-pointer text-[9px] text-ink2 hover:text-green-ink" style={{ fontFamily: "var(--font-sans)" }}>{label}</span>
                  </div>
                );
              })}
            </div>
          </section>
          <section className="border-l border-seam px-4" style={{ borderLeftWidth: "var(--seam-w)" }}>
            <span className="mb-2 block text-[8px] uppercase text-ink3" style={{ fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.12em" }}>GRAPH-GROUNDED · EVIDENCE</span>
            <div className="flex flex-col gap-1.5">
              {pairs.filter((p) => p.nodeId).map((p, i) => {
                const label = p.text.split("|")[1];
                return <EvidenceChip key={i} nodeId={p.nodeId!} node={label} />;
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
