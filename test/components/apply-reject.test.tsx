import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ProposalCard, type Proposal } from "@/components/build/ProposalCard";
import { MemberCharts, type MemberChartsData } from "@/components/build/MemberCharts";
import { QuickPrompts } from "@/components/build/QuickPrompts";

/**
 * U12 — coach panel tests. APPLY/REJECT on the proposal card, blocked-child
 * treatment, charts grounded in Jordan's real data, quick-prompt send.
 */

const proposal: Proposal = {
  title: "PROPOSED CHANGE",
  body: "Swap a deep-flexion split squat → a hamstring walkout. Verified safe.",
  children: [
    { targetId: "mon", label: "#03", before: "Split Squat · deep flexion", after: "Hamstring Walkout · knee-safe", status: "clean" },
  ],
  state: "pending",
};

describe("U12 — proposal card APPLY / REJECT", () => {
  it("APPLY fires with the clean child target ids", () => {
    const onApply = vi.fn();
    render(<ProposalCard proposal={proposal} onApply={onApply} onReject={() => {}} />);
    fireEvent.click(screen.getByText("APPLY"));
    expect(onApply).toHaveBeenCalledWith(["mon"]);
  });

  it("REJECT fires its handler", () => {
    const onReject = vi.fn();
    render(<ProposalCard proposal={proposal} onApply={() => {}} onReject={onReject} />);
    fireEvent.click(screen.getByText("REJECT"));
    expect(onReject).toHaveBeenCalled();
  });

  it("an applied proposal retires the card (no APPLY button, shows provenance-written)", () => {
    render(<ProposalCard proposal={{ ...proposal, state: "applied" }} onApply={() => {}} onReject={() => {}} />);
    expect(screen.queryByText("APPLY")).not.toBeInTheDocument();
    expect(screen.getByText(/CHANGE APPLIED · PROVENANCE WRITTEN/)).toBeInTheDocument();
  });

  it("a blocked child renders in the blocked treatment and is not appliable", () => {
    const blocked: Proposal = {
      ...proposal,
      children: [{ ...proposal.children[0], status: "blocked", blockReason: "introduces a contraindicated exercise" }],
    };
    render(<ProposalCard proposal={blocked} onApply={() => {}} onReject={() => {}} />);
    expect(screen.getByText("BLOCKED")).toBeInTheDocument();
    // APPLY ALL is disabled when there are no clean children.
    expect(screen.getByText("APPLY")).toBeDisabled();
  });

  it("a multi-child cascade renders APPLY ALL with the count", () => {
    const multi: Proposal = {
      ...proposal,
      children: [
        proposal.children[0],
        { targetId: "wed", label: "#02", before: "X", after: "Y", status: "clean" },
      ],
    };
    render(<ProposalCard proposal={multi} onApply={() => {}} onReject={() => {}} />);
    expect(screen.getByText("APPLY ALL")).toBeInTheDocument();
    expect(screen.getByText(/2 PROPOSED CHANGES/)).toBeInTheDocument();
  });
});

describe("U12 — member charts ground in real data", () => {
  const data: MemberChartsData = {
    adherence: [
      { weekOf: "2026-05-12", pct: 100 },
      { weekOf: "2026-05-19", pct: 100 },
      { weekOf: "2026-05-26", pct: 75 },
      { weekOf: "2026-06-02", pct: 50 },
    ],
    adherenceTrend: "declining",
    sleep: [6.1, 5.4, 7.2, 6.0, 5.1, 7.8, 6.3],
    churn: { level: "elevated", reasons: ["adherence drop"] },
    brief: [{ type: "celebrate", text: "Congratulate Jordan on the pain-free squat session." }],
  };

  it("renders Jordan's adherence (100→50), sleep avg, and elevated churn", () => {
    render(<MemberCharts data={data} />);
    expect(screen.getByText(/ADHERENCE · DECLINING/)).toBeInTheDocument();
    expect(screen.getByText("elevated")).toBeInTheDocument();
    // Sleep avg of the 7 values ≈ 6.3h.
    expect(screen.getByText(/6\.\dh/)).toBeInTheDocument();
    // Morning brief text present.
    expect(screen.getByText(/pain-free squat session/)).toBeInTheDocument();
  });
});

describe("U12 — quick prompts", () => {
  it("clicking a quick prompt sends its text", () => {
    const onSend = vi.fn();
    render(<QuickPrompts onSend={onSend} />);
    fireEvent.click(screen.getByText("How's adherence trending?"));
    expect(onSend).toHaveBeenCalledWith("How's adherence trending?");
  });
});
