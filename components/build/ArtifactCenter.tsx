"use client";

import type { Block, Day, ExerciseInstance, Plan, Week } from "@/src/lib/artifact/model";
import { useArtifactStore, type Zoom } from "@/store/artifact-store";
import type { ProposalPreview } from "@/src/lib/artifact/proposal-types";

/**
 * The center artifact panel (U10). Renders the four zoom levels with fidelity
 * increasing as you drill in (plan ledger → week strip → day grid → exercise
 * table). DRILL (corner ⤢) zooms one level deeper; SELECT (cell body) opens the
 * drawer. The two gestures are distinct (drill calls stopPropagation).
 */

interface Props {
  plan: Plan;
  zoom: Zoom;
  scope: { blockId: string | null; weekId: string | null; dayId: string | null };
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDrill: (zoom: Zoom, scope: { blockId?: string; weekId?: string; dayId?: string }) => void;
}

function DrillCorner({ onClick }: { onClick: (e: React.MouseEvent) => void }) {
  return (
    // Transparent until hover; the fold-back tint only appears on hover (mockup
    // .drill / .drill:hover — sage selection wash, no resting border).
    <span
      className="absolute right-0 top-0 z-[2] flex h-[22px] w-[22px] cursor-pointer items-center justify-center rounded-bl bg-transparent text-[11px] text-ink4 hover:bg-[rgba(var(--accent-rgb),0.12)] hover:text-accent"
      title="Zoom in"
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
    >
      ⤢
    </span>
  );
}

function currentBlock(plan: Plan, scope: Props["scope"]): Block {
  return plan.blocks.find((b) => b.id === scope.blockId) ?? plan.blocks.find((b) => b.isCurrent) ?? plan.blocks[0];
}
function currentWeek(block: Block, scope: Props["scope"]): Week {
  return block.weeks.find((w) => w.id === scope.weekId) ?? block.weeks.find((w) => w.isCurrent) ?? block.weeks[0];
}
function currentDay(week: Week, scope: Props["scope"], selectedId: string | null): Day {
  // Prefer the explicitly scoped day, then a SELECTED day (so picking a day at
  // week zoom and zooming in shows it), then the flagged-day fallback. Without
  // the selectedId step, multiple flagged days made the fallback always resolve
  // to the first one (Monday) — so every un-drilled day-view showed Monday.
  return (
    week.days.find((d) => d.id === scope.dayId) ??
    week.days.find((d) => d.id === selectedId) ??
    week.days.find((d) => d.isFlagged) ??
    week.days[0]
  );
}

export function ArtifactCenter(props: Props) {
  const { plan, zoom } = props;
  return (
    <div style={{ padding: "30px 28px 60px" }}>
      {zoom === "plan" && <PlanView {...props} />}
      {zoom === "block" && <BlockView {...props} block={currentBlock(plan, props.scope)} />}
      {zoom === "week" && (
        <WeekView {...props} week={currentWeek(currentBlock(plan, props.scope), props.scope)} />
      )}
      {zoom === "day" && (
        <DayView
          {...props}
          day={currentDay(
            currentWeek(currentBlock(plan, props.scope), props.scope),
            props.scope,
            props.selectedId,
          )}
        />
      )}
    </div>
  );
}

