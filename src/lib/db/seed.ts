/**
 * U2 — the seed loader.
 *
 * Deterministic, idempotent, offline-by-default. Ingests both source files into
 * the canonical 2-table node/edge graph, grounds anatomy in SNOMED, hand-authors
 * the clinical edges SNOMED can't give, synthesizes catalog entries for the
 * free-text history names, and precomputes concept-label embeddings — producing
 * the single source of truth the whole app reads.
 *
 * Provenance discipline: every node/edge carries a `sourced` tag in `props`:
 *   'catalog'        — from exercises.json
 *   'member-context' — from member-context.json (Jordan)
 *   'SNOMED'         — verified EVS part_of tree
 *   'SKOS'           — catalog-string ↔ concept bridges
 *   'clinical-heuristic' — hand-authored affects/contraindicated_for/part_of
 *
 * Entry points:
 *   npm run db:seed              → seed (force)
 *   tsx seed.ts --if-missing     → seed only if not already seeded (predev)
 *   tsx seed.ts --offline        → never touch the network (cache SNOMED, hash embeds)
 *   seedInto(db, { ... })        → seed an arbitrary (e.g. :memory:) db (tests)
 *
 * All network access lives here, never at request time (Risk R15). Tests pass
 * `offline: true` so they never hit the network.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type Database from "better-sqlite3";
import { getDb, getSqlite, schema } from "./client";
import { clinicalEdges } from "../graph/ontology/clinical-edges";
import { SNOMED, fetchSnomedTree } from "../graph/ontology/snomed-codes";
import { SKOS_MAPS } from "../graph/ontology/skos-maps";
import {
  getOfflineEmbedder,
  getEmbedder,
  vectorToBlob,
  type Embedder,
} from "../graph/embeddings";
import {
  makeSynthesizer,
  unmatchedHistoryNames,
  type CatalogEntry,
} from "../artifact/synthetic-catalog";

type Db = ReturnType<typeof getDb>;

export const SEED_VERSION = "u2-1";
const SEED_META_KEY = "seeded";
/**
 * The member Build, the Coach agent, and the safety graph operate on. Jordan is
 * the sole graph-resident member; the roster sample clients (U1) are members-table
 * rows only. The active-member reads MUST select this id explicitly — an unordered
 * `SELECT … LIMIT 1` against the now-multi-row members table could return a client
 * whose id sorts first (e.g. Dana), silently switching the active member while the
 * safety graph stayed on Jordan (KTD-6).
 */
export const ACTIVE_MEMBER_ID = "mbr_01HX9JORDAN";
const MEMBER_ID = ACTIVE_MEMBER_ID;

// ---------------------------------------------------------------------------
// Node id scheme (one place so every module agrees)
// ---------------------------------------------------------------------------

export const ids = {
  muscle: (name: string) => `muscle:${name}`,
  joint: (name: string) => `joint:${name}`,
  pattern: (name: string) => `pattern:${name}`,
  equipment: (name: string) => `equipment:${name}`,
  goal: (id: string) => `goal:${id}`,
  preference: (key: string) => `preference:${key}`,
} as const;

export const JORDAN_INJURY_NODE = "injury-knee-left-pfp";
export const SIGNAL_ADHERENCE = "signal-adherence-decline";
export const SIGNAL_SLEEP = "signal-sleep-low";
export const SIGNAL_CHURN = "signal-churn-elevated";
export const COACH_BRIEF_NODE = "coach_brief";

// ---------------------------------------------------------------------------
// Source data types (only the fields we read)
// ---------------------------------------------------------------------------

interface ExerciseRow {
  id: string;
  name: string;
  muscle_groups: string[];
  joints_loaded: string[];
  movement_patterns: string[];
  equipment_required: string[];
  is_bilateral: boolean;
  side: string | null;
  priority_tier: number;
  is_reps: boolean;
  is_duration: boolean;
  supports_weight: boolean;
  estimated_rep_duration: number;
  bilateral_pair_id: string | null;
  /** "core" = the original 50-exercise catalog; "expanded" = everything added
   * later. The global catalog toggle (core mode) restricts the agent's candidate
   * pool to the core tier. */
  tier: "core" | "expanded";
}

