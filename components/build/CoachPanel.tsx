"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import type { Plan } from "@/src/lib/artifact/model";
import { formatExerciseLine } from "@/src/lib/artifact/model";
import type { ProposalPreview } from "@/src/lib/artifact/proposal-types";
import type { SafetyPathStep } from "@/src/lib/agent/tools";
import { buildViewContext, type ViewState } from "@/src/lib/artifact/view-context";
import { useArtifactStore } from "@/store/artifact-store";
import { applyProposal, rejectProposal, refreshArtifact, previewProposal } from "@/app/(app)/build/actions";
import { MemberCharts, type MemberChartsData } from "./MemberCharts";
import { QuickPrompts } from "./QuickPrompts";
import { ReActTrace, type TraceStep, type SafeExerciseRow } from "./ReActTrace";
import { ProposalCard, type Proposal, type ProposalState } from "./ProposalCard";
import { DEMO_CONVERSATION } from "./demo-conversation";

/** The persisted plan id for the single seeded member (matches build-plan.ts). */
const PLAN_ID = "plan-jordan-q3";

/**
 * The right coach panel (U12). A LIVE ReAct chat: the composer + quick-prompts
 * drive the streaming agent at /api/chat (U9), and the THOUGHT/ACTION/OBSERVATION
 * trace is rendered from the streamed message parts.
 *
 * Each message carries a `viewContext` describing what the coach is looking at
 * (zoom level, the block/week/day in focus, the selected cell) so "shorten this
 * workout" resolves to the on-screen day instead of the agent asking which one.
 *
 * A "copy logs" button grabs the full trace + view context for debugging.
 */

/**
 * Map a UIMessage's parts into the ReAct trace steps + any proposed edits.
 * `propose_edit` parts are pulled OUT of the trace and surfaced as a ProposalCard
 * (the APPLY/REJECT diff from the mockup) instead of a plain trace line.
 */
function partsToRender(message: UIMessage): { steps: TraceStep[]; proposals: Proposal[] } {
  const steps: TraceStep[] = [];
  const proposals: Proposal[] = [];
  for (const part of message.parts) {
    if (part.type === "reasoning" && part.text) {
      steps.push({ kind: "thought", text: part.text });
    } else if (part.type === "text" && part.text) {
      // The agent's natural-language answer — real markdown (bold, lists, code).
      steps.push({ kind: "observation", text: part.text, markdown: true });
    } else if (part.type === "tool-propose_edit") {
      const p = part as unknown as { state?: string; input?: ProposeInput };
      if (p.input) proposals.push(proposalFromEdit(message.id, proposals.length, p.input));
    } else if (part.type.startsWith("tool-")) {
      const p = part as unknown as { type: string; state?: string; input?: unknown; output?: unknown };
      const fn = p.type.replace(/^tool-/, "");
      steps.push({ kind: "action", fn, args: p.input ? compactArgs(p.input) : "" });
      if (p.state === "output-available" && p.output !== undefined) {
        // For a movement-graph safety result, carry the walked traversal + verdict
        // so the observation renders the inline approval/rejection path viz.
        const safety = extractSafety(p.output);
        steps.push({ kind: "observation", text: summarizeOutput(p.output), ...safety });
      }
    }
  }
  return { steps, proposals };
}

interface ProposeInput {
  target?: string;
  op?: string;
  exerciseId?: string;
  targetExerciseInstanceId?: string;
  removeExerciseInstanceIds?: string[];
  focus?: string;
  prompt?: string;
  timeWindowMinutes?: number;
}

