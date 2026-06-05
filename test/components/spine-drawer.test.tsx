import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemberSpine } from "@/components/build/MemberSpine";
import { DetailDrawer } from "@/components/build/DetailDrawer";
import { HighlightProvider, useHighlight } from "@/components/build/highlight-context";
import { EvidenceChip } from "@/components/build/EvidenceChip";
import type { MemberView } from "@/src/lib/artifact/member-view";
import type { ProvenanceChain } from "@/src/lib/provenance/projection";

/**
 * U11 — member spine + drawer + evidence-highlight tests. The spine flags render
 * from member.injuries (Jordan → one flag, NO L-HAM anywhere); flyovers are
 * one-at-a-time; the drawer has 3 states; evidence chips highlight graph nodes.
 */

const view: MemberView = {
  name: "Jordan Rivera",
  age: 41,
  sex: "female",
  flags: [
    { nodeId: "injury-knee-left-pfp", region: "left knee", joint: "knee", status: "recovering", severity: "flag", note: "Patellofemoral pain; avoid deep knee flexion." },
  ],
  labs: [{ key: "Ferritin", value: "41", unit: "ng/mL", status: "in range" }],
  signals: [
    { key: "Adherence", value: "50%", trend: "declining", severity: "decline" },
    { key: "Churn risk", value: "elevated", trend: "", severity: "elevated" },
  ],
  history: [{ date: "2026-05-10", label: "left knee recovering", status: "recovering" }],
  graphView: {
    nodes: [
      { id: "injury-knee-left-pfp", label: "Left-knee PFP", type: "injury", shape: "injury" },
      { id: "goal:goal_knee", label: "Squat return", type: "goal", shape: "goal" },
    ],
    edges: [{ src: "injury-knee-left-pfp", dst: "goal:goal_knee", type: "affects" }],
  },
};

describe("U11 — member spine", () => {
  it("renders exactly one injury flag and NO L-HAM anywhere (C1)", () => {
    const { container } = render(<MemberSpine view={view} />);
    // The flag dot carries the injury node id.
    expect(container.querySelector('[data-target="injury-knee-left-pfp"]')).toBeInTheDocument();
    // No L-HAM / hamstring text leaks into the spine.
    expect(container.textContent).not.toMatch(/L-HAM|hamstring|ecc.*cap/i);
  });

  it("opens a flyover on glyph click and shows real KG2 content", () => {
    render(<MemberSpine view={view} />);
    fireEvent.click(screen.getByText("SIG"));
    expect(screen.getByText("SIGNALS · DECLINE")).toBeInTheDocument();
    // Jordan's real signal, not ferritin shaping.
    expect(screen.getByText("Adherence")).toBeInTheDocument();
    expect(screen.getByText("50%")).toBeInTheDocument();
  });

  it("flyovers are one-at-a-time (opening labs closes signals)", () => {
    render(<MemberSpine view={view} />);
    fireEvent.click(screen.getByText("SIG"));
    expect(screen.getByText("SIGNALS · DECLINE")).toBeInTheDocument();
    fireEvent.click(screen.getByText("LABS"));
    expect(screen.getByText("BIOMARKERS · LABS")).toBeInTheDocument();
    expect(screen.queryByText("SIGNALS · DECLINE")).not.toBeInTheDocument();
  });
});

describe("U11 — detail drawer states", () => {
  const chain: ProvenanceChain = {
    primary: "Biased by the knee flag.",
    links: [{ predicate: "wasInfluencedBy", label: "L-KNEE PFP", nodeId: "injury-knee-left-pfp" }],
    scope: "MON LOWER",
  };

  it("open state shows the projected provenance; closed shows only the lip prompt", () => {
    const { rerender } = render(
      <DetailDrawer state="closed" scopeLabel="" provenance={null} onMinimize={() => {}} onClose={() => {}} onLipClick={() => {}} />,
    );
    expect(screen.getByText(/SELECT A CELL/)).toBeInTheDocument();

    rerender(
      <DetailDrawer state="open" scopeLabel="MON LOWER" provenance={chain} onMinimize={() => {}} onClose={() => {}} onLipClick={() => {}} />,
    );
    expect(screen.getByText("Biased by the knee flag.")).toBeInTheDocument();
    expect(screen.getByText("BIASED-BY")).toBeInTheDocument();
  });

  it("minimize and close controls fire their handlers", () => {
    const onMinimize = vi.fn();
    const onClose = vi.fn();
    render(
      <DetailDrawer state="open" scopeLabel="X" provenance={chain} onMinimize={onMinimize} onClose={onClose} onLipClick={() => {}} />,
    );
    fireEvent.click(screen.getByTitle("Minimize"));
    expect(onMinimize).toHaveBeenCalled();
    fireEvent.click(screen.getByTitle("Collapse"));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("U11 — evidence chip highlights the graph node", () => {
  function Probe() {
    const { highlightedNodeId } = useHighlight();
    return <div data-testid="hl">{highlightedNodeId ?? "none"}</div>;
  }
  it("clicking an evidence chip sets the highlighted node id", () => {
    render(
      <HighlightProvider>
        <Probe />
        <EvidenceChip nodeId="injury-knee-left-pfp" node="L-KNEE PFP" />
      </HighlightProvider>,
    );
    expect(screen.getByTestId("hl").textContent).toBe("none");
    const chip = screen.getByText("L-KNEE PFP").closest("[data-target]")!;
    fireEvent.click(chip);
    expect(screen.getByTestId("hl").textContent).toBe("injury-knee-left-pfp");
  });
});
