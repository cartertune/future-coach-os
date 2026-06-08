import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { NavTabs } from "@/components/NavTabs";

/**
 * U13 — nav routing smoke. The tab matching the current path is active-styled.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/programs",
}));

describe("U13 — app nav tabs", () => {
  it("renders all four tabs as links to their routes", () => {
    render(<NavTabs />);
    expect(screen.getByText("Build").closest("a")).toHaveAttribute("href", "/build");
    expect(screen.getByText("Programs").closest("a")).toHaveAttribute("href", "/programs");
    expect(screen.getByText("Exercises").closest("a")).toHaveAttribute("href", "/exercises");
    expect(screen.getByText("Clients").closest("a")).toHaveAttribute("href", "/clients");
  });

  it("marks the active tab (matching the current path) with the accent border", () => {
    render(<NavTabs />);
    const programs = screen.getByText("Programs").closest("a")!;
    expect(programs.className).toContain("border-accent");
    const build = screen.getByText("Build").closest("a")!;
    expect(build.className).toContain("border-transparent");
  });
});