/** Build a ProposalCard model from a propose_edit tool input. */
function proposalFromEdit(msgId: string, idx: number, input: ProposeInput): Proposal {
  // The synthetic CARD id (stable key + proposalState map key). The real artifact
  // day id travels separately on `edit.target` so the Server Action edits the
  // right day, not this UI id.
  const cardId = `${msgId}-${idx}`;
  const targetLabel = input.target ?? "the selected day";
  const realTarget = input.target ?? "";
  if (input.op === "generate") {
    const mins = input.timeWindowMinutes ?? 50;
    return {
      title: "PROPOSED CHANGE",
      body: `Regenerate ${targetLabel} as a new safe session (${mins} min). ${input.prompt ?? ""}`.trim(),
      children: [
        {
          targetId: cardId,
          label: targetLabel,
          before: "current session",
          after: `regenerated · ${mins} min · knee-safe`,
          status: "clean",
        },
      ],
      state: "pending",
      edit: {
        op: "generate",
        target: realTarget,
        prompt: input.prompt,
        timeWindowMinutes: input.timeWindowMinutes,
      },
    };
  }
  if (input.op === "remove") {
    const ids = input.removeExerciseInstanceIds ?? [];
    return {
      title: "PROPOSED CHANGE",
      body: `Remove ${ids.length} exercise${ids.length === 1 ? "" : "s"} from ${targetLabel}.`,
      children: [
        {
          targetId: cardId,
          label: targetLabel,
          before: `${ids.length} exercise${ids.length === 1 ? "" : "s"}`,
          after: "removed",
          status: "clean",
        },
      ],
      state: "pending",
      edit: { op: "remove", target: realTarget, removeExerciseInstanceIds: ids },
    };
  }
  if (input.op === "retarget") {
    const focus = input.focus ?? "upper";
    return {
      title: "PROPOSED CHANGE",
      body: `Retarget ${targetLabel} to a ${focus}-body day (changes the label + regenerates the session).`,
      children: [
        {
          targetId: cardId,
          label: targetLabel,
          before: "current focus",
          after: `${focus} · regenerated`,
          status: "clean",
        },
      ],
      state: "pending",
      edit: {
        op: "retarget",
        target: realTarget,
        focus,
        timeWindowMinutes: input.timeWindowMinutes,
      },
    };
  }
  // swap
  return {
    title: "PROPOSED CHANGE",
    body: `Swap an exercise in ${targetLabel}. Verified safe via the knowledge graph.`,
    children: [
      {
        targetId: cardId,
        label: targetLabel,
        before: "current exercise",
        after: input.exerciseId ?? "replacement",
        status: "clean",
      },
    ],
    state: "pending",
    edit: {
      op: "swap",
      target: realTarget,
      exerciseId: input.exerciseId,
      targetExerciseInstanceId: input.targetExerciseInstanceId,
    },
  };
}

function compactArgs(input: unknown): string {
  if (input && typeof input === "object") {
    return Object.entries(input as Record<string, unknown>)
      .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
      .join(", ");
  }
  return String(input);
}

/**
 * Pull a structured viz out of a graph-tool output so the observation can render
 * it as a small node tree (not a bare "total: N · exercises: [...]" string):
 *   - query_movement_graph safety → the approval/rejection path viz
 *   - list_safe_exercises → the safe-options node list (with muscle tags)
 * Returns nothing for tool outputs without a recognized structure.
 */
function extractSafety(output: unknown): {
  safetyVerdict?: { safe: boolean; label?: string };
  safetyPath?: SafetyPathStep[];
  safeList?: SafeExerciseRow[];
  safeListNote?: string;
  safeListTotal?: number;
} {
  if (!output || typeof output !== "object") return {};
  const o = output as Record<string, unknown>;

  // list_safe_exercises result.
  if (Array.isArray(o.exercises) && typeof o.total === "number") {
    const rows = (o.exercises as unknown[])
      .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
      .map((e) => ({
        exerciseId: String(e.exerciseId ?? ""),
        label: String(e.label ?? e.exerciseId ?? ""),
        muscleGroups: Array.isArray(e.muscleGroups) ? (e.muscleGroups as string[]) : [],
        equipment: Array.isArray(e.equipment) ? (e.equipment as string[]) : [],
      }));
    return {
      safeList: rows,
      safeListTotal: o.total as number,
      safeListNote: typeof o.note === "string" ? o.note : undefined,
    };
  }

  const s = o.exerciseSafety as { safe?: boolean; reason?: string } | undefined;
  if (!s || typeof s.safe !== "boolean") return {};
  // Keep only well-formed steps — a malformed path step never reaches the viz
  // (which reads step.from.label / step.to.label without further guards).
  const raw = Array.isArray(o.safetyPath) ? o.safetyPath : [];
  const path = raw.filter(
    (st): st is SafetyPathStep =>
      !!st &&
      typeof st === "object" &&
      typeof (st as SafetyPathStep).edge === "string" &&
      typeof (st as SafetyPathStep).from?.label === "string" &&
      typeof (st as SafetyPathStep).to?.label === "string",
  );
  return {
    safetyVerdict: { safe: s.safe, label: typeof o.label === "string" ? o.label : undefined },
    safetyPath: path,
  };
}

