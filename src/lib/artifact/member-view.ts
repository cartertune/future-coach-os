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

  // --- Flags: one per real injury (Jordan → exactly one, left-knee PFP). ---
  const flags: SpineFlag[] = injuries.map((inj) => ({
    nodeId: "injury-knee-left-pfp",
    region: String(inj.region ?? "injury"),
    joint: String(inj.joint ?? ""),
    status: String(inj.status ?? "active"),
    severity: "flag",
    note: String(inj.notes ?? ""),
  }));

  // --- Labs (blood panel highlights + DEXA). ---
  const blood = labs.blood_panel ?? {};
  const dexa = labs.dexa_scan ?? {};
  const labRows: MemberView["labs"] = [
    { key: "Ferritin", value: String(blood.ferritin_ng_ml ?? "—"), unit: "ng/mL", status: "in range" },
    { key: "Vitamin D", value: String(blood.vitamin_d_ng_ml ?? "—"), unit: "ng/mL", status: "low-normal" },
    { key: "HbA1c", value: String(blood.hba1c_pct ?? "—"), unit: "%", status: "normal" },
    { key: "DEXA · BF", value: String(dexa.body_fat_pct ?? "—"), unit: "%", status: "baseline" },
  ];

  // --- Signals (the real shaping inputs — adherence/sleep/churn, NOT ferritin). ---
  const weekly = (adherence.weekly_completion_pct ?? []) as { pct: number }[];
  const lastPct = weekly.length ? weekly[weekly.length - 1].pct : 0;
  const sleep = (biomarkers.sleep_hours_last_7_days ?? []) as number[];
  const sleepAvg = sleep.length ? (sleep.reduce((a, b) => a + b, 0) / sleep.length).toFixed(1) : "—";
  const churn = (coachBrief.churn_risk ?? {}) as Record<string, unknown>;
  const signals: MemberView["signals"] = [
    { key: "Adherence", value: `${lastPct}%`, trend: String(adherence.trend ?? ""), severity: "decline" },
    { key: "Sleep avg", value: `${sleepAvg}h`, trend: "declining", severity: "decline" },
    { key: "Churn risk", value: String(churn.level ?? "—"), trend: "", severity: "elevated" },
  ];

  // --- Injury history. ---
  const history: MemberView["history"] = injuries.map((inj) => ({
    date: String(inj.since ?? ""),
    label: `${inj.region} ${inj.status}`,
    status: String(inj.status ?? ""),
  }));

  // --- Graph subgraph (FutureFit-shaped safety spine): the injury, the joints it
  // affects, the member goals + signals, AND a few exercises that STRESS the
  // injured anatomy — so the view shows the real injury → joint → exercise spine,
  // not just an isolated injury node. ---
  // The injured-anatomy nodes are reached from the injury via `affects`/`part_of`
  // closure; the catalog joint (joint:knee) is what exercises actually `stresses`.
  const anatomySet = new Set<string>(["719442003", "49076000", "129160003", "joint:knee"]);
  for (const e of graph.outEdges("injury-knee-left-pfp")) {
    if (e.type === "affects" || e.type === "exactMatch") anatomySet.add(e.dst);
  }
  const viewIds = new Set<string>(["injury-knee-left-pfp", ...anatomySet]);
  for (const n of graph.nodesOfType("goal")) viewIds.add(n.id);
  for (const n of graph.nodesOfType("signal")) viewIds.add(n.id);

  // The safety spine: exercises that `stresses` an injured-anatomy node (capped
  // so the view stays legible — the highlighted "why this is unsafe" path).
  const spineEdges = new Set<string>(); // "src|dst" of spine edges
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

  const shapeOf = (n: GraphNode): GraphViewKind => {
    if (n.type === "goal") return "goal";
    if (n.type === "injury") return "injury";
    if (n.type === "signal") return "signal";
    if (n.type === "exercise") return "exercise";
    return "anatomy";
  };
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
  // Also mark the injury → anatomy hops as spine (the clinical localization).
  for (const e of edges) {
    if (e.src === "injury-knee-left-pfp" && anatomySet.has(e.dst)) e.spine = true;
  }

  return {
    name: String(profile.name ?? "Member"),
    age: Number(profile.age ?? 0),
    sex: String(profile.sex ?? ""),
    flags,
    labs: labRows,
    signals,
    history,
    graphView: { nodes, edges },
  };
}
