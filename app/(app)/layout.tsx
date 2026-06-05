import Link from "next/link";

// Top app-nav for the multi-page shell. U1 ships it as a static Carbon-styled
// header; U13 wires the tabs to real routes and active-state. Member chip shows
// Jordan Rivera (the single seeded member).
export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-screen w-screen flex-col bg-panel">
      <nav
        className="flex h-[38px] min-h-[38px] items-stretch border-b border-seam bg-panel2 pr-3 pl-[14px]"
        style={{ borderBottomWidth: "var(--seam-w)" }}
      >
        <div
          className="mr-1.5 flex flex-shrink-0 items-center gap-2 border-r border-seam pr-[18px]"
          style={{ borderRightWidth: "var(--seam-w)" }}
        >
          <span
            className="text-[11px] uppercase text-ink"
            style={{ letterSpacing: "0.22em", fontFamily: "var(--font-mono)" }}
          >
            COACH<span className="font-semibold text-accent">·</span>OS
          </span>
        </div>
        <div className="flex items-stretch">
          <Link
            href="/build"
            className="flex items-center gap-[7px] border-b-2 border-accent px-4 text-[10px] uppercase text-ink"
            style={{ letterSpacing: "0.16em", fontFamily: "var(--font-mono)" }}
          >
            Build{" "}
            <span
              className="text-[8px] text-accent"
              style={{ letterSpacing: "0.1em" }}
            >
              01
            </span>
          </Link>
          <Link
            href="/programs"
            className="flex items-center gap-[7px] border-b-2 border-transparent px-4 text-[10px] uppercase text-ink3 hover:text-ink2"
            style={{ letterSpacing: "0.16em", fontFamily: "var(--font-mono)" }}
          >
            Programs{" "}
            <span className="text-[8px] text-ink4" style={{ letterSpacing: "0.1em" }}>
              02
            </span>
          </Link>
          <Link
            href="/exercises"
            className="flex items-center gap-[7px] border-b-2 border-transparent px-4 text-[10px] uppercase text-ink3 hover:text-ink2"
            style={{ letterSpacing: "0.16em", fontFamily: "var(--font-mono)" }}
          >
            Exercises{" "}
            <span className="text-[8px] text-ink4" style={{ letterSpacing: "0.1em" }}>
              03
            </span>
          </Link>
        </div>
        <div className="ml-auto flex items-center gap-[14px]">
          <span
            className="flex items-center gap-1.5 text-[9px] uppercase text-ink3"
            style={{ letterSpacing: "0.1em", fontFamily: "var(--font-mono)" }}
          >
            MEMBER · <b className="font-normal text-ink2">J. RIVERA</b> · 41F
          </span>
          <Link
            href="/login"
            className="cursor-pointer rounded border border-seam px-3 py-1 text-[9.5px] uppercase text-ink2 hover:border-accent hover:text-accent-ink"
            style={{ letterSpacing: "0.14em", fontFamily: "var(--font-mono)" }}
          >
            Log in
          </Link>
        </div>
      </nav>
      {children}
    </div>
  );
}
