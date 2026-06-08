/**
 * Member spine view data (U11).
 *
 * Assembles the plain-JSON the member spine renders — injuries (the flags),
 * labs, biomarkers/signals, history — DYNAMICALLY from the seeded member context
 * (C1: Jordan has exactly one injury, left-knee PFP; NO L-HAM anywhere; signals
 * are adherence/sleep/churn, not ferritin shaping). Plus a small knowledge-graph
 * subgraph the KnowledgeGraphView visualizes and evidence chips highlight.
 */

import type { KnowledgeGraph } from "../graph/knowledge-graph";
import type { GraphNode } from "../graph/types";

export interface SpineFlag {
  /** Stable id used by evidence chips / pulse (`data-target`). */
  nodeId: string;
  region: string;
  joint: string;
  status: string;
  severity: "flag" | "constraint";
  note: string;
}

export interface MemberView {
  name: string;
  age: number;
  sex: string;
  /** Injury flags — rendered from member.injuries, never a hardcoded list. */
  flags: SpineFlag[];
  labs: { key: string; value: string; unit: string; status: string }[];
  signals: { key: string; value: string; trend: string; severity: string }[];
  history: { date: string; label: string; status: string }[];
  /** A small subgraph (member injury + anatomy + goals) for the KG view. */
  graphView: { nodes: GraphViewNode[]; edges: GraphViewEdge[] };
}

/** Node category — drives color + which layout rank (column) it sits in. */
export type GraphViewKind = "injury" | "goal" | "signal" | "anatomy" | "exercise";

export interface GraphViewNode {
  id: string;
  label: string;
  type: string;
  /** Layout hint (kind shape): goal | injury | anatomy | signal | exercise. */
  shape: GraphViewKind;
}
export interface GraphViewEdge {
  src: string;
  dst: string;
  type: string;
  /** True for the injury → joint → exercise SAFETY SPINE (highlighted). */
  spine?: boolean;
}

type MemberData = Record<string, unknown>;

export function buildMemberView(
  graph: KnowledgeGraph,
  member: MemberData,
): MemberView {
  const profile = (member.profile ?? {}) as Record<string, unknown>;
  const injuries = (member.injuries ?? []) as Record<string, unknown>[];
  const labs = (member.labs ?? {}) as Record<string, Record<string, unknown>>;
  const adherence = (member.adherence ?? {}) as Record<string, unknown>;
  const biomarkers = (member.biomarkers ?? {}) as Record<string, unknown>;
  const coachBrief = (member.coach_brief ?? {}) as Record<string, unknown>;

  // Is THIS member built into the shared knowledge graph (Jordan), or a roster
  // client that lives only as a members-table row (Marcus/Dana)? Detected by
  // whether the member id owns equipment in the graph — the same signal the
  // safety layer's resolveMemberOwnership uses. The graph-resident member gets
  // the real injury→anatomy→exercise spine; a JSON-only client gets a subgraph
  // built from its OWN data, so it never shows another member's spine.
  const memberId = String(profile.id ?? "");
  const graphResident = isGraphResident(graph, memberId);

  // --- Flags: one per real injury, derived from the member's OWN injury records.
  // For the graph-resident member (Jordan) the flag's nodeId matches the seeded
  // graph injury node id (so evidence chips / pulse keep targeting it); for a
  // JSON-only roster client it uses the injury record's own id (the panel renders;
  // evidence-highlight simply has no graph target). ---
  const flags: SpineFlag[] = injuries.map((inj) => ({
    nodeId: injuryNodeId(graph, inj, graphResident),
    region: String(inj.region ?? "injury"),
    joint: String(inj.joint ?? ""),
    status: String(inj.status ?? "active"),
    severity: "flag",
    note: String(inj.notes ?? ""),
  }));

  // --- Labs (blood panel highlights + DEXA). Status is computed from the VALUE
  // via simple reference thresholds, so a different client's labs aren't mislabeled
  // with another member's interpretation. Missing values degrade to "—". ---
  const blood = labs.blood_panel ?? {};
  const dexa = labs.dexa_scan ?? {};
  const labRows: MemberView["labs"] = [
    labRow("Ferritin", blood.ferritin_ng_ml, "ng/mL", (v) => (v < 30 ? "low" : v > 300 ? "high" : "in range")),
    labRow("Vitamin D", blood.vitamin_d_ng_ml, "ng/mL", (v) => (v < 30 ? "low-normal" : "in range")),
    labRow("HbA1c", blood.hba1c_pct, "%", (v) => (v < 5.7 ? "normal" : v < 6.5 ? "elevated" : "high")),
    labRow("DEXA · BF", dexa.body_fat_pct, "%", () => "baseline"),
  ];

  // --- Signals (the real shaping inputs — adherence/sleep/churn). Severity/trend
  // are derived from the member's OWN values, not a hardcoded decline framing — a
  // healthy client reads "stable", not "decline". ---
  const weekly = (adherence.weekly_completion_pct ?? []) as { pct: number }[];
  const lastPct = weekly.length ? weekly[weekly.length - 1].pct : 0;
  const adhTrend = String(adherence.trend ?? "");
  const adhSeverity = severityFromTrend(adhTrend, lastPct < 70);
  const sleep = (biomarkers.sleep_hours_last_7_days ?? []) as number[];
  const sleepAvgNum = sleep.length ? sleep.reduce((a, b) => a + b, 0) / sleep.length : null;
  const sleepAvg = sleepAvgNum != null ? sleepAvgNum.toFixed(1) : "—";
  const sleepLow = sleepAvgNum != null && sleepAvgNum < 7;
  const churn = (coachBrief.churn_risk ?? {}) as Record<string, unknown>;
  const churnLevel = String(churn.level ?? "—").toLowerCase();
  const signals: MemberView["signals"] = [
    { key: "Adherence", value: `${lastPct}%`, trend: adhTrend, severity: adhSeverity },
    { key: "Sleep avg", value: `${sleepAvg}h`, trend: sleepLow ? "low" : "ok", severity: sleepLow ? "decline" : "safe" },
    { key: "Churn risk", value: String(churn.level ?? "—"), trend: "", severity: churnLevel === "elevated" || churnLevel === "high" || churnLevel === "moderate" ? "elevated" : "safe" },
  ];

  // --- Injury history. ---
  const history: MemberView["history"] = injuries.map((inj) => ({
    date: String(inj.since ?? ""),
    label: `${String(inj.region ?? "injury")} ${String(inj.status ?? "")}`.trim(),
    status: String(inj.status ?? ""),
  }));

  // --- Graph subgraph. For the graph-resident member, the real FutureFit-shaped
  // safety spine (injury → anatomy → stressing exercises + that member's goals/
  // signals). For a JSON-only roster client, a minimal subgraph built from the
  // member's OWN injuries/goals — never the shared graph's (which is Jordan's). ---
  const graphView = graphResident
    ? buildResidentSubgraph(graph)
    : buildClientSubgraph(member);

  return {
    name: String(profile.name ?? "Member"),
    age: Number(profile.age ?? 0),
    sex: String(profile.sex ?? ""),
    flags,
    labs: labRows,
    signals,
    history,
    graphView,
  };
}

