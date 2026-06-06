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

/** One labeled hop of a safety traversal (mirrors SafetyPathStep from tools). */
export interface SafetyStep {
  from: { id: string; label: string };
  edge: string;
  to: { id: string; label: string };
}

/** One row of a list_safe_exercises result, for the safe-options viz. */
export interface SafeExerciseRow {
  exerciseId: string;
  label: string;
  muscleGroups: string[];
  equipment: string[];
}

export type TraceStep =
  | { kind: "thought"; text: string }
  | { kind: "action"; fn: string; args: string }
  | {
      kind: "observation";
      text: string;
      markdown?: boolean;
      evidence?: { nodeId: string; label: string; edge?: string }[];
      /** A movement-graph safety verdict — renders the inline path viz. */
      safetyVerdict?: { safe: boolean; label?: string };
      /** The walked traversal (exercise → anatomy/equipment) for the viz. */
      safetyPath?: SafetyStep[];
      /** A list_safe_exercises result — renders the safe-options node list. */
      safeList?: SafeExerciseRow[];
      safeListTotal?: number;
      safeListNote?: string;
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
                {s.safetyVerdict && (
                  <SafetyPathViz verdict={s.safetyVerdict} path={s.safetyPath ?? []} />
                )}
                {s.safeList && (
                  <SafeExercisesViz
                    rows={s.safeList}
                    total={s.safeListTotal ?? s.safeList.length}
                    note={s.safeListNote}
                  />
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
        <span className="text-[10px] text-ink3">💭</span>
        <span className="text-[9px] uppercase text-ink3" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.12em" }}>
          Thought
        </span>
        <span className="text-[9px] text-ink3">▸</span>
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
 * The inline safety-traversal viz: a node-chain showing the walked path that
 * produced the safe/unsafe verdict. UNSAFE → the exercise node, the labeled
 * edge(s), and the terminal anatomy/equipment node marked ⊘ (rejected). SAFE →
 * the exercise node marked ✓ with a "passed all gates" note (a safe exercise has
 * no disqualifying path). The path data comes from the REAL traversal the safety
 * filter walked — it's evidence, not a reconstruction.
 */
function SafetyPathViz({
  verdict,
  path,
}: {
  verdict: { safe: boolean; label?: string };
  path: SafetyStep[];
}) {
  const accent = verdict.safe ? "var(--st-safe, #1f7a52)" : "var(--st-flag, #b23a26)";

  return (
    <div
      className="mt-2 flex flex-col gap-1 rounded border px-2 py-1.5"
      style={{ borderColor: "var(--seam)", background: "var(--panel2)", fontFamily: "var(--font-mono)" }}
    >
      <span className="text-[8px] uppercase text-mono2" style={{ letterSpacing: "0.12em" }}>
        TRAVERSAL
      </span>
      {verdict.safe ? (
        <span className="flex flex-wrap items-center gap-1">
          <PathNode label={verdict.label ?? "exercise"} tone={accent} />
          <span className="text-[10px]" style={{ color: accent }}>✓</span>
          <span className="text-[9px] text-ink3">passed injury · equipment · pattern gates</span>
        </span>
      ) : (
        // Render each hop as a DISCRETE from →edge→ to triple. The walked path is
        // not always a head-to-tail chain (an equipment exclusion is several
        // parallel `requires` hops from the same exercise; a pattern
        // contraindication cites the exercise→pattern edge AND the
        // injury→contraindicated_for→pattern edges) — so we show each edge's real
        // endpoints rather than assuming step[i].to === step[i+1].from, which
        // would duplicate nodes and drop the injury.
        <>
          {path.map((step, i) => (
            <span key={i} className="flex flex-wrap items-center gap-1">
              <PathNode label={step.from.label} tone="var(--ink)" />
              <span className="text-[9px] text-ink3">{`—${step.edge}→`}</span>
              <PathNode label={step.to.label} tone="var(--ink)" />
            </span>
          ))}
          <span className="text-[9px]" style={{ color: accent }} title="rejected">
            ⊘ rejected
          </span>
        </>
      )}
    </div>
  );
}

function PathNode({ label, tone }: { label: string; tone: string }) {
  return (
    <span
      className="rounded border px-1.5 py-0.5 text-[9.5px]"
      style={{ borderColor: "var(--seam)", background: "var(--panel)", color: tone }}
    >
      {label}
    </span>
  );
}

/**
 * The list_safe_exercises result as a compact node list — each safe option a
 * sage dot with its muscle tags — so the coach SEES the available catalog rather
 * than a bare "total: N · exercises: [...]" string. Bounded to a handful of rows
 * with an "+N more" tail; surfaces the filter note when present.
 */
function SafeExercisesViz({
  rows,
  total,
  note,
}: {
  rows: SafeExerciseRow[];
  total: number;
  note?: string;
}) {
  const shown = rows.slice(0, 8);
  const more = total - shown.length;
  return (
    <div
      className="mt-2 flex flex-col gap-1 rounded border px-2 py-1.5"
      style={{ borderColor: "var(--seam)", background: "var(--panel2)", fontFamily: "var(--font-mono)" }}
    >
      <span className="flex items-center gap-1.5 text-[8px] uppercase text-mono2" style={{ letterSpacing: "0.12em" }}>
        <span className="h-[6px] w-[6px] rounded-full" style={{ background: "var(--st-safe)" }} />
        {total} SAFE · AVAILABLE
      </span>
      {note && <span className="text-[9px] text-ink3" style={{ fontFamily: "var(--font-sans)" }}>{note}</span>}
      <div className="mt-0.5 flex flex-col gap-0.5">
        {shown.map((ex) => (
          <div key={ex.exerciseId} className="flex items-center gap-1.5">
            <span className="h-[6px] w-[6px] shrink-0 rounded-full" style={{ background: "var(--accent)" }} />
            <span className="text-[10px] text-ink" style={{ fontFamily: "var(--font-sans)", fontWeight: 600 }}>
              {ex.label}
            </span>
            {ex.muscleGroups.length > 0 && (
              <span className="truncate text-[8.5px] text-ink3">{ex.muscleGroups.slice(0, 3).join(" · ")}</span>
            )}
          </div>
        ))}
        {more > 0 && <span className="text-[9px] text-ink4">+{more} more</span>}
      </div>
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