function summarizeOutput(output: unknown): string {
  if (output && typeof output === "object") {
    const o = output as Record<string, unknown>;
    // list_safe_exercises → the viz renders the list; the text is a short header.
    if (Array.isArray(o.exercises) && typeof o.total === "number") {
      return `${o.total} safe + available exercise${o.total === 1 ? "" : "s"}`;
    }
    if ("exerciseSafety" in o) {
      const s = o.exerciseSafety as { safe?: boolean; reason?: string } | undefined;
      return s?.safe ? `Safe: ${o.label ?? ""}` : `Unsafe: ${s?.reason ?? ""}`;
    }
    if ("resolved" in o) {
      return o.resolved ? `Resolved → ${o.label ?? o.nodeId}` : "Unresolved — surfacing candidates for clarification.";
    }
    // Unknown shape → a readable summary, NOT a raw JSON blob. Arrays show a
    // count + the first item's human field; objects show up to 3 primitive
    // key:value pairs. Truncated so a row stays compact.
    const readable = readableSummary(output);
    return readable.length > 160 ? readable.slice(0, 157) + "…" : readable;
  }
  return String(output);
}

/** A compact, human-readable summary of an unknown tool output (no JSON dump). */
function readableSummary(value: unknown): string {
  if (Array.isArray(value)) {
    if (value.length === 0) return "no results";
    const first = value[0] as Record<string, unknown> | undefined;
    const label =
      first && typeof first === "object"
        ? (first.label ?? first.text ?? first.name ?? first.id ?? "")
        : String(first);
    return `${value.length} result${value.length === 1 ? "" : "s"}${label ? `: ${label}` : ""}`;
  }
  const o = value as Record<string, unknown>;
  const pairs: string[] = [];
  for (const [k, v] of Object.entries(o)) {
    if (pairs.length >= 3) break;
    if (v === null || ["string", "number", "boolean"].includes(typeof v)) {
      pairs.push(`${k}: ${v}`);
    } else {
      pairs.push(`${k}: ${Array.isArray(v) ? "[…]" : "{…}"}`);
    }
  }
  return pairs.join(" · ") || "(empty)";
}

/** Build a plain-text transcript of the whole conversation for the copy-logs button. */
function buildLogText(messages: UIMessage[], viewContext: string): string {
  const lines: string[] = ["=== COACH·OS — AGENT DEBUG LOG ===", "", "--- CURRENT VIEW CONTEXT ---", viewContext, ""];
  for (const m of messages) {
    if (m.role === "user") {
      const text = m.parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("");
      lines.push(`--- COACH (human) ---`, text, "");
    } else {
      lines.push(`--- AGENT ---`);
      const { steps, proposals } = partsToRender(m);
      for (const step of steps) {
        if (step.kind === "thought") lines.push(`[THOUGHT] ${step.text}`);
        else if (step.kind === "action") lines.push(`[ACTION] ${step.fn}(${step.args})`);
        else lines.push(`[OBSERVATION] ${step.text}`);
      }
      for (const p of proposals) {
        lines.push(`[PROPOSED CHANGE] ${p.body}`);
      }
      lines.push("");
    }
  }
  return lines.join("\n");
}

/** The live per-card state, keyed by the synthetic card id. */
export type CardStatus = { state: ProposalState; message?: string };

/**
 * Collect every still-pending proposal (not yet applied/rejected) across all
 * messages, in order, with its synthetic card id + the real edit. The last one
 * is the proposal currently in review — the one we preview + overlay.
 */
