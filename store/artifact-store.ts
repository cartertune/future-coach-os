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
import { contentHash } from "@/src/lib/artifact/cascade";
import type { ProposalPreview } from "@/src/lib/artifact/proposal-types";

export type Zoom = "plan" | "block" | "week" | "day";

export interface ArtifactState {
  plan: Plan | null;
  /**
   * Content hash of the currently-held plan. Sent as `baseHash` when applying an
   * edit so the Server Action can reject a stale apply (the plan changed since
   * the client read it). Kept in sync on every setPlan/reconcile so it always
   * matches `plan`. `contentHash` is a pure FNV-1a function (no server deps), so
   * computing it client-side is safe.
   */
  planHash: string | null;
  zoom: Zoom;
  /** Selected cell id (drives the detail drawer). */
  selectedId: string | null;
  /** The block/week/day currently drilled into (the scope of the center view). */
  scope: { blockId: string | null; weekId: string | null; dayId: string | null };
  /**
   * The pending proposal preview (the explicit before→after). When set, the
   * center panel overlays the diff on the targeted day (struck old row +
   * highlighted new row) WITHOUT mutating the persisted plan. Cleared on
   * apply/reject. The preview is computed server-side so it matches apply.
   */
  pendingProposal: ProposalPreview | null;

  setPlan: (plan: Plan) => void;
  /**
   * Replace the plan from an authoritative server response (U12 / A-U4). After a
   * Server Action applies an edit and persists it, the client reconciles from the
   * returned plan so the store never drifts from the database (Risk R18/R4). This
   * is distinct from `setPlan` (the initial RSC seed) only by intent — both swap
   * the plan — but naming the reconcile path keeps the data-flow legible.
   */
  reconcile: (plan: Plan) => void;
  /** Set the pending-proposal preview overlay (null clears it). */
  setPendingProposal: (preview: ProposalPreview | null) => void;
  setZoom: (zoom: Zoom) => void;
  select: (id: string | null) => void;
  drillTo: (zoom: Zoom, scope: Partial<ArtifactState["scope"]>) => void;
}

export const useArtifactStore = create<ArtifactState>((set) => ({
  plan: null,
  planHash: null,
  zoom: "day",
  selectedId: null,
  scope: { blockId: null, weekId: null, dayId: null },
  pendingProposal: null,

  setPlan: (plan) => set({ plan, planHash: contentHash(plan) }),
  // Reconciling from the server clears any pending preview — the real plan now
  // reflects the change (or the rejection), so the overlay is no longer needed.
  reconcile: (plan) => set({ plan, planHash: contentHash(plan), pendingProposal: null }),
  setPendingProposal: (pendingProposal) => set({ pendingProposal }),
  setZoom: (zoom) => set({ zoom }),
  select: (id) => set({ selectedId: id }),
  drillTo: (zoom, scope) =>
    set((s) => ({ zoom, scope: { ...s.scope, ...scope } })),
}));
