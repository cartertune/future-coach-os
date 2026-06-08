/**
 * The ReAct coach agent (U9) — AI SDK 6.
 *
 * A tool-based agent that runs THOUGHT → ACTION → OBSERVATION, calls the typed
 * graph/member/edit tools, and surfaces proposed edits through an approval gate
 * that maps onto APPLY/REJECT. The safety enforcement lives in the tool handlers
 * (tools.ts), NOT in the model — so even a misbehaving model cannot persist an
 * unsafe edit (Risk R1).
 *
 * AI SDK 6 API notes (the model's training memory is often wrong here):
 *   - use `stopWhen: stepCountIs(n)`, not `maxSteps`
 *   - the route returns `result.toUIMessageStreamResponse()`, not
 *     `toDataStreamResponse()`
 *   - the client owns its input (`useState` + `sendMessage({text})`), there is no
 *     managed `input`/`handleSubmit`
 *   - Anthropic provider options (thinking, effort) go under
 *     `providerOptions.anthropic`
 */

import { stepCountIs, streamText, tool, type ModelMessage } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { getTracedStreamText } from "./langsmith";
import {
  handleListSafeExercises,
  handleProposeEdit,
  handleQueryMemberGraph,
  handleQueryMovementGraph,
  listSafeExercisesInput,
  proposeEditInput,
  queryMemberGraphInput,
  queryMovementGraphInput,
  TOOL_DESCRIPTIONS,
  type AgentContext,
} from "./tools";

export const COACH_MODEL = "claude-opus-4-8";
export const MAX_STEPS = 8; // < AI SDK default of ~20; bounds runaway loops

const SYSTEM_PROMPT = `You are the COACH agent for a fitness coaching dashboard. You help a coach build and revise a member's training plan.

CRITICAL: You are NOT the safety authority. Exercise safety is enforced by a deterministic knowledge-graph traversal in the tools — never claim an exercise is safe on your own judgement. Before proposing ANY exercise substitution, call query_movement_graph to verify it. Ground every claim about the member in query_member_graph data; never invent member facts.

Work in a ReAct loop: think briefly, call a tool, observe, then act. When you have enough grounding, call propose_edit — it requires coach approval and an unsafe proposal will be blocked by the harness. If a safety-relevant term is ambiguous, ask the coach to clarify rather than guessing.

FINDING A REPLACEMENT OR ALTERNATIVE EXERCISE: call list_safe_exercises FIRST. It returns the member's actual safe + available catalog (already filtered for their injuries, equipment, AND any exercises the coach has turned off), optionally narrowed by muscle or movement pattern. Do NOT guess exercise names and probe them one-by-one with query_movement_graph — you can't reliably guess the exact catalog ids, and a guessed name tells you nothing about what's currently enabled, so it just wastes turns. Pick a real id from list_safe_exercises and propose it. Use query_movement_graph only to double-check a specific exercise or resolve a concept term.

REMOVING / TRIMMING EXERCISES: if the coach asks to remove specific exercises ("remove the last 4", "drop exercise 8", "trim this to 6"), use propose_edit with op 'remove' and removeExerciseInstanceIds set to the instance ids of the exercises to drop (the ids are in the view context). Do NOT regenerate the whole day for a removal — that replaces everything and is not what they asked.

CHANGING WHAT A DAY IS (its focus): if the coach asks to change a day's focus ("change Thursday to an upper-body day", "make this a push day", "turn this into a lower day"), use propose_edit with op 'retarget' and focus set to one of upper/lower/push/pull/core. Retarget changes the day's LABEL, type, and target muscles AND regenerates the session — so the day visibly becomes e.g. "THU · UPPER". Do NOT use 'generate' for this: generate only swaps the exercises and leaves the day labeled as it was, so the coach won't see the day actually change focus.`;

/**
 * Build the AI SDK tool set bound to a request context. The `execute` functions
 * delegate to the pure handlers in tools.ts.
 */
export function buildTools(ctx: AgentContext) {
  return {
    list_safe_exercises: tool({
      description: TOOL_DESCRIPTIONS.list_safe_exercises,
      inputSchema: listSafeExercisesInput,
      execute: async (input) => handleListSafeExercises(ctx, input),
    }),
    query_movement_graph: tool({
      description: TOOL_DESCRIPTIONS.query_movement_graph,
      inputSchema: queryMovementGraphInput,
      execute: async (input) => handleQueryMovementGraph(ctx, input),
    }),
    query_member_graph: tool({
      description: TOOL_DESCRIPTIONS.query_member_graph,
      inputSchema: queryMemberGraphInput,
      execute: async (input) => handleQueryMemberGraph(ctx, input),
    }),
    propose_edit: tool({
      description: TOOL_DESCRIPTIONS.propose_edit,
      inputSchema: proposeEditInput,
      // Execute immediately and return the gated proposal as the tool RESULT.
      //
      // It must NOT use AI SDK `needsApproval`: that pauses the call awaiting a
      // client approval the chat never sends back (APPLY/REJECT goes through the
      // applyProposal Server Action, not the chat stream). The call then has a
      // tool_use with NO tool_result, so the NEXT turn's message history is
      // invalid and the Anthropic API rejects it with "Tool result is missing for
      // tool call …" — breaking every follow-up message after a proposal.
      //
      // Approval still happens in the UI: the client renders the APPLY/REJECT card
      // from THIS completed call's input/output (CoachPanel.partsToRender), and
      // safety is still enforced inside handleProposeEdit (a blocked proposal
      // returns ok:false), so executing here changes nothing about the gate — it
      // just yields a well-formed tool_result that keeps the conversation valid.
      execute: async (input) => handleProposeEdit(ctx, input),
    }),
  };
}

export interface RunCoachArgs {
  ctx: AgentContext;
  messages: ModelMessage[];
  /**
   * What the coach is currently looking at (zoom level, the block/week/day in
   * focus, the selected cell). Appended to the system prompt so "shorten this
   * workout" resolves to the day on screen instead of asking which one.
   */
  viewContext?: string;
  /** Inject a model for tests (a stub). Defaults to the real Anthropic model. */
  model?: Parameters<typeof streamText>[0]["model"];
}

/**
 * Run the streaming coach agent. Returns the AI SDK stream result; the route
 * adapts it to a UI message stream response.
 */
export function runCoach({ ctx, messages, viewContext, model }: RunCoachArgs) {
  const system = viewContext
    ? `${SYSTEM_PROMPT}\n\nCURRENT VIEW — the coach is looking at this right now. When they say "this workout", "this day", "this block", etc., resolve it to what's described here rather than asking which one (only ask if it's genuinely ambiguous):\n${viewContext}`
    : SYSTEM_PROMPT;
  // The LangSmith-traced streamText when LANGSMITH_TRACING=true, else the plain
  // one (zero overhead, no dependency loaded). The agent behaves identically
  // either way — tracing is observe-only.
  const streamTextFn = getTracedStreamText();
  return streamTextFn({
    model: model ?? anthropic(COACH_MODEL),
    system,
    messages,
    tools: buildTools(ctx),
    stopWhen: stepCountIs(MAX_STEPS),
    providerOptions: {
      anthropic: {
        thinking: { type: "adaptive", display: "summarized" },
        // effort lives under provider options; keep temperature/top_p unset.
        outputConfig: { effort: "high" },
      },
    },
  });
}
