"use client";

import { useState } from "react";
import { EvidenceChip } from "./EvidenceChip";

/**
 * Renders a ReAct trace (U12): THOUGHT → ACTION (tool chip) → OBSERVATION, with
 * graph-grounded evidence chips.
 *
 * Collapsing thoughts (like Goveagle / modern agent chats): a THOUGHT step that
 * the agent has already moved past — i.e. a later step follows it — collapses to
 * a compact "💭 Thought ▸" affordance, expandable on click. The reasoning is
 * preserved (and copy-logs still captures it) but doesn't dominate the panel as a
 * wall of text. The latest thought, if it's the final step (still streaming),
 * stays expanded.
 */

export type TraceStep =
  | { kind: "thought"; text: string }
  | { kind: "action"; fn: string; args: string }
  | { kind: "observation"; text: string; evidence?: { nodeId: string; label: string; edge?: string }[] };

export function ReActTrace({ steps, thinking }: { steps: TraceStep[]; thinking?: boolean }) {
  return (
    // flex-shrink-0 so a long trace keeps its natural height (the chat container
    // scrolls instead of squashing it).
    <div className="flex-shrink-0 rounded-[14px] border border-seam bg-panel" style={{ borderWidth: "var(--seam-w)", boxShadow: "var(--shadow)" }}>
      {steps.map((s, i) => {
        const isLast = i === steps.length - 1;
        if (s.kind === "thought") {
          // Collapse a thought the agent has moved past (something follows it).
          return <ThoughtStep key={i} text={s.text} defaultCollapsed={!isLast} />;
        }
        return (
          <div key={i} className="border-b border-seam2 px-[9px] py-[7px] last:border-b-0">
            <StepLabel>{s.kind === "action" ? "ACTION · TOOL CALL" : s.kind.toUpperCase()}</StepLabel>
            {s.kind === "action" && (
              <span className="inline-flex items-center gap-1.5 rounded border border-seam bg-panel2 px-[7px] py-1 text-[10px] text-ink" style={{ fontFamily: "var(--font-mono)" }}>
                <span className="text-ink3">⌗</span>
                <span>{s.fn}</span>
                <span className="text-ink3">({s.args})</span>
              </span>
            )}
            {s.kind === "observation" && (
              <>
                <span className="text-[11px] leading-[1.4] text-ink2">{s.text}</span>
                {s.evidence && s.evidence.length > 0 && (
                  <div className="mt-1.5 flex flex-col gap-1.5">
                    <StepLabel>GRAPH-GROUNDED · EVIDENCE</StepLabel>
                    {s.evidence.map((e, j) => (
                      <EvidenceChip key={j} nodeId={e.nodeId} node={e.label} edge={e.edge} />
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}
      {thinking && (
        <div className="border-t border-seam2 px-[9px] py-[7px]">
          <StepLabel>THINKING…</StepLabel>
          <div className="flex flex-col gap-1">
            {[80, 60, 70].map((w, i) => (
              <div key={i} className="h-2 animate-pulse rounded bg-seam" style={{ width: `${w}%` }} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** A collapsible THOUGHT. Collapsed by default once the agent has moved past it. */
function ThoughtStep({ text, defaultCollapsed }: { text: string; defaultCollapsed: boolean }) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  if (collapsed) {
    return (
      <button
        onClick={() => setCollapsed(false)}
        className="flex w-full items-center gap-1.5 border-b border-seam2 px-[9px] py-1.5 text-left last:border-b-0 hover:bg-panel2"
        title="Show reasoning"
      >
        <span className="text-[10px] text-ink4">💭</span>
        <span className="text-[9px] uppercase text-ink4" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.12em" }}>
          Thought
        </span>
        <span className="text-[9px] text-ink4">▸</span>
      </button>
    );
  }
  return (
    <div className="border-b border-seam2 px-[9px] py-[7px] last:border-b-0">
      <button
        onClick={() => setCollapsed(true)}
        className="mb-1 flex items-center gap-1.5 text-left"
        title="Hide reasoning"
      >
        <StepLabel>THOUGHT</StepLabel>
        <span className="mb-1 text-[9px] text-ink4">▾</span>
      </button>
      <span className="block text-[11px] leading-[1.4] text-ink2">{text}</span>
    </div>
  );
}

function StepLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="block text-[8px] uppercase text-mono2" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.16em" }}>
      {children}
    </span>
  );
}
