"use client";

import { useState } from "react";
import type { MemberView } from "@/src/lib/artifact/member-view";
import { KnowledgeGraphView } from "./KnowledgeGraphView";

/**
 * The member spine (U11, left column). A 44px glyph rail with one-at-a-time
 * flyovers (anatomy / graph / labs / signals / history), all rendered from
 * Jordan's REAL KG2 (member-view.ts). Flags are dynamic from member.injuries —
 * for Jordan exactly one (left-knee PFP); NO L-HAM pill anywhere (C1).
 */

type Fly = "anatomy" | "graph" | "labs" | "signals" | "history" | null;

const GLYPHS: { key: Exclude<Fly, null>; gly: string; tk: string }[] = [
  { key: "anatomy", gly: "◇", tk: "ANAT" },
  { key: "graph", gly: "⬨", tk: "GRAPH" },
  { key: "labs", gly: "▦", tk: "LABS" },
  { key: "signals", gly: "∿", tk: "SIG" },
  { key: "history", gly: "⎇", tk: "HIST" },
];

const FLY_TITLE: Record<Exclude<Fly, null>, string> = {
  anatomy: "ANATOMY · FLAGS",
  graph: "KNOWLEDGE GRAPH",
  labs: "BIOMARKERS · LABS",
  signals: "SIGNALS · DECLINE",
  history: "INJURY HISTORY",
};

