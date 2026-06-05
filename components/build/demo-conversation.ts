import type { UIMessage } from "ai";

/**
 * A long sample coach conversation for testing the chat UI (scroll behavior,
 * trace rendering, copy-logs) without a live agent round-trip.
 *
 * Load it by visiting `/build?demo=1`. It mirrors a real ReAct trace shape so the
 * THOUGHT / ACTION / OBSERVATION rendering and the scroll are exercised exactly
 * as a live run would produce them. This is a dev/testing affordance — harmless
 * in production (only loads behind the explicit ?demo flag).
 */
export const DEMO_CONVERSATION: UIMessage[] = [
  {
    id: "u1",
    role: "user",
    parts: [{ type: "text", text: "can you shorten this workout to 6 exercises" }],
  },
  {
    id: "a1",
    role: "assistant",
    parts: [
      {
        type: "reasoning",
        text: "I'm noticing a mismatch here—this workout is labeled as a LOWER day with the knee-safe lower bias intent, but all the exercises are actually upper body and core movements. The coach wants to trim it down to 6 exercises, which means I need to regenerate the session with that constraint while keeping it within the intended time window. Since this is part of a knee-return plan and the day is flagged, I should pull the member's injury history, goals, and available equipment to make sure the shortened version still serves their needs.",
      },
      {
        type: "text",
        text: "I'll ground this in the member's context first—especially since this day is flagged and it's a knee-return plan. Let me pull the relevant data.",
      },
      {
        type: "tool-query_member_graph",
        state: "output-available",
        input: { field: "injuries" },
        output: [
          {
            id: "inj_knee_left",
            region: "left knee",
            status: "recovering",
            notes: "Patellofemoral pain; cleared for low-impact loading; avoid deep knee flexion under load and plyometrics.",
          },
        ],
      } as unknown as UIMessage["parts"][number],
      {
        type: "tool-query_member_graph",
        state: "output-available",
        input: { field: "brief" },
        output: { generated_for: "2026-06-04", churn_risk: { level: "elevated" } },
      } as unknown as UIMessage["parts"][number],
      {
        type: "tool-query_member_graph",
        state: "output-available",
        input: { field: "goals" },
        output: [
          { id: "goal_strength", text: "Build lower-body strength" },
          { id: "goal_knee", text: "Return to pain-free squatting after left-knee flare-up" },
        ],
      } as unknown as UIMessage["parts"][number],
      {
        type: "reasoning",
        text: "I'm noticing a significant mismatch here—this workout is labeled as a LOWER day but contains only upper body and core exercises, which directly conflicts with the member's primary goals of lower-body strength and knee rehabilitation. The coach wants me to condense this to 6 exercises, and while I could regenerate the session to fit that constraint, I should flag this structural problem rather than just shortening it without addressing the fundamental issue that a LOWER day needs actual lower-body work. I'll propose a generate operation that trims the session to 6 exercises while respecting the knee constraints—avoiding deep flexion under load and plyometrics—but I'll also ask the coach whether they want me to reorient this day toward lower-body work as the label suggests, or if they intended to keep it as an upper-body session. For the time window, I'm thinking around 35 minutes to accommodate 6 exercises instead of the current 50-minute, 10-exercise format.",
      },
      {
        type: "text",
        text: "Quick flag before I act: this day is labeled MON · LOWER and is flagged, but all 10 current exercises are upper-body/core — there's no lower-body work, which conflicts with both the block intent (knee-safe lower bias) and the member's #1 goals (lower-body strength + pain-free squatting by 2026-07-15). Also worth knowing: churn risk is elevated (adherence 100%→50%), so trimming the load is a reasonable call. To shorten, I'll regenerate the day as a tighter 6-exercise session. One decision for you: keep this as the current upper-body focus, or should the regenerated 6-exercise session actually bias lower-body to match the LOWER label and the knee-return goal? Here's my proposed edit assuming you want to honor the day's intent — say the word and I'll switch it to upper-only.",
      },
      {
        type: "tool-propose_edit",
        state: "output-available",
        input: { target: "wk3-mon", op: "generate", timeWindowMinutes: 35 },
        output: { ok: true, op: "generate", target: "wk3-mon" },
      } as unknown as UIMessage["parts"][number],
    ],
  },
  {
    id: "u2",
    role: "user",
    parts: [{ type: "text", text: "yes, bias it lower-body and keep it knee-safe" }],
  },
  {
    id: "a2",
    role: "assistant",
    parts: [
      {
        type: "reasoning",
        text: "Good, the coach confirmed lower-body bias. I'll regenerate with a posterior-chain focus that stays inside the knee constraint — hip hinges, glute bridges, hamstring work, no deep knee flexion under load and no plyometrics. The harness will safety-check whatever the generator produces, so I encode the constraints in the prompt and propose the edit.",
      },
      {
        type: "text",
        text: "On it — regenerating Mon as a 6-exercise lower-body session biased to the posterior chain (glutes / hamstrings), all knee-safe: no deep knee flexion under load, no plyometrics, ~35 minutes to keep it efficient given the elevated churn risk.",
      },
      {
        type: "tool-propose_edit",
        state: "output-available",
        input: { target: "wk3-mon", op: "generate", timeWindowMinutes: 35 },
        output: { ok: true, op: "generate", target: "wk3-mon" },
      } as unknown as UIMessage["parts"][number],
    ],
  },
  {
    id: "u3",
    role: "user",
    parts: [{ type: "text", text: "how's her adherence trending?" }],
  },
  {
    id: "a3",
    role: "assistant",
    parts: [
      {
        type: "reasoning",
        text: "Straightforward retrieval — pull the adherence field from the member graph and report the real trend, no plan edit needed.",
      },
      {
        type: "tool-query_member_graph",
        state: "output-available",
        input: { field: "adherence" },
        output: {
          weekly_completion_pct: [
            { week_of: "2026-05-12", pct: 100 },
            { week_of: "2026-05-19", pct: 100 },
            { week_of: "2026-05-26", pct: 75 },
            { week_of: "2026-06-02", pct: 50 },
          ],
          trend: "declining",
        },
      } as unknown as UIMessage["parts"][number],
      {
        type: "text",
        text: "Declining, and worth watching: 100% → 100% → 75% → 50% over the last four weeks. Paired with the elevated churn risk, that's the case for keeping sessions short and achievable — exactly why I trimmed Mon to 6 exercises / 35 minutes.",
      },
    ],
  },
];
