import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ExerciseToggle } from "@/components/exercises/ExerciseToggle";

/**
 * U7 — ExerciseToggle component tests. Optimistic flip + server-action call, with
 * revert-on-failure so a rejected toggle never shows a silent success.
 */

const mockToggle = vi.fn();
vi.mock("@/app/(app)/exercises/actions", () => ({
  toggleExercise: (...args: unknown[]) => mockToggle(...args),
}));

beforeEach(() => {
  mockToggle.mockReset();
});

describe("U7 — ExerciseToggle", () => {
  it("renders an enabled toggle as 'On' and checked", () => {
    render(<ExerciseToggle exerciseId="ex-1" initialEnabled={true} />);
    expect(screen.getByText("On")).toBeInTheDocument();
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  });

  it("renders a disabled toggle as 'Off' and unchecked", () => {
    render(<ExerciseToggle exerciseId="ex-2" initialEnabled={false} />);
    expect(screen.getByText("Off")).toBeInTheDocument();
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  });

  it("clicking calls toggleExercise with the id and the target enabled value", async () => {
    mockToggle.mockResolvedValue({ ok: true, exerciseId: "ex-3", enabled: false });
    render(<ExerciseToggle exerciseId="ex-3" initialEnabled={true} />);
    fireEvent.click(screen.getByRole("switch"));
    await waitFor(() =>
      expect(mockToggle).toHaveBeenCalledWith({ exerciseId: "ex-3", enabled: false }),
    );
    // Optimistic flip → now Off.
    expect(screen.getByText("Off")).toBeInTheDocument();
  });

  it("reverts and surfaces the reason when the action fails (no silent success)", async () => {
    mockToggle.mockResolvedValue({ ok: false, reason: "not a catalog exercise" });
    render(<ExerciseToggle exerciseId="ex-4" initialEnabled={true} />);
    fireEvent.click(screen.getByRole("switch"));
    // After the failed action resolves, the toggle reverts to its prior On state.
    await waitFor(() =>
      expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true"),
    );
    expect(screen.getByText("On")).toBeInTheDocument();
    expect(screen.getByTitle("not a catalog exercise")).toBeInTheDocument();
  });
});