// ── helpers ──────────────────────────────────────────────────────────────────

/** One lab row: value from the JSON, status computed from the value (or "—" when
 * the value is missing, so we never assert a status for an absent number). */
function labRow(
  key: string,
  raw: unknown,
  unit: string,
  status: (v: number) => string,
): MemberView["labs"][number] {
  const n = typeof raw === "number" ? raw : Number(raw);
  const present = raw != null && raw !== "" && Number.isFinite(n);
  return {
    key,
    value: present ? String(raw) : "—",
    unit,
    status: present ? status(n) : "—",
  };
}

/** Map an adherence trend (+ a low-last-week flag) to a DEFINED severity token
 * (--st-decline / --st-safe), instead of hardcoding "decline". A non-declining
 * trend reads "safe" (green), so a healthy client isn't mislabeled. */
function severityFromTrend(trend: string, low: boolean): string {
  const t = trend.toLowerCase();
  if (t.includes("declin") || low) return "decline";
  return "safe";
}

/**
 * Is this member built into the shared graph? True when the member id is the
 * source of an `available_to_member` edge — the same signal `resolveMemberOwnership`
 * uses to find "the member". Roster clients (members-table rows only) own no
 * graph equipment, so they're not resident.
 */
function isGraphResident(graph: KnowledgeGraph, memberId: string): boolean {
  if (!memberId) return false;
  for (const eq of graph.nodesOfType("equipment")) {
    for (const e of graph.inEdges(eq.id, "available_to_member")) {
      if (e.src === memberId) return true;
    }
  }
  return false;
}

/**
 * The flag's node id. For the graph-resident member the injury IS a seeded graph
 * node (`injury-knee-left-pfp`) — find it so evidence chips/pulse keep working.
 * For a JSON-only client there's no graph node, so use the injury record's own id.
 *
 * Gated on `resident`: a non-resident client must NEVER be matched against the
 * shared graph's injury nodes (else a client with `joint: "knee"` would get
 * Jordan's `injury-knee-left-pfp` stamped on their flag).
 */
