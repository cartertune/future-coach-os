"use client";

import type { Zoom } from "@/store/artifact-store";

const ZOOMS: Zoom[] = ["plan", "block", "week", "day"];

export function ZoomControl({
  zoom,
  onZoom,
}: {
  zoom: Zoom;
  onZoom: (z: Zoom) => void;
}) {
  return (
    // Recessed light segmented track (mockup .zoomctl): inset-well well, no
    // segment separators. Active = raised NEUTRAL white pill (not sage).
    <div
      className="flex rounded-full bg-panel3 p-[3px]"
      style={{ boxShadow: "var(--shadow-inset-well)" }}
    >
      {ZOOMS.map((z) => {
        const active = zoom === z;
        return (
          <button
            key={z}
            data-z={z}
            onClick={() => onZoom(z)}
            className={`cursor-pointer rounded-full px-[15px] py-[7px] text-[9px] uppercase transition-colors ${
              active ? "bg-panel text-ink" : "bg-transparent text-ink3 hover:text-ink"
            }`}
            style={{
              letterSpacing: "0.12em",
              fontFamily: "var(--label-font)",
              fontWeight: 700,
              boxShadow: active ? "var(--shadow-pill)" : undefined,
            }}
          >
            {z}
          </button>
        );
      })}
    </div>
  );
}
