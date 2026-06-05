import Link from "next/link";
import { NavTabs } from "@/components/NavTabs";

// Top app-nav for the multi-page shell. NavTabs (U13) provides route-aware active
// state. Member chip shows Jordan Rivera (the single seeded member).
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
        <NavTabs />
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
