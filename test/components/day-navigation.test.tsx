import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ArtifactCenter } from "@/components/build/ArtifactCenter";
import type { Block, Day, ExerciseInstance, Plan, Week } from "@/src/lib/artifact/model";

/**
 * Day-navigation visibility (Fix A). The bug: `scope.dayId` is the sole pin for
 * which day DayView renders, and clicking a day cell only set `selectedId` — so
 * at DAY zoom `currentDay` fell back to `find(isFlagged)`. Because ALL training
 * days are flagged, that always resolved to the first one (Monday), making every
 * day-view show Monday's session regardless of which day was picked — the user
 * read this as "my edit changed all days."
 *
 * The fix: DayView resolves the rendered day as scope.dayId → selectedId →
 * flagged → days[0]. These tests pin that the rendered day FOLLOWS the user's
 * selection / scope, not the flagged fallback.
 */

function ex(id: string, name: string): ExerciseInstance {
  return {
    id, order: 1, exerciseId: `cat-${id}`, displayName: name, phase: "main",
    sets: 3, reps: "3 × 8", loadOrRpe: "@ RPE 7", restSeconds: 90, note: null,
    supersetGroup: null, diffState: "current", provenance: null,
  };
}

function day(id: string, weekday: string, exerciseName: string): Day {
  return {
    id, weekday, spec: { intent: null }, type: "strength", sessionType: "strength_lower",
    primary: `${weekday.toUpperCase()} · LOWER`, durationMin: 50, targetMuscleGroups: [],
    // EVERY training day is flagged — this is the real seed shape and the reason
    // the flagged fallback strands the view on Monday.
    isFlagged: true, chip: null, note: null,
    exercises: [ex(`${id}-e1`, exerciseName)], provenance: null,
  };
}

function makePlan(): Plan {
  const days = [
    day("d-mon", "Mon", "MON-ONLY-EXERCISE"),
    day("d-wed", "Wed", "WED-ONLY-EXERCISE"),
    day("d-thu", "Thu", "THU-ONLY-EXERCISE"),
  ];
  const week: Week = {
    id: "w-3", index: 3, label: "WK 3", spec: { intent: null }, summary: "Peak week.",
    densityBars: [6], status: "current", isCurrent: true, days, provenance: null,
  };
  const block: Block = {
    id: "b-accum", index: 2, name: "02 ACCUMULATION",
    spec: { intent: "x", constraints: [] }, weekRange: "WK 5-8", durationWeeks: 4,
    status: "current", progressPct: 62, isCurrent: true, weeks: [week], provenance: null,
  };
  return { id: "p", memberId: "m", title: "Q3", spec: { goalSummary: "g" }, blocks: [block], provenance: null };
}

const base = {
  plan: makePlan(),
  onSelect: () => {},
  onDrill: () => {},
};

describe("Fix A — DayView renders the day the user navigated to", () => {
  it("falls back to the flagged day (Monday) when no day is scoped or selected", () => {
    render(
      <ArtifactCenter
        {...base}
        zoom="day"
        scope={{ blockId: null, weekId: null, dayId: null }}
        selectedId={null}
      />,
    );
    expect(screen.getByText("MON-ONLY-EXERCISE")).toBeInTheDocument();
    expect(screen.queryByText("THU-ONLY-EXERCISE")).not.toBeInTheDocument();
  });

  it("renders the SELECTED day even when another day is flagged (the bug fix)", () => {
    // selectedId points at Thursday; without the fix the flagged-fallback would
    // still render Monday.
    render(
      <ArtifactCenter
        {...base}
        zoom="day"
        scope={{ blockId: null, weekId: null, dayId: null }}
        selectedId="d-thu"
      />,
    );
    expect(screen.getByText("THU-ONLY-EXERCISE")).toBeInTheDocument();
    expect(screen.queryByText("MON-ONLY-EXERCISE")).not.toBeInTheDocument();
  });

  it("renders the SCOPED day (scope.dayId wins over selection and flag)", () => {
    render(
      <ArtifactCenter
        {...base}
        zoom="day"
        scope={{ blockId: null, weekId: null, dayId: "d-wed" }}
        selectedId="d-thu"
      />,
    );
    expect(screen.getByText("WED-ONLY-EXERCISE")).toBeInTheDocument();
    expect(screen.queryByText("MON-ONLY-EXERCISE")).not.toBeInTheDocument();
    expect(screen.queryByText("THU-ONLY-EXERCISE")).not.toBeInTheDocument();
  });

  it("clicking a day cell at WEEK zoom both selects AND scopes that day", () => {
    // The WeekView body click must now propagate the day id into BOTH onSelect
    // (highlight + drawer) and onDrill (scope.dayId), so a later DAY zoom shows it.
    const onSelect = vi.fn();
    const onDrill = vi.fn();
    render(
      <ArtifactCenter
        {...base}
        zoom="week"
        scope={{ blockId: null, weekId: null, dayId: null }}
        selectedId={null}
        onSelect={onSelect}
        onDrill={onDrill}
      />,
    );
    // The week grid shows each day's first exercise; click Thursday's cell body.
    fireEvent.click(screen.getByText("THU-ONLY-EXERCISE"));
    expect(onSelect).toHaveBeenCalledWith("d-thu");
    // scope.dayId is set (zoom stays "week") so zooming to DAY lands on Thursday.
    expect(onDrill).toHaveBeenCalledWith("week", { dayId: "d-thu" });
  });
});
