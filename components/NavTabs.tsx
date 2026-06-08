"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** The app-nav tabs with route-aware active state (U13). */
const TABS = [
  { href: "/build", label: "Build", n: "01" },
  { href: "/programs", label: "Programs", n: "02" },
  { href: "/exercises", label: "Exercises", n: "03" },
  { href: "/clients", label: "Clients", n: "04" },
];

export function NavTabs() {
  const pathname = usePathname();
  return (
    <div className="flex items-stretch">
      {TABS.map((t) => {
        const active = pathname.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            className={`flex items-center gap-[7px] border-b-2 px-4 text-[10px] uppercase ${
              active ? "border-accent text-ink" : "border-transparent text-ink3 hover:text-ink2"
            }`}
            style={{ letterSpacing: "0.16em", fontFamily: "var(--font-mono)" }}
          >
            {t.label}{" "}
            <span className={`text-[8px] ${active ? "text-accent" : "text-ink4"}`} style={{ letterSpacing: "0.1em" }}>
              {t.n}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
