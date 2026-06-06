import { convertToModelMessages, type UIMessage } from "ai";
import { describe, expect, it } from "vitest";

/**
 * Follow-up messages broke after a proposal: a propose_edit tool call with NO
 * matching tool result left the conversation with a dangling tool_use, and the
 * Anthropic API rejected the next turn with "Tool result is missing for tool
 * call …". Two defenses, tested here at the conversion boundary the chat route
 * uses (app/api/chat/route.ts):
 *
 *   1. A COMPLETE propose_edit call (with an output) converts cleanly — this is
 *      the normal path now that the tool executes and returns a result.
 *   2. An ORPHANED call (input streamed, no output — interrupted stream / reload
 *      mid-proposal) is DROPPED by `ignoreIncompleteToolCalls`, so the follow-up
 *      message still produces a valid model history instead of throwing.
 *
 * The route passes `ignoreIncompleteToolCalls: true`; without it, conversion of
 * the orphaned history throws. These tests pin both behaviors.
 */

/** An assistant message whose propose_edit call HAS a result (the normal path). */
function completedProposalHistory(): UIMessage[] {
  return [
    { id: "u1", role: "user", parts: [{ type: "text", text: "trim this to 6" }] },
    {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "text", text: "Proposing a trim." },
        {
          type: "tool-propose_edit",
          toolCallId: "toolu_complete",
          state: "output-available",
          input: { op: "remove", target: "block-02-accumulation-wk3-mon", removeExerciseInstanceIds: ["x"] },
          output: { ok: true, op: "remove", target: "block-02-accumulation-wk3-mon", removeExerciseInstanceIds: ["x"] },
        } as unknown as UIMessage["parts"][number],
      ],
    },
    { id: "u2", role: "user", parts: [{ type: "text", text: "did that work?" }] },
  ];
}

/** A propose_edit call with NO output — the orphaned/interrupted case. */
function orphanedProposalHistory(): UIMessage[] {
  return [
    { id: "u1", role: "user", parts: [{ type: "text", text: "change thursday to upper body" }] },
    {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "text", text: "Regenerating Thursday." },
        {
          type: "tool-propose_edit",
          toolCallId: "toolu_orphan",
          // input streamed, but the call never produced a result.
          state: "input-available",
          input: { op: "generate", target: "block-02-accumulation-wk3-thu", prompt: "upper body" },
        } as unknown as UIMessage["parts"][number],
      ],
    },
    { id: "u2", role: "user", parts: [{ type: "text", text: "did that work?" }] },
  ];
}

describe("chat history conversion — dangling tool-result repair", () => {
  it("converts a completed propose_edit call cleanly (the normal path)", async () => {
    const msgs = await convertToModelMessages(completedProposalHistory(), {
      ignoreIncompleteToolCalls: true,
    });
    // The follow-up user turn survives, and a tool result is present for the call.
    const flat = JSON.stringify(msgs);
    expect(flat).toContain("toolu_complete");
    expect(msgs[msgs.length - 1].role).toBe("user");
  });

  it("drops an orphaned propose_edit call so the follow-up turn stays valid", async () => {
    // With the repair flag, conversion must NOT throw and must not leave a
    // dangling tool_use for the orphaned call.
    const msgs = await convertToModelMessages(orphanedProposalHistory(), {
      ignoreIncompleteToolCalls: true,
    });
    const flat = JSON.stringify(msgs);
    expect(flat).not.toContain("toolu_orphan"); // the dangling call was dropped
    // The trailing user message ("did that work?") is preserved.
    expect(flat).toContain("did that work?");
  });

  it("retains the dangling tool call WITHOUT the repair flag (proves the flag is load-bearing)", async () => {
    // Without ignoreIncompleteToolCalls, conversion keeps the orphaned tool_use in
    // the history. That dangling call is exactly what the Anthropic API rejects on
    // the next turn ("Tool result is missing for tool call …"). The flag is what
    // removes it before the history is sent — contrast with the test above, where
    // the same history WITH the flag drops `toolu_orphan`.
    const withoutFlag = await convertToModelMessages(orphanedProposalHistory());
    expect(JSON.stringify(withoutFlag)).toContain("toolu_orphan"); // dangling, unrepaired
  });
});
