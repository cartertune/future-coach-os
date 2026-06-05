"use client";

import { useEffect, useMemo, useState } from "react";
import type { Plan } from "@/src/lib/artifact/model";
import type { MemberView } from "@/src/lib/artifact/member-view";
import type { ProvenanceChain } from "@/src/lib/provenance/projection";
import { findNode } from "@/src/lib/artifact/model";
import { useArtifactStore, type Zoom } from "@/store/artifact-store";
import { ArtifactCenter } from "./ArtifactCenter";
import { ZoomControl } from "./ZoomControl";
import { Breadcrumb } from "./Breadcrumb";
import { ConstraintsButton } from "./ConstraintsButton";
import { MemberSpine } from "./MemberSpine";
import { DetailDrawer, type DrawerState } from "./DetailDrawer";
import { HighlightProvider } from "./highlight-context";

/**
 * The 3-column Build shell (U10). Receives the server-loaded plain-JSON plain +
 * the per-zoom constraint counts, seeds the Zustand store, and renders:
 *   left   — member spine (U11 fills it; placeholder rail here)
 *   center — the artifact (zoom + drill/select + breadcrumb + CONSTRAINTS)
 *   right  — coach panel (U12 fills it; placeholder here)
 *
 * Initial zoom comes from the URL (?zoom=...), read on the server; the store
 * mirrors it. DAY is the default entry zoom (mockup parity).
 */
export function BuildShell({
  plan,
  memberView,
  constraintCounts,
  initialZoom,
}: {
  plan: Plan;
  memberView: MemberView;
  constraintCounts: Record<Zoom, number>;
  initialZoom: Zoom;
}) {
  const { zoom, scope, selectedId, setPlan, setZoom, select, drillTo } =
    useArtifactStore();
  const [drawer, setDrawer] = useState<DrawerState>("closed");

  // Seed the store from the server load (initial state only — see Risk R18).
  useEffect(() => {
    setPlan(plan);
    setZoom(initialZoom);
  }, [plan, initialZoom, setPlan, setZoom]);

  const segments = useMemo<Record<Zoom, string>>(() => {
    const block = plan.blocks.find((b) => b.id === scope.blockId) ?? plan.blocks.find((b) => b.isCurrent) ?? plan.blocks[0];
    const week = block?.weeks.find((w) => w.id === scope.weekId) ?? block?.weeks.find((w) => w.isCurrent) ?? block?.weeks[0];
    const day = week?.days.find((d) => d.id === scope.dayId) ?? week?.days.find((d) => d.isFlagged) ?? week?.days[0];
    return {
      plan: plan.title.split(" ").slice(0, 2).join(" "),
      block: block?.name ?? "BLOCK",
      week: week?.label ?? "WEEK",
      day: day?.weekday?.toUpperCase() ?? "DAY",
    };
  }, [plan, scope]);

  const activePlan = useArtifactStore((s) => s.plan) ?? plan;

  // Resolve the selected cell's provenance (drives the drawer).
  const selectedProvenance: { chain: ProvenanceChain | null; scope: string } = useMemo(() => {
    if (!selectedId) return { chain: null, scope: "" };
    const located = findNode(activePlan, selectedId);
    if (!located) return { chain: null, scope: "" };
    const node = located.node as { provenance?: ProvenanceChain | null; primary?: string };
    const chain = (node.provenance as ProvenanceChain | undefined) ?? null;
    return { chain, scope: chain?.scope ?? selectedId };
  }, [selectedId, activePlan]);

  // Selecting a cell opens the drawer; clearing selection closes it.
  const onSelect = (id: string) => {
    select(id);
    setDrawer("open");
  };

  return (
    <HighlightProvider>
      <div className="relative grid flex-1 grid-cols-[44px_1fr_26%]" style={{ minHeight: 0 }}>
        {/* LEFT — member spine */}
        <div className="border-r border-seam" style={{ borderRightWidth: "var(--seam-w)" }}>
          <MemberSpine view={memberView} />
        </div>

        {/* CENTER — artifact */}
        <div className="relative flex min-w-0 flex-col border-r border-seam bg-center-bg" style={{ borderRightWidth: "var(--seam-w)" }}>
          <div className="flex items-center gap-3 border-b border-seam bg-center-head px-3 py-[7px]" style={{ borderBottomWidth: "var(--seam-w)" }}>
            <ConstraintsButton
              count={constraintCounts[zoom]}
              active={drawer !== "closed"}
              onClick={() => {
                if (drawer === "closed") {
                  select(null);
                  setDrawer("open");
                } else {
                  setDrawer("closed");
                  select(null);
                }
              }}
            />
            <Breadcrumb zoom={zoom} segments={segments} />
            <div className="ml-auto flex flex-shrink-0 items-center gap-2.5">
              <ZoomControl zoom={zoom} onZoom={setZoom} />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto pb-12">
            <ArtifactCenter
              plan={activePlan}
              zoom={zoom}
              scope={scope}
              selectedId={selectedId}
              onSelect={onSelect}
              onDrill={(z: Zoom, sc) => drillTo(z, sc)}
            />
          </div>
          <DetailDrawer
            state={drawer}
            scopeLabel={selectedProvenance.scope || "SESSION SCOPE"}
            provenance={selectedProvenance.chain}
            onMinimize={() => setDrawer((d) => (d === "min" ? "open" : "min"))}
            onClose={() => { setDrawer("closed"); select(null); }}
            onLipClick={() => setDrawer((d) => (d === "open" ? "min" : d === "min" ? "open" : "open"))}
          />
        </div>

        {/* RIGHT — coach panel (U12 fills it) */}
        <div className="flex flex-col bg-panel">
          <div className="flex h-[30px] items-center gap-2 border-b border-seam bg-panel2 px-2.5" style={{ borderBottomWidth: "var(--seam-w)" }}>
            <span className="text-[9px] uppercase text-mono" style={{ letterSpacing: "0.2em", fontFamily: "var(--font-mono)" }}>
              03 / COACH
            </span>
            <span className="ml-auto text-[8px] uppercase text-mono2" style={{ letterSpacing: "0.14em", fontFamily: "var(--font-mono)" }}>REACT · GRAPH-GROUNDED</span>
          </div>
          <div className="flex flex-1 items-center justify-center p-4 text-center text-[10px] text-ink3">
            ReAct coach panel — wired in U12.
          </div>
        </div>
      </div>
    </HighlightProvider>
  );
}
