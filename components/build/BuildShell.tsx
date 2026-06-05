"use client";

import { useEffect, useMemo } from "react";
import type { Plan } from "@/src/lib/artifact/model";
import { useArtifactStore, type Zoom } from "@/store/artifact-store";
import { ArtifactCenter } from "./ArtifactCenter";
import { ZoomControl } from "./ZoomControl";
import { Breadcrumb } from "./Breadcrumb";
import { ConstraintsButton } from "./ConstraintsButton";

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
  constraintCounts,
  initialZoom,
}: {
  plan: Plan;
  constraintCounts: Record<Zoom, number>;
  initialZoom: Zoom;
}) {
  const { zoom, scope, selectedId, setPlan, setZoom, select, drillTo } =
    useArtifactStore();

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

  return (
    <div className="grid flex-1 grid-cols-[44px_1fr_26%]" style={{ minHeight: 0 }}>
      {/* LEFT — member spine placeholder (U11) */}
      <div className="flex flex-col items-center border-r border-seam bg-panel2 py-2" style={{ borderRightWidth: "var(--seam-w)" }}>
        <span
          className="text-[8px] uppercase text-ink3"
          style={{ writingMode: "vertical-rl", letterSpacing: "0.2em", fontFamily: "var(--font-mono)" }}
        >
          01 · MEMBER
        </span>
      </div>

      {/* CENTER — artifact */}
      <div className="flex min-w-0 flex-col border-r border-seam bg-center-bg" style={{ borderRightWidth: "var(--seam-w)" }}>
        <div className="flex items-center gap-3 border-b border-seam bg-center-head px-3 py-[7px]" style={{ borderBottomWidth: "var(--seam-w)" }}>
          <ConstraintsButton
            count={constraintCounts[zoom]}
            active={selectedId !== null}
            onClick={() => select(selectedId ? null : "session-scope")}
          />
          <Breadcrumb zoom={zoom} segments={segments} />
          <div className="ml-auto flex flex-shrink-0 items-center gap-2.5">
            <ZoomControl zoom={zoom} onZoom={setZoom} />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          <ArtifactCenter
            plan={activePlan}
            zoom={zoom}
            scope={scope}
            selectedId={selectedId}
            onSelect={select}
            onDrill={(z: Zoom, sc) => drillTo(z, sc)}
          />
        </div>
      </div>

      {/* RIGHT — coach panel placeholder (U12) */}
      <div className="flex flex-col bg-panel">
        <div className="flex h-[30px] items-center gap-2 border-b border-seam bg-panel2 px-2.5" style={{ borderBottomWidth: "var(--seam-w)" }}>
          <span className="text-[9px] uppercase text-mono" style={{ letterSpacing: "0.2em", fontFamily: "var(--font-mono)" }}>
            03 / COACH
          </span>
        </div>
        <div className="flex flex-1 items-center justify-center p-4 text-center text-[10px] text-ink3">
          ReAct coach panel — wired in U12.
        </div>
      </div>
    </div>
  );
}
