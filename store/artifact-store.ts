/**
 * Artifact store (U10) — Zustand.
 *
 * Holds the periodized artifact + the UI's zoom/selection + pending agent
 * proposals. The store is seeded from the server-loaded plan (the RSC read) and
 * is never a second source of truth: mutations route through Server Actions
 * (U12) which re-fetch and reconcile (Risk R18). Here in U10 we hold the plan +
 * zoom + selection; U12 adds proposal/apply wiring.
 */

import { create } from "zustand";
import type { Plan } from "@/src/lib/artifact/model";

export type Zoom = "plan" | "block" | "week" | "day";

export interface ArtifactState {
  plan: Plan | null;
  zoom: Zoom;
  /** Selected cell id (drives the detail drawer). */
  selectedId: string | null;
  /** The block/week/day currently drilled into (the scope of the center view). */
  scope: { blockId: string | null; weekId: string | null; dayId: string | null };

  setPlan: (plan: Plan) => void;
  setZoom: (zoom: Zoom) => void;
  select: (id: string | null) => void;
  drillTo: (zoom: Zoom, scope: Partial<ArtifactState["scope"]>) => void;
}

export const useArtifactStore = create<ArtifactState>((set) => ({
  plan: null,
  zoom: "day",
  selectedId: null,
  scope: { blockId: null, weekId: null, dayId: null },

  setPlan: (plan) => set({ plan }),
  setZoom: (zoom) => set({ zoom }),
  select: (id) => set({ selectedId: id }),
  drillTo: (zoom, scope) =>
    set((s) => ({ zoom, scope: { ...s.scope, ...scope } })),
}));