export function MemberSpine({ view }: { view: MemberView }) {
  const [open, setOpen] = useState<Fly>(null);

  return (
    <div className="relative h-full">
      <div className="flex h-full flex-col items-center bg-panel2 py-2">
        <div className="mb-1.5 w-full border-b border-seam2 pb-2.5 text-center">
          <span
            className="text-[8px] uppercase text-ink3"
            style={{ writingMode: "vertical-rl", letterSpacing: "0.2em", fontFamily: "var(--font-mono)" }}
          >
            01 · MEMBER
          </span>
        </div>
        <div className="flex w-full flex-col items-center gap-0.5">
          {GLYPHS.map((g) => (
            <button
              key={g.key}
              data-fly={g.key}
              onClick={() => setOpen((o) => (o === g.key ? null : g.key))}
              className={`flex w-full cursor-pointer flex-col items-center gap-[3px] border-l-2 py-2 ${
                open === g.key
                  ? "border-accent bg-panel text-accent-ink"
                  : "border-transparent text-ink3 hover:bg-panel hover:text-ink"
              }`}
            >
              <span className="text-[13px] leading-none">{g.gly}</span>
              <span className="text-[8px] uppercase" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.06em" }}>{g.tk}</span>
            </button>
          ))}
        </div>
        {/* Flag dots at the foot — one per real injury. */}
        <div className="mt-auto flex w-full flex-col items-center gap-2.5 border-t border-seam2 pt-2.5">
          {view.flags.map((f) => (
            <div key={f.nodeId} data-target={f.nodeId} className="flex flex-col items-center gap-1 text-ink3" title={f.note}>
              <span className="h-[7px] w-[7px] rounded-full" style={{ background: "var(--accent)" }} />
              <span className="text-[7px] uppercase" style={{ writingMode: "vertical-rl", fontFamily: "var(--font-mono)", letterSpacing: "0.04em" }}>
                {f.joint ? `L-${f.joint.toUpperCase()}` : f.region.toUpperCase()}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Flyover (overlaps the artifact) */}
      {open && (
        <div className="absolute left-[44px] top-0 z-40 flex h-full w-[300px] flex-col border-r border-seam bg-bg shadow-[1px_0_0_var(--seam2)]" style={{ borderRightWidth: "var(--seam-w)" }}>
          <div className="flex h-[30px] items-center justify-between border-b border-seam bg-panel2 px-2.5" style={{ borderBottomWidth: "var(--seam-w)" }}>
            <span className="text-[9px] uppercase text-mono2" style={{ letterSpacing: "0.18em", fontFamily: "var(--font-mono)" }}>{FLY_TITLE[open]}</span>
            <button className="cursor-pointer px-1 py-0.5 text-[12px] text-mono2 hover:text-ink" onClick={() => setOpen(null)}>×</button>
          </div>
          <div className="flex-1 overflow-y-auto p-2.5">
            <FlyContent fly={open} view={view} />
          </div>
        </div>
      )}
    </div>
  );
}

function FlyContent({ fly, view }: { fly: Exclude<Fly, null>; view: MemberView }) {
  if (fly === "anatomy") {
    return (
      <div className="flex flex-col gap-3">
        {view.flags.map((f) => (
          <div key={f.nodeId} className="flex flex-col gap-1 border-l border-seam pl-[7px]" style={{ borderLeftWidth: "var(--seam-w)" }}>
            <span className="text-[9px] uppercase text-ink3" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.08em" }}>
              {f.region} · {f.joint}
            </span>
            <span className="text-[11px] leading-[1.4] text-ink2">{f.note}</span>
            <span className="mt-0.5 self-start"><span className="inline-flex rounded border px-[5px] py-0.5 text-[9px] uppercase" style={{ color: "var(--st-flag)", borderColor: "var(--st-flag-br)", fontFamily: "var(--font-mono)" }}>INJURY · {f.status}</span></span>
          </div>
        ))}
        {view.flags.length === 0 && <span className="text-[10px] text-ink3">No active flags.</span>}
      </div>
    );
  }
  if (fly === "graph") {
    return <KnowledgeGraphView nodes={view.graphView.nodes} edges={view.graphView.edges} />;
  }
  if (fly === "labs") {
    return (
      <div className="grid grid-cols-2 gap-px border border-seam bg-seam2" style={{ borderWidth: "var(--seam-w)" }}>
        {view.labs.map((l) => (
          <div key={l.key} className="flex flex-col gap-0.5 bg-panel p-2">
            <span className="text-[9px] uppercase text-ink3" style={{ fontFamily: "var(--font-mono)" }}>{l.key}</span>
            <span className="text-[15px] leading-none text-ink" style={{ fontFamily: "var(--font-mono)" }}>{l.value} <span className="text-[8.5px] text-ink3">{l.unit}</span></span>
            <span className="text-[8.5px] uppercase text-ink3" style={{ fontFamily: "var(--font-mono)" }}>{l.status}</span>
          </div>
        ))}
      </div>
    );
  }
  if (fly === "signals") {
    return (
      <div className="flex flex-col">
        {view.signals.map((s) => (
          <div key={s.key} className="flex items-center justify-between border-b border-seam2 py-[5px]">
            <span className="text-[11px] text-ink2">{s.key}</span>
            <span className="flex items-center gap-1.5 text-[11px] text-ink" style={{ fontFamily: "var(--font-mono)" }}>
              {s.value}
              <span className="inline-flex rounded border px-[5px] py-0.5 text-[9px] uppercase" style={{ color: `var(--st-${s.severity})`, borderColor: `var(--st-${s.severity}-br)`, fontFamily: "var(--font-mono)" }}>
                {s.trend || s.severity}
              </span>
            </span>
          </div>
        ))}
      </div>
    );
  }
  // history
  return (
    <div className="flex flex-col">
      {view.history.map((h, i) => (
        <div key={i} className="flex items-center justify-between border-b border-seam2 py-[5px]">
          <span className="text-[11px] text-ink2">{h.date} · {h.label}</span>
          <span className="inline-flex rounded border px-[5px] py-0.5 text-[9px] uppercase" style={{ color: "var(--st-flag)", borderColor: "var(--st-flag-br)", fontFamily: "var(--font-mono)" }}>{h.status}</span>
        </div>
      ))}
      {view.history.length === 0 && <span className="text-[10px] text-ink3">No injury history.</span>}
    </div>
  );
}
