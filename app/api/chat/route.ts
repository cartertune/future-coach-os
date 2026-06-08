import { convertToModelMessages, type UIMessage } from "ai";
import { getSqlite } from "@/src/lib/db/client";
import { getGraphKernel } from "@/src/lib/graph/kernel";
import { computeModeDisabledIds, readCatalogMode } from "@/src/lib/db/catalog-settings";
import { ACTIVE_MEMBER_ID } from "@/src/lib/db/member-ids";
import { runCoach } from "@/src/lib/agent/coach-agent";
import type { AgentContext } from "@/src/lib/agent/tools";

// better-sqlite3 + the agent are native/server-only — pin the Node runtime.
export const runtime = "nodejs";

/**
 * Build the per-request agent context. The graph/resolver/constraints come from
 * the process-cached kernel (B-U1) — built once, not rebuilt per chat turn (G1).
 * Only the member row is read per request (it is tiny).
 */
function buildContext(): AgentContext {
  const sqlite = getSqlite();
  const { graph, constraints, resolver } = getGraphKernel(sqlite);
  // Select the active member by id — the members table now also holds the roster
  // sample clients, so an unordered LIMIT 1 could return the wrong one (KTD-6).
  const memberRow = sqlite
    .prepare("SELECT data FROM members WHERE id = ?")
    .get(ACTIVE_MEMBER_ID) as { data: string } | undefined;
  const member = memberRow ? JSON.parse(memberRow.data) : {};
  // Read the catalog mode live (NOT from the kernel memo) so a mode flip takes
  // effect on the very next chat turn without a restart. In core mode the
  // disabled set is every expanded exercise; in expanded mode it is empty.
  const catalogMode = readCatalogMode(sqlite);
  const disabledIds = computeModeDisabledIds(graph, catalogMode);
  return { graph, constraints, resolver, member, disabledIds, catalogMode };
}

export async function POST(req: Request) {
  const { messages, viewContext }: { messages: UIMessage[]; viewContext?: string } =
    await req.json();
  const ctx = buildContext();
  // `ignoreIncompleteToolCalls` drops any tool call that has no matching result
  // before the history reaches the model. This is the safety net for an ORPHANED
  // tool call — a stream interrupted mid-call, or a reload while a proposal card
  // was still pending — which would otherwise make the next turn's history
  // invalid ("Tool result is missing for tool call …") and break every follow-up
  // message. (propose_edit now executes and returns a result, so the normal path
  // is already complete; this only repairs the genuinely-interrupted case.)
  const modelMessages = await convertToModelMessages(messages, {
    ignoreIncompleteToolCalls: true,
  });
  const result = runCoach({ ctx, messages: modelMessages, viewContext });
  return result.toUIMessageStreamResponse();
}
