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

const GLYPHS: { key: Exclude<Fly, null>; gly: string; tk: string; tint: string }[] = [
  { key: "anatomy", gly: "◇", tk: "ANAT", tint: "var(--green-ink)" },
  { key: "graph", gly: "⬨", tk: "GRAPH", tint: "#5b8def" },
  { key: "labs", gly: "▦", tk: "LABS", tint: "var(--amber-ink)" },
  { key: "signals", gly: "∿", tk: "SIG", tint: "#9a6ce0" },
  { key: "history", gly: "⎇", tk: "HIST", tint: "var(--ink2)" },
];

/**
 * Dot treatment from the injury's STATUS/SEVERITY (not a hardcoded knee-vs-ham
 * guess): an active/flare injury is a pulsing red dot (the critical flag); a
 * recovering/mild one is an amber ring (resolving). So any client's injury reads
 * correctly — Jordan's recovering left-knee PFP stays a red flag (it's a live
 * constraint), a resolved injury softens to amber.
 */
function flagTreatment(f: { status?: string; severity?: string }): "critical" | "resolving" {
  const s = `${f.status ?? ""} ${f.severity ?? ""}`.toLowerCase();
  // Resolving only when clearly past the acute phase; default to critical so a
  // live constraint is never under-emphasized.
  if (/resolved|cleared|healed/.test(s)) return "resolving";
  return "critical";
}

/**
 * The side-prefixed label for a flag, derived from the injury REGION (not a
 * hardcoded "L-"): "right shoulder" → "R-SHOULDER", "left knee" → "L-KNEE",
 * "low back" → "LOW BACK" (no side). Falls back to the region when there's no
 * joint to abbreviate.
 */
function flagLabel(f: { joint?: string; region?: string }): string {
  const region = (f.region ?? "").toLowerCase();
  const joint = (f.joint ?? "").toUpperCase();
  if (!joint) return (f.region ?? "").toUpperCase();
  const side = /\bright\b|\br-/.test(region) ? "R-" : /\bleft\b|\bl-/.test(region) ? "L-" : "";
  return `${side}${joint}`;
}

const FLY_TITLE: Record<Exclude<Fly, null>, string> = {
  anatomy: "ANATOMY · FLAGS",
  graph: "KNOWLEDGE GRAPH",
  labs: "BIOMARKERS · LABS",
  signals: "SIGNALS · DECLINE",
  history: "INJURY HISTORY",
};

