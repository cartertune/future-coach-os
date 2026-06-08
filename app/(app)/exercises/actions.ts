"use server";

/**
 * Server action for the catalog on/off toggles (U6).
 *
 * A thin `"use server"` marshaller in the `build/actions.ts` spirit: it resolves
 * the kernel graph + sqlite handle, validates the target is a REAL, non-synthetic
 * exercise node (a synthetic/history id or an unknown id can never be a generator
 * candidate, so toggling it is meaningless), then persists the flip via the
 * settings store. The disabled set is read live by the safety layer (U4), so no
 * kernel reset is needed — the toggle takes effect on the next action.
 */

import { revalidatePath } from "next/cache";
import { getSqlite } from "@/src/lib/db/client";
import { getGraphKernel } from "@/src/lib/graph/kernel";
import { setExerciseEnabled } from "@/src/lib/db/exercise-settings";

export interface ToggleExerciseInput {
  exerciseId: string;
  enabled: boolean;
}

export type ToggleExerciseResult =
  | { ok: true; exerciseId: string; enabled: boolean }
  | { ok: false; reason: string };

export async function toggleExercise(
  input: ToggleExerciseInput,
): Promise<ToggleExerciseResult> {
  const { exerciseId, enabled } = input;

  if (typeof exerciseId !== "string" || exerciseId.length === 0) {
    return { ok: false, reason: "exerciseId is required" };
  }
  if (typeof enabled !== "boolean") {
    return { ok: false, reason: "enabled must be a boolean" };
  }

  const sqlite = getSqlite();
  const { graph } = getGraphKernel(sqlite);
  const node = graph.node(exerciseId);

  // Only real catalog exercises are togglable. Reject unknown ids and
  // synthetic/history nodes — neither is ever a candidate, so a toggle on them
  // would be a no-op that silently misleads the coach.
  if (!node || node.type !== "exercise") {
    return { ok: false, reason: `"${exerciseId}" is not a catalog exercise` };
  }
  if (node.props?.synthetic === true) {
    return {
      ok: false,
      reason: `"${node.label}" is a workout-history entry, not a togglable catalog exercise`,
    };
  }

  setExerciseEnabled(sqlite, exerciseId, enabled);
  // The page is force-dynamic, but revalidate so a soft navigation also reflects
  // the new state immediately.
  revalidatePath("/exercises");
  return { ok: true, exerciseId, enabled };
}