interface MemberContext {
  profile: { id: string; name: string };
  goals: { id: string; text: string; priority: number; target_date: string | null }[];
  preferences: {
    preferred_session_minutes: number;
    training_days_per_week: number;
    preferred_days: string[];
    dislikes: string[];
    notes: string;
  };
  equipment_available: string[];
  injuries: {
    id: string;
    region: string;
    joint: string;
    status: string;
    severity: string;
    since: string;
    notes: string;
  }[];
  workout_history: { date: string; exercises: string[] }[];
  adherence: { weekly_completion_pct: { week_of: string; pct: number }[]; trend: string };
  biomarkers: { sleep_hours_last_7_days: number[] };
  coach_brief: { churn_risk: { level: string; reasons: string[] } };
}

// ---------------------------------------------------------------------------
// In-memory accumulators (deduped before a single batched insert)
// ---------------------------------------------------------------------------

interface NodeIn {
  id: string;
  type: string;
  label: string;
  props: Record<string, unknown>;
}
interface EdgeIn {
  src: string;
  dst: string;
  type: string;
  props: Record<string, unknown>;
}
interface EmbeddingIn {
  nodeId: string;
  label: string;
}

class GraphBuilder {
  private nodeMap = new Map<string, NodeIn>();
  readonly edges: EdgeIn[] = [];
  private embedSet = new Map<string, EmbeddingIn>();

  /** Add a node; first writer wins (so id schemes can't clobber each other). */
  node(n: NodeIn): void {
    if (!this.nodeMap.has(n.id)) this.nodeMap.set(n.id, n);
  }
  edge(e: EdgeIn): void {
    this.edges.push(e);
  }
  /** Register a node's label for embedding (deduped by node id). */
  toEmbed(nodeId: string, label: string): void {
    if (!this.embedSet.has(nodeId)) this.embedSet.set(nodeId, { nodeId, label });
  }
  get nodes(): NodeIn[] {
    return [...this.nodeMap.values()];
  }
  get embeddings(): EmbeddingIn[] {
    return [...this.embedSet.values()];
  }
}

// ---------------------------------------------------------------------------
// Source loading
// ---------------------------------------------------------------------------

function dataPath(file: string): string {
  return fileURLToPath(
    new URL(`../../../docs/source-assessment/data/${file}`, import.meta.url),
  );
}

function loadExercises(): ExerciseRow[] {
  return JSON.parse(readFileSync(dataPath("exercises.json"), "utf8")) as ExerciseRow[];
}
function loadMember(): MemberContext {
  return JSON.parse(readFileSync(dataPath("member-context.json"), "utf8")) as MemberContext;
}

/**
 * Additional sample CLIENTS for the coach's roster (U1). These are written as
 * `members` rows ONLY — they are NOT built into the knowledge graph (no
 * `buildMember`), so they never pollute the safety/constraint resolution, which
 * stays Jordan-only (KTD-1). Their JSON feeds the per-client member side-panel
 * via `buildMemberView`.
 */
const CLIENT_FILES = ["clients/marcus.json", "clients/dana.json"];
function loadClients(): MemberContext[] {
  return CLIENT_FILES.map(
    (f) => JSON.parse(readFileSync(dataPath(f), "utf8")) as MemberContext,
  );
}

// ---------------------------------------------------------------------------
// KG1 — catalog graph
// ---------------------------------------------------------------------------

