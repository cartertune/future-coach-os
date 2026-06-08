"use client";

import Link from "next/link";

export interface ClientSummary {
  id: string;
  name: string;
  /** Primary injury region (or "no flags"), for the roster row subtitle. */
  injury: string;
  tier: string;
}

/**
 * The coach's client roster (U3). Each row links to `/clients?client=<id>`; the
 * active row (the selected client) is highlighted. Selection drives which
 * client's MemberSpine the page renders on the right.
 */
export function ClientRoster({
  clients,
  selectedId,
}: {
  clients: ClientSummary[];
  selectedId: string | null;
}) {
  return (
    <div
      className="flex min-h-0 flex-col overflow-y-auto rounded-md border border-seam bg-panel"
      style={{ borderWidth: "var(--seam-w)" }}
    >
      {clients.map((c) => {
        const active = c.id === selectedId;
        return (
          <Link
            key={c.id}
            href={`/clients?client=${encodeURIComponent(c.id)}`}
            aria-current={active ? "true" : undefined}
            className={`flex flex-col gap-0.5 border-b border-seam2 px-4 py-3 transition-colors ${
              active ? "bg-panel2" : "hover:bg-panel2"
            }`}
            style={active ? { boxShadow: "inset 3px 0 0 var(--accent)" } : undefined}
          >
            <span className={`text-[13px] font-medium ${active ? "text-accent-ink" : "text-ink"}`}>
              {c.name}
            </span>
            <span
              className="text-[9px] uppercase text-ink3"
              style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.1em" }}
            >
              {c.injury}{c.tier ? ` · ${c.tier}` : ""}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
