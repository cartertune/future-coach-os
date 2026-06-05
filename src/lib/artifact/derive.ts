/**
 * Spec → derived re-derivation (U6).
 *
 * A cascade edits a node's `spec`, then re-derives the descendant derived layers
 * from that spec. This module defines the re-derivation seam; the actual session
 * content comes from an injected GENERATOR (U7 provides the real one under the
 * safety gate). Keeping the generator injected means U6 has no dependency on
 * U7's implementation and the derivation is unit-testable with a stub.
 *
 * The generator is ONLY ever called through the safety gate (U5/U7), so a
 * re-derived day can never contain a contraindicated exercise — the cascade
 * cannot widen the safety envelope (the per-child gate in U8 re-verifies).
 */

import type { Block, Day, Week } from "./model";

/**
 * Produces the concrete exercises for a day from its spec + the week/block
 * context. Implemented by U7 (the generator), stubbed in tests. Returns the
 * derived Day (its `exercises` and display fields filled in) — never the spec.
 */
export type DayGenerator = (input: {
  day: Day;
  week: Week;
  block: Block;
}) => Day;

/**
 * Re-derive every day in a week from the (possibly edited) specs, leaving spec
 * layers untouched. Returns a NEW week (no mutation).
 */
export function deriveWeek(
  week: Week,
  block: Block,
  generate: DayGenerator,
): Week {
  return {
    ...week,
    days: week.days.map((day) => generate({ day, week, block })),
  };
}

/**
 * Re-derive every week (and its days) in a block from the block spec. Returns a
 * NEW block. This is the cascade entry point for a block-intent edit.
 */
export function deriveBlock(block: Block, generate: DayGenerator): Block {
  return {
    ...block,
    weeks: block.weeks.map((week) => deriveWeek(week, block, generate)),
  };
}
