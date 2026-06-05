/**
 * Provenance projection (U6, resolves C6).
 *
 * The canonical provenance is PROV-O-aligned; the mockup renders it as delimited
 * `data-chain` strings ("BIASED-BY|R-PFP FLAG·DERIVED-FROM|GOAL · POST-CHAIN").
 * This module is the bridge: a `ProvenanceChain` (the structured form attached to
 * artifact nodes) projects to those strings for the drawer + evidence chips.
 *
 * Each chain link carries the graph `nodeId` (`data-target`) so a rendered term
 * can drive the knowledge-graph highlight (shared with U11's evidence chips).
 */

/** PROV-O predicates we project, in the order they read in the UI. */
export type ProvPredicate =
  | "wasGeneratedBy"
  | "wasInfluencedBy"
  | "wasConstrainedBy"
  | "wasShapedBy"
  | "satisfies"
  | "conflictsWith"
  | "used";

/** Predicate → the uppercase label shown in the drawer. */
export const PREDICATE_LABELS: Record<ProvPredicate, string> = {
  wasGeneratedBy: "DERIVED-FROM",
  wasInfluencedBy: "BIASED-BY",
  wasConstrainedBy: "GATED-BY",
  wasShapedBy: "SHAPED-BY",
  satisfies: "SATISFIES",
  conflictsWith: "CONFLICT",
  used: "CITES",
};

/** One provenance link: a predicate pointing at a graph node. */
export interface ProvLink {
  predicate: ProvPredicate;
  /** The node's canonical label (e.g. "R-PFP FLAG"), shown to the coach. */
  label: string;
  /** The graph node id — the `data-target` for KG highlight. */
  nodeId: string | null;
}

/** A structured provenance chain attached to an artifact node. */
export interface ProvenanceChain {
  /** The primary prose line ("derived from …"). */
  primary: string;
  links: ProvLink[];
  /** Optional scope label for the drawer header. */
  scope?: string;
}

/** A projected pair, with its data-target preserved for the UI. */
export interface ProjectedPair {
  text: string; // e.g. "BIASED-BY|R-PFP FLAG"
  nodeId: string | null;
}

const MIDDOT = "·";
const MAX_LINE = 60;

/** Project a single chain to the delimited string form (one line). */
export function projectProv(chain: ProvenanceChain): string {
  return chain.links.map(projectPair).join(MIDDOT);
}

/** Project one link to its "PREDICATE|label" pair string. */
export function projectPair(link: ProvLink): string {
  return `${PREDICATE_LABELS[link.predicate]}|${link.label}`;
}

/** Project to pairs that retain their node id (for clickable `data-target` terms). */
export function projectPairs(chain: ProvenanceChain): ProjectedPair[] {
  return chain.links.map((l) => ({ text: projectPair(l), nodeId: l.nodeId }));
}

/**
 * Lay out a projected chain across N columns, splitting ONLY on middot
 * boundaries (never mid-pair). A line that exceeds ~60 chars wraps to the next
 * column. Used by the drawer (3 columns). Returns the columns as arrays of pairs.
 */
export function layoutChain(
  chain: ProvenanceChain,
  columns = 1,
): ProjectedPair[][] {
  const pairs = projectPairs(chain);
  if (columns <= 1) {
    // Single column, but still break into lines on the MAX_LINE budget.
    return [pairs];
  }
  // Greedy pack pairs into columns by character budget.
  const cols: ProjectedPair[][] = Array.from({ length: columns }, () => []);
  let col = 0;
  let lineLen = 0;
  for (const pair of pairs) {
    const add = pair.text.length + 1; // + middot
    if (lineLen + add > MAX_LINE && cols[col].length > 0 && col < columns - 1) {
      col++;
      lineLen = 0;
    }
    cols[col].push(pair);
    lineLen += add;
  }
  return cols;
}
