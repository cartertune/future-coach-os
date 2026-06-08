/**
 * PROV-O-aligned provenance for the safety layer (U5).
 *
 * The discipline that matters most here (Risk R7): every record's `path` is the
 * literal `EdgeStep[]` the traversal walked, captured AS the walk happens —
 * never reconstructed after the fact. A reconstructed "why" drifts into
 * plausible fabrication; an emitted-as-a-byproduct path is the actual evidence.
 *
 * Field → PROV-O mapping (documented for the README; no RDF triplestore needed):
 *   - an exercise decision is a `prov:Entity` derived from the catalog
 *   - the filter run is a `prov:Activity` (`wasGeneratedBy`)
 *   - each included exercise `prov:wasDerivedFrom` the graph path that justified it
 *   - each excluded exercise records the rule + the path that disqualified it
 */

import type { EdgeStep } from "../graph/types";

/** Why an exercise was KEPT — the path(s) that justify it + human reasons. */
export interface IncludedRecord {
  exerciseId: string;
  reasons: string[];
  /** The edge path that justified inclusion (may be empty for a trivially-safe pick). */
  path: EdgeStep[];
}

/** The disqualifying rule classes (one per excluded exercise). */
export type ExclusionRule =
  | "injury"
  | "equipment"
  | "explicit_exclusion"
  | "preference"
  | "synthetic"
  | "disabled";

/** Why an exercise was DROPPED — the rule + the path that disqualified it. */
export interface ExcludedRecord {
  exerciseId: string;
  rule: ExclusionRule;
  reason: string;
  /** The edge path the traversal walked to reach the disqualifying condition. */
  path: EdgeStep[];
}

/** A traversal-derived equipment substitution (NOT an embedding similarity). */
export interface Substitution {
  originalId: string;
  substituteId: string;
  reason: string;
  /** The shared-pattern + equipment edges that justify the swap. */
  path: EdgeStep[];
}

/** The full safety decision, emitted as a byproduct of the filter walk. */
export interface SafetyTrace {
  included: IncludedRecord[];
  excluded: ExcludedRecord[];
  substitutions: Substitution[];
}

/** Render an EdgeStep[] as a human-readable arrow chain (for UI / README). */
export function formatPath(path: EdgeStep[]): string {
  if (path.length === 0) return "(direct)";
  const parts: string[] = [path[0].from];
  for (const step of path) parts.push(`-${step.edge}->`, step.to);
  return parts.join(" ");
}

/** Does a path touch any node in `targets` (in either endpoint)? */
export function pathTouches(path: EdgeStep[], targets: ReadonlySet<string>): boolean {
  return path.some((s) => targets.has(s.from) || targets.has(s.to));
}
