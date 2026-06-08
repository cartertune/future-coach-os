import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { CatalogModeSwitch } from "@/components/exercises/CatalogModeSwitch";

/**
 * M3 — CatalogModeSwitch component tests. Optimistic flip + server-action call,
 * with revert-on-failure so a rejected mode change never shows a silent success.
 */

const mockSet = vi.fn();
vi.mock("@/app/(app)/exercises/actions", () => ({
  setCatalogModeAction: (...args: unknown[]) => mockSet(...args),
}));

beforeEach(() => {
  mockSet.mockReset();
});

describe("M3 — CatalogModeSwitch", () => {
  it("renders core mode unchecked with 'original 50 only'", () => {
    render(<CatalogModeSwitch initialMode="core" />);
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("original 50 only")).toBeInTheDocument();
    expect(screen.getByText("Core 50")).toBeInTheDocument();
  });

  it("renders expanded mode checked with 'all exercises'", () => {
    render(<CatalogModeSwitch initialMode="expanded" />);
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("all exercises")).toBeInTheDocument();
    expect(screen.getByText("Expanded")).toBeInTheDocument();
  });

  it("clicking from core calls setCatalogModeAction('expanded') and flips optimistically", async () => {
    mockSet.mockResolvedValue({ ok: true, mode: "expanded" });
    render(<CatalogModeSwitch initialMode="core" />);
    fireEvent.click(screen.getByRole("switch"));
    await waitFor(() => expect(mockSet).toHaveBeenCalledWith("expanded"));
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
  });

  it("clicking from expanded calls setCatalogModeAction('core')", async () => {
    mockSet.mockResolvedValue({ ok: true, mode: "core" });
    render(<CatalogModeSwitch initialMode="expanded" />);
    fireEvent.click(screen.getByRole("switch"));
    await waitFor(() => expect(mockSet).toHaveBeenCalledWith("core"));
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  });

  it("reverts and surfaces the reason when the action fails (no silent success)", async () => {
    mockSet.mockResolvedValue({ ok: false, reason: "boom" });
    render(<CatalogModeSwitch initialMode="core" />);
    fireEvent.click(screen.getByRole("switch"));
    await waitFor(() =>
      expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false"),
    );
    expect(screen.getByText(/boom/)).toBeInTheDocument();
  });
});
