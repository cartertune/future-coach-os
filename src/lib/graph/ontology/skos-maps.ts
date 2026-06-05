/**
 * SKOS mappings (U2): catalog/anatomy strings ↔ SNOMED concepts.
 *
 * The catalog speaks in plain anatomy words ("knee", "lower back"); the safety
 * layer reasons over SNOMED concept codes. SKOS mapping predicates record the
 * *strength* of each correspondence so the resolver/safety layers know how much
 * to trust a hop:
 *   - exactMatch   : the catalog term denotes exactly this concept
 *   - closeMatch   : near-equivalent, interchangeable in practice
 *   - broadMatch   : the catalog term is broader than (a parent of) the concept,
 *                    OR maps onto a broader concept than the term implies
 *   - relatedMatch : associated but not hierarchical
 *
 * These edges are SKOS-sourced bridges (tagged `sourced:'SKOS'` when written as
 * graph edges), distinct from the SNOMED `part_of` tree and the hand-authored
 * clinical edges.
 */

import { SNOMED } from "./snomed-codes";

export type SkosPredicate =
  | "exactMatch"
  | "closeMatch"
  | "broadMatch"
  | "relatedMatch";

export interface SkosMap {
  /** The catalog/anatomy free-text term (lowercased). */
  term: string;
  /** The SNOMED concept code it maps to. */
  snomedCode: string;
  predicate: SkosPredicate;
}

/**
 * Catalog `joints_loaded` / anatomy strings → SNOMED concepts. The `knee` →
 * `49076000` (exactMatch) and `lower back` → `122496007` (broadMatch — "lower
 * back" is colloquially broader than the lumbar spine structure) mappings are
 * the canonical examples from the plan.
 */
export const SKOS_MAPS: readonly SkosMap[] = [
  { term: "knee", snomedCode: SNOMED.KNEE, predicate: "exactMatch" },
  { term: "left knee", snomedCode: SNOMED.KNEE_LEFT, predicate: "exactMatch" },
  { term: "right knee", snomedCode: SNOMED.KNEE_RIGHT, predicate: "exactMatch" },
  // "lower back" (a catalog muscle_group) is broader than the lumbar structure.
  { term: "lower back", snomedCode: SNOMED.LUMBAR, predicate: "broadMatch" },
  { term: "lumbar spine", snomedCode: SNOMED.LUMBAR, predicate: "exactMatch" },
  // Patellofemoral pain terms relate to the PFPS injury concept.
  { term: "patellofemoral pain", snomedCode: SNOMED.PFPS, predicate: "closeMatch" },
  { term: "patellofemoral pain syndrome", snomedCode: SNOMED.PFPS, predicate: "exactMatch" },
  { term: "pfps", snomedCode: SNOMED.PFPS, predicate: "closeMatch" },
  { term: "patella", snomedCode: SNOMED.PATELLA, predicate: "exactMatch" },
  { term: "kneecap", snomedCode: SNOMED.PATELLA, predicate: "closeMatch" },
  // The patellofemoral joint is a sub-structure related to a generic knee term.
  { term: "patellofemoral joint", snomedCode: SNOMED.PF_JOINT, predicate: "exactMatch" },
  { term: "knee ligament", snomedCode: SNOMED.KNEE_LIGAMENT, predicate: "relatedMatch" },
];

/** Look up the SNOMED code a catalog term maps to (case-insensitive). */
export function skosLookup(term: string): SkosMap | undefined {
  const t = term.trim().toLowerCase();
  return SKOS_MAPS.find((m) => m.term === t);
}