function buildCatalog(g: GraphBuilder, exercises: ExerciseRow[]): void {
  for (const ex of exercises) {
    // Exercise node — preserve EVERY field in props.
    g.node({
      id: ex.id,
      type: "exercise",
      label: ex.name,
      props: {
        sourced: "catalog",
        tier: ex.tier,
        muscle_groups: ex.muscle_groups,
        joints_loaded: ex.joints_loaded,
        movement_patterns: ex.movement_patterns,
        equipment_required: ex.equipment_required,
        is_bilateral: ex.is_bilateral,
        side: ex.side,
        priority_tier: ex.priority_tier,
        is_reps: ex.is_reps,
        is_duration: ex.is_duration,
        supports_weight: ex.supports_weight,
        estimated_rep_duration: ex.estimated_rep_duration,
        bilateral_pair_id: ex.bilateral_pair_id,
      },
    });
    g.toEmbed(ex.id, ex.name);

    for (const m of ex.muscle_groups) {
      const id = ids.muscle(m);
      g.node({ id, type: "muscle", label: m, props: { sourced: "catalog" } });
      g.toEmbed(id, m);
      g.edge({ src: ex.id, dst: id, type: "targets", props: { sourced: "catalog" } });
    }
    for (const j of ex.joints_loaded) {
      const id = ids.joint(j);
      g.node({ id, type: "joint", label: j, props: { sourced: "catalog" } });
      g.toEmbed(id, j);
      g.edge({ src: ex.id, dst: id, type: "stresses", props: { sourced: "catalog" } });
    }
    for (const p of ex.movement_patterns) {
      const id = ids.pattern(p);
      g.node({ id, type: "movement_pattern", label: p, props: { sourced: "catalog" } });
      g.toEmbed(id, p);
      // Membership edge exercise -> pattern (a `requires`-like relation in spirit,
      // but typed `has_pattern` to keep `requires` exclusively for equipment).
      g.edge({ src: ex.id, dst: id, type: "has_pattern", props: { sourced: "catalog" } });
    }
    for (const q of ex.equipment_required) {
      const id = ids.equipment(q);
      g.node({ id, type: "equipment", label: q, props: { sourced: "catalog" } });
      g.toEmbed(id, q);
      g.edge({ src: ex.id, dst: id, type: "requires", props: { sourced: "catalog" } });
    }
  }
}

// ---------------------------------------------------------------------------
// SNOMED + SKOS + clinical ontology
// ---------------------------------------------------------------------------

async function buildOntology(g: GraphBuilder, offline: boolean): Promise<"evs-live" | "offline-cache"> {
  const tree = await fetchSnomedTree({ offline });

  for (const c of tree.concepts) {
    g.node({
      id: c.code,
      type: c.type,
      label: c.label,
      props: { sourced: "SNOMED", snomedCode: c.code, snomedLabel: c.label },
    });
    g.toEmbed(c.code, c.label);
  }
  // SNOMED part_of tree (verified). child -part_of-> parent.
  for (const e of tree.partOf) {
    g.edge({ src: e.child, dst: e.parent, type: "part_of", props: { sourced: "SNOMED" } });
  }

  // SKOS bridges: catalog/anatomy term -<predicate>-> SNOMED concept. We attach
  // these from the catalog joint node (when one exists by that name) to the
  // SNOMED concept, so the safety layer can hop catalog `knee` -> 49076000.
  for (const m of SKOS_MAPS) {
    const jointNodeId = ids.joint(m.term);
    g.edge({
      src: jointNodeId,
      dst: m.snomedCode,
      type: m.predicate,
      props: { sourced: "SKOS", predicate: m.predicate, term: m.term },
    });
  }

  // Hand-authored clinical edges (affects / part_of localization /
  // contraindicated_for) — tagged clinical-heuristic for honesty.
  for (const e of clinicalEdges((pattern) => ids.pattern(pattern))) {
    g.edge({ src: e.src, dst: e.dst, type: e.type, props: { ...e.props } });
  }

  return tree.source;
}

// ---------------------------------------------------------------------------
// KG2 — Jordan Rivera (verbatim payload + traversable sub-graph)
// ---------------------------------------------------------------------------