function collectPendingEdits(
  messages: UIMessage[],
  proposalState: Record<string, CardStatus>,
): { id: string; edit: NonNullable<Proposal["edit"]> }[] {
  const out: { id: string; edit: NonNullable<Proposal["edit"]> }[] = [];
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    const { proposals } = partsToRender(m);
    for (const p of proposals) {
      const id = p.children[0]?.targetId ?? m.id;
      const decided = proposalState[id]?.state;
      const isPending = !decided || decided === "pending" || decided === "failed" || decided === "stale";
      if (isPending && p.edit?.target) out.push({ id, edit: p.edit });
    }
  }
  return out;
}

/**
 * Enrich a proposal's child diff with the REAL before→after from its preview
 * (computed server-side = what apply does), so the card shows
 * "04 · Nordic Curl · 3×6 · BW → 04 · Single-Leg RDL · 3×8/side · RPE 6" instead
 * of the generic placeholder. Falls back to the original child when no preview.
 */
function enrichProposal(p: Proposal, preview: ProposalPreview | undefined): Proposal {
  if (!preview || p.children.length === 0) return p;
  const child = p.children[0];
  if (preview.kind === "swap") {
    return {
      ...p,
      children: [
        {
          ...child,
          before: preview.before ? formatExerciseLine(preview.before) : "current exercise",
          after: formatExerciseLine(preview.after),
        },
      ],
    };
  }
  if (preview.kind === "remove") {
    // One child row per removed exercise — struck, with no "after".
    return {
      ...p,
      children: preview.removedLines.map((line, i) => ({
        targetId: `${child.targetId}-rm-${i}`,
        label: child.label,
        before: formatExerciseLine(line),
        after: "removed",
        status: "clean" as const,
      })),
    };
  }
  if (preview.kind === "retarget") {
    return {
      ...p,
      children: [{ ...child, before: preview.fromLabel, after: preview.toLabel }],
    };
  }
  // generate — a readable summary line.
  return {
    ...p,
    children: [{ ...child, before: "current session", after: preview.summary }],
  };
}

/** Render one assistant message: the ReAct trace + any proposed-edit cards. */
function AssistantMessage({
  message,
  live = false,
  proposalState,
  previews,
  onApply,
  onReject,
}: {
  message: UIMessage;
  /** True only for the single in-flight assistant message (last + streaming). */
  live?: boolean;
  proposalState: Record<string, CardStatus>;
  previews: Record<string, ProposalPreview>;
  onApply: (id: string, proposal: Proposal) => void;
  onReject: (id: string, proposal: Proposal) => void;
}) {
  const { steps, proposals } = partsToRender(message);
  return (
    <div className="flex flex-shrink-0 flex-col gap-2.5">
      {steps.length > 0 && <ReActTrace steps={steps} live={live} />}
      {proposals.map((p) => {
        const id = p.children[0]?.targetId ?? message.id;
        const status = proposalState[id];
        const enriched = enrichProposal(p, previews[id]);
        const proposal: Proposal = status
          ? { ...enriched, state: status.state, statusMessage: status.message }
          : enriched;
        return (
          <ProposalCard
            key={id}
            proposal={proposal}
            onApply={() => onApply(id, proposal)}
            onReject={() => onReject(id, proposal)}
          />
        );
      })}
    </div>
  );
}

