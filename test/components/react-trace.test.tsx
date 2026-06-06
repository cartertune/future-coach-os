import { describe, expect, it } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ReActTrace, type TraceStep } from "@/components/build/ReActTrace";

/**
 * ReActTrace tests — the thinking-collapse lifecycle and markdown rendering.
 *
 * Collapse: a thought shows expanded ONLY while it is the last step AND the
 * trace is `live` (actively streaming). Once a step follows OR streaming ends it
 * collapses to the 💭 Thought chip — and an already-expanded thought re-collapses
 * when it stops being active (the useState-from-prop staleness bug).
 *
 * Markdown: observations marked markdown render bold/lists/code; plain ones don't.
 */

const thought = (text: string): TraceStep => ({ kind: "thought", text });
const obs = (text: string, markdown = false): TraceStep => ({ kind: "observation", text, markdown });

describe("ReActTrace — thinking collapse", () => {
  it("shows the LIVE last thought expanded while streaming", () => {
    render(<ReActTrace steps={[thought("I am reasoning about the swap")]} live />);
    expect(screen.getByText(/I am reasoning about the swap/)).toBeInTheDocument();
    // The full THOUGHT label is shown (expanded), not just the collapsed chip.
    expect(screen.getByText("THOUGHT")).toBeInTheDocument();
  });

  it("collapses a thought once a step follows it (no longer the active step)", () => {
    render(
      <ReActTrace
        steps={[thought("first thought"), obs("then an observation")]}
        live
      />,
    );
    // The thought is no longer last → collapsed to the chip; its text is hidden.
    expect(screen.queryByText(/first thought/)).not.toBeInTheDocument();
    expect(screen.getByText("Thought")).toBeInTheDocument(); // the chip label
  });

  it("collapses the last thought once streaming ends (live=false)", () => {
    render(<ReActTrace steps={[thought("a finished thought")]} live={false} />);
    expect(screen.queryByText(/a finished thought/)).not.toBeInTheDocument();
    expect(screen.getByText("Thought")).toBeInTheDocument();
  });

  it("re-collapses an expanded thought when it stops being active (rerender)", () => {
    const { rerender } = render(
      <ReActTrace steps={[thought("streaming thought")]} live />,
    );
    expect(screen.getByText(/streaming thought/)).toBeInTheDocument(); // expanded

    // A step follows + streaming continues → the thought is no longer active.
    rerender(
      <ReActTrace steps={[thought("streaming thought"), obs("observation")]} live />,
    );
    // The previously-expanded thought has re-collapsed (the staleness-bug fix).
    expect(screen.queryByText(/streaming thought/)).not.toBeInTheDocument();
  });

  it("lets the user manually expand a collapsed thought", () => {
    render(<ReActTrace steps={[thought("hidden reasoning"), obs("obs")]} live />);
    expect(screen.queryByText(/hidden reasoning/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle("Show reasoning"));
    expect(screen.getByText(/hidden reasoning/)).toBeInTheDocument();
  });
});

describe("ReActTrace — markdown rendering", () => {
  it("renders **bold** markdown as a <strong>, not literal asterisks", () => {
    render(<ReActTrace steps={[obs("Swap to **Hip Thrust** today", true)]} />);
    // No literal asterisks in the rendered output.
    expect(screen.queryByText(/\*\*Hip Thrust\*\*/)).not.toBeInTheDocument();
    const strong = screen.getByText("Hip Thrust");
    expect(strong.tagName).toBe("STRONG");
  });

  it("renders a markdown bullet list as <li> items", () => {
    render(<ReActTrace steps={[obs("- one\n- two", true)]} />);
    expect(screen.getByText("one").tagName).toBe("LI");
    expect(screen.getByText("two").tagName).toBe("LI");
  });

  it("leaves non-markdown observations as plain text (stray * not parsed)", () => {
    render(<ReActTrace steps={[obs("3 results: a*b_c", false)]} />);
    // The raw text (with the asterisk) is shown verbatim — not parsed as emphasis.
    expect(screen.getByText("3 results: a*b_c")).toBeInTheDocument();
  });
});
