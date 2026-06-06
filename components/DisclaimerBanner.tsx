"use client";

import { useState } from "react";

/**
 * A slim, persistent top banner noting the app is a work-in-progress.
 * Dismissable for the current session (in-memory) so it can be cleared while
 * looking around, but it returns on reload — it's a status notice, not a tip.
 */
export function DisclaimerBanner() {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;

  return (
    <div
      className="flex h-7 min-h-7 flex-shrink-0 items-center justify-center gap-2.5 px-4 text-[11px] text-ink2"
      style={{
        background: "var(--amber-soft)",
        boxShadow: "0 1px 0 rgba(40,38,34,0.05)",
      }}
    >
      <span
        className="inline-block h-1.5 w-1.5 flex-shrink-0 rounded-full"
        style={{ background: "var(--amber)" }}
        aria-hidden
      />
      <span className="text-center leading-none">
        <b style={{ color: "var(--amber-ink)", fontWeight: 600 }}>Currently at a wedding.</b>{" "}
        If you&rsquo;re seeing this, this is somewhat incomplete.
      </span>
      <button
        onClick={() => setHidden(true)}
        aria-label="Dismiss notice"
        className="ml-1 cursor-pointer rounded px-1 text-[13px] leading-none text-ink3 hover:text-ink"
      >
        &times;
      </button>
    </div>
  );
}
