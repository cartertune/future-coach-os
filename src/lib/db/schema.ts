import { sql } from "drizzle-orm";
import {
  blob,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

/**
 * The knowledge graph is stored as the canonical 2-table node/edge shape
 * (Reconciliation C4). `props` holds the typed payload as JSON. At boot the
 * KnowledgeGraph class (U3) loads these into in-memory adjacency maps; SQLite is
 * the durable/seedable store, the in-memory typed graph is the reasoning surface.
 */
export const nodes = sqliteTable(
  "nodes",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(), // NodeType: exercise | muscle | joint | movement_pattern | equipment | injury | signal | goal | ...
    label: text("label").notNull(),
    props: text("props", { mode: "json" }).notNull().default("{}"),
  },
  (t) => [index("nodes_type_idx").on(t.type)],
);

export const edges = sqliteTable(
  "edges",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    src: text("src").notNull(),
    dst: text("dst").notNull(),
    type: text("type").notNull(), // EdgeType: targets | stresses | requires | part_of | contraindicated_for | affects | skos predicates
    props: text("props", { mode: "json" }).notNull().default("{}"),
  },
  (t) => [
    index("edges_src_type_idx").on(t.src, t.type),
    index("edges_dst_type_idx").on(t.dst, t.type),
  ],
);

/**
 * Precomputed concept-label embeddings (resolver Pass 3). Stored once at seed
 * time so runtime touches no network. `vector` is a Float32 blob.
 */
export const embeddings = sqliteTable("embeddings", {
  nodeId: text("node_id").primaryKey(),
  dim: integer("dim").notNull(),
  vector: blob("vector").notNull(), // Float32Array bytes
});

/**
 * The seeded member context (KG2 root). One row — Jordan Rivera. The full
 * structured payload is kept as JSON; the graph nodes/edges mirror the parts the
 * safety + provenance layers traverse.
 */
export const members = sqliteTable("members", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  data: text("data", { mode: "json" }).notNull(), // verbatim member-context.json payload
});

/**
 * The periodized artifact (Plan -> Block -> Week -> Day -> ExerciseInstance).
 * Stored as a single JSON document per plan plus a content hash for the
 * staleness/idempotency guard (U8). `version` increments on each applied edit.
 */
export const plans = sqliteTable("plans", {
  id: text("id").primaryKey(),
  memberId: text("member_id").notNull(),
  title: text("title").notNull(),
  document: text("document", { mode: "json" }).notNull(), // the full Plan tree
  contentHash: text("content_hash").notNull(),
  version: integer("version").notNull().default(1),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`(current_timestamp)`),
});

/**
 * Provenance activities (PROV-O aligned). Each applied edit / cascade / rollback
 * writes one row; children reference their parent via `parentId`
 * (wasDerivedFrom). Kept as an append-only audit log.
 */
export const provenance = sqliteTable(
  "provenance",
  {
    id: text("id").primaryKey(),
    planId: text("plan_id").notNull(),
    parentId: text("parent_id"),
    activity: text("activity").notNull(), // generate | apply | reject | cascade | rollback
    payload: text("payload", { mode: "json" }).notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(current_timestamp)`),
  },
  (t) => [index("provenance_plan_idx").on(t.planId)],
);

/**
 * Tracks whether the seed has run (seed-if-missing for `npm run dev`).
 */
export const seedMeta = sqliteTable("seed_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/**
 * Per-exercise on/off state (catalog toggles). One row per exercise that has
 * been toggled; absence of a row means ENABLED (the default — see KTD-5). The
 * disabled set the safety filter consults is "exercise ids where enabled = 0".
 *
 * `exerciseId` is an `exercise`-type `nodes.id` by convention (no enforced FK,
 * matching the untyped-string node store). Decoupled from the process-cached
 * knowledge graph on purpose: read fresh per request by the safety layer so a
 * toggle takes effect on the next action without a kernel rebuild.
 */
export const exerciseSettings = sqliteTable("exercise_settings", {
  exerciseId: text("exercise_id").primaryKey(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`(current_timestamp)`),
});

export type NodeRow = typeof nodes.$inferSelect;
export type EdgeRow = typeof edges.$inferSelect;
export type MemberRow = typeof members.$inferSelect;
export type PlanRow = typeof plans.$inferSelect;
export type ExerciseSettingRow = typeof exerciseSettings.$inferSelect;
