/**
 * Shared proposal-preview types — pure types, NO server dependencies.
 *
 * Lives here (not in app/(app)/build/apply-core.ts, which imports better-sqlite3
 * via plan-store) so the client store + components can import these types without
 * any risk of pulling a server-only module into the client bundle.
 */

/** One side of the diff: enough to render "04 · Name · 3×8 · @ RPE 7". */
export interface PreviewLine {
  order: number;
  displayName: string;
  reps: string;
  loadOrRpe: string;
}

/**
 * The pending-proposal preview the client overlays on the chat card AND the
 * center panel. For a swap it carries the exact removed/added lines (so the
 * center panel can strike the old row and highlight the new one in place). For a
 * generate it carries a lighter summary (the exact new set isn't known until
 * apply). `baseHash` lets the client detect a stale preview.
 */
export type ProposalPreview =
  | {
      kind: "swap";
      dayId: string;
      /** The id of the exercise instance being replaced (for in-place center diff). */
      removedInstanceId: string | null;
      before: PreviewLine | null;
      after: PreviewLine;
      baseHash: string;
    }
  | {
      kind: "generate";
      dayId: string;
      summary: string;
      baseHash: string;
    }
  | {
      kind: "retarget";
      dayId: string;
      /** The day's current label (e.g. "THU · LOWER"). */
      fromLabel: string;
      /** The day's label after retarget (e.g. "THU · UPPER"). */
      toLabel: string;
      summary: string;
      baseHash: string;
    }
  | {
      kind: "remove";
      dayId: string;
      /** The instance ids being removed (struck in the center panel). */
      removedInstanceIds: string[];
      /** The removed exercises' display lines, for the chat card. */
      removedLines: PreviewLine[];
      baseHash: string;
    };
