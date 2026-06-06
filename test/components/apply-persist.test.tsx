import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ProposalCard, type Proposal } from "@/components/build/ProposalCard";

/**
 * A-U4 — the proposal card's persistence-aware lifecycle. The headline fix is
 * that "PROVENANCE WRITTEN" renders ONLY after a confirmed DB write (the
 * `applied` state), never on a local flip. These tests pin each state's visible
 * contract; the Server Action call/persist path is covered by the node test
 * test/actions/apply-proposal.test.ts.
 */

const base: Proposal = {
  title: "PROPOSED CHANGE",
  body: "Swap a deep-flexion split squat → a hamstring walkout. Verified safe.",
  children: [
    { targetId: "card-1", label: "#03", before: "Split Squat", after: "Hamstring Walkout", status: "clean" },
  ],
  state: "pending",
  edit: { op: "swap", target: "wk3-mon", exerciseId: "exercise:hamstring-walkout" },
};

describe("A-U4 — proposal card lifecycle", () => {
  it("does NOT show PROVENANCE WRITTEN while pending", () => {
    render(<ProposalCard proposal={base} onApply={() => {}} onReject={() => {}} />);
    expect(screen.queryByText(/PROVENANCE WRITTEN/)).not.toBeInTheDocument();
    expect(screen.getByText("APPLY")).toBeInTheDocument();
  });

  it("shows an in-flight footer while applying and HIDES the buttons + written text", () => {
    render(<ProposalCard proposal={{ ...base, state: "applying" }} onApply={() => {}} onReject={() => {}} />);
    expect(screen.getByText(/APPLYING · WRITING TO DATABASE/)).toBeInTheDocument();
    expect(screen.queryByText("APPLY")).not.toBeInTheDocument();
    // The crux: no "written" claim until the server confirms.
    expect(screen.queryByText(/PROVENANCE WRITTEN/)).not.toBeInTheDocument();
  });

  it("shows PROVENANCE WRITTEN only on the confirmed applied state", () => {
    render(<ProposalCard proposal={{ ...base, state: "applied" }} onApply={() => {}} onReject={() => {}} />);
    expect(screen.getByText(/CHANGE APPLIED · PROVENANCE WRITTEN/)).toBeInTheDocument();
    expect(screen.queryByText("APPLY")).not.toBeInTheDocument();
  });

  it("a stale proposal surfaces a refresh message and no buttons (no auto-retry)", () => {
    render(
      <ProposalCard
        proposal={{ ...base, state: "stale", statusMessage: "The plan changed — refreshed." }}
        onApply={() => {}}
        onReject={() => {}}
      />,
    );
    expect(screen.getByText(/The plan changed/)).toBeInTheDocument();
    expect(screen.queryByText("APPLY")).not.toBeInTheDocument();
    expect(screen.queryByText("RETRY")).not.toBeInTheDocument();
  });

  it("a failed proposal offers a RETRY that re-fires onApply, plus the error message", () => {
    const onApply = vi.fn();
    render(
      <ProposalCard
        proposal={{ ...base, state: "failed", statusMessage: "Blocked by the safety gate." }}
        onApply={onApply}
        onReject={() => {}}
      />,
    );
    expect(screen.getByText(/Blocked by the safety gate/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("RETRY"));
    expect(onApply).toHaveBeenCalledWith(["card-1"]);
    // No premature written claim on a failure.
    expect(screen.queryByText(/PROVENANCE WRITTEN/)).not.toBeInTheDocument();
  });

  it("a rejected proposal shows CHANGE REJECTED and no written/provenance text", () => {
    render(<ProposalCard proposal={{ ...base, state: "rejected" }} onApply={() => {}} onReject={() => {}} />);
    expect(screen.getByText(/CHANGE REJECTED/)).toBeInTheDocument();
    expect(screen.queryByText(/PROVENANCE WRITTEN/)).not.toBeInTheDocument();
  });
});
