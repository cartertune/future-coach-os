/**
 * Synthetic catalog entries (U2, resolves C7).
 *
 * `workout_history` and the periodized artifact reference exercises by free-text
 * name (e.g. "Goblet Squat (box-supported)", "KB Romanian Deadlift") that are
 * NOT in the 50-exercise catalog. We still want them to render in history with a
 * sensible taxonomy, so we synthesize a catalog entry for each: find the closest
 * fuzzy catalog match (fuse.js), copy its taxonomy as a starting point, and tag
 * the new node `synthetic:true`.
 *
 * CRITICAL: synthetic nodes are flagged so U5's safety filter excludes them from
 * the generated-candidate pool. They exist to render history/labels — they are
 * never a generator pick. Any consumer building a candidate set must filter on
 * `props.synthetic !== true`.
 */

import Fuse from "fuse.js";

/** The catalog fields we copy onto a synthesized entry. */
export interface CatalogTaxonomy {
  muscle_groups: string[];
  joints_loaded: string[];
  movement_patterns: string[];
  equipment_required: string[];
}

export interface CatalogEntry extends CatalogTaxonomy {
  id: string;
  name: string;
}

export interface SyntheticExercise extends CatalogTaxonomy {
  id: string;
  name: string;
  /** The catalog entry whose taxonomy was copied. */
  basedOnId: string;
  basedOnName: string;
  /** Fuse score of the match (0 = perfect, 1 = none). */
  matchScore: number;
  synthetic: true;
}

/**
 * Produce a stable id for a synthetic exercise from its name, so re-seeding is
 * idempotent (same free-text name → same node id).
 */
export function syntheticId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `synthetic-ex-${slug}`;
}

/**
 * Build a synthesizer over the real catalog. Returns a function that, given a
 * free-text exercise name, finds the closest catalog match and copies its
 * taxonomy onto a new `synthetic:true` entry.
 *
 * (In U2 this stands in for "run the resolver, on ABSTAIN fuzzy-match" — the
 * resolver itself lands in U4; here we go straight to the fuzzy step over names,
 * which is the operative part for seeding history labels.)
 */
export function makeSynthesizer(catalog: CatalogEntry[]): (name: string) => SyntheticExercise {
  const fuse = new Fuse(catalog, {
    keys: ["name"],
    includeScore: true,
    threshold: 1.0, // never reject — we always want *a* nearest match to copy from
    ignoreLocation: true,
  });

  return (name: string): SyntheticExercise => {
    const [best] = fuse.search(name, { limit: 1 });
    if (!best) {
      // Empty catalog — degrade to an untaxonomized synthetic so we still render.
      return {
        id: syntheticId(name),
        name,
        muscle_groups: [],
        joints_loaded: [],
        movement_patterns: [],
        equipment_required: [],
        basedOnId: "",
        basedOnName: "",
        matchScore: 1,
        synthetic: true,
      };
    }
    const src = best.item;
    return {
      id: syntheticId(name),
      name,
      // Copy the matched entry's taxonomy as the starting point.
      muscle_groups: [...src.muscle_groups],
      joints_loaded: [...src.joints_loaded],
      movement_patterns: [...src.movement_patterns],
      equipment_required: [...src.equipment_required],
      basedOnId: src.id,
      basedOnName: src.name,
      matchScore: best.score ?? 1,
      synthetic: true,
    };
  };
}

/**
 * Collect the free-text exercise names from member workout history that have no
 * exact catalog match (case-insensitive on name). These are the names we
 * synthesize entries for.
 */
export function unmatchedHistoryNames(
  historyExerciseNames: string[],
  catalog: CatalogEntry[],
): string[] {
  const known = new Set(catalog.map((c) => c.name.toLowerCase()));
  const out = new Set<string>();
  for (const name of historyExerciseNames) {
    if (!known.has(name.toLowerCase())) out.add(name);
  }
  return [...out];
}
