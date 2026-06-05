"use client";

/**
 * Quick-prompt palette (U12). A 2×2 pill grid above the composer. Clicking a
 * prompt immediately sends it as a user message (no pre-fill) — the agent decides
 * which tool to call and shows its reasoning.
 */
const PROMPTS = [
  "Show me the brief",
  "How's adherence trending?",
  "Sleep this week",
  "What changed since last week?",
];

export function QuickPrompts({ onSend }: { onSend: (text: string) => void }) {
  return (
    <div className="grid flex-shrink-0 grid-cols-2 gap-1.5 px-2.5 pb-2">
      {PROMPTS.map((p) => (
        <button
          key={p}
          onClick={() => onSend(p)}
          className="cursor-pointer rounded border border-seam bg-panel px-2 py-1.5 text-left text-[9.5px] text-ink2 hover:border-accent hover:text-accent-ink"
          style={{ borderWidth: "var(--seam-w)" }}
        >
          {p}
        </button>
      ))}
    </div>
  );
}
