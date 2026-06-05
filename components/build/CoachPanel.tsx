"use client";

import { useState } from "react";
import { MemberCharts, type MemberChartsData } from "./MemberCharts";
import { QuickPrompts } from "./QuickPrompts";
import { ReActTrace, type TraceStep } from "./ReActTrace";
import { ProposalCard, type Proposal } from "./ProposalCard";

/**
 * The right coach panel (U12). Composes the streaming ReAct trace, the proposal
 * card (APPLY/REJECT), the PRD Copilot's quick-prompts + charts, and the composer.
 *
 * A seeded demo trace + proposal (the knee-safe swap, re-seeded to Jordan) makes
 * the panel meaningful without a live API key. A live run streams data parts via
 * the /api/chat route (U9); APPLY routes through a Server Action that persists,
 * re-fetches, and reconciles (Risk R18) — here the demo applies optimistically.
 */

// Seeded demo trace (Jordan's left-knee swap — the C1 re-seed of the mockup flow).
const DEMO_TRACE: TraceStep[] = [
  {
    kind: "thought",
    text: "Knee pain post-session. Check the injury graph for an active flag and review adherence before touching the plan.",
  },
  { kind: "action", fn: "query_movement_graph", args: "injury=patellofemoral" },
  {
    kind: "observation",
    text: "Flag active. Deep knee flexion under load is contraindicated. Returned the injury node + derived constraint edge:",
    evidence: [
      { nodeId: "injury-knee-left-pfp", label: "injury-knee-left-pfp", edge: "· L-KNEE · FLAGGED" },
      { nodeId: "49076000", label: "knee-structure", edge: "· contra: deep-flex" },
    ],
  },
  {
    kind: "thought",
    text: "Mon Lower has a deep-knee-flexion split squat. Propose swapping it for a hip-dominant hamstring walkout that loads the posterior chain without knee compression.",
  },
  { kind: "action", fn: "propose_edit", args: "day=mon, swap=#03" },
];

const DEMO_PROPOSAL: Proposal = {
  title: "PROPOSED CHANGE",
  body: "Swap a deep-knee-flexion split squat → a hip-hinge hamstring walkout in Mon Lower. Keeps the posterior-chain goal while staying inside the left-knee PFP constraint. Verified safe via query_movement_graph.",
  children: [
    {
      targetId: "wk3-day-mon",
      label: "#03",
      before: "03 · Dumbbell Goblet Split Squat · 3×10 · deep flexion",
      after: "03 · One-Kettlebell Hamstring Walkout · 3×8 · knee-safe",
      status: "clean",
    },
  ],
  state: "pending",
};

export function CoachPanel({ charts }: { charts: MemberChartsData }) {
  const [proposal, setProposal] = useState<Proposal>(DEMO_PROPOSAL);
  const [messages, setMessages] = useState<{ who: string; text: string }[]>([
    { who: "J. RIVERA · HUMAN", text: "My knee's been aching after training this week." },
  ]);

  // Quick-prompt / composer: in a live build this calls sendMessage({text}) on the
  // useChat hook wired to /api/chat. Here it appends the message locally so the UI
  // is exercisable without a key.
  const send = (text: string) => {
    setMessages((m) => [...m, { who: "J. RIVERA · HUMAN", text }]);
  };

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
        {messages.map((m, i) => (
          <div key={i} className="max-w-[88%] self-end rounded-[14px] border border-seam2 bg-panel2 px-[9px] py-[7px] text-[11px] text-ink3" style={{ borderWidth: "var(--border-w)", boxShadow: "var(--shadow)" }}>
            <span className="mb-[3px] block text-[8px] uppercase text-ink4" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.06em" }}>{m.who}</span>
            {m.text}
          </div>
        ))}

        <ReActTrace steps={DEMO_TRACE} />

        <ProposalCard
          proposal={proposal}
          onApply={() => setProposal((p) => ({ ...p, state: "applied" }))}
          onReject={() => setProposal((p) => ({ ...p, state: "rejected" }))}
        />
      </div>

      <QuickPrompts onSend={send} />

      <div className="flex flex-shrink-0 items-center gap-2 border-t border-seam bg-panel2 px-2.5 py-2" style={{ borderTopWidth: "var(--seam-w)" }}>
        <input
          className="flex-1 rounded border border-seam bg-panel px-2 py-1.5 text-[11px] text-ink2 placeholder:text-ink4"
          style={{ borderWidth: "var(--seam-w)" }}
          placeholder="Message coach…"
          onKeyDown={(e) => {
            if (e.key === "Enter" && e.currentTarget.value.trim()) {
              send(e.currentTarget.value.trim());
              e.currentTarget.value = "";
            }
          }}
        />
        <span className="rounded border border-seam px-2.5 py-1.5 text-[9px] uppercase text-ink3" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.12em", borderWidth: "var(--seam-w)" }}>SEND</span>
      </div>
    </div>
  );
}
