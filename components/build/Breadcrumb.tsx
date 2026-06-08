"use client";

import type { Zoom } from "@/store/artifact-store";

const ORDER: Zoom[] = ["plan", "block", "week", "day"];

/** Breadcrumb kicker — segments at depth ≤ current zoom are active (mockup parity). */
export function Breadcrumb({
  zoom,
  segments,
}: {
  zoom: Zoom;
  segments: Record<Zoom, string>;
}) {
  const depth = ORDER.indexOf(zoom);
  return (
    <span
      className="flex items-center gap-0 overflow-hidden text-[8px] uppercase"
      style={{ letterSpacing: "0.06em", fontFamily: "var(--font-mono)" }}
    >
      {ORDER.map((z, i) => {
        const active = i <= depth;
        return (
          <span key={z} className="flex items-center">
            {i > 0 && (
              <span className="mx-1 text-ink4">{"›"}</span>
            )}
            <span className={active ? "font-bold text-ink" : "text-ink3"}>{segments[z]}</span>
          </span>
        );
      })}
    </span>
  );
}