function average(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function buildMember(g: GraphBuilder, member: MemberContext): void {
  // --- The single injury: left-knee PFP. Exactly ONE injury node. ---
  // (Jordan has exactly one injury record. We do NOT create any L-HAM /
  // hamstring injury node — that decoration belonged to M. Aranda, not Jordan.)
  const inj = member.injuries[0];
  g.node({
    id: JORDAN_INJURY_NODE,
    type: "injury",
    label: "Left-knee patellofemoral pain",
    props: {
      sourced: "member-context",
      memberInjuryId: inj.id,
      region: inj.region,
      joint: inj.joint,
      status: inj.status,
      severity: inj.severity,
      since: inj.since,
      notes: inj.notes,
      snomedCode: SNOMED.PFPS,
    },
  });
  g.toEmbed(JORDAN_INJURY_NODE, "Left-knee patellofemoral pain");
  // Wire the member injury into the ontology: it IS PFPS, and it localizes to
  // the left knee structure. `affects` is the edge the safety filter walks.
  g.edge({
    src: JORDAN_INJURY_NODE,
    dst: SNOMED.PFPS,
    type: "exactMatch",
    props: { sourced: "member-context" },
  });
  g.edge({
    src: JORDAN_INJURY_NODE,
    dst: SNOMED.KNEE_LEFT,
    type: "affects",
    props: { sourced: "member-context", note: "localizes to left knee" },
  });

  // --- Goals ---
  for (const goal of member.goals) {
    const id = ids.goal(goal.id);
    g.node({
      id,
      type: "goal",
      label: goal.text,
      props: {
        sourced: "member-context",
        priority: goal.priority,
        target_date: goal.target_date,
      },
    });
    g.toEmbed(id, goal.text);
  }

  // --- Equipment available: reuse the catalog equipment nodes; wire ownership
  // off the member injury-free profile via an `available_to_member` edge so the
  // safety filter can read Jordan's owned set from the graph. ---
  for (const item of member.equipment_available) {
    const id = ids.equipment(item);
    // The node may not exist in the catalog (e.g. owned-but-unused) — ensure it.
    g.node({ id, type: "equipment", label: item, props: { sourced: "member-context" } });
    g.toEmbed(id, item);
    g.edge({
      src: MEMBER_ID,
      dst: id,
      type: "available_to_member",
      props: { sourced: "member-context" },
    });
  }

  // --- Preferences (dislikes drive exclusions; days/minutes drive derivation) ---
  g.node({
    id: ids.preference("dislikes"),
    type: "preference",
    label: "Dislikes",
    props: { sourced: "member-context", values: member.preferences.dislikes },
  });
  g.node({
    id: ids.preference("training"),
    type: "preference",
    label: "Training preferences",
    props: {
      sourced: "member-context",
      preferred_session_minutes: member.preferences.preferred_session_minutes,
      training_days_per_week: member.preferences.training_days_per_week,
      preferred_days: member.preferences.preferred_days,
      notes: member.preferences.notes,
    },
  });

  // --- Coach brief node (root of the signal sub-graph) ---
  g.node({
    id: COACH_BRIEF_NODE,
    type: "coach_brief",
    label: "Coach brief",
    props: { sourced: "member-context", churn_risk: member.coach_brief.churn_risk },
  });

  // --- Member signal nodes (replacing the mockup's ferritin shaping, per C1).
  // These are what derive() (U6) and the drawer projections (U10) bias toward.
  // NOTE: ferritin exists in labs but must NOT bias derivation — no ferritin
  // node is created. ---
  const pcts = member.adherence.weekly_completion_pct.map((w) => w.pct);
  g.node({
    id: SIGNAL_ADHERENCE,
    type: "signal",
    label: "Adherence decline",
    props: {
      sourced: "member-context",
      series: pcts,
      from: pcts[0],
      to: pcts[pcts.length - 1],
      trend: member.adherence.trend,
    },
  });
  g.toEmbed(SIGNAL_ADHERENCE, "Adherence decline");

  const sleepAvg = average(member.biomarkers.sleep_hours_last_7_days);
  g.node({
    id: SIGNAL_SLEEP,
    type: "signal",
    label: "Low sleep",
    props: {
      sourced: "member-context",
      series: member.biomarkers.sleep_hours_last_7_days,
      avg_hours: Number(sleepAvg.toFixed(2)),
    },
  });
  g.toEmbed(SIGNAL_SLEEP, "Low sleep");

  g.node({
    id: SIGNAL_CHURN,
    type: "signal",
    label: "Elevated churn risk",
    props: {
      sourced: "member-context",
      level: member.coach_brief.churn_risk.level,
      reasons: member.coach_brief.churn_risk.reasons,
    },
  });
  g.toEmbed(SIGNAL_CHURN, "Elevated churn risk");

  // Wire coach_brief -affects-> each signal.
  for (const sig of [SIGNAL_ADHERENCE, SIGNAL_SLEEP, SIGNAL_CHURN]) {
    g.edge({ src: COACH_BRIEF_NODE, dst: sig, type: "affects", props: { sourced: "member-context" } });
  }
}

// ---------------------------------------------------------------------------
// Synthetic catalog entries for free-text history names (C7)
// ---------------------------------------------------------------------------

function buildSynthetic(g: GraphBuilder, exercises: ExerciseRow[], member: MemberContext): void {
  const catalog: CatalogEntry[] = exercises.map((e) => ({
    id: e.id,
    name: e.name,
    muscle_groups: e.muscle_groups,
    joints_loaded: e.joints_loaded,
    movement_patterns: e.movement_patterns,
    equipment_required: e.equipment_required,
  }));
  const synthesize = makeSynthesizer(catalog);

  const historyNames = member.workout_history.flatMap((w) => w.exercises);
  const names = unmatchedHistoryNames(historyNames, catalog);

  for (const name of names) {
    const syn = synthesize(name);
    g.node({
      id: syn.id,
      type: "exercise",
      label: syn.name,
      props: {
        // Tagged synthetic:true so U5's safety filter excludes it from the
        // generated-candidate pool — visible in history, never a generator pick.
        synthetic: true,
        sourced: "member-context",
        basedOnId: syn.basedOnId,
        basedOnName: syn.basedOnName,
        matchScore: syn.matchScore,
        muscle_groups: syn.muscle_groups,
        joints_loaded: syn.joints_loaded,
        movement_patterns: syn.movement_patterns,
        equipment_required: syn.equipment_required,
      },
    });
    g.toEmbed(syn.id, syn.name);
    // Mirror the copied taxonomy as edges so synthetic nodes traverse like real
    // ones (history rendering, evidence chips), while staying filtered out of
    // generation by the `synthetic` flag.
    for (const m of syn.muscle_groups) {
      g.edge({ src: syn.id, dst: ids.muscle(m), type: "targets", props: { sourced: "member-context", synthetic: true } });
    }
    for (const j of syn.joints_loaded) {
      g.edge({ src: syn.id, dst: ids.joint(j), type: "stresses", props: { sourced: "member-context", synthetic: true } });
    }
    for (const q of syn.equipment_required) {
      g.edge({ src: syn.id, dst: ids.equipment(q), type: "requires", props: { sourced: "member-context", synthetic: true } });
    }
  }
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

async function persist(
  db: Db,
  sqlite: Database.Database,
  g: GraphBuilder,
  member: MemberContext,
  clients: MemberContext[],
  embedder: Embedder,
): Promise<{ backend: string }> {
  // Embed concept labels in one batch (offline-safe).
  const toEmbed = g.embeddings;
  const vectors = await embedder.embed(toEmbed.map((e) => e.label));

  // Single synchronous transaction for the whole graph + member + embeddings.
  // The edge-clear lives INSIDE the tx: edges are append-only (no
  // INSERT OR REPLACE), so a forced re-seed must wipe prior rows first — but if
  // that DELETE runs outside the transaction and the insert tx then fails, the
  // graph is left edgeless (every prior edge gone, none re-inserted). Folding it
  // in makes the whole clear+rebuild atomic: either the new edge set lands or the
  // old one is untouched.
  const tx = sqlite.transaction(() => {
    // edges are append-only; clear any prior rows so a forced re-seed is clean.
    sqlite.prepare("DELETE FROM edges").run();
    const insertNode = sqlite.prepare(
      "INSERT OR REPLACE INTO nodes (id, type, label, props) VALUES (?, ?, ?, ?)",
    );
    for (const n of g.nodes) {
      insertNode.run(n.id, n.type, n.label, JSON.stringify(n.props));
    }
    const insertEdge = sqlite.prepare(
      "INSERT INTO edges (src, dst, type, props) VALUES (?, ?, ?, ?)",
    );
    for (const e of g.edges) {
      insertEdge.run(e.src, e.dst, e.type, JSON.stringify(e.props));
    }
    const insertEmb = sqlite.prepare(
      "INSERT OR REPLACE INTO embeddings (node_id, dim, vector) VALUES (?, ?, ?)",
    );
    for (let i = 0; i < toEmbed.length; i++) {
      insertEmb.run(toEmbed[i].nodeId, vectors[i].length, vectorToBlob(vectors[i]));
    }
    const insertMember = sqlite.prepare(
      "INSERT OR REPLACE INTO members (id, name, data) VALUES (?, ?, ?)",
    );
    insertMember.run(member.profile.id, member.profile.name, JSON.stringify(member));
    // Additional roster clients — members rows ONLY, no graph nodes (KTD-1). Their
    // data feeds the per-client side-panel; they never touch safety/constraints.
    for (const c of clients) {
      insertMember.run(c.profile.id, c.profile.name, JSON.stringify(c));
    }
  });

  tx();

  return { backend: embedder.backend };
}

// ---------------------------------------------------------------------------
// Public seed-into-db (used by tests + the CLI)
// ---------------------------------------------------------------------------

export interface SeedOptions {
  /** Skip all network access (cache SNOMED, hash embeddings). Default false. */
  offline?: boolean;
  /** Provide an embedder explicitly (tests pass the offline one). */
  embedder?: Embedder;
  /** Apply migrations to this db before seeding (for :memory: dbs). */
  migrationsDir?: string;
}

export interface SeedResult {
  nodes: number;
  edges: number;
  embeddings: number;
  snomedSource: "evs-live" | "offline-cache";
  embedBackend: string;
  exercises: number;
}

/**
 * Seed an arbitrary db. Pure of the singleton — tests pass a `:memory:` db.
 * Does NOT consult/write `seed_meta` (the CLI wrapper owns the short-circuit).
 */
export async function seedInto(
  db: Db,
  sqlite: Database.Database,
  options: SeedOptions = {},
): Promise<SeedResult> {
  const offline = options.offline ?? false;
  const embedder = options.embedder ?? (offline ? getOfflineEmbedder() : getEmbedder());

  const exercises = loadExercises();
  const member = loadMember();
  const clients = loadClients();

  const g = new GraphBuilder();
  buildCatalog(g, exercises);
  const snomedSource = await buildOntology(g, offline);
  buildMember(g, member);
  buildSynthetic(g, exercises, member);

  const { backend } = await persist(db, sqlite, g, member, clients, embedder);

  return {
    nodes: g.nodes.length,
    edges: g.edges.length,
    embeddings: g.embeddings.length,
    snomedSource,
    embedBackend: backend,
    exercises: exercises.length,
  };
}

/** Has the singleton db already been seeded? */
export function isSeeded(db: Db): boolean {
  try {
    const row = db
      .select()
      .from(schema.seedMeta)
      .where(sql`${schema.seedMeta.key} = ${SEED_META_KEY}`)
      .get();
    return row?.value === SEED_VERSION;
  } catch {
    return false;
  }
}

/** Mark the singleton db as seeded (so `--if-missing` short-circuits). */
function markSeeded(db: Db): void {
  db.insert(schema.seedMeta)
    .values({ key: SEED_META_KEY, value: SEED_VERSION })
    .onConflictDoUpdate({ target: schema.seedMeta.key, set: { value: SEED_VERSION } })
    .run();
}

/**
 * The CLI seed against the singleton db. Ensures migrations are applied, then
 * seeds, then writes `seed_meta`. Honors `--if-missing` (short-circuit when
 * already seeded) and `--offline`.
 */
export async function runSeed(
  argv: string[] = process.argv.slice(2),
): Promise<SeedResult | { skipped: true }> {
  const ifMissing = argv.includes("--if-missing");
  const offline = argv.includes("--offline");

  const db = getDb();
  const sqlite = getSqlite();

  // Ensure the schema exists (migrate is idempotent).
  migrate(db, { migrationsFolder: migrationsDir() });

  if (ifMissing && isSeeded(db)) {
    // eslint-disable-next-line no-console
    console.log("[seed] already seeded — skipping (--if-missing).");
    return { skipped: true };
  }

  const result = await seedInto(db, sqlite, { offline });
  markSeeded(db);

  // eslint-disable-next-line no-console
  console.log(
    `[seed] ok — ${result.exercises} exercises, ${result.nodes} nodes, ` +
      `${result.edges} edges, ${result.embeddings} embeddings ` +
      `(SNOMED: ${result.snomedSource}, embeddings: ${result.embedBackend}).`,
  );
  return result;
}

function migrationsDir(): string {
  return fileURLToPath(new URL("./migrations", import.meta.url));
}

// Run when invoked directly (tsx src/lib/db/seed.ts ...).
const isMain =
  typeof process !== "undefined" &&
  process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  runSeed().catch((err) => {
    // eslint-disable-next-line no-console
    console.error("[seed] failed:", err);
    process.exit(1);
  });
}
