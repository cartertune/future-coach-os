"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { EvidenceChip } from "./EvidenceChip";

/**
 * Renders a ReAct trace (U12): THOUGHT → ACTION (tool chip) → OBSERVATION, with
 * graph-grounded evidence chips.
 *
 * Collapsing thoughts (like Goveagle / modern agent chats): a THOUGHT shows
 * expanded ONLY while it is the actively-streaming step — i.e. it is the last
 * step AND the trace is still `live`. The moment another step follows it, or
 * streaming ends, it collapses to a compact "💭 Thought ▸" chip. The reasoning is
 * preserved (and copy-logs still captures it). The user can click to expand/
 * collapse; an agent-driven transition (no longer active) always re-collapses.
 *
 * Markdown: the agent's natural-language OBSERVATIONS (marked `markdown:true`)
 * render as constrained markdown — bold/italic/lists/inline-code/code-blocks —
 * inheriting the trace's small dark-theme typography. Tool-output summaries stay
 * plain text so a stray `*`/`_` in tool data isn't misread as emphasis.
 */

export type TraceStep =
  | { kind: "thought"; text: string }
  | { kind: "action"; fn: string; args: string }
  | {
      kind: "observation";
      text: string;
      markdown?: boolean;
      evidence?: { nodeId: string; label: string; edge?: string }[];
    };

export function ReActTrace({
  steps,
  thinking,
  live,
}: {
  steps: TraceStep[];
  /** Show the standalone skeleton (used for the pre-first-step placeholder). */
  thinking?: boolean;
  /** This trace belongs to the actively-streaming assistant message. */
  live?: boolean;
}) {
  return (
    // flex-shrink-0 so a long trace keeps its natural height (the chat container
    // scrolls instead of squashing it).
    <div className="flex-shrink-0 rounded-[14px] border border-seam bg-panel" style={{ borderWidth: "var(--seam-w)", boxShadow: "var(--shadow)" }}>
      {steps.map((s, i) => {
        const isLast = i === steps.length - 1;
        if (s.kind === "thought") {
          // A thought is "active" (expanded) only while it is the last step AND
          // the message is still streaming. Once a step follows OR streaming
          // ends, `wantCollapsed` flips true and the thought re-collapses.
          const isActive = isLast && !!live;
          return <ThoughtStep key={i} text={s.text} wantCollapsed={!isActive} />;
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
                {s.markdown ? (
                  <Markdown text={s.text} />
                ) : (
                  <span className="text-[11px] leading-[1.4] text-ink2">{s.text}</span>
                )}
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
      {/* The standalone skeleton only when there are NO steps yet (the brief gap
          before the first reasoning/tool delta). Once steps stream in, the live
          thought itself conveys progress — no perpetual skeleton under content. */}
      {thinking && steps.length === 0 && (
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

/**
 * A collapsible THOUGHT. `wantCollapsed` is the agent-driven desired state
 * (false while this thought is the active/streaming step, true otherwise). Local
 * `open` state honors a manual click between transitions, but an agent-driven
 * transition (wantCollapsed changing) always wins and re-syncs — so a thought
 * the agent has moved past collapses to the chip even if it was open.
 */
function ThoughtStep({ text, wantCollapsed }: { text: string; wantCollapsed: boolean }) {
  const [open, setOpen] = useState(!wantCollapsed);
  // Re-sync ONLY when the desired state transitions (not on every render), so an
  // unrelated re-render doesn't clobber the user's manual expand. The prevWant
  // guard is load-bearing — do not remove it.
  const prevWant = useRef(wantCollapsed);
  useEffect(() => {
    if (prevWant.current !== wantCollapsed) {
      setOpen(!wantCollapsed);
      prevWant.current = wantCollapsed;
    }
  }, [wantCollapsed]);

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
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
        onClick={() => setOpen(false)}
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

/**
 * Render agent markdown within the trace's small dark-theme scale. The element
 * map pins every tag to the 11px / --ink2 typography so nothing blows out the
 * tight rows; react-markdown renders NO raw HTML (no rehype-raw), so there is no
 * XSS surface. Code blocks (pre>code in v9) get a bordered box; inline code gets
 * a pill — and a nested `pre code` has its pill stripped so it isn't double-styled.
 */
function Markdown({ text }: { text: string }) {
  return (
    <div className="text-[11px] leading-[1.4] text-ink2 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 [&_pre_code]:bg-transparent [&_pre_code]:p-0">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          p: (p) => <p className="my-1.5" {...p} />,
          strong: (p) => <strong className="font-semibold text-ink" {...p} />,
          em: (p) => <em className="italic" {...p} />,
          ul: (p) => <ul className="my-1.5 list-disc space-y-0.5 pl-4" {...p} />,
          ol: (p) => <ol className="my-1.5 list-decimal space-y-0.5 pl-4" {...p} />,
          li: (p) => <li className="leading-[1.4]" {...p} />,
          code: (p) => <code className="rounded bg-panel2 px-1 py-0.5 text-[10px] text-ink" style={{ fontFamily: "var(--font-mono)" }} {...p} />,
          pre: (p) => <pre className="my-1.5 overflow-x-auto rounded border border-seam bg-panel2 p-2 text-[10px] text-ink" style={{ fontFamily: "var(--font-mono)" }} {...p} />,
          a: (p) => <a target="_blank" rel="noreferrer" className="text-accent-ink underline" {...p} />,
          h1: (p) => <p className="mb-0.5 mt-1.5 font-semibold text-ink" {...p} />,
          h2: (p) => <p className="mb-0.5 mt-1.5 font-semibold text-ink" {...p} />,
          h3: (p) => <p className="mb-0.5 mt-1.5 font-semibold text-ink" {...p} />,
        }}
      >
        {text}
      </ReactMarkdown>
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
