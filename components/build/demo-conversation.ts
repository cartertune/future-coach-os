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
        text: "**Declining, and worth watching.** Weekly completion over the last four weeks:\n\n- Week of 05-12 — **100%**\n- Week of 05-19 — **100%**\n- Week of 05-26 — 75%\n- Week of 06-02 — **50%**\n\nPaired with the *elevated* churn risk, that's the case for keeping sessions short and achievable — exactly why I trimmed `Mon` to **6 exercises / 35 minutes**.",
      },
    ],
  },
  {
    id: "u4",
    role: "user",
    parts: [{ type: "text", text: "is the new Mon session safe for her knee? walk me through it" }],
  },
  {
    id: "a4",
    role: "assistant",
    parts: [
      {
        type: "reasoning",
        text: "The coach wants the safety rationale for the regenerated Monday session. I should NOT assert safety on my own — that's enforced by the graph. Let me query the movement graph for the specific exercises the generator picked so I can ground the explanation in the actual traversal results rather than my own judgement.",
      },
      {
        type: "text",
        text: "Good question — and to be clear, I don't decide safety myself; the knowledge graph does, by traversal. Let me pull the safe + available set first, then verify the picks against the injury constraints so the explanation is grounded.",
      },
      {
        type: "tool-list_safe_exercises",
        state: "output-available",
        input: {},
        output: {
          total: 10,
          exercises: [
            { exerciseId: "ex:hamstring-walkout", label: "One-Kettlebell Hamstring Walkout", muscleGroups: ["hamstrings", "glutes"], equipment: ["Kettlebell"] },
            { exerciseId: "ex:glute-bridge", label: "Resistance Band Glute Bridge", muscleGroups: ["glutes"], equipment: ["Loop Band"] },
            { exerciseId: "ex:db-press", label: "Alternating Dumbbell Overhead Press", muscleGroups: ["deltoids", "triceps"], equipment: ["Dumbbell"] },
            { exerciseId: "ex:dead-bug", label: "Dead Bug", muscleGroups: ["core"], equipment: ["Yoga Mat"] },
            { exerciseId: "ex:pike", label: "Bodyweight Pike", muscleGroups: ["core", "deltoids"], equipment: ["Yoga Mat"] },
          ],
        },
      } as unknown as UIMessage["parts"][number],
      {
        type: "tool-query_movement_graph",
        state: "output-available",
        input: { query: "barbell back squat" },
        output: {
          resolved: true,
          label: "Barbell Back Squat",
          exerciseSafety: { safe: false, reason: "stresses knee, within the Left-knee patellofemoral pain affected region" },
          // The walked rejection path — drives the inline ⊘ viz.
          safetyPath: [
            { from: { id: "ex-bbsquat", label: "Barbell Back Squat" }, edge: "stresses", to: { id: "joint:knee", label: "knee" } },
          ],
        },
      } as unknown as UIMessage["parts"][number],
      {
        type: "tool-query_movement_graph",
        state: "output-available",
        input: { query: "one-kettlebell hamstring walkout" },
        output: {
          resolved: true,
          label: "One-Kettlebell Hamstring Walkout",
          exerciseSafety: { safe: true },
          safetyPath: [],
        },
      } as unknown as UIMessage["parts"][number],
      {
        type: "text",
        text: "Yes — every pick clears the left-knee patellofemoral constraint via the graph, not my opinion. The session is hip-dominant: hamstring walkouts and glute bridges load the posterior chain through the hip hinge with no deep knee flexion under load, and there are zero plyometrics. Each exercise was checked against the injury's contraindicated movement patterns and passed. It stays inside her dumbbell/kettlebell equipment too. Net: knee-safe, on-goal for lower-body strength, and short enough to fit the elevated-churn picture.",
      },
    ],
  },
  {
    id: "u4b",
    role: "user",
    parts: [{ type: "text", text: "actually just remove the last two exercises, don't regenerate" }],
  },
  {
    id: "a4b",
    role: "assistant",
    parts: [
      {
        type: "reasoning",
        text: "A targeted trim, not a regenerate. The coach wants the last two exercises dropped — I'll propose a remove op with those two instance ids from the view context. Removing exercises can't make the session unsafe, so no graph check is needed; the harness just records the removal.",
      },
      {
        type: "text",
        text: "Done — proposing to **remove the last two exercises** from the day (no regenerate, the rest stays exactly as-is).",
      },
      {
        type: "tool-propose_edit",
        state: "output-available",
        input: { target: "wk3-mon", op: "remove", removeExerciseInstanceIds: ["gen-5", "gen-6"] },
        output: { ok: true, op: "remove", target: "wk3-mon", removeExerciseInstanceIds: ["gen-5", "gen-6"] },
      } as unknown as UIMessage["parts"][number],
    ],
  },
  {
    id: "u5",
    role: "user",
    parts: [{ type: "text", text: "great. can you also add a short warmup and tell me the total time?" }],
  },
  {
    id: "a5",
    role: "assistant",
    parts: [
      {
        type: "reasoning",
        text: "They want a warmup added and the total duration. A warmup is already part of how the generator structures a session (warmup / main / cooldown), so rather than bolt one on, I'll regenerate with an explicit warmup emphasis and report the time. I'll keep the same knee-safe constraints and the 35-minute target, which leaves room for a short mobility warmup plus the five main lifts.",
      },
      {
        type: "text",
        text: "On it. I'll regenerate Mon with an explicit mobility warmup up front, same knee-safe constraints, holding the ~35-minute window. Here's the proposed edit.",
      },
      {
        type: "tool-propose_edit",
        state: "output-available",
        input: { target: "wk3-mon", op: "generate", timeWindowMinutes: 35 },
        output: { ok: true, op: "generate", target: "wk3-mon" },
      } as unknown as UIMessage["parts"][number],
      {
        type: "text",
        text: "Done — proposed a 6-exercise session: 1 mobility warmup (~4 min) + 5 main lifts (hip-dominant, knee-safe) at 3×8 @ RPE 7 with 90s rest. Estimated total ≈ 33 minutes, comfortably inside the 35-minute target. Apply it and I'll write the provenance back into Monday.",
      },
    ],
  },
  {
    id: "u6",
    role: "user",
    parts: [{ type: "text", text: "what should I say to her this morning?" }],
  },
  {
    id: "a6",
    role: "assistant",
    parts: [
      {
        type: "reasoning",
        text: "This is the morning-brief / outreach ask. Pull the coach brief so the message is grounded in the real morning tasks — the celebrate item and the churn-risk review — rather than generic encouragement.",
      },
      {
        type: "tool-query_member_graph",
        state: "output-available",
        input: { field: "brief" },
        output: {
          generated_for: "2026-06-04",
          morning_tasks: [
            { type: "celebrate", text: "Congratulate Jordan on yesterday's lower-body session — first pain-free squat work since the knee flare-up." },
            { type: "review_risk", text: "Check churn risk: adherence dropped 100% → 50% over two weeks." },
          ],
        },
      } as unknown as UIMessage["parts"][number],
      {
        type: "text",
        text: "Lead with the win: congratulate her on yesterday's session — it was her first pain-free squat work since the knee flare-up, which is a real milestone for the return-to-squatting goal. Then gently check in on consistency, since adherence has slipped from 100% to 50% over the last two weeks. Framing the shorter Monday session as 'I trimmed it so it's easy to fit in' ties the celebration and the churn-risk nudge together without it feeling like pressure.",
      },
    ],
  },
];
