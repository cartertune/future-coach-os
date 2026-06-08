"use server";

/**
 * Server action for the GLOBAL catalog mode toggle (M3).
 *
 * A thin `"use server"` marshaller: validate the requested mode, persist it via
 * the settings store, and revalidate the page. The disabled set the safety layer
 * consults is recomputed live from the mode on the next action (see
 * computeModeDisabledIds), so no kernel reset is needed.
 */

import { revalidatePath } from "next/cache";
import { getSqlite } from "@/src/lib/db/client";
import { setCatalogMode, type CatalogMode } from "@/src/lib/db/catalog-settings";

export type SetCatalogModeResult =
  | { ok: true; mode: CatalogMode }
  | { ok: false; reason: string };

export async function setCatalogModeAction(
  mode: CatalogMode,
): Promise<SetCatalogModeResult> {
  if (mode !== "core" && mode !== "expanded") {
    return { ok: false, reason: `unknown catalog mode "${String(mode)}"` };
  }
  setCatalogMode(getSqlite(), mode);
  revalidatePath("/exercises");
  return { ok: true, mode };
}