function PlanView({ plan, selectedId, onSelect, onDrill }: Props) {
  return (
    <>
      <p className="mb-4 max-w-[62ch] text-[11px] leading-[1.4] text-ink2">{plan.spec.goalSummary}</p>
      <div className="flex flex-col overflow-hidden rounded-md bg-panel" style={{ boxShadow: "var(--shadow-card)" }}>
        {plan.blocks.map((b, i) => {
          const isSelected = selectedId === b.id;
          return (
          <div
            key={b.id}
            onClick={() => onSelect(b.id)}
            className={`relative grid cursor-pointer grid-cols-[150px_1fr] transition-colors ${
              i > 0 ? "border-t border-seam" : ""
            } ${isSelected ? "" : b.isCurrent ? "bg-[rgba(var(--green-rgb),0.06)] hover:bg-[rgba(var(--green-rgb),0.09)]" : "bg-panel hover:bg-panel2"}`}
            style={{
              borderTopWidth: i > 0 ? "var(--seam-w)" : undefined,
              ...(isSelected
                ? { background: "rgba(var(--accent-rgb),0.10)", boxShadow: "inset 0 0 0 1.5px rgba(var(--accent-rgb),0.45)" }
                : {}),
            }}
          >
            <div className="flex flex-col gap-[5px] border-r border-seam py-[18px] pl-4 pr-4" style={{ borderRightWidth: "var(--seam-w)" }}>
              <span className={`text-[13px] font-bold ${b.isCurrent ? "text-green-ink" : "text-ink"}`}>
                {b.name}
              </span>
              <span className="text-[9px] uppercase text-ink3" style={{ fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.1em" }}>
                {b.durationWeeks} WK · {b.weekRange}
              </span>
            </div>
            <div className="flex flex-col gap-3 py-[18px] pl-5 pr-10">
              <span className="text-[11px] leading-[1.6] text-ink2">{b.spec.intent}</span>
              <div className="flex items-center gap-2.5">
                <div className="relative h-[7px] flex-1 overflow-hidden rounded-full bg-panel3" style={{ boxShadow: "var(--shadow-inset-well)" }}>
                  <i
                    className={`absolute left-0 top-0 h-full rounded-full ${b.isCurrent ? "bg-green" : "bg-ink4"}`}
                    style={{ width: `${b.progressPct}%` }}
                  />
                </div>
                <StatusPill status={b.status} />
              </div>
            </div>
            <DrillCorner onClick={() => onDrill("block", { blockId: b.id })} />
          </div>
          );
        })}
      </div>
    </>
  );
}

function BlockView({ block, selectedId, onSelect, onDrill }: Props & { block: Block }) {
  return (
    <>
      <p className="mb-4 max-w-[60ch] text-[11px] leading-[1.4] text-ink2">{block.spec.intent}</p>
      <div className="mb-[22px] rounded-md bg-panel p-5" style={{ boxShadow: "var(--shadow-card)" }}>
        <div className="mb-2 text-[13px] font-bold text-ink">{block.name} · {block.durationWeeks} WK</div>
        <div className="flex flex-wrap gap-[9px]">
          {block.spec.constraints.map((c) => (
            <Pill key={c} severity="flag">{c}</Pill>
          ))}
        </div>
      </div>
      {/* Transparent grid — each tile floats on its own shadow-pill (mockup
          .wkstrip / .wkcell). */}
      <div className="grid grid-cols-4 gap-2.5">
        {block.weeks.map((w) => {
          const isSelected = selectedId === w.id;
          return (
          <div
            key={w.id}
            onClick={() => onSelect(w.id)}
            className={`relative flex min-h-[138px] cursor-pointer flex-col gap-3 rounded p-4 transition-colors ${
              isSelected ? "" : w.isCurrent ? "" : "bg-panel2 hover:bg-panel"
            }`}
            style={
              isSelected
                ? { background: "rgba(var(--accent-rgb),0.10)", boxShadow: "var(--shadow-pill), inset 0 0 0 1.5px rgba(var(--accent-rgb),0.45)" }
                : w.isCurrent
                ? { background: "rgba(var(--green-rgb),0.07)", boxShadow: "var(--shadow-pill), inset 0 0 0 1.5px rgba(var(--green-rgb),0.40)" }
                : { boxShadow: "var(--shadow-pill)" }
            }
          >
            <div className="flex items-center justify-between">
              <span className={`text-[9px] uppercase ${w.isCurrent ? "text-green-ink" : "text-ink3"}`} style={{ fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.12em" }}>
                {w.label}
              </span>
              <StatusPill status={w.status} />
            </div>
            <div className="text-[11px] leading-[1.55] text-ink2">{w.summary}</div>
            <DrillCorner onClick={() => onDrill("week", { weekId: w.id })} />
          </div>
          );
        })}
      </div>
    </>
  );
}

function WeekView({ week, selectedId, onSelect, onDrill }: Props & { week: Week }) {
  return (
    <>
      <p className="mb-4 max-w-[62ch] text-[11px] leading-[1.4] text-ink2">{week.summary} Select a day for its provenance.</p>
      {/* Transparent grid — each cell floats on its own shadow (mockup .weekgrid
          / .daycell). Rest days are recessed wells. */}
      <div className="grid grid-cols-7 gap-2">
        {week.days.map((d) => {
          const isRest = d.type === "rest";
          const isSelected = selectedId === d.id;
          // The flagged day reads as the highlighted/active day (green wash).
          const highlighted = d.isFlagged;
          return (
          <div
            key={d.id}
            onClick={() => {
              if (isRest) return;
              // Select (highlight + provenance drawer) AND pin scope.dayId — so a
              // subsequent DAY zoom (⤢ or the zoom control) renders THIS day, not
              // the flagged-day fallback (which strands every day-view on Monday).
              // drillTo shallow-merges scope, so passing the current "week" zoom
              // keeps the week grid in place; only scope.dayId changes.
              onSelect(d.id);
              onDrill("week", { dayId: d.id });
            }}
            className={`relative flex min-h-[184px] flex-col gap-[9px] rounded p-[13px] transition-colors ${
              isRest ? "cursor-default" : isSelected || highlighted ? "cursor-pointer" : "cursor-pointer bg-panel2 hover:bg-panel"
            }`}
            style={
              isRest
                ? { background: "var(--panel3)", boxShadow: "var(--shadow-inset-well)" }
                : isSelected
                ? { background: "rgba(var(--accent-rgb),0.10)", boxShadow: "var(--shadow-pill), inset 0 0 0 1.5px rgba(var(--accent-rgb),0.45)" }
                : highlighted
                ? { background: "rgba(var(--green-rgb),0.07)", boxShadow: "var(--shadow-pill), inset 0 0 0 1.5px rgba(var(--green-rgb),0.40)" }
                : { boxShadow: "var(--shadow-pill)" }
            }
          >
            <div className="flex items-center justify-between">
              <span className={`flex items-center text-[9px] uppercase ${highlighted ? "text-green-ink" : "text-ink3"}`} style={{ fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.12em" }}>
                {d.weekday}
                {d.isFlagged && <span className="ml-1 font-bold" style={{ color: "var(--red)" }}>·</span>}
              </span>
            </div>
            <div className={`text-[13px] font-bold leading-[1.35] ${isRest ? "text-ink2" : "text-ink"}`}>{d.primary.split("·")[1]?.trim() ?? d.type}</div>
            {d.exercises[0] && <div className="text-[11px] text-ink2">{d.exercises[0].displayName}</div>}
            {d.chip && <span className="mt-auto self-start"><Pill severity={d.chip.severity}>{d.chip.label}</Pill></span>}
            {!isRest && <DrillCorner onClick={() => onDrill("day", { dayId: d.id })} />}
          </div>
          );
        })}
      </div>
    </>
  );
}

/** A render row: a committed exercise, or a proposed-old/new diff row. */
type DiffRow =
  | { kind: "row"; ex: ExerciseInstance }
  | { kind: "proposed-old"; ex: ExerciseInstance }
  | { kind: "proposed-new"; order: number; displayName: string; reps: string; loadOrRpe: string };

/** Build the day's render rows, overlaying a pending swap/remove preview in place. */
function buildDiffRows(day: Day, preview: ProposalPreview | null): DiffRow[] {
  const rows: DiffRow[] = [];
  const isSwapHere = preview?.kind === "swap" && preview.dayId === day.id;
  // For a pending remove, the targeted instances are struck (proposed-old) in place.
  const removeIds =
    preview?.kind === "remove" && preview.dayId === day.id
      ? new Set(preview.removedInstanceIds)
      : null;
  for (const ex of day.exercises) {
    if (isSwapHere && preview.removedInstanceId === ex.id) {
      // Strike the replaced exercise, then insert the proposed replacement.
      rows.push({ kind: "proposed-old", ex });
      rows.push({
        kind: "proposed-new",
        order: preview.after.order,
        displayName: preview.after.displayName,
        reps: preview.after.reps,
        loadOrRpe: preview.after.loadOrRpe,
      });
    } else if (removeIds?.has(ex.id)) {
      rows.push({ kind: "proposed-old", ex });
    } else {
      rows.push({ kind: "row", ex });
    }
  }
  // A swap that appends (no removed instance) shows the new row at the end.
  if (isSwapHere && preview.removedInstanceId === null) {
    rows.push({
      kind: "proposed-new",
      order: preview.after.order,
      displayName: preview.after.displayName,
      reps: preview.after.reps,
      loadOrRpe: preview.after.loadOrRpe,
    });
  }
  return rows;
}

function DayView({ day, selectedId, onSelect }: Props & { day: Day }) {
  const pendingProposal = useArtifactStore((s) => s.pendingProposal);
  // A generate OR retarget proposal on this day shows a summary banner (the exact
  // new set isn't known until apply). Both carry a `summary`.
  const summaryHere =
    (pendingProposal?.kind === "generate" || pendingProposal?.kind === "retarget") &&
    pendingProposal.dayId === day.id
      ? pendingProposal
      : null;
  const rows = buildDiffRows(day, pendingProposal);

  return (
    <>
      <div className="mb-5 flex items-start justify-between">
        <div>
          <div className="text-[19px] font-bold leading-[1.25] text-ink" style={{ letterSpacing: "-0.01em" }}>{day.primary}</div>
          <div className="mt-2 text-[9px] uppercase text-ink3" style={{ fontFamily: "var(--label-font)", fontWeight: 700, letterSpacing: "0.12em" }}>
            SESSION · {day.isFlagged ? "FLAGGED" : "PLANNED"} · SELECT A ROW FOR PROVENANCE
          </div>
        </div>
        {day.isFlagged && <Pill severity="flag">SESSION · FLAGGED</Pill>}
      </div>
      {day.note && (
        // Clinical constraint callout (mockup .day-note): soft red wash, red
        // left bar, no full border, lifted on shadow-pill.
        <div className="mb-[22px] flex items-center gap-3.5 rounded bg-red-soft p-[13px] px-4" style={{ borderLeft: "3px solid var(--red)", boxShadow: "var(--shadow-pill)" }}>
          <Pill severity="flag">CONSTRAINT</Pill>
          <span className="text-[11px] leading-[1.6] text-ink2">{day.note}</span>
        </div>
      )}
      {/* A pending-proposal banner so the center panel announces the in-review
          change (mirrors the chat card), matching the original mockup. */}
      {(rows.some((r) => r.kind !== "row") || summaryHere) && (
        <div
          className="mb-2.5 flex items-center gap-2 rounded bg-green-soft px-2.5 py-1.5 text-[10px] uppercase text-green-ink"
          style={{ boxShadow: "var(--shadow-pill)", fontFamily: "var(--font-mono)", letterSpacing: "0.1em" }}
        >
          ◇ PROPOSED CHANGE · IN REVIEW
          {summaryHere && <span className="text-ink2 normal-case">{summaryHere.summary}</span>}
        </div>
      )}
      <table className="w-full table-fixed overflow-hidden rounded-md bg-panel" style={{ borderCollapse: "separate", borderSpacing: 0, boxShadow: "var(--shadow-card)" }}>
        <thead>
          <tr>
            {["#", "Exercise", "Sets×Reps", "Load · RPE", "Note"].map((h) => (
              <th key={h} className="border-b border-seam bg-panel2 px-3 py-3 text-left text-[9px] font-bold uppercase text-ink3" style={{ borderBottomWidth: "var(--seam-w)", fontFamily: "var(--label-font)", letterSpacing: "0.1em" }}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            if (r.kind === "proposed-old") {
              return (
                <tr key={r.ex.id} style={{ background: "var(--red-soft)" }}>
                  <td className="border-b border-seam2 px-3 py-[14px] align-top text-[9px] text-ink4 line-through" style={{ fontFamily: "var(--font-mono)", width: "40px" }}>
                    {String(r.ex.order).padStart(2, "0")}
                  </td>
                  <td className="border-b border-seam2 px-3 py-[14px] align-top text-[13px] font-bold text-ink4 line-through">{r.ex.displayName}</td>
                  <td className="border-b border-seam2 px-3 py-[14px] align-top text-[11px] text-ink4 line-through" style={{ fontFamily: "var(--font-mono)", width: "88px" }}>{r.ex.reps}</td>
                  <td className="border-b border-seam2 px-3 py-[14px] align-top text-[11px] text-ink4 line-through" style={{ fontFamily: "var(--font-mono)", width: "96px" }}>{r.ex.loadOrRpe}</td>
                  <td className="border-b border-seam2 px-3 py-[14px] align-top text-[9px] uppercase" style={{ fontFamily: "var(--font-mono)", color: "var(--st-flag)" }}>− removing</td>
                </tr>
              );
            }
            if (r.kind === "proposed-new") {
              return (
                <tr key={`new-${i}`} className="bg-green-soft">
                  <td className="border-b border-seam2 px-3 py-[14px] align-top text-[9px] text-green-ink" style={{ fontFamily: "var(--font-mono)", width: "40px" }}>
                    {String(r.order).padStart(2, "0")}
                  </td>
                  <td className="border-b border-seam2 px-3 py-[14px] align-top text-[13px] font-bold text-green-ink">{r.displayName}</td>
                  <td className="border-b border-seam2 px-3 py-[14px] align-top text-[11px] text-green-ink" style={{ fontFamily: "var(--font-mono)", width: "88px" }}>{r.reps}</td>
                  <td className="border-b border-seam2 px-3 py-[14px] align-top text-[11px] text-green-ink" style={{ fontFamily: "var(--font-mono)", width: "96px" }}>{r.loadOrRpe}</td>
                  <td className="border-b border-seam2 px-3 py-[14px] align-top text-[9px] uppercase text-green-ink" style={{ fontFamily: "var(--font-mono)" }}>+ proposed</td>
                </tr>
              );
            }
            const ex = r.ex;
            return (
              <tr
                key={ex.id}
                onClick={() => onSelect(ex.id)}
                className={`cursor-pointer ${selectedId === ex.id ? "bg-[rgba(var(--accent-rgb),0.10)]" : "hover:bg-panel2"}`}
              >
                <td className="border-b border-seam2 px-3 py-[14px] align-top text-[9px] text-ink3" style={{ fontFamily: "var(--font-mono)", width: "40px" }}>
                  {String(ex.order).padStart(2, "0")}
                </td>
                <td className="border-b border-seam2 px-3 py-[14px] align-top text-[13px] font-bold text-ink">{ex.displayName}</td>
                <td className="border-b border-seam2 px-3 py-[14px] align-top text-[11px] text-ink" style={{ fontFamily: "var(--font-mono)", width: "88px" }}>{ex.reps}</td>
                <td className="border-b border-seam2 px-3 py-[14px] align-top text-[11px] text-ink2" style={{ fontFamily: "var(--font-mono)", width: "96px" }}>{ex.loadOrRpe}</td>
                <td className="border-b border-seam2 px-3 py-[14px] align-top text-[11px] text-ink3">{ex.note ?? ""}</td>
              </tr>
            );
          })}
          {day.exercises.length === 0 && !summaryHere && (
            <tr><td colSpan={5} className="px-2 py-6 text-center text-[11px] text-ink3">No session generated for this day yet.</td></tr>
          )}
        </tbody>
      </table>
    </>
  );
}

// ── Small shared pills ───────────────────────────────────────────────────────

function StatusPill({ status }: { status: string }) {
  const map: Record<string, Parameters<typeof Pill>[0]["severity"]> = {
    complete: "safe", done: "safe", current: "flag", conditional: "flag",
    planned: "safe", deload: "safe",
  };
  return <Pill severity={map[status] ?? "safe"}>{status}</Pill>;
}

function Pill({
  children,
  severity,
}: {
  children: React.ReactNode;
  severity: "flag" | "decline" | "constraint" | "safe" | "elevated";
}) {
  const color = {
    flag: "var(--st-flag)", decline: "var(--st-decline)", constraint: "var(--st-constraint)",
    safe: "var(--st-safe)", elevated: "var(--st-elevated)",
  }[severity];
  // v3c: pills are soft tinted CAPSULES (a -bg wash, no border) rather than
  // outlined chips — the border tokens are transparent on the light theme.
  const bg = {
    flag: "var(--st-flag-bg)", decline: "var(--st-decline-bg)", constraint: "var(--st-constraint-bg)",
    safe: "var(--st-safe-bg)", elevated: "var(--st-elevated-bg)",
  }[severity];
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap rounded-full px-[7px] pb-[3px] pt-[4px] text-[8.5px] font-bold uppercase leading-none"
      style={{ color, background: bg, letterSpacing: "0.1em", fontFamily: "var(--font-mono)" }}
    >
      {children}
    </span>
  );
}
