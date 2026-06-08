"use client";

import { useState, useTransition } from "react";
import { toggleExercise } from "@/app/(app)/exercises/actions";

/**
 * A small on/off switch for one catalog exercise (U7). Optimistically flips, then
 * calls the `toggleExercise` server action; on failure it reverts and surfaces the
 * reason. When OFF, the agent will not use this exercise to build or edit plans.
 */
export function ExerciseToggle({
  exerciseId,
  initialEnabled,
}: {
  exerciseId: string;
  initialEnabled: boolean;
}) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function flip() {
    const next = !enabled;
    setEnabled(next); // optimistic
    setError(null);
    startTransition(async () => {
      const res = await toggleExercise({ exerciseId, enabled: next });
      if (!res.ok) {
        setEnabled(!next); // revert — no silent success
        setError(res.reason);
      }
    });
  }

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={enabled ? "Disable exercise" : "Enable exercise"}
        onClick={flip}
        disabled={pending}
        className={`relative inline-flex h-[18px] w-[32px] flex-shrink-0 cursor-pointer items-center rounded-full border transition-colors disabled:opacity-50 ${
          enabled ? "border-accent bg-accent" : "border-seam bg-panel2"
        }`}
      >
        <span
          className={`inline-block h-[12px] w-[12px] transform rounded-full bg-panel transition-transform ${
            enabled ? "translate-x-[16px]" : "translate-x-[2px]"
          }`}
        />
      </button>
      <span
        className="w-[24px] text-[8px] uppercase text-mono2"
        style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.1em" }}
      >
        {enabled ? "On" : "Off"}
      </span>
      {error ? (
        <span className="text-[8px] text-st-decline" title={error}>
          !
        </span>
      ) : null}
    </div>
  );
}
