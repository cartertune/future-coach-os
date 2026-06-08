"use client";

/**
 * The proposed-change card (U12). Renders a swap/diff with APPLY/REJECT. For a
 * multi-child cascade aggregate, renders per-child rows + apply-all. APPLY routes
 * through a Server Action (persist → re-fetch → reconcile, Risk R18); here the
 * card surfaces the proposal and its controls. Blocked children render in the
 * flag treatment and cannot be applied.
 */

export interface ProposalChild {
  targetId: string;
  label: string;
  before: string;
  after: string;
  status: "clean" | "blocked";
  blockReason?: string;
}

/**
 * The card's lifecycle:
 *   pending   — awaiting the coach's decision (APPLY/REJECT shown)
 *   applying  — APPLY clicked; the Server Action is in flight (buttons disabled)
 *   applied   — the Server Action confirmed a DB write (PROVENANCE WRITTEN)
 *   rejected  — REJECT recorded (no plan mutation)
 *   stale     — the plan changed since this proposal was read; client refreshes
 *   failed    — the apply errored; a dismissible retry is offered
 */
export type ProposalState =
  | "pending"
  | "applying"
  | "applied"
  | "rejected"
  | "stale"
  | "failed";

/** The concrete edit a proposal carries, marshalled to the Server Action. */
export interface ProposalEdit {
  op: "swap" | "generate" | "remove" | "retarget";
  /** The real artifact day id being edited (NOT the synthetic card id). */
  target: string;
  exerciseId?: string;
  /** For swap: which exercise instance to replace (the coach's selected slot). */
  targetExerciseInstanceId?: string;
  /** For remove: the exercise instance ids to drop. */
  removeExerciseInstanceIds?: string[];
  /** For retarget: the new day focus (upper, lower, push, pull, core). */
  focus?: string;
  prompt?: string;
  timeWindowMinutes?: number;
}

export interface Proposal {
  title: string;
  body: string;
  children: ProposalChild[];
  state: ProposalState;
  /** The edit to apply — drives the Server Action call in CoachPanel (A-U4). */
  edit?: ProposalEdit;
  /** Optional message surfaced on a failed/stale state. */
  statusMessage?: string;
}

export function ProposalCard({
  proposal,
  onApply,
  onReject,
}: {
  proposal: Proposal;
  onApply: (targetIds: string[]) => void;
  onReject: () => void;
}) {
  const clean = proposal.children.filter((c) => c.status === "clean");
  const multi = proposal.children.length > 1;
  const { state } = proposal;
  // Controls (APPLY/REJECT) show while the coach can still act — pending, or
  // failed (retry). `applying` shows an in-flight footer; terminal states show
  // their own footer.
  const showControls = state === "pending" || state === "failed";
  const applying = state === "applying";
  // The status pill is "settled" (green) only once the change is durably applied
  // or cleanly rejected; in-flight/stale/failed keep the accent treatment.
  const settled = state === "applied" || state === "rejected";

  return (
    <div
      className="m-3.5 overflow-hidden rounded-md bg-panel"
      style={{ boxShadow: "var(--shadow-pop)" }}
    >
      <div className="flex items-center justify-between bg-green-soft px-[15px] py-[13px]">
        <span className="text-[9px] uppercase text-green-ink" style={{ fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.12em" }}>
          ◇ {multi ? `${clean.length} PROPOSED CHANGES` : "PROPOSED CHANGE"}
        </span>
        <span
          className="inline-flex rounded-full px-[7px] py-0.5 text-[9px] uppercase"
          style={{
            color: "var(--green-ink)",
            background: settled ? "var(--green-soft)" : "rgba(var(--green-rgb),0.16)",
            fontFamily: "var(--font-mono)",
          }}
        >
          {applying ? "APPLYING…" : state.toUpperCase()}
        </span>
      </div>

      <div className="bg-panel px-[15px] py-3.5 text-[11px] leading-[1.6] text-ink2">
        {proposal.body}
        <div className="my-2.5 flex flex-col gap-1.5">
          {proposal.children.map((c) => (
            // Recessed diff well (mockup .proposal .diff) — no border.
            <div
              key={c.targetId}
              className="overflow-hidden rounded bg-panel2 text-[10.5px]"
              style={{ boxShadow: "var(--shadow-inset-well)", fontFamily: "var(--font-mono)" }}
              title={c.blockReason}
            >
              <div className="flex items-center gap-1.5 border-b border-seam px-[11px] py-2 text-ink4 line-through" style={{ borderBottomWidth: "var(--seam-w)" }}>
                <span className="text-ink3 no-underline">−</span> {c.before}
              </div>
              <div
                className="flex items-center gap-1.5 px-[11px] py-2"
                style={{
                  color: c.status === "blocked" ? "var(--st-flag)" : "var(--green-ink)",
                  background: c.status === "blocked" ? undefined : "var(--green-soft)",
                }}
              >
                <span>{c.status === "blocked" ? "⊘" : "+"}</span> {c.after}
                {c.status === "blocked" && <span className="ml-auto text-[8px]">BLOCKED</span>}
              </div>
            </div>
          ))}
        </div>
      </div>

      {(state === "failed" || state === "stale") && proposal.statusMessage && (
        <div
          className="border-t border-seam px-[9px] py-1.5 text-[9.5px]"
          style={{
            borderTopWidth: "var(--seam-w)",
            color: state === "failed" ? "var(--st-flag)" : "var(--ink2)",
            fontFamily: "var(--font-mono)",
          }}
        >
          {state === "stale" ? "↻ " : "⚠ "}
          {proposal.statusMessage}
        </div>
      )}

      {showControls && (
        <div className="flex gap-2.5 border-t border-seam bg-panel px-[15px] py-3.5" style={{ borderTopWidth: "var(--seam-w)" }}>
          <button
            className="flex-1 cursor-pointer rounded-full px-2 py-[11px] text-[9px] font-bold disabled:cursor-not-allowed disabled:opacity-50"
            style={{ color: "#fff", background: "var(--cta)", boxShadow: "var(--shadow-cta)", fontFamily: "var(--label-font)", letterSpacing: "0.12em" }}
            onClick={() => onApply(clean.map((c) => c.targetId))}
            disabled={clean.length === 0}
          >
            {state === "failed" ? "Retry" : multi ? "Apply all" : "Apply"}
          </button>
          <button
            className="flex-1 cursor-pointer rounded-full bg-panel2 px-2 py-[11px] text-[9px] font-bold text-ink2 hover:text-ink"
            style={{ fontFamily: "var(--label-font)", letterSpacing: "0.12em", boxShadow: "var(--shadow-pill)" }}
            onClick={onReject}
          >
            {multi ? "Reject all" : "Reject"}
          </button>
        </div>
      )}

      {applying && (
        <div className="px-[9px] py-2 text-center text-[9px] uppercase text-ink3" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.08em" }}>
          APPLYING · WRITING TO DATABASE…
        </div>
      )}

      {/* "PROVENANCE WRITTEN" renders ONLY after a confirmed DB write — fixing
          the misleading façade where it showed on a local state flip. */}
      {state === "applied" && (
        <div className="px-[9px] py-2 text-center text-[9px] uppercase text-st-safe" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.08em" }}>
          CHANGE APPLIED · PROVENANCE WRITTEN
        </div>
      )}
      {state === "rejected" && (
        <div className="px-[9px] py-2 text-center text-[9px] uppercase text-ink3" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.08em" }}>
          CHANGE REJECTED
        </div>
      )}
    </div>
  );
}
