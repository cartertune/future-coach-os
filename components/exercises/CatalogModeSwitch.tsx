"use client";

import { useState, useTransition } from "react";
import { setCatalogModeAction } from "@/app/(app)/exercises/actions";
import type { CatalogMode } from "@/src/lib/db/catalog-settings";

/**
 * The single global catalog-mode switch (M3). OFF = "core" (the agent may use
 * only the original 50 exercises); ON = "expanded" (the full catalog, including
 * running/cardio). Optimistically flips, then calls the server action; on failure
 * it reverts and surfaces the reason.
 */
export function CatalogModeSwitch({ initialMode }: { initialMode: CatalogMode }) {
  const [mode, setMode] = useState<CatalogMode>(initialMode);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const expanded = mode === "expanded";

  function flip() {
    const next: CatalogMode = expanded ? "core" : "expanded";
    setMode(next); // optimistic
    setError(null);
    startTransition(async () => {
      const res = await setCatalogModeAction(next);
      if (!res.ok) {
        setMode(expanded ? "expanded" : "core"); // revert to prior
        setError(res.reason);
      }
    });
  }

  return (
    <div className="flex items-center gap-3">
      <span className="text-[11px] text-ink2">
        Catalog: <span className="font-semibold text-ink">{expanded ? "Expanded" : "Core 50"}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={expanded}
        aria-label={expanded ? "Switch to core catalog" : "Switch to expanded catalog"}
        onClick={flip}
        disabled={pending}
        className={`relative inline-flex h-[20px] w-[36px] flex-shrink-0 cursor-pointer items-center rounded-full border transition-colors disabled:opacity-50 ${
          expanded ? "border-accent bg-accent" : "border-seam bg-panel2"
        }`}
      >
        <span
          className={`inline-block h-[14px] w-[14px] transform rounded-full bg-panel transition-transform ${
            expanded ? "translate-x-[18px]" : "translate-x-[2px]"
          }`}
        />
      </button>
      <span
        className="text-[9px] uppercase text-mono2"
        style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.12em" }}
      >
        {expanded ? "all exercises" : "original 50 only"}
      </span>
      {error ? (
        <span className="text-[9px] text-st-decline" title={error}>
          ! {error}
        </span>
      ) : null}
    </div>
  );
}
