/**
 * SNOMED CT anatomy/injury cache (U2).
 *
 * The system grounds anatomy in SNOMED CT via the NCI EVS REST API
 * (https://api-evsrest.nci.nih.gov/api/v1, terminology `snomedct_us`, no key).
 * The API is live and reachable, BUT runtime must NEVER hit the network
 * (Risk R15) — so we cache a verified code+label+`part_of`-tree set HERE as the
 * authoritative default. At seed time `fetchSnomedTree()` can optionally refresh
 * the `part_of` edges from EVS `/children`; on any failure (offline CI, timeout)
 * it falls back to this hard-coded cache and the seed still completes.
 *
 * Every code+label below was verified against EVS on 2026-06-05:
 *   curl https://api-evsrest.nci.nih.gov/api/v1/concept/snomedct_us/<code>
 *
 * SNOMED-derived nodes/edges are tagged `sourced:'SNOMED'`. Note that the
 * `129160003 (patellofemoral joint) -part_of-> 49076000 (knee)` link is NOT a
 * SNOMED relationship — SNOMED has no such edge — so it is hand-authored in
 * `clinical-edges.ts` and tagged `sourced:'clinical-heuristic'` (honesty).
 */

export const EVS_BASE = "https://api-evsrest.nci.nih.gov/api/v1";
export const EVS_TERMINOLOGY = "snomedct_us";

/** SNOMED code constants used across the seed + ontology files. */
export const SNOMED = {
  PFPS: "430725003", // Patellofemoral stress syndrome (the injury concept)
  KNEE: "49076000", // Knee joint structure (region root)
  KNEE_LEFT: "719442003", // Structure of left knee joint
  KNEE_RIGHT: "719443008", // Structure of right knee joint
  KNEE_LIGAMENT: "68010000", // Structure of ligament of knee joint
  KNEE_ENTIRE: "182204005", // Entire knee joint
  KNEE_COMPONENT: "244548003", // Component of knee joint
  KNEE_PERIARTICULAR: "305019006", // Periarticular bone structure of knee joint
  PF_JOINT: "129160003", // Structure of patellofemoral joint
  PF_JOINT_ENTIRE: "182202009", // Entire patellofemoral joint
  PF_JOINT_LEFT: "719488009", // Structure of left patellofemoral joint
  PF_JOINT_RIGHT: "719487004", // Structure of right patellofemoral joint
  PATELLA: "64234005", // Bone structure of patella
  PATELLA_LEFT: "734208001", // Bone structure of left patella
  LUMBAR: "122496007", // Lumbar spine structure
} as const;

export interface SnomedConcept {
  code: string;
  label: string;
  /** SNOMED node type maps onto the graph: injury for PFPS, joint for anatomy. */
  type: "joint" | "injury";
}

/**
 * The verified concept set we seed as graph nodes. `label` is the exact EVS
 * preferred name.
 */
export const SNOMED_CONCEPTS: readonly SnomedConcept[] = [
  { code: SNOMED.PFPS, label: "Patellofemoral stress syndrome", type: "injury" },
  { code: SNOMED.KNEE, label: "Knee joint structure", type: "joint" },
  { code: SNOMED.KNEE_LEFT, label: "Structure of left knee joint", type: "joint" },
  { code: SNOMED.KNEE_RIGHT, label: "Structure of right knee joint", type: "joint" },
  { code: SNOMED.KNEE_LIGAMENT, label: "Structure of ligament of knee joint", type: "joint" },
  { code: SNOMED.KNEE_ENTIRE, label: "Entire knee joint", type: "joint" },
  { code: SNOMED.KNEE_COMPONENT, label: "Component of knee joint", type: "joint" },
  { code: SNOMED.KNEE_PERIARTICULAR, label: "Periarticular bone structure of knee joint", type: "joint" },
  { code: SNOMED.PF_JOINT, label: "Structure of patellofemoral joint", type: "joint" },
  { code: SNOMED.PF_JOINT_ENTIRE, label: "Entire patellofemoral joint", type: "joint" },
  { code: SNOMED.PF_JOINT_LEFT, label: "Structure of left patellofemoral joint", type: "joint" },
  { code: SNOMED.PF_JOINT_RIGHT, label: "Structure of right patellofemoral joint", type: "joint" },
  { code: SNOMED.PATELLA, label: "Bone structure of patella", type: "joint" },
  { code: SNOMED.PATELLA_LEFT, label: "Bone structure of left patella", type: "joint" },
  { code: SNOMED.LUMBAR, label: "Lumbar spine structure", type: "joint" },
];

