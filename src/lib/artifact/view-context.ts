/**
 * Build the "what the coach is looking at" context string (U12 debugging +
 * grounding). Sent with each chat message so the agent can resolve deictic
 * references ("this workout", "this day", "shorten it") to the on-screen artifact
 * instead of asking which one.
 */

import type { Plan } from "./model";
import type { Zoom } from "@/store/artifact-store";

export interface ViewState {
  zoom: Zoom;
  scope: { blockId: string | null; weekId: string | null; dayId: string | null };
  selectedId: string | null;
}

/** Resolve the block/week/day currently in focus, mirroring ArtifactCenter. */
export function buildViewContext(plan: Plan, view: ViewState): string {
  const block =
    plan.blocks.find((b) => b.id === view.scope.blockId) ??
    plan.blocks.find((b) => b.isCurrent) ??
    plan.blocks[0];
  const week =
    block?.weeks.find((w) => w.id === view.scope.weekId) ??
    block?.weeks.find((w) => w.isCurrent) ??
    block?.weeks[0];
  const day =
    week?.days.find((d) => d.id === view.scope.dayId) ??
    week?.days.find((d) => d.isFlagged) ??
    week?.days[0];

  const lines: string[] = [
    `- Page: Build (the plan editor)`,
    `- Zoom level: ${view.zoom.toUpperCase()}`,
    `- Plan: ${plan.title}`,
  ];

  if (view.zoom === "plan") {
    lines.push(`- Showing all ${plan.blocks.length} blocks of the plan.`);
  }
  if (block && (view.zoom === "block" || view.zoom === "week" || view.zoom === "day")) {
    lines.push(`- Block in focus: ${block.name} (${block.weekRange}) — intent: ${block.spec.intent}`);
  }

  // At BLOCK zoom the coach is looking at a block's weeks but no single day is in
  // focus. List the weeks WITH their ids so an edit can name a real week; the agent
  // can then ask the coach which day or zoom in. Without ids here the agent
  // invents targets (the `wk3-thursday` hallucination) and the apply 404s.
  if (block && view.zoom === "block") {
    lines.push(`  Weeks (${block.weeks.length}):`);
    for (const w of block.weeks) {
      lines.push(`    ${w.label}${w.isCurrent ? " (current)" : ""} — id="${w.id}"`);
    }
  }

  if (week && (view.zoom === "week" || view.zoom === "day")) {
    lines.push(`- Week in focus: ${week.label}${week.isCurrent ? " (current)" : ""}`);
  }

  // At WEEK zoom, NO single day is "in focus" — so the per-day block below (which
  // only fires at DAY zoom) never runs and the agent has no day id to target.
  // List every day of the focused week with its REAL id, so "change Thursday to an
  // upper-body day" resolves to e.g. id="block-02-accumulation-wk3-thu" instead of
  // a guessed "wk3-thursday". Training days show their exercise count; rest/empty
  // days are flagged so the agent doesn't try to edit a day with no session.
  if (week && view.zoom === "week") {
    lines.push(`  Days (${week.days.length}) — target these ids for an edit:`);
    for (const d of week.days) {
      const detail =
        d.exercises.length > 0
          ? `${d.exercises.length} exercise${d.exercises.length === 1 ? "" : "s"}, ${d.durationMin} min`
          : d.type === "rest"
            ? "rest day — no session"
            : "no session generated yet";
      lines.push(`    ${d.primary} — id="${d.id}", type=${d.type}, ${detail}`);
    }
  }
  if (day && view.zoom === "day") {
    lines.push(
      `- Day in focus: ${day.primary} — id="${day.id}", type=${day.type}, ${day.durationMin} min, flagged=${day.isFlagged}`,
    );
    if (day.exercises.length > 0) {
      lines.push(`  Exercises (${day.exercises.length}):`);
      for (const ex of day.exercises) {
        // Include the instance id so a swap can target THIS exercise (pass it as
        // propose_edit's targetExerciseInstanceId) — not just the first one.
        lines.push(
          `    ${ex.order}. ${ex.displayName} — ${ex.reps} ${ex.loadOrRpe} [${ex.phase}] id="${ex.id}"`,
        );
      }
    } else {
      lines.push(`  (no session generated for this day yet)`);
    }
  }

  // The selected cell (the drawer subject), if any.
  if (view.selectedId) {
    lines.push(`- Selected cell id: "${view.selectedId}" (the coach clicked this for its provenance)`);
  }

  return lines.join("\n");
}
