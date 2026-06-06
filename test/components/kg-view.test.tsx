import { describe, expect, it } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { KnowledgeGraphView } from "@/components/build/KnowledgeGraphView";
import { HighlightProvider } from "@/components/build/highlight-context";
import type { GraphViewNode, GraphViewEdge } from "@/src/lib/artifact/member-view";

/**
 * The member KG view — FutureFit-shaped spine (injury → joint → exercise) in the
 * v3c aesthetic. Renders ranked node-link with a highlighted safety spine, a
 * legend, and a fullscreen modal.
 */

const nodes: GraphViewNode[] = [
  { id: "inj", label: "L-knee PFP", type: "injury", shape: "injury" },
  { id: "joint:knee", label: "knee", type: "joint", shape: "anatomy" },
  { id: "ex1", label: "Split Squat", type: "exercise", shape: "exercise" },
  { id: "goal1", label: "Squat return", type: "goal", shape: "goal" },
  { id: "sig1", label: "Adherence", type: "signal", shape: "signal" },
];
const edges: GraphViewEdge[] = [
  { src: "inj", dst: "joint:knee", type: "affects", spine: true },
  { src: "ex1", dst: "joint:knee", type: "stresses", spine: true },
  { src: "goal1", dst: "joint:knee", type: "targets" },
];

function renderKG() {
  return render(
    <HighlightProvider>
      <KnowledgeGraphView nodes={nodes} edges={edges} />
    </HighlightProvider>,
  );
}

describe("KnowledgeGraphView", () => {
  it("renders the spine nodes by kind", () => {
    renderKG();
    expect(screen.getByText("L-knee PFP")).toBeInTheDocument();
    expect(screen.getByText("knee")).toBeInTheDocument();
    expect(screen.getByText("Split Squat")).toBeInTheDocument();
  });

  it("shows a legend with the present node kinds + the safety spine key", () => {
    renderKG();
    expect(screen.getByText("Injury")).toBeInTheDocument();
    expect(screen.getByText("Joint / anatomy")).toBeInTheDocument();
    expect(screen.getByText("Exercise")).toBeInTheDocument();
    expect(screen.getByText("Safety spine")).toBeInTheDocument();
  });

  it("opens a fullscreen modal on expand and closes it", () => {
    renderKG();
    fireEvent.click(screen.getByTitle("Expand"));
    expect(screen.getByText(/INJURY → JOINT → EXERCISE/)).toBeInTheDocument();
    // close via the × button
    fireEvent.click(screen.getByText("×"));
    expect(screen.queryByText(/INJURY → JOINT → EXERCISE/)).not.toBeInTheDocument();
  });
});