/**
 * `part_of` edges over the SNOMED concepts: `{ child -part_of-> parent }`.
 * These mirror EVS `/children` (child → parent is the inverse of the children
 * listing). Verified against EVS `/children` on 2026-06-05. SNOMED-sourced.
 */
export interface PartOfEdge {
  child: string;
  parent: string;
}

export const SNOMED_PART_OF: readonly PartOfEdge[] = [
  // children of 49076000 (Knee joint structure)
  { child: SNOMED.KNEE_LEFT, parent: SNOMED.KNEE },
  { child: SNOMED.KNEE_RIGHT, parent: SNOMED.KNEE },
  { child: SNOMED.KNEE_LIGAMENT, parent: SNOMED.KNEE },
  { child: SNOMED.KNEE_ENTIRE, parent: SNOMED.KNEE },
  { child: SNOMED.KNEE_COMPONENT, parent: SNOMED.KNEE },
  { child: SNOMED.KNEE_PERIARTICULAR, parent: SNOMED.KNEE },
  // children of 129160003 (Structure of patellofemoral joint)
  { child: SNOMED.PF_JOINT_ENTIRE, parent: SNOMED.PF_JOINT },
  { child: SNOMED.PF_JOINT_LEFT, parent: SNOMED.PF_JOINT },
  { child: SNOMED.PF_JOINT_RIGHT, parent: SNOMED.PF_JOINT },
  // patella laterality
  { child: SNOMED.PATELLA_LEFT, parent: SNOMED.PATELLA },
];

/** The set of EVS parents we ask `/children` for when refreshing online. */
const REFRESHABLE_PARENTS = [SNOMED.KNEE, SNOMED.PF_JOINT, SNOMED.PATELLA] as const;

interface EvsChild {
  code: string;
  name: string;
}

/**
 * The resolved SNOMED tree the seed writes into the graph. Always returns a
 * complete set; `source` records whether the `part_of` edges were refreshed
 * live or served from the verified offline cache.
 */
export interface SnomedTree {
  concepts: readonly SnomedConcept[];
  partOf: PartOfEdge[];
  source: "evs-live" | "offline-cache";
}

/**
 * Resolve the SNOMED tree for seeding.
 *
 * - `offline=true` (or any fetch failure): return the hard-coded verified cache.
 *   This is the path tests take — they NEVER touch the network.
 * - otherwise: refresh the `part_of` edges from EVS `/children`, merging onto the
 *   cached concept set. Any error degrades gracefully to the cache.
 */
export async function fetchSnomedTree(
  options: { offline?: boolean; timeoutMs?: number } = {},
): Promise<SnomedTree> {
  const { offline = false, timeoutMs = 8000 } = options;

  if (offline) {
    return { concepts: SNOMED_CONCEPTS, partOf: [...SNOMED_PART_OF], source: "offline-cache" };
  }

  try {
    const known = new Set(SNOMED_CONCEPTS.map((c) => c.code));
    const edges: PartOfEdge[] = [];
    const seen = new Set<string>();
    const push = (e: PartOfEdge): void => {
      const key = `${e.child}->${e.parent}`;
      if (!seen.has(key)) {
        seen.add(key);
        edges.push(e);
      }
    };
    for (const parent of REFRESHABLE_PARENTS) {
      const children = await fetchChildren(parent, timeoutMs);
      for (const child of children) {
        // Only keep edges between concepts we cache as nodes, so the live and
        // offline trees stay structurally identical (and tests are stable).
        if (known.has(child.code)) {
          push({ child: child.code, parent });
        }
      }
    }
    // Ensure patella laterality is present even if EVS omits it (deduped against
    // the fetched children above, so live and offline trees match exactly).
    push({ child: SNOMED.PATELLA_LEFT, parent: SNOMED.PATELLA });
    return { concepts: SNOMED_CONCEPTS, partOf: edges, source: "evs-live" };
  } catch {
    return { concepts: SNOMED_CONCEPTS, partOf: [...SNOMED_PART_OF], source: "offline-cache" };
  }
}

async function fetchChildren(code: string, timeoutMs: number): Promise<EvsChild[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `${EVS_BASE}/concept/${EVS_TERMINOLOGY}/${code}/children`,
      { signal: controller.signal },
    );
    if (!res.ok) throw new Error(`EVS ${res.status}`);
    return (await res.json()) as EvsChild[];
  } finally {
    clearTimeout(timer);
  }
}
