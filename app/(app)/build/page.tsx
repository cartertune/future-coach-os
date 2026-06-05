// U1 placeholder. U10 replaces this with the async RSC that reads the artifact +
// member graph via Drizzle and renders the full 3-column BuildShell.
export default function BuildPage() {
  return (
    <div className="flex flex-1 items-center justify-center bg-center-bg">
      <div className="flex flex-col items-center gap-3 text-center">
        <span
          className="text-[9px] uppercase text-mono2"
          style={{ letterSpacing: "0.2em", fontFamily: "var(--font-mono)" }}
        >
          02 / ARTIFACT
        </span>
        <h1 className="text-[18px] font-extrabold text-ink">COACH·OS — Build</h1>
        <p className="max-w-[42ch] text-[11px] text-ink2">
          The 3-column plan builder lands here in U10. Scaffold, Carbon design
          tokens, and the SQLite graph layer are in place.
        </p>
        <span
          className="rounded border border-seam px-3 py-1 text-[9px] uppercase text-accent-ink"
          style={{
            letterSpacing: "0.12em",
            fontFamily: "var(--font-mono)",
            background: "rgba(var(--accent-rgb), 0.16)",
            borderColor: "var(--accent)",
          }}
        >
          SCAFFOLD READY
        </span>
      </div>
    </div>
  );
}
