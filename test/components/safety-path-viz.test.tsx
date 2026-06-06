import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReActTrace, type TraceStep } from "@/components/build/ReActTrace";

/**
 * The inline safety-traversal viz: a query_movement_graph safety result renders a
 * node-chain showing WHY an exercise is safe or unsafe (the walked path), so the
 * coach can visualize the approval/rejection — the user's request.
 */

describe("SafetyPathViz in the trace", () => {
  it("renders the rejection path for an UNSAFE exercise (exercise → joint, ⊘)", () => {
    const step: TraceStep = {
      kind: "observation",
      text: 'Unsafe: "Split Squat" is unsafe: stresses knee',
      safetyVerdict: { safe: false, label: "Split Squat" },
      safetyPath: [
        { from: { id: "ex-1", label: "Split Squat" }, edge: "stresses", to: { id: "joint:knee", label: "knee" } },
      ],
    };
    render(<ReActTrace steps={[step]} />);
    expect(screen.getByText("TRAVERSAL ·")).toBeInTheDocument();
    expect(screen.getByText("Split Squat")).toBeInTheDocument();
    expect(screen.getByText("knee")).toBeInTheDocument();
    // The edge label appears as a directed hop "—stresses→" in the chain.
    expect(screen.getByText("—stresses→")).toBeInTheDocument();
    expect(screen.getByText("⊘")).toBeInTheDocument(); // rejected marker
  });

  it("renders the approval treatment for a SAFE exercise (✓, passed gates)", () => {
    const step: TraceStep = {
      kind: "observation",
      text: "Safe: Hip Thrust",
      safetyVerdict: { safe: true, label: "Hip Thrust" },
      safetyPath: [],
    };
    render(<ReActTrace steps={[step]} />);
    expect(screen.getByText("Hip Thrust")).toBeInTheDocument();
    expect(screen.getByText("✓")).toBeInTheDocument();
    expect(screen.getByText(/passed injury · equipment · pattern gates/)).toBeInTheDocument();
  });

  it("does NOT render the viz for a non-safety observation", () => {
    const step: TraceStep = { kind: "observation", text: "10 results: Dumbbell Press" };
    render(<ReActTrace steps={[step]} />);
    expect(screen.queryByText("TRAVERSAL ·")).not.toBeInTheDocument();
    expect(screen.getByText("10 results: Dumbbell Press")).toBeInTheDocument();
  });
});
