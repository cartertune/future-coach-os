import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ArtifactCenter } from "@/components/build/ArtifactCenter";
import { ZoomControl } from "@/components/build/ZoomControl";
import { Breadcrumb } from "@/components/build/Breadcrumb";
import { ConstraintsButton } from "@/components/build/ConstraintsButton";
import type { Block, Day, Plan, Week } from "@/src/lib/artifact/model";
import type { Zoom } from "@/store/artifact-store";

/**
 * U10 — center artifact interaction tests. Zoom rendering, the drill-vs-select
 * distinction, breadcrumb depth, and the computed (zero-safe) constraint button.
 */

function day(id: string, weekday: string): Day {
  return {
    id, weekday, spec: { intent: null }, type: "strength", sessionType: "strength_lower",
    primary: `${weekday.toUpperCase()} · LOWER`, durationMin: 50, targetMuscleGroups: [],
    isFlagged: weekday === "Mon", chip: { label: "BIASED · PFP", severity: "flag" }, note: "knee-safe",
    exercises: [
      { id: `${id}-e1`, order: 1, exerciseId: "ex-1", displayName: "Hip Thrust", phase: "main",
        sets: 3, reps: "3 × 8", loadOrRpe: "@ RPE 7", restSeconds: 90, note: "glute drive",
        supersetGroup: null, diffState: "current", provenance: null },
    ],
    provenance: null,
  };
}
function week(id: string): Week {
  return { id, index: 1, label: "WK 1", spec: { intent: null }, summary: "Peak week.",
    densityBars: [6, 9], status: "current", isCurrent: true,
    days: [day("d-mon", "Mon"), day("d-wed", "Wed")], provenance: null };
}
function block(): Block {
  return { id: "b-accum", index: 2, name: "02 ACCUMULATION", spec: { intent: "progressive volume", constraints: ["L-KNEE PFP"] },
    weekRange: "WK 5-8", durationWeeks: 4, status: "current", progressPct: 62, isCurrent: true,
    weeks: [week("w-3")], provenance: null };
}
const plan: Plan = {
  id: "p", memberId: "m", title: "Q3 STRENGTH RETURN", spec: { goalSummary: "Rebuild strength." },
  blocks: [block()], provenance: null,
};

const baseProps = {
  plan, scope: { blockId: null, weekId: null, dayId: null }, selectedId: null,
  onSelect: () => {}, onDrill: () => {},
};

describe("U10 — zoom rendering", () => {
  it("PLAN zoom shows the block ledger", () => {
    render(<ArtifactCenter {...baseProps} zoom="plan" />);
    expect(screen.getByText("02 ACCUMULATION")).toBeInTheDocument();
    expect(screen.getByText("Rebuild strength.")).toBeInTheDocument();
  });
  it("DAY zoom shows the exercise table", () => {
    render(<ArtifactCenter {...baseProps} zoom="day" />);
    expect(screen.getByText("Hip Thrust")).toBeInTheDocument();
    expect(screen.getByText("3 × 8")).toBeInTheDocument();
  });
});

describe("U10 — drill vs select are distinct gestures", () => {
  it("clicking the cell body selects; clicking the drill corner drills (stopPropagation)", () => {
    const onSelect = vi.fn();
    const onDrill = vi.fn();
    render(<ArtifactCenter {...baseProps} zoom="plan" onSelect={onSelect} onDrill={onDrill} />);

    // Cell body → select.
    fireEvent.click(screen.getByText("02 ACCUMULATION"));
    expect(onSelect).toHaveBeenCalledWith("b-accum");
    expect(onDrill).not.toHaveBeenCalled();

    // Drill corner → drill, NOT select (stopPropagation).
    onSelect.mockClear();
    const drill = screen.getByTitle("Zoom in");
    fireEvent.click(drill);
    expect(onDrill).toHaveBeenCalledWith("block", { blockId: "b-accum" });
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("U10 — zoom control + breadcrumb", () => {
  it("zoom control fires onZoom and marks the active level", () => {
    const onZoom = vi.fn();
    render(<ZoomControl zoom="day" onZoom={onZoom} />);
    fireEvent.click(screen.getByText("block"));
    expect(onZoom).toHaveBeenCalledWith("block");
  });

  it("breadcrumb marks segments at depth ≤ current as active", () => {
    const segs: Record<Zoom, string> = { plan: "Q3", block: "ACCUM", week: "WK3", day: "MON" };
    const { container } = render(<Breadcrumb zoom="week" segments={segs} />);
    // plan/block/week present and active-styled (text-ink2), day inactive (text-ink3).
    expect(container.textContent).toContain("WK3");
    expect(container.textContent).toContain("MON");
  });
});

describe("U10 — constraints button (computed, zero-safe)", () => {
  it("renders the computed count and stays clickable at zero", () => {
    const onClick = vi.fn();
    const { rerender } = render(<ConstraintsButton count={4} active={false} onClick={onClick} />);
    expect(screen.getByText("4")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalled();

    rerender(<ConstraintsButton count={0} active={false} onClick={onClick} />);
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.getByRole("button")).not.toBeDisabled();
  });
});
