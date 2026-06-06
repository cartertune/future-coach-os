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
    expect(screen.getByText("TRAVERSAL")).toBeInTheDocument();
    expect(screen.getByText("Split Squat")).toBeInTheDocument();
    expect(screen.getByText("knee")).toBeInTheDocument();
    // The edge label appears as a directed hop "—stresses→" in the chain.
    expect(screen.getByText("—stresses→")).toBeInTheDocument();
    expect(screen.getByText(/⊘ rejected/)).toBeInTheDocument();
  });

  it("renders a MULTI-STEP path coherently (each hop shows its real endpoints, injury not dropped)", () => {
    // A pattern contraindication: exercise→pattern AND injury→contraindicated_for→pattern.
    // The old chain-renderer duplicated the pattern node and dropped the injury;
    // the fix shows each edge's true from→to.
    const step: TraceStep = {
      kind: "observation",
      text: "Unsafe: contraindicated pattern",
      safetyVerdict: { safe: false, label: "Jump Squat" },
      safetyPath: [
        { from: { id: "ex-2", label: "Jump Squat" }, edge: "has_pattern", to: { id: "pat:plyo", label: "plyometrics" } },
        { from: { id: "inj-knee", label: "L-knee PFP" }, edge: "contraindicated_for", to: { id: "pat:plyo", label: "plyometrics" } },
      ],
    };
    render(<ReActTrace steps={[step]} />);
    // Both the exercise AND the injury node are shown (the injury is the clinical reason).
    expect(screen.getByText("Jump Squat")).toBeInTheDocument();
    expect(screen.getByText("L-knee PFP")).toBeInTheDocument();
    expect(screen.getByText("—has_pattern→")).toBeInTheDocument();
    expect(screen.getByText("—contraindicated_for→")).toBeInTheDocument();
    // The pattern node appears as the target of both hops (2 instances) — correct.
    expect(screen.getAllByText("plyometrics").length).toBe(2);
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
    expect(screen.queryByText("TRAVERSAL")).not.toBeInTheDocument();
    expect(screen.getByText("10 results: Dumbbell Press")).toBeInTheDocument();
  });
});

describe("SafeExercisesViz in the trace", () => {
  it("renders the safe-options node list (not a bare JSON dump)", () => {
    const step: TraceStep = {
      kind: "observation",
      text: "10 safe + available exercises",
      safeListTotal: 10,
      safeList: [
        { exerciseId: "ex1", label: "Glute Bridge", muscleGroups: ["glutes", "hamstrings"], equipment: ["Mat"] },
        { exerciseId: "ex2", label: "Dumbbell RDL", muscleGroups: ["hamstrings"], equipment: ["Dumbbell"] },
      ],
    };
    render(<ReActTrace steps={[step]} />);
    expect(screen.getByText(/10 SAFE · AVAILABLE/)).toBeInTheDocument();
    expect(screen.getByText("Glute Bridge")).toBeInTheDocument();
    expect(screen.getByText("Dumbbell RDL")).toBeInTheDocument();
    expect(screen.getByText(/glutes · hamstrings/)).toBeInTheDocument();
  });

  it("caps the list and shows a '+N more' tail + the filter note", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      exerciseId: `ex${i}`,
      label: `Exercise ${i}`,
      muscleGroups: [],
      equipment: [],
    }));
    const step: TraceStep = {
      kind: "observation",
      text: "12 safe + available exercises",
      safeListTotal: 12,
      safeList: many,
      safeListNote: "couldn't resolve \"glutes\" — showing all available options.",
    };
    render(<ReActTrace steps={[step]} />);
    expect(screen.getByText("+4 more")).toBeInTheDocument(); // 12 total, 8 shown
    expect(screen.getByText(/couldn't resolve/)).toBeInTheDocument();
  });
});
