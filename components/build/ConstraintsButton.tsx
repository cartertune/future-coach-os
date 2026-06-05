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
    <button
      onClick={onClick}
      aria-controls="drawer"
      title="Open constraints / provenance"
      className={`flex flex-shrink-0 cursor-pointer items-center gap-1.5 rounded border px-[7px] pt-[2px] pb-[3px] text-[9px] uppercase ${
        active ? "border-accent text-ink" : "border-seam text-mono2 hover:border-accent hover:text-ink"
      }`}
      style={{ letterSpacing: "0.12em", fontFamily: "var(--font-mono)", borderWidth: "var(--seam-w)" }}
    >
      CONSTRAINTS · <span className="text-ink">{count}</span>{" "}
      <span
        className={`text-[8px] transition-transform ${active ? "rotate-180 text-accent" : "text-ink4"}`}
      >
        ▲
      </span>
    </button>
  );
}
