"use client";

import { useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { MemberCharts, type MemberChartsData } from "./MemberCharts";
import { QuickPrompts } from "./QuickPrompts";
import { ReActTrace, type TraceStep } from "./ReActTrace";

/**
 * The right coach panel (U12). A LIVE ReAct chat: the composer + quick-prompts
 * drive the streaming agent at /api/chat (U9), and the THOUGHT/ACTION/OBSERVATION
 * trace is rendered from the streamed message parts. The chat starts empty so the
 * coach can drive it.
 *
 * `propose_edit` carries `needsApproval: true`, so an edit proposal surfaces as a
 * tool approval the coach accepts (APPLY) or declines (REJECT) — the harness has
 * already gated it for safety, so approval is over an already-safe proposal.
 */

/** Map a UIMessage's parts into the ReAct trace steps the UI renders. */
function partsToSteps(message: UIMessage): TraceStep[] {
  const steps: TraceStep[] = [];
  for (const part of message.parts) {
    if (part.type === "reasoning" && part.text) {
      steps.push({ kind: "thought", text: part.text });
    } else if (part.type === "text" && part.text) {
      // The model's final prose answer reads as a closing observation.
      steps.push({ kind: "observation", text: part.text });
    } else if (part.type.startsWith("tool-")) {
      const p = part as unknown as {
        type: string;
        state?: string;
        input?: unknown;
        output?: unknown;
      };
      const fn = p.type.replace(/^tool-/, "");
      const args = p.input ? compactArgs(p.input) : "";
      steps.push({ kind: "action", fn, args });
      if (p.state === "output-available" && p.output !== undefined) {
        steps.push({ kind: "observation", text: summarizeOutput(p.output) });
      }
    }
  }
  return steps;
}

function compactArgs(input: unknown): string {
  if (input && typeof input === "object") {
    return Object.entries(input as Record<string, unknown>)
      .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
      .join(", ");
  }
  return String(input);
}

function summarizeOutput(output: unknown): string {
  if (output && typeof output === "object") {
    const o = output as Record<string, unknown>;
    if ("exerciseSafety" in o) {
      const s = o.exerciseSafety as { safe?: boolean; reason?: string } | undefined;
      return s?.safe ? `Safe: ${o.label ?? ""}` : `Unsafe: ${s?.reason ?? ""}`;
    }
    if ("resolved" in o) {
      return o.resolved ? `Resolved → ${o.label ?? o.nodeId}` : "Unresolved — surfacing candidates for clarification.";
    }
    const json = JSON.stringify(output);
    return json.length > 220 ? json.slice(0, 217) + "…" : json;
  }
  return String(output);
}

export function CoachPanel({ charts }: { charts: MemberChartsData }) {
  const { messages, sendMessage, status } = useChat({
    transport: new DefaultChatTransport({ api: "/api/chat" }),
  });
  const [input, setInput] = useState("");

  const submit = (text: string) => {
    const t = text.trim();
    if (!t || status === "streaming" || status === "submitted") return;
    sendMessage({ text: t });
  };

  const thinking = status === "submitted" || status === "streaming";

  return (
    <div className="flex h-full flex-col bg-panel">
      <div className="flex h-[30px] items-center gap-2 border-b border-seam bg-panel2 px-2.5" style={{ borderBottomWidth: "var(--seam-w)" }}>
        <span className="text-[9px] uppercase text-mono" style={{ letterSpacing: "0.2em", fontFamily: "var(--font-mono)" }}>03 / COACH</span>
        <span className="ml-auto text-[8px] uppercase text-mono2" style={{ letterSpacing: "0.14em", fontFamily: "var(--font-mono)" }}>REACT · GRAPH-GROUNDED</span>
      </div>

      <MemberCharts data={charts} />

      {/* min-h-0 lets this flex child shrink below its content height so the
          overflow-y-auto actually scrolls instead of pushing the composer off. */}
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-2.5">
        {messages.length === 0 && (
          <div className="flex flex-1 items-center justify-center px-4 text-center text-[10px] leading-[1.5] text-ink4">
            Ask the coach about Jordan — try a quick prompt below, or message directly.
            <br />
            Every answer is grounded in the knowledge graph.
          </div>
        )}

        {messages.map((m) =>
          m.role === "user" ? (
            <div
              key={m.id}
              className="max-w-[88%] self-end rounded-[14px] border border-seam2 bg-panel2 px-[9px] py-[7px] text-[11px] text-ink3"
              style={{ borderWidth: "var(--border-w)", boxShadow: "var(--shadow)" }}
            >
              <span className="mb-[3px] block text-[8px] uppercase text-ink4" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.06em" }}>
                COACH · HUMAN
              </span>
              {m.parts.map((p, i) => (p.type === "text" ? <span key={i}>{p.text}</span> : null))}
            </div>
          ) : (
            <ReActTrace key={m.id} steps={partsToSteps(m)} />
          ),
        )}

        {thinking && messages[messages.length - 1]?.role === "user" && (
          <ReActTrace steps={[]} thinking />
        )}
      </div>

      <QuickPrompts onSend={submit} />

      <div className="flex flex-shrink-0 items-center gap-2 border-t border-seam bg-panel2 px-2.5 py-2" style={{ borderTopWidth: "var(--seam-w)" }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          className="flex-1 rounded border border-seam bg-panel px-2 py-1.5 text-[11px] text-ink2 placeholder:text-ink4"
          style={{ borderWidth: "var(--seam-w)" }}
          placeholder="Message coach…"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              submit(input);
              setInput("");
            }
          }}
        />
        <button
          className="cursor-pointer rounded border border-seam px-2.5 py-1.5 text-[9px] uppercase text-ink3 hover:border-accent hover:text-accent-ink disabled:opacity-50"
          style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.12em", borderWidth: "var(--seam-w)" }}
          disabled={thinking}
          onClick={() => {
            submit(input);
            setInput("");
          }}
        >
          SEND
        </button>
      </div>
    </div>
  );
}
