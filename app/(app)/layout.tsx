import Link from "next/link";
import { NavTabs } from "@/components/NavTabs";
import { DisclaimerBanner } from "@/components/DisclaimerBanner";
import { IntroDialog } from "@/components/IntroDialog";

// Top app-nav for the multi-page shell. NavTabs (U13) provides route-aware active
// state. Member chip shows Jordan Rivera (the single seeded member).
export default function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-screen w-screen flex-col bg-panel">
      <DisclaimerBanner />
      <IntroDialog />
      <nav
        className="flex h-[58px] min-h-[58px] items-stretch bg-bg pr-3 pl-[14px]"
        style={{ boxShadow: "0 1px 0 rgba(40,38,34,0.04)" }}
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
