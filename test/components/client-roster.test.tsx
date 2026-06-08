import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ClientRoster, type ClientSummary } from "@/components/clients/ClientRoster";

/**
 * U3 — ClientRoster: one row per client, each linking to `/clients?client=<id>`,
 * with the selected row marked active.
 */

const clients: ClientSummary[] = [
  { id: "mbr_01HX9JORDAN", name: "Jordan Rivera", injury: "left knee", tier: "1:1 Coaching" },
  { id: "mbr_01HX9MARCUS", name: "Marcus Lee", injury: "right shoulder", tier: "1:1 Coaching" },
  { id: "mbr_01HX9DANA", name: "Dana Okafor", injury: "low back", tier: "1:1 Coaching" },
];

describe("U3 — ClientRoster", () => {
  it("renders one row per client with name + primary injury", () => {
    render(<ClientRoster clients={clients} selectedId={null} />);
    expect(screen.getByText("Jordan Rivera")).toBeInTheDocument();
    expect(screen.getByText("Marcus Lee")).toBeInTheDocument();
    expect(screen.getByText("Dana Okafor")).toBeInTheDocument();
    expect(screen.getByText(/right shoulder/)).toBeInTheDocument();
  });

  it("each row links to /clients?client=<id>", () => {
    render(<ClientRoster clients={clients} selectedId={null} />);
    const marcus = screen.getByText("Marcus Lee").closest("a");
    expect(marcus).toHaveAttribute("href", "/clients?client=mbr_01HX9MARCUS");
  });

  it("marks the selected client's row active (aria-current)", () => {
    render(<ClientRoster clients={clients} selectedId="mbr_01HX9MARCUS" />);
    const marcus = screen.getByText("Marcus Lee").closest("a");
    const jordan = screen.getByText("Jordan Rivera").closest("a");
    expect(marcus).toHaveAttribute("aria-current", "true");
    expect(jordan).not.toHaveAttribute("aria-current");
  });

  it("renders nothing-crashing for an empty roster", () => {
    const { container } = render(<ClientRoster clients={[]} selectedId={null} />);
    expect(container.querySelectorAll("a")).toHaveLength(0);
  });
});
