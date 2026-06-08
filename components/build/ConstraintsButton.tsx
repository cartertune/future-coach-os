"use client";

/**
 * The CONSTRAINTS button (U10, C3). The count is computed by the safety layer
 * (constraintsInScope) and passed in — never hardcoded. A zero count still
 * renders "0" and stays clickable (surfacing "nothing constrains this scope"
 * rather than hiding the affordance). Clicking opens the provenance drawer (U11).
 */
export function ConstraintsButton({
  count,
  active,
  onClick,
}: {
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    // Soft light pill (mockup .ca-btn): borderless, shadow-pill. ON = green wash.
    <button
      onClick={onClick}
      aria-controls="drawer"
      title="Open constraints / provenance"
      className={`flex flex-shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-[14px] py-2 text-[9px] uppercase transition-colors ${
        active ? "bg-green-soft text-green-ink" : "bg-panel2 text-ink2 hover:text-ink"
      }`}
      style={{ letterSpacing: "0.12em", fontFamily: "var(--label-font)", fontWeight: 700, boxShadow: "var(--shadow-pill)" }}
    >
      CONSTRAINTS · <span className={active ? "text-green-ink" : "text-ink"}>{count}</span>{" "}
      <span
        className={`text-[8px] transition-transform ${active ? "rotate-180 text-green-ink" : "text-ink3"}`}
      >
        ▲
      </span>
    </button>
  );
}
