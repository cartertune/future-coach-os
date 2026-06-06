import { afterEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ArtifactCenter } from "@/components/build/ArtifactCenter";
import { useArtifactStore } from "@/store/artifact-store";
import type { Block, Day, Plan, Week } from "@/src/lib/artifact/model";

/**
 * The center-panel proposal diff: when a pending swap preview targets the
 * displayed day, the center DAY view strikes the removed exercise and inserts a
 * highlighted proposed row in place — mirroring the chat card (the mockup showed
 * the change in BOTH places).
 */

function day(): Day {
  return {
    id: "wk3-mon",
    weekday: "Mon",
    spec: { intent: null },
    type: "strength",
    sessionType: "strength_lower",
    primary: "MON · LOWER",
    durationMin: 50,
    targetMuscleGroups: [],
    isFlagged: true,
    chip: null,
    note: null,
    exercises: [
      { id: "ex-old", order: 4, exerciseId: "ex:nordic", displayName: "Nordic Curl", phase: "main", sets: 3, reps: "3 × 6", loadOrRpe: "BW", restSeconds: 90, note: null, supersetGroup: null, diffState: "current", provenance: null },
    ],
    provenance: null,
  };
}
function week(): Week {
  return { id: "w-3", index: 3, label: "WK 3", spec: { intent: null }, summary: "", densityBars: [6], status: "current", isCurrent: true, days: [day()], provenance: null };
}
function block(): Block {
  return { id: "b", index: 2, name: "02 ACCUM", spec: { intent: "x", constraints: [] }, weekRange: "WK 5-8", durationWeeks: 4, status: "current", progressPct: 50, isCurrent: true, weeks: [week()], provenance: null };
}
const plan: Plan = { id: "p", memberId: "m", title: "Q3", spec: { goalSummary: "" }, blocks: [block()], provenance: null };

const props = {
  plan,
  zoom: "day" as const,
  scope: { blockId: "b", weekId: "w-3", dayId: "wk3-mon" },
  selectedId: null,
  onSelect: () => {},
  onDrill: () => {},
};

afterEach(() => {
  useArtifactStore.getState().setPendingProposal(null);
});

describe("center panel — pending proposal diff", () => {
  it("shows the committed exercise normally when there is no pending proposal", () => {
    render(<ArtifactCenter {...props} />);
    expect(screen.getByText("Nordic Curl")).toBeInTheDocument();
    expect(screen.queryByText(/PROPOSED CHANGE · IN REVIEW/)).not.toBeInTheDocument();
  });

  it("strikes the removed exercise and inserts the highlighted proposed row", () => {
    useArtifactStore.getState().setPendingProposal({
      kind: "swap",
      dayId: "wk3-mon",
      removedInstanceId: "ex-old",
      before: { order: 4, displayName: "Nordic Curl", reps: "3 × 6", loadOrRpe: "BW" },
      after: { order: 4, displayName: "Single-Leg RDL", reps: "3 × 8/side", loadOrRpe: "@ RPE 6" },
      baseHash: "abc123",
    });
    render(<ArtifactCenter {...props} />);

    // Banner announces the in-review change.
    expect(screen.getByText(/PROPOSED CHANGE · IN REVIEW/)).toBeInTheDocument();
    // The removed exercise still shows (struck) + the proposed replacement.
    expect(screen.getByText("Nordic Curl")).toBeInTheDocument();
    expect(screen.getByText("Single-Leg RDL")).toBeInTheDocument();
    expect(screen.getByText("3 × 8/side")).toBeInTheDocument();
    // Row markers: the struck "− removing" and the new "+ proposed" cells.
    expect(screen.getByText(/− removing/i)).toBeInTheDocument();
    expect(screen.getByText(/\+ proposed/i)).toBeInTheDocument();
  });

  it("does NOT overlay a preview that targets a different day", () => {
    useArtifactStore.getState().setPendingProposal({
      kind: "swap",
      dayId: "some-other-day",
      removedInstanceId: "ex-old",
      before: { order: 4, displayName: "Nordic Curl", reps: "3 × 6", loadOrRpe: "BW" },
      after: { order: 4, displayName: "Single-Leg RDL", reps: "3 × 8/side", loadOrRpe: "@ RPE 6" },
      baseHash: "abc123",
    });
    render(<ArtifactCenter {...props} />);
    expect(screen.queryByText("Single-Leg RDL")).not.toBeInTheDocument();
    expect(screen.queryByText(/PROPOSED CHANGE · IN REVIEW/)).not.toBeInTheDocument();
  });

  it("shows a generate summary banner when a generate proposal targets the day", () => {
    useArtifactStore.getState().setPendingProposal({
      kind: "generate",
      dayId: "wk3-mon",
      summary: "Regenerate MON · LOWER as a new safe session (~35 min, knee-safe).",
      baseHash: "abc123",
    });
    render(<ArtifactCenter {...props} />);
    expect(screen.getByText(/Regenerate MON · LOWER/)).toBeInTheDocument();
  });
});
