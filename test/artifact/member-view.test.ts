import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { buildMemberView } from "@/src/lib/artifact/member-view";

/**
 * U2 — buildMemberView must render ANY client, not just Jordan.
 *
 * Two halves:
 *   - CHARACTERIZATION: Jordan's panel output is unchanged by the generalization
 *     refactor (her flags, KG subgraph, labs, signals, history all preserved).
 *   - GENERALIZATION: a roster client whose injury is NOT in the shared graph
 *     (Marcus) renders HIS injury, and his graphView leaks NONE of Jordan's
 *     injury / SNOMED / goal / signal node ids; his healthy signals are not
 *     mislabeled with Jordan's hardcoded decline framing.
 */

const MIGRATIONS = fileURLToPath(
  new URL("../../src/lib/db/migrations", import.meta.url),
);

function clientFile(name: string): Record<string, unknown> {
  return JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL(`../../docs/source-assessment/data/${name}`, import.meta.url),
      ),
      "utf8",
    ),
  );
}

let graph: KnowledgeGraph;
let jordan: Record<string, unknown>;
let marcus: Record<string, unknown>;

const JORDAN_IDS = [
  "injury-knee-left-pfp",
  "719442003",
  "49076000",
  "129160003",
  "joint:knee",
];
const JORDAN_GOAL_SIGNAL_IDS = [
  "goal:goal_strength",
  "goal:goal_knee",
  "goal:goal_sleep",
  "signal-adherence-decline",
  "signal-sleep-low",
  "signal-churn-elevated",
];

beforeAll(async () => {
  const { db, sqlite } = createMemoryDb();
  migrate(db, { migrationsFolder: MIGRATIONS });
  await seedInto(db, sqlite, { offline: true });
  graph = KnowledgeGraph.fromDb(sqlite);
  jordan = clientFile("member-context.json");
  marcus = clientFile("clients/marcus.json");
});

describe("characterization — Jordan's panel is preserved", () => {
  it("one knee flag with the graph-resident injury node id", () => {
    const view = buildMemberView(graph, jordan);
    expect(view.flags).toHaveLength(1);
    expect(view.flags[0].nodeId).toBe("injury-knee-left-pfp");
    expect(view.flags[0].joint).toBe("knee");
    expect(view.flags[0].region).toBe("left knee");
  });

  it("the KG subgraph contains Jordan's injury + anatomy + goal/signal spine", () => {
    const view = buildMemberView(graph, jordan);
    const ids = new Set(view.graphView.nodes.map((n) => n.id));
    expect(ids.has("injury-knee-left-pfp")).toBe(true);
    expect(ids.has("joint:knee")).toBe(true);
    // at least one knee-stressing exercise on the spine
    expect(view.graphView.nodes.some((n) => n.shape === "exercise")).toBe(true);
    expect(view.graphView.edges.some((e) => e.spine)).toBe(true);
  });

  it("labs + history render from Jordan's JSON", () => {
    const view = buildMemberView(graph, jordan);
    expect(view.labs.length).toBeGreaterThan(0);
    expect(view.history).toHaveLength(1); // one injury → one history row
  });
});

describe("generalization — a non-graph client (Marcus) renders his own data", () => {
  it("flags reflect Marcus's right-shoulder injury, NOT Jordan's knee", () => {
    const view = buildMemberView(graph, marcus);
    expect(view.flags).toHaveLength(1);
    expect(view.flags[0].region).toBe("right shoulder");
    expect(view.flags[0].joint).toBe("shoulder");
    expect(view.flags[0].nodeId).not.toBe("injury-knee-left-pfp");
  });

  it("his graphView leaks NONE of Jordan's injury / SNOMED ids", () => {
    const view = buildMemberView(graph, marcus);
    const ids = new Set(view.graphView.nodes.map((n) => n.id));
    for (const jid of JORDAN_IDS) {
      expect(ids.has(jid), `graphView must not contain Jordan's ${jid}`).toBe(false);
    }
  });

  it("his graphView leaks NONE of Jordan's goal / signal node ids (the separate loop leak)", () => {
    const view = buildMemberView(graph, marcus);
    const ids = new Set(view.graphView.nodes.map((n) => n.id));
    for (const jid of JORDAN_GOAL_SIGNAL_IDS) {
      expect(ids.has(jid), `graphView must not contain Jordan's ${jid}`).toBe(false);
    }
  });

  it("Marcus's healthy signals are NOT mislabeled with Jordan's decline framing", () => {
    const view = buildMemberView(graph, marcus);
    const adherence = view.signals.find((s) => s.key === "Adherence");
    // Marcus is at 100% adherence / improving — his adherence chip must not carry
    // the hardcoded Jordan "decline" severity/trend.
    expect(adherence?.severity).not.toBe("decline");
  });

  it("every signal severity maps to a DEFINED --st-* CSS token (no uncolored chips)", () => {
    // The spine renders var(--st-${severity}); only these tokens exist in
    // globals.css. A severity outside this set renders an uncolored chip.
    const defined = new Set(["flag", "decline", "constraint", "safe", "elevated"]);
    for (const m of [jordan, marcus]) {
      const view = buildMemberView(graph, m);
      for (const s of view.signals) {
        expect(defined.has(s.severity), `severity "${s.severity}" must be a defined --st token`).toBe(true);
      }
    }
  });

  it("a non-resident client with joint 'knee' does NOT get Jordan's graph node id (residency gate)", () => {
    // The substring-match could otherwise stamp 'injury-knee-left-pfp' onto any
    // client whose injury joint substring-matches Jordan's injury label.
    const kneeClient = {
      ...marcus,
      injuries: [{ id: "inj_knee_x", region: "right knee", joint: "knee", status: "recovering" }],
    };
    const view = buildMemberView(graph, kneeClient);
    expect(view.flags[0].nodeId).not.toBe("injury-knee-left-pfp");
    expect(view.flags[0].nodeId).toBe("inj_knee_x");
  });

  it("history has one row per injury", () => {
    const view = buildMemberView(graph, marcus);
    expect(view.history).toHaveLength(1);
    expect(view.history[0].label.toLowerCase()).toMatch(/shoulder/);
  });
});

describe("edge cases", () => {
  it("a client with no injuries builds without crashing (empty flags/history)", () => {
    const noInjury = { ...marcus, injuries: [] };
    const view = buildMemberView(graph, noInjury);
    expect(view.flags).toHaveLength(0);
    expect(view.history).toHaveLength(0);
    expect(view.labs.length).toBeGreaterThan(0); // labs still render
  });

  it("missing labs/biomarkers/adherence degrade to placeholders, no throw", () => {
    const sparse = { profile: { name: "Sparse" }, injuries: [] };
    expect(() => buildMemberView(graph, sparse)).not.toThrow();
  });
});
