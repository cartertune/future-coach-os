"use client";

import { useEffect, useState } from "react";

const SEEN_KEY = "coachos-intro-seen-v1";

type Step = { icon: string; title: string; body: string };

const STEPS: Step[] = [
  {
    icon: "⤢",
    title: "Zoom the plan",
    body: "Use the Plan · Block · Week · Day control at the top of the center panel to move between the whole macrocycle and a single workout. Day is where you'll land.",
  },
  {
    icon: "◇",
    title: "Click any cell for the “why”",
    body: "Select an exercise, day, or block and the drawer at the bottom traces its provenance — which goal, injury flag, or signal shaped it.",
  },
  {
    icon: "»",
    title: "Open the member panel",
    body: "Hit the » button on the left rail to expand Jordan's full profile — anatomy & flags, knowledge graph, labs, signals, and injury history.",
  },
  {
    icon: "✦",
    title: "Coach it on the right",
    body: "Ask the coach to change the plan (try a quick-prompt like “shorten this workout”). It reasons over the knowledge graph and proposes a safe edit you can Apply or Reject.",
  },
];

/**
 * A one-time intro dialog that explains the core interactions. Shows on first
 * visit (gated by localStorage), dismissable. Closing marks it seen so it won't
 * reappear on reload. Clear the `coachos-intro-seen-v1` localStorage key to see
 * it again.
 */
export function IntroDialog() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    try {
      if (!localStorage.getItem(SEEN_KEY)) setOpen(true);
    } catch {
      // localStorage unavailable (private mode etc.) — just show it.
      setOpen(true);
    }
  }, []);

  const dismiss = () => {
    setOpen(false);
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* non-fatal */
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      style={{ background: "rgba(31,29,26,0.32)", backdropFilter: "blur(2px)" }}
      onClick={dismiss}
      role="dialog"
      aria-modal="true"
      aria-labelledby="intro-title"
    >
      <div
        className="flex w-full max-w-[440px] flex-col overflow-hidden rounded-xl bg-panel"
        style={{ boxShadow: "var(--shadow-pop)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col gap-1.5 px-6 pb-4 pt-6">
          <span
            className="text-[9px] uppercase text-accent-ink"
            style={{ letterSpacing: "0.12em", fontFamily: "var(--label-font)", fontWeight: 700 }}
          >
            Welcome to COACH·OS
          </span>
          <h2 id="intro-title" className="text-[19px] font-bold leading-tight text-ink">
            A 60-second tour
          </h2>
          <p className="text-[12px] leading-[1.55] text-ink2">
            A graph-grounded AI coaching workspace. Here&rsquo;s how to get around.
          </p>
        </div>

        <div className="flex flex-col gap-1 px-4 pb-2">
          {STEPS.map((s) => (
            <div key={s.title} className="flex items-start gap-3 rounded-lg px-2 py-2.5">
              <span
                className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[11px] bg-panel2 text-[15px] leading-none text-accent-ink"
                style={{ boxShadow: "var(--shadow-pill)" }}
                aria-hidden
              >
                {s.icon}
              </span>
              <div className="flex flex-col gap-0.5 pt-0.5">
                <span className="text-[12.5px] font-semibold text-ink">{s.title}</span>
                <span className="text-[11.5px] leading-[1.5] text-ink2">{s.body}</span>
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-3 px-6 pb-6 pt-3">
          <span className="text-[10px] text-ink4">You can revisit anything anytime.</span>
          <button
            onClick={dismiss}
            className="cursor-pointer rounded-full px-5 py-2.5 text-[11px] font-semibold"
            style={{ color: "#fff", background: "var(--cta)", boxShadow: "var(--shadow-cta)" }}
          >
            Got it — let&rsquo;s go
          </button>
        </div>
      </div>
    </div>
  );
}