function injuryNodeId(
  graph: KnowledgeGraph,
  inj: Record<string, unknown>,
  resident: boolean,
): string {
  if (resident) {
    // The seeded member injury node (sourced:'member-context'). Matching by joint
    // keeps this robust if more graph injuries are ever seeded.
    for (const node of graph.nodesOfType("injury")) {
      if (node.props?.sourced !== "member-context") continue;
      const j = String(inj.joint ?? "").toLowerCase();
      if (j && node.label.toLowerCase().includes(j)) return node.id;
    }
  }
  return String(inj.id ?? `injury-${inj.joint ?? inj.region ?? "unknown"}`);
}

const shapeOf = (n: GraphNode): GraphViewKind => {
  if (n.type === "goal") return "goal";
  if (n.type === "injury") return "injury";
  if (n.type === "signal") return "signal";
  if (n.type === "exercise") return "exercise";
  return "anatomy";
};

/**
 * The real safety spine for the graph-resident member: the injury, the anatomy it
 * localizes to, that member's goals + signals, and up to 5 exercises that stress
 * the injured anatomy (the "why this is unsafe" path).
 */
function buildResidentSubgraph(graph: KnowledgeGraph): MemberView["graphView"] {
  const INJURY = "injury-knee-left-pfp";
  const anatomySet = new Set<string>(["719442003", "49076000", "129160003", "joint:knee"]);
  for (const e of graph.outEdges(INJURY)) {
    if (e.type === "affects" || e.type === "exactMatch") anatomySet.add(e.dst);
  }
  const viewIds = new Set<string>([INJURY, ...anatomySet]);
  for (const n of graph.nodesOfType("goal")) viewIds.add(n.id);
  for (const n of graph.nodesOfType("signal")) viewIds.add(n.id);

  const spineEdges = new Set<string>();
  let spineExerciseCount = 0;
  for (const ex of graph.nodesOfType("exercise")) {
    if (ex.props?.synthetic === true) continue;
    if (spineExerciseCount >= 5) break;
    const stressEdges = graph.outEdges(ex.id, "stresses").filter((e) => anatomySet.has(e.dst));
    if (stressEdges.length > 0) {
      viewIds.add(ex.id);
      spineExerciseCount += 1;
      for (const e of stressEdges) spineEdges.add(`${e.src}|${e.dst}`);
    }
  }

  const nodes: GraphViewNode[] = [...viewIds]
    .map((id) => graph.node(id))
    .filter((n): n is GraphNode => !!n)
    .map((n) => ({ id: n.id, label: n.label, type: n.type, shape: shapeOf(n) }));

  const edges: GraphViewEdge[] = [];
  const seenEdge = new Set<string>();
  for (const id of viewIds) {
    for (const e of graph.outEdges(id)) {
      if (!viewIds.has(e.dst)) continue;
      const key = `${e.src}|${e.type}|${e.dst}`;
      if (seenEdge.has(key)) continue;
      seenEdge.add(key);
      edges.push({ src: e.src, dst: e.dst, type: e.type, spine: spineEdges.has(`${e.src}|${e.dst}`) });
    }
  }
  // Mark the injury → anatomy hops as spine (the clinical localization).
  for (const e of edges) {
    if (e.src === INJURY && anatomySet.has(e.dst)) e.spine = true;
  }

  return { nodes, edges };
}

/**
 * A minimal subgraph for a JSON-only roster client, built entirely from the
 * member's OWN data: one node per injury, one per affected joint (with an
 * injury→joint spine edge), and one per goal. NEVER touches the shared graph, so
 * it can't leak Jordan's injury/anatomy/goal/signal nodes onto another client.
 */
function buildClientSubgraph(member: MemberData): MemberView["graphView"] {
  const injuries = (member.injuries ?? []) as Record<string, unknown>[];
  const goals = (member.goals ?? []) as Record<string, unknown>[];
  const nodes: GraphViewNode[] = [];
  const edges: GraphViewEdge[] = [];
  const seen = new Set<string>();
  const add = (n: GraphViewNode) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    nodes.push(n);
  };

  for (const inj of injuries) {
    const injId = String(inj.id ?? `injury-${inj.joint ?? inj.region ?? "x"}`);
    add({ id: injId, label: String(inj.region ?? inj.joint ?? "injury"), type: "injury", shape: "injury" });
    const joint = String(inj.joint ?? "");
    if (joint) {
      const jointId = `joint:${joint}`;
      add({ id: jointId, label: joint, type: "joint", shape: "anatomy" });
      edges.push({ src: injId, dst: jointId, type: "affects", spine: true });
    }
  }
  for (const g of goals) {
    const gid = `goal:${String(g.id ?? g.text ?? "goal")}`;
    add({ id: gid, label: String(g.text ?? "goal"), type: "goal", shape: "goal" });
  }

  return { nodes, edges };
}
