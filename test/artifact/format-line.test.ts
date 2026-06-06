import { describe, expect, it } from "vitest";
import { formatExerciseLine } from "@/src/lib/artifact/model";

/**
 * The shared exercise-line formatter — the one source of "04 · Name · 3×8 · @ RPE 7"
 * used by the proposal card, the center diff, and the agent view-context.
 */
describe("formatExerciseLine", () => {
  it("formats order · name · reps · load into a single line", () => {
    expect(
      formatExerciseLine({ order: 4, displayName: "Single-Leg RDL", reps: "3 × 8/side", loadOrRpe: "@ RPE 6" }),
    ).toBe("04 · Single-Leg RDL · 3 × 8/side · @ RPE 6");
  });

  it("zero-pads the order to two digits", () => {
    expect(formatExerciseLine({ order: 1, displayName: "X", reps: "3×5", loadOrRpe: "BW" })).toBe("01 · X · 3×5 · BW");
  });

  it("drops empty trailing fields cleanly (no dangling separators)", () => {
    expect(formatExerciseLine({ order: 2, displayName: "Plank", reps: "", loadOrRpe: "" })).toBe("02 · Plank");
  });
});
