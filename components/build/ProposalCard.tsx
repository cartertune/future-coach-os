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

export interface Proposal {
  title: string;
  body: string;
  children: ProposalChild[];
  state: "pending" | "applied" | "rejected";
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
  const retired = proposal.state !== "pending";

  return (
    <div
      className="m-2.5 overflow-hidden rounded-[14px] border bg-[rgba(var(--accent-rgb),0.08)]"
      style={{ borderColor: "var(--accent)", borderWidth: "var(--border-w)", boxShadow: "var(--shadow-pop)" }}
    >
      <div className="flex items-center justify-between border-b border-seam bg-[rgba(var(--accent-rgb),0.06)] px-[9px] py-[7px]" style={{ borderBottomWidth: "var(--seam-w)" }}>
        <span className="text-[9px] uppercase text-accent-ink" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.14em" }}>
          ◇ {multi ? `${clean.length} PROPOSED CHANGES` : "PROPOSED CHANGE"}
        </span>
        <span
          className="inline-flex rounded border px-[5px] py-0.5 text-[9px] uppercase"
          style={{
            color: retired ? "var(--st-safe)" : "var(--accent-ink)",
            borderColor: retired ? "var(--st-safe-br)" : "var(--accent)",
            background: retired ? undefined : "rgba(var(--accent-rgb),0.16)",
            fontFamily: "var(--font-mono)",
          }}
        >
          {proposal.state === "pending" ? "PENDING" : proposal.state.toUpperCase()}
        </span>
      </div>

      <div className="px-[9px] py-2 text-[11px] leading-[1.45] text-ink2">
        {proposal.body}
        <div className="my-1.5 flex flex-col gap-1">
          {proposal.children.map((c) => (
            <div
              key={c.targetId}
              className="overflow-hidden rounded border text-[10.5px]"
              style={{
                borderColor: c.status === "blocked" ? "var(--st-flag-br)" : "var(--seam)",
                fontFamily: "var(--font-mono)",
              }}
              title={c.blockReason}
            >
              <div className="flex items-center gap-1.5 border-b border-seam2 px-2 py-[5px] text-ink4 line-through">
                <span className="text-ink3 no-underline">−</span> {c.before}
              </div>
              <div
                className="flex items-center gap-1.5 px-2 py-[5px]"
                style={{
                  color: c.status === "blocked" ? "var(--st-flag)" : "var(--accent-ink)",
                  background: c.status === "blocked" ? undefined : "rgba(var(--accent-rgb),0.12)",
                }}
              >
                <span>{c.status === "blocked" ? "⊘" : "+"}</span> {c.after}
                {c.status === "blocked" && <span className="ml-auto text-[8px]">BLOCKED</span>}
              </div>
            </div>
          ))}
        </div>
      </div>

      {!retired && (
        <div className="flex gap-[7px] border-t border-seam px-[9px] py-2" style={{ borderTopWidth: "var(--seam-w)" }}>
          <button
            className="flex-1 cursor-pointer rounded border px-2 py-1.5 text-[9.5px] uppercase"
            style={{ borderColor: "var(--accent)", color: "var(--accent-ink)", background: "rgba(var(--accent-rgb),0.22)", fontFamily: "var(--font-mono)", letterSpacing: "0.12em" }}
            onClick={() => onApply(clean.map((c) => c.targetId))}
            disabled={clean.length === 0}
          >
            {multi ? "APPLY ALL" : "APPLY"}
          </button>
          <button
            className="flex-1 cursor-pointer rounded border border-seam px-2 py-1.5 text-[9.5px] uppercase text-ink2 hover:text-ink"
            style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.12em" }}
            onClick={onReject}
          >
            {multi ? "REJECT ALL" : "REJECT"}
          </button>
        </div>
      )}
      {retired && (
        <div className="px-[9px] py-2 text-center text-[9px] uppercase text-ink3" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.08em" }}>
          CHANGE {proposal.state.toUpperCase()} · PROVENANCE WRITTEN
        </div>
      )}
    </div>
  );
}
