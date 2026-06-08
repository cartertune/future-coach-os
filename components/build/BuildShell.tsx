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
import { CoachPanel } from "./CoachPanel";
import type { MemberChartsData } from "./MemberCharts";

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
  planId,
  memberView,
  charts,
  constraintCounts,
  initialZoom,
}: {
  plan: Plan;
  planId: string;
  memberView: MemberView;
  charts: MemberChartsData;
  constraintCounts: Record<Zoom, number>;
  initialZoom: Zoom;
}) {
  const { zoom, scope, selectedId, setPlan, setZoom, select, drillTo } =
    useArtifactStore();
  const [drawer, setDrawer] = useState<DrawerState>("closed");
  // Power-user "full member rail": the » button widens the left column to a 23%
  // panel showing every member block stacked (mockup .cols.rail-open); « collapses
  // it back to the glyph spine.
  const [railOpen, setRailOpen] = useState(false);

  // Seed the store from the server load (initial state only — see Risk R18).
  useEffect(() => {
    setPlan(plan);
    setZoom(initialZoom);
  }, [plan, initialZoom, setPlan, setZoom]);

  const segments = useMemo<Record<Zoom, string>>(() => {
    const block = plan.blocks.find((b) => b.id === scope.blockId) ?? plan.blocks.find((b) => b.isCurrent) ?? plan.blocks[0];
    const week = block?.weeks.find((w) => w.id === scope.weekId) ?? block?.weeks.find((w) => w.isCurrent) ?? block?.weeks[0];
    const day =
      week?.days.find((d) => d.id === scope.dayId) ??
      week?.days.find((d) => d.id === selectedId) ??
      week?.days.find((d) => d.isFlagged) ??
      week?.days[0];
    return {
      plan: plan.title.split(" ").slice(0, 2).join(" "),
      block: block?.name ?? "BLOCK",
      week: week?.label ?? "WEEK",
      day: day?.weekday?.toUpperCase() ?? "DAY",
    };
  }, [plan, scope, selectedId]);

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
  //
  // When the selected cell is a DAY, also set scope.dayId. Without this, clicking
  // a day only highlighted it (selectedId) but left scope.dayId untouched, so
  // zooming into DAY fell back to the flagged day (always Monday) — making every
  // day-view look like Monday's session regardless of which day was picked. Now
  // the picked day becomes the scoped day, so DAY zoom shows THAT day.
  const onSelect = (id: string) => {
    select(id);
    setDrawer("open");
    const located = findNode(activePlan, id);
    if (located?.kind === "day") {
      drillTo(zoom, { dayId: id });
    }
  };

  return (
    <HighlightProvider>
      <div
        className="relative grid flex-1"
        style={{
          minHeight: 0,
          gridTemplateRows: "minmax(0, 1fr)",
          // Left track widens from the 86px glyph spine to a 23% full member rail.
          gridTemplateColumns: railOpen ? "23% 1fr 27%" : "86px 1fr 27%",
          transition: "grid-template-columns .26s ease",
        }}
      >
        {/* LEFT — member spine. The column is warm canvas; the spine floats as a
            white card inside it (mockup .col.left padding 14/10/14/14). */}
        <div className="min-h-0 bg-bg" style={{ padding: "14px 10px 14px 14px" }}>
          <MemberSpine
            view={memberView}
            railOpen={railOpen}
            onExpand={() => setRailOpen(true)}
            onCollapse={() => setRailOpen(false)}
          />
        </div>

        {/* CENTER — artifact. The header + scroll body together form ONE white
            floating card on the warm canvas (mockup .col.center > .arthead +
            .artwrap), held up by shadow-card with rounded corners. */}
        <div className="relative flex min-w-0 flex-col bg-bg" style={{ padding: "14px 14px 14px 14px" }}>
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg bg-panel" style={{ boxShadow: "var(--shadow-card)" }}>
          <div className="flex items-center gap-3 bg-panel px-5 py-[14px]">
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
        </div>

        {/* RIGHT — coach panel. The cell is `min-h-0 overflow-hidden` so the
            panel's own grid (which has a 1fr scroll row) is bounded by the column
            row height; the panel fills it with h-full. */}
        <div className="min-h-0 overflow-hidden bg-bg" style={{ padding: "14px 14px 14px 12px" }}>
          <CoachPanel
            charts={charts}
            plan={activePlan}
            planId={planId}
            view={{ zoom, scope, selectedId }}
          />
        </div>
      </div>
    </HighlightProvider>
  );
}