export function CoachPanel({
  charts,
  plan,
  view,
}: {
  charts: MemberChartsData;
  plan: Plan;
  view: ViewState;
}) {
  const { messages, sendMessage, status, setMessages } = useChat({
    transport: new DefaultChatTransport({ api: "/api/chat" }),
  });
  const [input, setInput] = useState("");
  const [copied, setCopied] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [, startTransition] = useTransition();
  // The store's authoritative reconcile — the client never writes the plan; it
  // replaces it from the Server Action's response (Risk R18/R4).
  const reconcile = useArtifactStore((s) => s.reconcile);
  const setPendingProposal = useArtifactStore((s) => s.setPendingProposal);
  // After an apply, navigate the center panel to the edited day so the change is
  // visible (the store plan updates, but the rendered day only follows scope).
  const select = useArtifactStore((s) => s.select);
  const drillTo = useArtifactStore((s) => s.drillTo);
  // Live per-card lifecycle (keyed by the synthetic card id). Drives the
  // applying/applied/stale/failed states on each ProposalCard.
  const [proposalState, setProposalState] = useState<
    Record<string, { state: ProposalState; message?: string }>
  >({});
  // The fetched before→after preview per pending proposal card, populating both
  // the card's explicit diff and (via the store overlay) the center panel.
  const [previews, setPreviews] = useState<Record<string, ProposalPreview>>({});

  const setCard = (id: string, state: ProposalState, message?: string) =>
    setProposalState((s) => ({ ...s, [id]: { state, message } }));

  // Fetch the explicit preview for the LAST still-pending proposal and overlay
  // it on the center panel. The preview is computed server-side (same logic as
  // apply), so the diff shown is exactly what apply will persist. We re-fetch on
  // planHash too: after any reconcile (an apply elsewhere) the overlay was
  // cleared and a still-pending proposal must be re-previewed against the new
  // plan — otherwise its center diff silently vanishes (and its cached card diff
  // would go stale, computed against the old first-main exercise).
  const planHash = useArtifactStore((s) => s.planHash);
  const pendingEdits = collectPendingEdits(messages, proposalState);
  const active = pendingEdits[pendingEdits.length - 1];
  const activeKey = active
    ? `${active.id}|${active.edit.op}|${active.edit.target}|${active.edit.exerciseId ?? ""}|${active.edit.targetExerciseInstanceId ?? ""}|${(active.edit.removeExerciseInstanceIds ?? []).join(",")}|${active.edit.focus ?? ""}`
    : "";
  useEffect(() => {
    if (!active) {
      setPendingProposal(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const preview = await previewProposal({
        planId: PLAN_ID,
        op: active.edit.op,
        target: active.edit.target,
        exerciseId: active.edit.exerciseId,
        targetExerciseInstanceId: active.edit.targetExerciseInstanceId,
        removeExerciseInstanceIds: active.edit.removeExerciseInstanceIds,
        focus: active.edit.focus,
        prompt: active.edit.prompt,
        timeWindowMinutes: active.edit.timeWindowMinutes,
      });
      if (cancelled) return;
      setPendingProposal(preview);
      // Recompute the cached card preview against the current plan (stale entries
      // from before a reconcile are overwritten, never left to mislead).
      setPreviews((p) => (preview ? { ...p, [active.id]: preview } : p));
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, planHash]);

  // Tear down the overlay when the panel leaves the tree, so the module-level
  // store doesn't keep a stale "in review" diff after unmount/navigation.
  useEffect(() => {
    return () => setPendingProposal(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * APPLY — call the Server Action, then reconcile from the returned plan. This
   * is where the façade dies: nothing is "applied" until the server confirms a
   * DB write. Staleness routes through refreshArtifact; errors are retryable.
   */
  const handleApply = (id: string, proposal: Proposal) => {
    const edit = proposal.edit;
    if (!edit || !edit.target) {
      setCard(id, "failed", "This proposal has no target day to edit.");
      return;
    }
    setCard(id, "applying");
    startTransition(async () => {
      try {
        const baseHash = useArtifactStore.getState().planHash;
        const res = await applyProposal({
          planId: PLAN_ID,
          op: edit.op,
          target: edit.target,
          exerciseId: edit.exerciseId,
          targetExerciseInstanceId: edit.targetExerciseInstanceId,
          removeExerciseInstanceIds: edit.removeExerciseInstanceIds,
          focus: edit.focus,
          prompt: edit.prompt,
          timeWindowMinutes: edit.timeWindowMinutes,
          baseHash: baseHash ?? "",
        });
        if (res.ok) {
          // Navigate the center panel to the EDITED day so the change is visible.
          // Without this, an agent-initiated edit on (say) Thursday is invisible
          // while the view is pinned to another day — the store plan updates but
          // the rendered day doesn't change. Prefer the preview's resolved dayId
          // (a weekday-name target was already mapped to a real id server-side),
          // captured BEFORE reconcile clears pendingProposal; fall back to the
          // edit target. Then drill to that day at DAY zoom.
          const editedDayId =
            useArtifactStore.getState().pendingProposal?.dayId ?? edit.target;
          reconcile(res.plan);
          if (editedDayId) {
            select(editedDayId);
            drillTo("day", { dayId: editedDayId });
          }
          setCard(id, "applied");
        } else if (res.reason === "stale") {
          // The plan changed since this proposal was read — refresh + clear the
          // card without auto-retrying (cascade bound 5).
          const refreshed = await refreshArtifact({ planId: PLAN_ID });
          if (refreshed.ok) reconcile(refreshed.plan);
          setCard(id, "stale", "The plan changed — refreshed. Re-issue if still needed.");
        } else if (res.reason === "unsafe") {
          setCard(id, "failed", res.message ?? "Blocked by the safety gate.");
        } else {
          setCard(id, "failed", res.message ?? "Could not apply the change.");
        }
      } catch {
        setCard(id, "failed", "The apply request failed. Retry?");
      }
    });
  };

  /** REJECT — record the rejection (no plan mutation) and mark the card. */
  const handleReject = (id: string, proposal: Proposal) => {
    setCard(id, "rejected");
    startTransition(async () => {
      try {
        await rejectProposal({
          planId: PLAN_ID,
          payload: { op: proposal.edit?.op, target: proposal.edit?.target },
        });
      } catch {
        /* the card is already rejected locally; a failed audit write is non-fatal */
      }
    });
  };

  // Demo conversation: /build?demo=1 loads a long sample chat so the scroll,
  // trace rendering, and copy-logs can be verified without a live agent run.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!new URLSearchParams(window.location.search).has("demo")) return;
    setMessages(DEMO_CONVERSATION);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The current view context — recomputed every render so it's fresh at send time.
  const viewContext = buildViewContext(plan, view);

  const thinking = status === "submitted" || status === "streaming";

  const submit = (text: string) => {
    const t = text.trim();
    if (!t || thinking) return;
    // Per-call body: the LATEST view context travels with the message.
    sendMessage({ text: t }, { body: { viewContext } });
  };

  // Auto-scroll to the newest content as the trace streams in. We key on a
  // serialized length signal so it also fires while a single message grows
  // (reasoning/text deltas append to the same message object).
  const streamSignal = messages.reduce((n, m) => n + m.parts.length, 0);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [streamSignal, messages.length, thinking]);

  const copyLogs = async () => {
    try {
      await navigator.clipboard.writeText(buildLogText(messages, viewContext));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable — no-op */
    }
  };

  // NEW — clear the conversation and all per-conversation UI state. Clears the
  // chat history (so the next message starts a fresh model context with no
  // dangling tool calls), the in-flight composer text, and every proposal/preview
  // map keyed by message id. The persisted PLAN is untouched — this only resets
  // the chat, not any applied edits. Also tears down the center-panel overlay.
  const newChat = () => {
    setMessages([]);
    setInput("");
    setProposalState({});
    setPreviews({});
    setPendingProposal(null);
  };

  return (
    // Bulletproof chat layout: a CSS grid with explicit rows where the message
    // list row is `minmax(0, 1fr)`. This is what robust web chats use — a grid
    // `1fr` track with a `0` minimum reliably bounds the scroll region by the
    // panel height, instead of the fragile nested-flex `min-h-0` chain (which let
    // the list grow to its content and push the composer off-screen).
    // Rows: [header | charts | MESSAGES(scroll) | quick-prompts | composer].
    <div
      className="grid h-full overflow-hidden rounded-lg bg-panel px-3 pt-3"
      style={{ gridTemplateRows: "auto auto minmax(0, 1fr) auto auto", boxShadow: "var(--shadow-card)" }}
    >
      <div className="flex items-center gap-2 bg-transparent px-1.5 pb-3 pt-1">
        <span className="text-[9px] uppercase text-ink" style={{ letterSpacing: "0.1em", fontFamily: "var(--label-font)", fontWeight: 700 }}>03 / COACH</span>
        <button
          onClick={newChat}
          disabled={messages.length === 0}
          title="Start a new chat — clears the conversation (the plan + applied edits are untouched)"
          className="ml-auto cursor-pointer rounded border border-seam px-1.5 py-0.5 text-[8px] uppercase text-mono2 hover:border-accent hover:text-accent-ink disabled:opacity-40"
          style={{ letterSpacing: "0.1em", fontFamily: "var(--font-mono)" }}
        >
          + NEW
        </button>
        <button
          onClick={copyLogs}
          disabled={messages.length === 0}
          title="Copy the full agent trace + current view context for debugging"
          className="ml-auto cursor-pointer rounded-full bg-panel2 px-2.5 py-1 text-[8px] uppercase text-ink3 hover:text-ink disabled:opacity-40"
          style={{ letterSpacing: "0.1em", fontFamily: "var(--label-font)", fontWeight: 700, boxShadow: "var(--shadow-pill)" }}
        >
          {copied ? "COPIED ✓" : "COPY LOGS"}
        </button>
      </div>

      <MemberCharts data={charts} />

      {/* The message list occupies the grid's 1fr row and scrolls within it. The
          row's `minmax(0, 1fr)` is what makes this bounded and reliably scrollable
          at every viewport height. */}
      <div ref={scrollRef} className="flex flex-col gap-2.5 overflow-y-auto p-2.5 pb-6">
        {messages.length === 0 && (
          <div className="flex flex-1 items-center justify-center px-4 text-center text-[10px] leading-[1.5] text-ink4">
            Ask the coach about Jordan — try a quick prompt below, or message directly.
            <br />
            Every answer is grounded in the knowledge graph and what you're viewing.
          </div>
        )}

        {messages.map((m, i) =>
          m.role === "user" ? (
            <div
              key={m.id}
              className="max-w-[88%] flex-shrink-0 self-end bg-panel2 px-3.5 py-3 text-[11px] text-ink2"
              style={{ borderRadius: "18px 18px 6px 18px", boxShadow: "var(--shadow-pill)" }}
            >
              <span className="mb-[5px] block text-[8px] uppercase text-ink4" style={{ fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.12em" }}>
                COACH · HUMAN
              </span>
              {m.parts.map((p, i) => (p.type === "text" ? <span key={i}>{p.text}</span> : null))}
            </div>
          ) : (
            <AssistantMessage
              key={m.id}
              message={m}
              // Live ONLY for the single in-flight assistant message (the last
              // one, while streaming). Drives the thinking-collapse: this
              // message's last thought stays expanded while it streams, then
              // collapses to a chip once a step follows or streaming ends.
              live={thinking && i === messages.length - 1}
              proposalState={proposalState}
              previews={previews}
              onApply={handleApply}
              onReject={handleReject}
            />
          ),
        )}

        {thinking && messages[messages.length - 1]?.role === "user" && (
          <ReActTrace steps={[]} thinking />
        )}
      </div>

      <QuickPrompts onSend={submit} />

      <div className="flex flex-shrink-0 items-center gap-2.5 bg-transparent px-1.5 pb-1.5 pt-3">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          className="flex-1 rounded-full bg-panel2 px-4 py-3 text-[11px] text-ink2 placeholder:text-ink4 focus:outline-none"
          style={{ boxShadow: "var(--shadow-inset-well)" }}
          placeholder="Message coach…"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              submit(input);
              setInput("");
            }
          }}
        />
        <button
          className="cursor-pointer rounded-full px-[18px] py-3 text-[9px] font-bold disabled:opacity-50"
          style={{ color: "#fff", background: "var(--cta)", boxShadow: "var(--shadow-cta)", fontFamily: "var(--label-font)", letterSpacing: "0.06em" }}
          disabled={thinking}
          onClick={() => {
            submit(input);
            setInput("");
          }}
        >
          Send
        </button>
      </div>
    </div>
  );
}
