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
  if (week && (view.zoom === "week" || view.zoom === "day")) {
    lines.push(`- Week in focus: ${week.label}${week.isCurrent ? " (current)" : ""}`);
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
