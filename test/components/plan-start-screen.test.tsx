import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PlanStartScreen } from "@/components/build/PlanStartScreen";
import type { PlanSummary } from "@/src/lib/db/plan-store";

/**
 * U3 — PlanStartScreen component tests.
 * The start screen entry chooser, granularity picker, single-workout form,
 * and open-existing picker.
 */

// Mock next/navigation
const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
}));

// Mock the createPlan action
const mockCreatePlan = vi.fn();
vi.mock("@/app/(app)/build/actions", () => ({
  createPlan: (...args: unknown[]) => mockCreatePlan(...args),
}));

beforeEach(() => {
  mockPush.mockReset();
  mockCreatePlan.mockReset();
});

const existingPlans: PlanSummary[] = [
  { id: "plan-jordan-q3", title: "Q3 STRENGTH + KNEE RETURN", updatedAt: "2026-06-01 10:00:00" },
  { id: "workout-2026-06-08-upper", title: "UPPER WORKOUT · 40 MIN", updatedAt: "2026-06-08 09:00:00" },
];

describe("U3 — PlanStartScreen", () => {
  it("renders both 'Create from scratch' and 'Open existing' entry points", () => {
    render(<PlanStartScreen existingPlans={[]} />);
    expect(screen.getByText("Create from scratch")).toBeInTheDocument();
    expect(screen.getByText("Open existing")).toBeInTheDocument();
  });

  it("choosing 'Single workout' reveals the focus + duration form", () => {
    render(<PlanStartScreen existingPlans={[]} />);
    fireEvent.click(screen.getByText("Create from scratch"));
    expect(screen.getByText("Single workout")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Single workout"));
    // Focus options visible
    expect(screen.getByText("Upper Body")).toBeInTheDocument();
    expect(screen.getByText("Lower Body")).toBeInTheDocument();
    // Duration label visible
    expect(screen.getByText(/Duration/)).toBeInTheDocument();
  });

  it("submitting the single-workout form calls createPlan with focus + duration and navigates on success", async () => {
    mockCreatePlan.mockResolvedValueOnce({ ok: true, planId: "workout-new-123" });

    render(<PlanStartScreen existingPlans={[]} />);
    fireEvent.click(screen.getByText("Create from scratch"));
    fireEvent.click(screen.getByText("Single workout"));
    // Select 'Push' focus
    fireEvent.click(screen.getByText("Push"));
    // Submit
    fireEvent.click(screen.getByText("Generate Workout"));

    await waitFor(() => expect(mockCreatePlan).toHaveBeenCalledWith({ focus: "push", durationMin: expect.any(Number) }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/build?plan=workout-new-123"));
  });

  it("a refusal result renders the inline message and does NOT navigate", async () => {
    mockCreatePlan.mockResolvedValueOnce({
      ok: false,
      reason: "blocked_unresolved",
      message: "No safe exercises for that focus.",
    });

    render(<PlanStartScreen existingPlans={[]} />);
    fireEvent.click(screen.getByText("Create from scratch"));
    fireEvent.click(screen.getByText("Single workout"));
    fireEvent.click(screen.getByText("Generate Workout"));

    await waitFor(() => expect(screen.getByText(/No safe exercises for that focus/)).toBeInTheDocument());
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("Open existing lists plans from props and navigates on select", () => {
    render(<PlanStartScreen existingPlans={existingPlans} />);
    fireEvent.click(screen.getByText("Open existing"));
    expect(screen.getByText("UPPER WORKOUT · 40 MIN")).toBeInTheDocument();
    fireEvent.click(screen.getByText("UPPER WORKOUT · 40 MIN"));
    expect(mockPush).toHaveBeenCalledWith("/build?plan=workout-2026-06-08-upper");
  });

  it("on empty listPlans, the synthetic Jordan entry is still shown and navigates to plan-jordan-q3", () => {
    render(<PlanStartScreen existingPlans={[]} />);
    fireEvent.click(screen.getByText("Open existing"));
    expect(screen.getByText("Jordan Rivera — Q3 Plan")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Jordan Rivera — Q3 Plan"));
    expect(mockPush).toHaveBeenCalledWith("/build?plan=plan-jordan-q3");
  });

  it("Week and Block granularity options render as disabled and do not call createPlan", () => {
    render(<PlanStartScreen existingPlans={[]} />);
    fireEvent.click(screen.getByText("Create from scratch"));
    const weekBtn = screen.getByText("Week");
    const blockBtn = screen.getByText("Block");
    expect(weekBtn).toBeDisabled();
    expect(blockBtn).toBeDisabled();
    fireEvent.click(weekBtn);
    fireEvent.click(blockBtn);
    expect(mockCreatePlan).not.toHaveBeenCalled();
  });
});