export function MemberSpine({
  view,
  railOpen = false,
  onExpand,
  onCollapse,
}: {
  view: MemberView;
  /** When true, render the full member rail (all blocks stacked) instead of the glyph spine. */
  railOpen?: boolean;
  onExpand?: () => void;
  onCollapse?: () => void;
}) {
  const [open, setOpen] = useState<Fly>(null);

  // POWER-USER FULL RAIL — every member block stacked in a scrollable white card
  // (mockup .rail-full). Replaces the glyph spine when railOpen.
  if (railOpen) {
    return (
      <div
        className="flex h-full flex-col overflow-hidden rounded-md bg-panel"
        style={{ boxShadow: "var(--shadow-card)" }}
      >
        <div className="flex h-[34px] flex-shrink-0 items-center justify-between px-3.5">
          <span className="text-[9px] uppercase text-ink" style={{ letterSpacing: "0.1em", fontFamily: "var(--label-font)", fontWeight: 700 }}>
            01 / Member · full
          </span>
          <button
            onClick={onCollapse}
            title="Collapse to glyph spine"
            className="cursor-pointer rounded-full bg-panel2 px-2.5 py-1 text-[8px] uppercase text-ink3 hover:text-ink"
            style={{ letterSpacing: "0.1em", fontFamily: "var(--label-font)", fontWeight: 700, boxShadow: "var(--shadow-pill)" }}
          >
            « Spine
          </button>
        </div>
        <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-3.5 pb-4 pt-1">
          {GLYPHS.map((g) => (
            <section key={g.key} className="flex flex-col gap-2">
              <span className="text-[9px] uppercase text-ink3" style={{ letterSpacing: "0.12em", fontFamily: "var(--label-font)", fontWeight: 700 }}>
                {FLY_TITLE[g.key]}
              </span>
              <FlyContent fly={g.key} view={view} />
            </section>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full">
      {/* The spine is a floating white card on the warm canvas (mockup .spine). */}
      <div
        className="flex h-full flex-col items-center rounded-md bg-panel"
        style={{ padding: "14px 7px", boxShadow: "var(--shadow-card)" }}
      >
        <div className="mb-2.5 flex w-full flex-col items-center gap-2.5 pb-3">
          {/* Expand-to-full-rail control (mockup .spine-expand »). */}
          <button
            onClick={onExpand}
            title="Expand full member rail"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[9px] bg-panel2 text-[12px] leading-none text-ink3 transition-transform hover:-translate-y-px hover:text-ink"
            style={{ boxShadow: "var(--shadow-pill)" }}
          >
            »
          </button>
          <span
            className="text-[8px] uppercase text-ink4"
            style={{ writingMode: "vertical-rl", letterSpacing: "0.2em", fontFamily: "var(--label-font)", fontWeight: 700 }}
          >
            01 · MEMBER
          </span>
        </div>
        <div className="flex w-full flex-col items-center gap-1.5">
          {GLYPHS.map((g) => {
            const active = open === g.key;
            return (
              <button
                key={g.key}
                data-fly={g.key}
                onClick={() => setOpen((o) => (o === g.key ? null : g.key))}
                className="group flex w-full cursor-pointer flex-col items-center gap-1.5 rounded py-2.5 transition-colors"
                style={
                  active
                    ? {
                        color: "var(--accent-ink)",
                        background: "rgba(var(--accent-rgb),0.12)",
                        boxShadow: "inset 0 0 0 1px rgba(var(--accent-rgb),0.18)",
                      }
                    : { color: "var(--ink3)" }
                }
              >
                {/* 40×40 colored app-icon chip */}
                <span
                  className="flex h-10 w-10 items-center justify-center rounded-[13px] bg-panel2 text-[17px] leading-none transition-transform group-hover:-translate-y-px"
                  style={{
                    color: active ? "var(--accent-ink)" : g.tint,
                    boxShadow: "var(--shadow-pill)",
                  }}
                >
                  {g.gly}
                </span>
                <span
                  className="whitespace-nowrap text-[8px] uppercase leading-none"
                  style={{ fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.06em" }}
                >
                  {g.tk}
                </span>
              </button>
            );
          })}
        </div>
        {/* Flag dots at the foot — one per real injury. */}
        <div className="mt-auto flex w-full flex-col items-center gap-3.5 pt-3.5">
          {view.flags.map((f) => {
            const treatment = flagTreatment(f);
            // The critical flag pulses (mockup .fdot.pulse); a resolving one is a
            // calm amber ring.
            const critical = treatment === "critical";
            return (
              <div
                key={f.nodeId}
                data-target={f.nodeId}
                className="flex flex-col items-center gap-[5px]"
                style={{ color: critical ? "var(--red-ink)" : "var(--ink3)" }}
                title={f.note}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={
                    critical
                      ? { background: "var(--red)", boxShadow: "0 0 0 4px rgba(var(--red-rgb),0.22)" }
                      : { border: "1.5px solid var(--amber)", background: "transparent" }
                  }
                />
                <span
                  className="text-[7px] uppercase"
                  style={{ writingMode: "vertical-rl", textOrientation: "mixed", fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.08em" }}
                >
                  {flagLabel(f)}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Flyover (overlaps the artifact) — a floating white card on the canvas. */}
      {open && (
        <div
          className="absolute left-[86px] top-0 z-40 flex h-full w-[320px] flex-col overflow-hidden rounded-md bg-panel"
          style={{ boxShadow: "var(--shadow-pop)" }}
        >
          <div className="flex h-[30px] items-center justify-between border-b border-seam bg-transparent px-2.5" style={{ borderBottomWidth: "var(--seam-w)" }}>
            <span className="text-[9px] uppercase text-ink" style={{ letterSpacing: "0.1em", fontFamily: "var(--label-font)", fontWeight: 700 }}>{FLY_TITLE[open]}</span>
            <button className="cursor-pointer px-1 py-0.5 text-[12px] text-ink3 hover:text-ink" onClick={() => setOpen(null)}>×</button>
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
      <div className="grid grid-cols-2 gap-1.5">
        {view.labs.map((l) => (
          <div key={l.key} className="flex flex-col gap-0.5 rounded bg-panel2 p-2" style={{ boxShadow: "var(--shadow-pill)" }}>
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
