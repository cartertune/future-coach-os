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
    <div
      className="flex overflow-hidden rounded border border-seam"
      style={{ borderWidth: "var(--seam-w)" }}
    >
      {ZOOMS.map((z, i) => (
        <button
          key={z}
          data-z={z}
          onClick={() => onZoom(z)}
          className={`cursor-pointer border-l px-[9px] py-1 text-[9px] uppercase ${
            zoom === z
              ? "bg-accent text-accent-ink"
              : "bg-transparent text-mono2 hover:text-ink"
          }`}
          style={{
            letterSpacing: "0.14em",
            fontFamily: "var(--font-mono)",
            borderLeftWidth: i === 0 ? 0 : "var(--seam-w)",
            borderLeftColor: "var(--seam)",
          }}
        >
          {z}
        </button>
      ))}
    </div>
  );
}
