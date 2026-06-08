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

describe("U6 — flag rendering is client-agnostic (side + treatment)", () => {
  function flagView(flag: MemberView["flags"][number]): MemberView {
    return { ...view, flags: [flag] };
  }

  it("CHARACTERIZATION: Jordan's recovering left-knee flag renders 'L-KNEE' with the critical (red-pulse) dot", () => {
    const { container } = render(<MemberSpine view={view} />);
    expect(container.textContent).toMatch(/L-KNEE/);
    const dot = container.querySelector('[data-target="injury-knee-left-pfp"] span');
    // critical dot fills red (not the amber-ring resolving treatment).
    expect((dot as HTMLElement).style.background).toContain("--red");
  });

  it("a RIGHT-shoulder injury renders 'R-SHOULDER', not 'L-SHOULDER'", () => {
    const { container } = render(
      <MemberSpine
        view={flagView({
          nodeId: "inj_shoulder_right",
          region: "right shoulder",
          joint: "shoulder",
          status: "recovering",
          severity: "flag",
          note: "Rotator cuff strain.",
        })}
      />,
    );
    expect(container.textContent).toMatch(/R-SHOULDER/);
    expect(container.textContent).not.toMatch(/L-SHOULDER/);
  });

  it("a low-back injury (no side) renders the region label with no wrong side prefix", () => {
    const { container } = render(
      <MemberSpine
        view={flagView({
          nodeId: "inj_low_back",
          region: "low back",
          joint: "lumbar spine",
          status: "flare",
          severity: "flag",
          note: "Low-back flare.",
        })}
      />,
    );
    // lumbar spine has no left/right → no "L-"/"R-" prefix.
    expect(container.textContent).not.toMatch(/L-LUMBAR|R-LUMBAR/);
    expect(container.textContent).toMatch(/LUMBAR SPINE/);
  });

  it("a resolved injury renders the calm amber-ring dot, not the red pulse", () => {
    const { container } = render(
      <MemberSpine
        view={flagView({
          nodeId: "inj_old",
          region: "left ankle",
          joint: "ankle",
          status: "resolved",
          severity: "flag",
          note: "Old sprain, resolved.",
        })}
      />,
    );
    const dot = container.querySelector('[data-target="inj_old"] span') as HTMLElement;
    // resolving dot uses an amber RING (a border + transparent fill), NOT the
    // red-filled critical dot. (happy-dom drops the CSS var from the border
    // shorthand, so assert the distinguishing structure: has a border, no red fill.)
    expect(dot.style.border).toContain("solid");
    expect(dot.style.background).not.toContain("--red");
    expect(dot.style.background).toBe("transparent");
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
