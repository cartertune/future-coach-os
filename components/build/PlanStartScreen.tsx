"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { PlanSummary } from "@/src/lib/db/plan-store";
import { createPlan } from "@/app/(app)/build/actions";

const FOCUS_OPTIONS = [
  { value: "upper", label: "Upper Body" },
  { value: "lower", label: "Lower Body" },
  { value: "push", label: "Push" },
  { value: "pull", label: "Pull" },
  { value: "core", label: "Core" },
] as const;

type Focus = (typeof FOCUS_OPTIONS)[number]["value"];

function formatUpdatedAt(updatedAt: string): string {
  try {
    const d = new Date(updatedAt);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffH = Math.floor(diffMs / (1000 * 60 * 60));
    if (diffH < 1) return "just now";
    if (diffH < 24) return `${diffH}h ago`;
    const diffD = Math.floor(diffH / 24);
    if (diffD < 30) return `${diffD}d ago`;
    return d.toLocaleDateString();
  } catch {
    return updatedAt;
  }
}

export function PlanStartScreen({ existingPlans }: { existingPlans: PlanSummary[] }) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const [mode, setMode] = useState<"choose" | "scratch" | "existing">("choose");
  const [focus, setFocus] = useState<Focus>("upper");
  const [duration, setDuration] = useState(40);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleCreate = () => {
    setError(null);
    setSubmitting(true);
    startTransition(async () => {
      try {
        const result = await createPlan({ focus, durationMin: duration });
        if (result.ok) {
          router.push(`/build?plan=${result.planId}`);
        } else {
          setError(result.message ?? "No safe exercises for that focus under the current constraints.");
          setSubmitting(false);
        }
      } catch {
        setError("Failed to create the workout. Please try again.");
        setSubmitting(false);
      }
    });
  };

  return (
    <div
      className="flex h-full min-h-0 flex-col items-center justify-center bg-bg px-6"
      style={{ minHeight: "100dvh" }}
    >
      <div
        className="w-full max-w-md rounded-xl bg-panel px-8 py-8"
        style={{ boxShadow: "var(--shadow-card)" }}
      >
        <div className="mb-7 flex items-center gap-2">
          <span
            className="text-[10px] uppercase tracking-widest text-ink"
            style={{ fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.12em" }}
          >
            COACH·OS
          </span>
          <span className="text-[10px] uppercase tracking-widest text-ink2" style={{ fontFamily: "var(--label-font)" }}>
            / BUILD
          </span>
        </div>

        {mode === "choose" && (
          <div className="flex flex-col gap-3">
            <h1
              className="mb-2 text-[15px] font-semibold text-ink"
              style={{ fontFamily: "var(--label-font)" }}
            >
              What would you like to do?
            </h1>
            <button
              onClick={() => setMode("scratch")}
              className="flex items-center gap-3 rounded-lg border border-seam bg-panel px-5 py-4 text-left hover:border-accent hover:bg-panel2"
              style={{ borderWidth: "var(--seam-w)", transition: "border-color .15s, background .15s" }}
            >
              <span className="text-2xl">＋</span>
              <div>
                <div className="text-[12px] font-semibold text-ink" style={{ fontFamily: "var(--label-font)" }}>
                  Create from scratch
                </div>
                <div className="mt-0.5 text-[10px] text-ink2">Generate a single workout, week, or block</div>
              </div>
            </button>
            <button
              onClick={() => setMode("existing")}
              className="flex items-center gap-3 rounded-lg border border-seam bg-panel px-5 py-4 text-left hover:border-accent hover:bg-panel2"
              style={{ borderWidth: "var(--seam-w)", transition: "border-color .15s, background .15s" }}
            >
              <span className="text-2xl">⊞</span>
              <div>
                <div className="text-[12px] font-semibold text-ink" style={{ fontFamily: "var(--label-font)" }}>
                  Open existing
                </div>
                <div className="mt-0.5 text-[10px] text-ink2">
                  {existingPlans.length > 0 ? `${existingPlans.length} saved plan${existingPlans.length === 1 ? "" : "s"}` : "Jordan's seeded plan"}
                </div>
              </div>
            </button>
          </div>
        )}

        {mode === "scratch" && (
          <div className="flex flex-col gap-5">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setMode("choose")}
                className="text-[10px] uppercase text-ink2 hover:text-ink"
                style={{ fontFamily: "var(--label-font)" }}
              >
                ← Back
              </button>
              <span className="text-[10px] uppercase text-ink2" style={{ fontFamily: "var(--label-font)" }}>
                / Create from scratch
              </span>
            </div>

            <div className="flex flex-col gap-2">
              <div className="text-[10px] uppercase text-ink2" style={{ fontFamily: "var(--label-font)", letterSpacing: "0.08em" }}>
                Granularity
              </div>
              <div className="flex gap-2">
                <button
                  className="rounded border border-accent bg-panel px-3 py-1.5 text-[11px] font-semibold text-accent-ink"
                  style={{ borderWidth: "var(--seam-w)" }}
                >
                  Single workout
                </button>
                <button
                  disabled
                  title="Coming soon"
                  className="cursor-not-allowed rounded border border-seam bg-panel px-3 py-1.5 text-[11px] text-ink2 opacity-40"
                  style={{ borderWidth: "var(--seam-w)" }}
                >
                  Week
                </button>
                <button
                  disabled
                  title="Coming soon"
                  className="cursor-not-allowed rounded border border-seam bg-panel px-3 py-1.5 text-[11px] text-ink2 opacity-40"
                  style={{ borderWidth: "var(--seam-w)" }}
                >
                  Block
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <label
                className="text-[10px] uppercase text-ink2"
                style={{ fontFamily: "var(--label-font)", letterSpacing: "0.08em" }}
              >
                Focus
              </label>
              <div className="flex flex-wrap gap-2">
                {FOCUS_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    onClick={() => setFocus(opt.value)}
                    className="rounded border px-3 py-1.5 text-[11px] transition-colors"
                    style={{
                      borderWidth: "var(--seam-w)",
                      borderColor: focus === opt.value ? "var(--accent)" : "var(--seam)",
                      backgroundColor: "var(--panel)",
                      color: focus === opt.value ? "var(--accent-ink)" : "var(--ink2)",
                      fontWeight: focus === opt.value ? 600 : 400,
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <label
                htmlFor="duration"
                className="text-[10px] uppercase text-ink2"
                style={{ fontFamily: "var(--label-font)", letterSpacing: "0.08em" }}
              >
                Duration — {duration} min
              </label>
              <input
                id="duration"
                type="range"
                min={20}
                max={60}
                step={5}
                value={duration}
                onChange={(e) => setDuration(Number(e.target.value))}
                className="w-full accent-[var(--accent)]"
              />
              <div className="flex justify-between text-[9px] text-ink2" style={{ fontFamily: "var(--label-font)" }}>
                <span>20 min</span>
                <span>60 min</span>
              </div>
            </div>

            {error && (
              <div className="rounded border border-seam bg-panel2 px-3 py-2.5 text-[10px] text-ink" style={{ borderWidth: "var(--seam-w)", fontFamily: "var(--label-font)" }}>
                {error}
              </div>
            )}

            <button
              onClick={handleCreate}
              disabled={submitting}
              className="mt-1 rounded-lg px-5 py-3 text-[12px] font-semibold uppercase tracking-wider transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                fontFamily: "var(--label-font)",
                letterSpacing: "0.08em",
                backgroundColor: "var(--cta)",
                color: "var(--cta-ink, #fff)",
              }}
            >
              {submitting ? "Generating…" : "Generate Workout"}
            </button>
          </div>
        )}

        {mode === "existing" && (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setMode("choose")}
                className="text-[10px] uppercase text-ink2 hover:text-ink"
                style={{ fontFamily: "var(--label-font)" }}
              >
                ← Back
              </button>
              <span className="text-[10px] uppercase text-ink2" style={{ fontFamily: "var(--label-font)" }}>
                / Open existing
              </span>
            </div>

            <div className="flex flex-col gap-2">
              {/* Always show Jordan's seeded entry so the picker works on a fresh DB */}
              <button
                onClick={() => router.push("/build?plan=plan-jordan-q3")}
                className="flex items-center justify-between rounded-lg border border-seam bg-panel px-4 py-3 text-left hover:border-accent hover:bg-panel2"
                style={{ borderWidth: "var(--seam-w)", transition: "border-color .15s, background .15s" }}
              >
                <div>
                  <div className="text-[11px] font-semibold text-ink" style={{ fontFamily: "var(--label-font)" }}>
                    Jordan Rivera — Q3 Plan
                  </div>
                  <div className="mt-0.5 text-[9px] text-ink2" style={{ fontFamily: "var(--label-font)" }}>
                    seeded · periodized block
                  </div>
                </div>
                <span className="text-[10px] text-ink2">→</span>
              </button>

              {existingPlans
                .filter((p) => p.id !== "plan-jordan-q3")
                .map((p) => (
                  <button
                    key={p.id}
                    onClick={() => router.push(`/build?plan=${p.id}`)}
                    className="flex items-center justify-between rounded-lg border border-seam bg-panel px-4 py-3 text-left hover:border-accent hover:bg-panel2"
                    style={{ borderWidth: "var(--seam-w)", transition: "border-color .15s, background .15s" }}
                  >
                    <div>
                      <div className="text-[11px] font-semibold text-ink" style={{ fontFamily: "var(--label-font)" }}>
                        {p.title}
                      </div>
                      <div className="mt-0.5 text-[9px] text-ink2" style={{ fontFamily: "var(--label-font)" }}>
                        {formatUpdatedAt(p.updatedAt)}
                      </div>
                    </div>
                    <span className="text-[10px] text-ink2">→</span>
                  </button>
                ))}

              {existingPlans.filter((p) => p.id !== "plan-jordan-q3").length === 0 && (
                <div className="px-1 text-[10px] text-ink2" style={{ fontFamily: "var(--label-font)" }}>
                  No created workouts yet. Create one from scratch to see it here.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
