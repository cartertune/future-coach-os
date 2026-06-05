/**
 * Hand-authored clinical edges (U2) — the edges SNOMED does NOT give us.
 *
 * The central honesty constraint of this project (Risk R6): SNOMED CT models
 * anatomy and is-a / part-of relationships, but it does NOT encode "this
 * injury contraindicates this movement." PFPS (`430725003`) has no
 * contraindication relationships in EVS. So the clinically meaningful edges —
 * which movements aggravate a patellofemoral knee, which structure an injury
 * affects — are authored by hand here and tagged `sourced:'clinical-heuristic'`
 * so the provenance layer never presents them as if they came from SNOMED.
 *
 * Edge `props.sourced` values across the ontology:
 *   'SNOMED'             — the verified part_of tree (snomed-codes.ts)
 *   'SKOS'               — catalog-string ↔ concept bridges (skos-maps.ts)
 *   'clinical-heuristic' — these hand-authored affects/part_of/contraindicated_for
 */

import { SNOMED } from "./snomed-codes";

/** Provenance tag carried by every edge authored in this file. */
export const CLINICAL_SOURCED = "clinical-heuristic" as const;

export interface ClinicalEdge {
  src: string;
  dst: string;
  type: "affects" | "part_of" | "contraindicated_for";
  props: { sourced: typeof CLINICAL_SOURCED; note?: string };
}

/**
 * The movement-pattern node ids that PFPS contraindicates. `contraindicated_for`
 * edges point from the injury concept at the patellofemoral joint into these
 * movement-pattern nodes (movement-pattern node ids are `pattern:<name>`, see
 * seed.ts). Deep knee flexion under load + plyometrics aggravate PFPS — exactly
 * the guidance in Jordan's injury note ("avoid deep knee flexion under load and
 * plyometrics").
 */
export const PFPS_CONTRAINDICATED_PATTERNS: readonly string[] = [
  "lower push - squat",
  "lower push - split squat",
  "lower push - lunge",
  "lower push - step-up",
  "cardio - plyometric",
];

/**
 * Build the clinical edge set. `patternNodeId` resolves a movement-pattern name
 * to its graph node id (provided by the seed so the id scheme stays in one
 * place).
 */
export function clinicalEdges(
  patternNodeId: (pattern: string) => string,
): ClinicalEdge[] {
  const edges: ClinicalEdge[] = [];

  // Anatomy chain SNOMED won't author: PFPS -affects-> patellofemoral joint,
  // patellofemoral joint -part_of-> knee, knee -part_of-> left knee. The last
  // two are clinical-heuristic because SNOMED's hierarchy does not place the
  // patellofemoral joint under the knee joint structure via part_of, and the
  // "knee -> left knee" direction is our injury-localization convention.
  edges.push({
    src: SNOMED.PFPS,
    dst: SNOMED.PF_JOINT,
    type: "affects",
    props: { sourced: CLINICAL_SOURCED, note: "PFPS affects the patellofemoral joint" },
  });
  edges.push({
    src: SNOMED.PF_JOINT,
    dst: SNOMED.KNEE,
    type: "part_of",
    props: { sourced: CLINICAL_SOURCED, note: "patellofemoral joint is part of the knee (not a SNOMED part_of)" },
  });
  edges.push({
    src: SNOMED.KNEE,
    dst: SNOMED.KNEE_LEFT,
    type: "part_of",
    props: { sourced: CLINICAL_SOURCED, note: "localize the generic knee to Jordan's left knee" },
  });

  // PFPS -contraindicated_for-> each aggravating movement pattern.
  for (const pattern of PFPS_CONTRAINDICATED_PATTERNS) {
    edges.push({
      src: SNOMED.PFPS,
      dst: patternNodeId(pattern),
      type: "contraindicated_for",
      props: { sourced: CLINICAL_SOURCED, note: `PFPS contraindicates "${pattern}"` },
    });
  }

  return edges;
}
