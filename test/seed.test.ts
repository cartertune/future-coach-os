import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryDb, schema } from "@/src/lib/db/client";
import { seedInto, type SeedResult } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { buildMemberConstraints } from "@/src/lib/safety/constraints";

/**
 * U2 seed tests. Every test runs against a fresh `:memory:` db with migrations
 * applied, then `seedInto(..., { offline: true })` so NO network call is made
 * (SNOMED served from the verified cache, embeddings from the hashed fallback).
 */

const MIGRATIONS = fileURLToPath(new URL("../src/lib/db/migrations", import.meta.url));

/** The catalog source the seed reads. Tests derive counts from it so they track
 * the file rather than hardcoding a number that drifts when the catalog grows. */
interface CatalogEntry {
  id: string;
  name: string;
  muscle_groups: string[];
  joints_loaded: string[];
  movement_patterns: string[];
  equipment_required: string[];
}
const CATALOG: CatalogEntry[] = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL("../docs/source-assessment/data/exercises.json", import.meta.url),
    ),
    "utf8",
  ),
);
const CATALOG_FILE_COUNT = CATALOG.length;

/** Equipment introduced DELIBERATELY by the expanded catalog (genuinely new
 * machines, not casing/whitespace drift of an existing label). These are the
 * cardio machines the running/endurance suite needs. */
const APPROVED_NEW_EQUIPMENT = new Set([
  "Rowing Erg",
  "Stationary Bike",
  "Elliptical",
  "Assault Bike",
  "Treadmill",
]);

/** The canonical taxonomy vocabulary = the labels used by the ORIGINAL 50
 * entries, plus the explicitly-approved new equipment. Every expansion entry
 * must reuse these exact strings (case- and whitespace-sensitive) so it wires
 * into the SAME concept node rather than silently forking a near-duplicate that
 * mis-routes the safety verdict. The test still catches drift (e.g. "barbell" vs
 * "Barbell"); only the approved set above is allowed to be new. */
const CANONICAL = (() => {
  const orig = CATALOG.slice(0, 50);
  const vocab = (key: keyof CatalogEntry) => {
    const s = new Set<string>();
    for (const e of orig) for (const v of e[key] as string[]) s.add(v);
    return s;
  };
  return {
    muscle_groups: vocab("muscle_groups"),
    joints_loaded: vocab("joints_loaded"),
    movement_patterns: vocab("movement_patterns"),
    equipment_required: new Set([...vocab("equipment_required"), ...APPROVED_NEW_EQUIPMENT]),
  };
})();

interface CountRow {
  n: number;
}
interface NodeRow {
  id: string;
  type: string;
  label: string;
  props: string;
}
interface EdgeRow {
  src: string;
  dst: string;
  type: string;
  props: string;
}

function makeSeeded() {
  const { db, sqlite } = createMemoryDb();
  migrate(db, { migrationsFolder: MIGRATIONS });
  return { db, sqlite };
}

function countNodes(sqlite: ReturnType<typeof makeSeeded>["sqlite"], type: string): number {
  return (
    sqlite.prepare("SELECT COUNT(*) AS n FROM nodes WHERE type = ?").get(type) as CountRow
  ).n;
}

describe("U2 seed — graph shape", () => {
  let sqlite: ReturnType<typeof makeSeeded>["sqlite"];
  let result: SeedResult;

  beforeAll(async () => {
    const seeded = makeSeeded();
    sqlite = seeded.sqlite;
    result = await seedInto(seeded.db, seeded.sqlite, { offline: true });
  });

  it("creates one exercise node per catalog file entry (load-bearing: a duplicate id is dropped SILENTLY)", () => {
    const real = (
      sqlite
        .prepare(
          "SELECT COUNT(*) AS n FROM nodes WHERE type = 'exercise' AND json_extract(props, '$.synthetic') IS NULL",
        )
        .get() as CountRow
    ).n;
    // The catalog grew to 170. Assert the node count EQUALS the file entry count,
    // not a magic number: GraphBuilder.node is first-writer-wins, so a duplicate
    // id never reaches SQL and the file would silently outnumber the nodes. This
    // equality is the only guard against that.
    expect(real).toBe(CATALOG_FILE_COUNT);
    expect(result.exercises).toBe(CATALOG_FILE_COUNT);
  });

  it("creates 19 muscle / 9 joint / 36 pattern / 37 equipment nodes (catalog taxonomy)", () => {
    // Joint/equipment counts include SNOMED concepts + member-owned items, so
    // assert the catalog taxonomy counts via the `sourced:'catalog'` tag.
    // Equipment is 37 = the original 32 + the 5 cardio machines the running suite
    // introduced (Rowing Erg, Stationary Bike, Elliptical, Assault Bike, Treadmill).
    const catalogCount = (type: string): number =>
      (
        sqlite
          .prepare(
            "SELECT COUNT(*) AS n FROM nodes WHERE type = ? AND json_extract(props, '$.sourced') = 'catalog'",
          )
          .get(type) as CountRow
      ).n;
    expect(catalogCount("muscle")).toBe(19);
    expect(catalogCount("joint")).toBe(9);
    expect(catalogCount("movement_pattern")).toBe(36);
    expect(catalogCount("equipment")).toBe(37);
  });

  it("gives every exercise at least one targets edge", () => {
    const exerciseIds = (
      sqlite
        .prepare(
          "SELECT id FROM nodes WHERE type = 'exercise' AND json_extract(props, '$.synthetic') IS NULL",
        )
        .all() as { id: string }[]
    ).map((r) => r.id);

    for (const id of exerciseIds) {
      const n = (
        sqlite
          .prepare("SELECT COUNT(*) AS n FROM edges WHERE src = ? AND type = 'targets'")
          .get(id) as CountRow
      ).n;
      expect(n, `exercise ${id} should have >=1 targets edge`).toBeGreaterThanOrEqual(1);
    }
  });

  it("preserves every catalog field on exercise nodes", () => {
    const row = sqlite
      .prepare("SELECT props FROM nodes WHERE id = ?")
      .get("0b3178cf-bf89-45a3-bfb0-27310ef6ef38") as { props: string };
    const props = JSON.parse(row.props);
    expect(props).toMatchObject({
      muscle_groups: ["chest", "triceps"],
      joints_loaded: ["shoulder", "elbow"],
      movement_patterns: ["upper push - horizontal"],
      is_bilateral: false,
      side: null,
      priority_tier: 2,
      is_reps: true,
      is_duration: true,
      supports_weight: true,
      estimated_rep_duration: 0.3,
      bilateral_pair_id: null,
    });
  });

  it("reports the offline SNOMED cache and a non-network embed backend", () => {
    expect(result.snomedSource).toBe("offline-cache");
    expect(result.embedBackend).toBe("hashed-fallback");
  });
});

describe("U5 — catalog expansion integrity (file-level guards)", () => {
  it("has no duplicate exercise ids (a dup would be silently dropped by the seed)", () => {
    const ids = CATALOG.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("has no duplicate exercise names", () => {
    const names = CATALOG.map((e) => e.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it("every entry has all required fields, correctly typed", () => {
    for (const e of CATALOG) {
      expect(typeof e.id, e.name).toBe("string");
      expect(typeof e.name, e.id).toBe("string");
      for (const k of ["muscle_groups", "joints_loaded", "movement_patterns", "equipment_required"] as const) {
        expect(Array.isArray(e[k]), `${e.name}.${k}`).toBe(true);
      }
      // The scalar fields the artifact + render layers read.
      const rec = e as unknown as Record<string, unknown>;
      expect(typeof rec.is_bilateral, `${e.name}.is_bilateral`).toBe("boolean");
      expect(typeof rec.is_reps, `${e.name}.is_reps`).toBe("boolean");
      expect(typeof rec.is_duration, `${e.name}.is_duration`).toBe("boolean");
      expect(typeof rec.supports_weight, `${e.name}.supports_weight`).toBe("boolean");
      expect(typeof rec.priority_tier, `${e.name}.priority_tier`).toBe("number");
      expect("side" in rec, `${e.name}.side`).toBe(true);
      expect("bilateral_pair_id" in rec, `${e.name}.bilateral_pair_id`).toBe(true);
    }
  });

  it("uses ONLY canonical taxonomy labels (case- & whitespace-sensitive) — no forked concept nodes", () => {
    const offenders: string[] = [];
    for (const e of CATALOG) {
      for (const k of ["muscle_groups", "joints_loaded", "movement_patterns", "equipment_required"] as const) {
        for (const label of e[k]) {
          if (!CANONICAL[k].has(label)) offenders.push(`${e.name}: ${k} "${label}"`);
        }
      }
    }
    // A drifted label (e.g. "barbell" vs "Barbell") forks the equipment/joint node
    // and mis-routes the safety verdict for every exercise using it. Zero tolerance.
    expect(offenders, `non-canonical labels:\n${offenders.join("\n")}`).toEqual([]);
  });

  it("tags every entry with a tier; exactly 50 are core", () => {
    const core = CATALOG.filter((e) => (e as { tier?: string }).tier === "core");
    const expanded = CATALOG.filter((e) => (e as { tier?: string }).tier === "expanded");
    expect(core.length).toBe(50);
    expect(core.length + expanded.length).toBe(CATALOG_FILE_COUNT);
    // every entry has one of the two tiers (none untagged)
    expect(
      CATALOG.every((e) => {
        const t = (e as { tier?: string }).tier;
        return t === "core" || t === "expanded";
      }),
    ).toBe(true);
  });

  it("seeds the tier onto each exercise node's props", async () => {
    const { db, sqlite } = makeSeeded();
    await seedInto(db, sqlite, { offline: true });
    const rows = sqlite
      .prepare(
        "SELECT json_extract(props, '$.tier') AS tier FROM nodes WHERE type = 'exercise' AND json_extract(props, '$.synthetic') IS NULL",
      )
      .all() as { tier: string | null }[];
    const coreNodes = rows.filter((r) => r.tier === "core").length;
    expect(coreNodes).toBe(50);
    expect(rows.every((r) => r.tier === "core" || r.tier === "expanded")).toBe(true);
  });

  it("every entry maps to a real seeded exercise node (no entry silently lost)", async () => {
    const { db, sqlite } = makeSeeded();
    await seedInto(db, sqlite, { offline: true });
    const nodeIds = new Set(
      (
        sqlite
          .prepare(
            "SELECT id FROM nodes WHERE type = 'exercise' AND json_extract(props, '$.synthetic') IS NULL",
          )
          .all() as { id: string }[]
      ).map((r) => r.id),
    );
    for (const e of CATALOG) {
      expect(nodeIds.has(e.id), `catalog entry "${e.name}" missing from seeded nodes`).toBe(true);
    }
    expect(nodeIds.size).toBe(CATALOG_FILE_COUNT);
  });
});

describe("U2 seed — SNOMED part_of tree", () => {
  let sqlite: ReturnType<typeof makeSeeded>["sqlite"];

  beforeAll(async () => {
    const seeded = makeSeeded();
    sqlite = seeded.sqlite;
    await seedInto(seeded.db, seeded.sqlite, { offline: true });
  });

  // Local closure helpers over the edges table (U3 builds the real class).
  function descendants(root: string): Set<string> {
    const out = new Set<string>();
    const stack = [root];
    while (stack.length) {
      const cur = stack.pop()!;
      const kids = sqlite
        .prepare("SELECT src FROM edges WHERE dst = ? AND type = 'part_of'")
        .all(cur) as { src: string }[];
      for (const k of kids) {
        if (!out.has(k.src)) {
          out.add(k.src);
          stack.push(k.src);
        }
      }
    }
    return out;
  }
  function ancestors(node: string): Set<string> {
    const out = new Set<string>();
    const stack = [node];
    while (stack.length) {
      const cur = stack.pop()!;
      const parents = sqlite
        .prepare("SELECT dst FROM edges WHERE src = ? AND type = 'part_of'")
        .all(cur) as { dst: string }[];
      for (const p of parents) {
        if (!out.has(p.dst)) {
          out.add(p.dst);
          stack.push(p.dst);
        }
      }
    }
    return out;
  }

  it("descendants(49076000) include left knee (719442003) and patellofemoral joint (129160003)", () => {
    const d = descendants("49076000");
    expect(d.has("719442003")).toBe(true);
    expect(d.has("129160003")).toBe(true);
  });

  it("ancestors(129160003) include the knee joint structure (49076000)", () => {
    const a = ancestors("129160003");
    expect(a.has("49076000")).toBe(true);
  });
});

describe("U2 seed — SKOS maps", () => {
  let sqlite: ReturnType<typeof makeSeeded>["sqlite"];

  beforeAll(async () => {
    const seeded = makeSeeded();
    sqlite = seeded.sqlite;
    await seedInto(seeded.db, seeded.sqlite, { offline: true });
  });

  it("maps catalog `knee` to SNOMED node 49076000 via exactMatch", () => {
    const edge = sqlite
      .prepare(
        "SELECT dst, type FROM edges WHERE src = 'joint:knee' AND type = 'exactMatch'",
      )
      .get() as { dst: string; type: string } | undefined;
    expect(edge?.dst).toBe("49076000");
  });

  it("maps `lower back` to lumbar (122496007) via broadMatch", () => {
    const edge = sqlite
      .prepare(
        "SELECT dst FROM edges WHERE src = 'joint:lower back' AND type = 'broadMatch'",
      )
      .get() as { dst: string } | undefined;
    expect(edge?.dst).toBe("122496007");
  });
});

describe("U2 seed — clinical edge honesty", () => {
  let sqlite: ReturnType<typeof makeSeeded>["sqlite"];

  beforeAll(async () => {
    const seeded = makeSeeded();
    sqlite = seeded.sqlite;
    await seedInto(seeded.db, seeded.sqlite, { offline: true });
  });

  it("tags every hand-authored affects/contraindicated_for edge clinical-heuristic", () => {
    const rows = sqlite
      .prepare(
        "SELECT props FROM edges WHERE type IN ('contraindicated_for') ",
      )
      .all() as { props: string }[];
    expect(rows.length).toBe(5); // one per contraindicated movement pattern
    for (const r of rows) {
      expect(JSON.parse(r.props).sourced).toBe("clinical-heuristic");
    }
  });

  it("tags the SNOMED part_of tree edges as SNOMED-sourced", () => {
    const rows = sqlite
      .prepare(
        "SELECT props FROM edges WHERE type = 'part_of' AND json_extract(props, '$.sourced') = 'SNOMED'",
      )
      .all() as { props: string }[];
    expect(rows.length).toBeGreaterThanOrEqual(6);
    for (const r of rows) {
      expect(JSON.parse(r.props).sourced).toBe("SNOMED");
    }
  });

  it("authors PFPS -contraindicated_for-> each aggravating movement pattern", () => {
    const targets = (
      sqlite
        .prepare(
          "SELECT dst FROM edges WHERE src = '430725003' AND type = 'contraindicated_for'",
        )
        .all() as { dst: string }[]
    ).map((r) => r.dst);
    expect(targets).toContain("pattern:lower push - squat");
    expect(targets).toContain("pattern:lower push - split squat");
    expect(targets).toContain("pattern:cardio - plyometric");
  });
});

describe("U2 seed — synthetic catalog", () => {
  let sqlite: ReturnType<typeof makeSeeded>["sqlite"];

  beforeAll(async () => {
    const seeded = makeSeeded();
    sqlite = seeded.sqlite;
    await seedInto(seeded.db, seeded.sqlite, { offline: true });
  });

  it("synthesizes a node for a free-text history exercise with no catalog match, tagged synthetic:true", () => {
    // "Goblet Squat (box-supported)" is in workout_history but not the catalog.
    const rows = sqlite
      .prepare(
        "SELECT id, label, props FROM nodes WHERE type = 'exercise' AND json_extract(props, '$.synthetic') = 1",
      )
      .all() as NodeRow[];
    expect(rows.length).toBeGreaterThan(0);
    const labels = rows.map((r) => r.label);
    expect(labels).toContain("Goblet Squat (box-supported)");
    // Copied taxonomy is present (from the nearest fuzzy catalog match).
    const goblet = rows.find((r) => r.label === "Goblet Squat (box-supported)")!;
    const props = JSON.parse(goblet.props);
    expect(props.synthetic).toBe(true);
    expect(Array.isArray(props.muscle_groups)).toBe(true);
    expect(props.basedOnName).toBeTruthy();
  });
});

describe("U2 seed — Jordan member sub-graph (C1)", () => {
  let sqlite: ReturnType<typeof makeSeeded>["sqlite"];

  beforeAll(async () => {
    const seeded = makeSeeded();
    sqlite = seeded.sqlite;
    await seedInto(seeded.db, seeded.sqlite, { offline: true });
  });

  it("stores Jordan verbatim in the members table", () => {
    // Query Jordan by id, not the first row — the members table now also holds
    // the roster sample clients (U1), and an unordered .get() could return one of
    // them (e.g. Dana, whose id sorts before Jordan's).
    const row = sqlite
      .prepare("SELECT id, name, data FROM members WHERE id = 'mbr_01HX9JORDAN'")
      .get() as { id: string; name: string; data: string };
    expect(row.name).toBe("Jordan Rivera");
    const data = JSON.parse(row.data);
    expect(data.profile.id).toBe("mbr_01HX9JORDAN");
    expect(data.injuries).toHaveLength(1);
  });

  it("creates exactly ONE member injury node (left-knee PFP) and NO L-HAM/hamstring injury", () => {
    // The member's own injury record. (The SNOMED PFPS *concept* 430725003 is a
    // separate ontology node, tagged sourced:'SNOMED', and is the canonical
    // concept this injury maps to — not a second member injury.)
    const memberInjuries = sqlite
      .prepare(
        "SELECT id, label, props FROM nodes WHERE type = 'injury' AND json_extract(props, '$.sourced') = 'member-context'",
      )
      .all() as NodeRow[];
    expect(memberInjuries).toHaveLength(1);
    expect(memberInjuries[0].id).toBe("injury-knee-left-pfp");

    // No phantom hamstring / L-HAM injury anywhere in the graph (any source).
    const allInjuries = sqlite
      .prepare("SELECT id, label FROM nodes WHERE type = 'injury'")
      .all() as NodeRow[];
    const hammy = allInjuries.find(
      (i) => /ham|l-ham|hamstring/i.test(i.id) || /ham|l-ham|hamstring/i.test(i.label),
    );
    expect(hammy).toBeUndefined();
  });

  it("creates the three member signal nodes, sourced:'member-context'", () => {
    for (const id of [
      "signal-adherence-decline",
      "signal-sleep-low",
      "signal-churn-elevated",
    ]) {
      const row = sqlite
        .prepare("SELECT id, type, props FROM nodes WHERE id = ?")
        .get(id) as NodeRow | undefined;
      expect(row, `${id} should exist`).toBeDefined();
      expect(row!.type).toBe("signal");
      expect(JSON.parse(row!.props).sourced).toBe("member-context");
    }
  });

  it("derives adherence decline from 100→50% and sleep from ~6h avg", () => {
    const adh = JSON.parse(
      (sqlite.prepare("SELECT props FROM nodes WHERE id = 'signal-adherence-decline'").get() as {
        props: string;
      }).props,
    );
    expect(adh.from).toBe(100);
    expect(adh.to).toBe(50);
    const sleep = JSON.parse(
      (sqlite.prepare("SELECT props FROM nodes WHERE id = 'signal-sleep-low'").get() as {
        props: string;
      }).props,
    );
    expect(sleep.avg_hours).toBeGreaterThan(5.5);
    expect(sleep.avg_hours).toBeLessThan(6.5);
  });

  it("does NOT create a ferritin-shaping node", () => {
    const ferritin = sqlite
      .prepare("SELECT id FROM nodes WHERE id LIKE '%ferritin%' OR label LIKE '%ferritin%'")
      .all() as { id: string }[];
    expect(ferritin).toHaveLength(0);
  });

  it("wires coach_brief -affects-> each signal", () => {
    const targets = (
      sqlite
        .prepare("SELECT dst FROM edges WHERE src = 'coach_brief' AND type = 'affects'")
        .all() as { dst: string }[]
    ).map((r) => r.dst);
    expect(targets).toEqual(
      expect.arrayContaining([
        "signal-adherence-decline",
        "signal-sleep-low",
        "signal-churn-elevated",
      ]),
    );
  });
});

describe("U1 — roster sample clients (members rows only, NOT in the safety graph)", () => {
  let sqlite: ReturnType<typeof makeSeeded>["sqlite"];

  beforeAll(async () => {
    const seeded = makeSeeded();
    sqlite = seeded.sqlite;
    await seedInto(seeded.db, seeded.sqlite, { offline: true });
  });

  it("seeds 3 members (Jordan + Marcus + Dana) with the expected ids/names", () => {
    const rows = sqlite
      .prepare("SELECT id, name FROM members ORDER BY id")
      .all() as { id: string; name: string }[];
    expect(rows).toHaveLength(3);
    const byId = new Map(rows.map((r) => [r.id, r.name]));
    expect(byId.get("mbr_01HX9JORDAN")).toBe("Jordan Rivera");
    expect(byId.get("mbr_01HX9MARCUS")).toBe("Marcus Lee");
    expect(byId.get("mbr_01HX9DANA")).toBe("Dana Okafor");
  });

  it("each client's data JSON round-trips with the required fields", () => {
    for (const id of ["mbr_01HX9MARCUS", "mbr_01HX9DANA"]) {
      const row = sqlite
        .prepare("SELECT data FROM members WHERE id = ?")
        .get(id) as { data: string };
      const data = JSON.parse(row.data);
      expect(data.profile?.id).toBe(id);
      expect(Array.isArray(data.injuries)).toBe(true);
      expect(data.injuries.length).toBeGreaterThan(0);
      expect(data.labs?.blood_panel).toBeDefined();
      expect(data.labs?.dexa_scan).toBeDefined();
    }
  });

  it("LOAD-BEARING: the safety constraints still resolve EXACTLY Jordan — clients did not touch the graph", () => {
    const graph = KnowledgeGraph.fromDb(sqlite);
    const constraints = buildMemberConstraints(graph);
    // The resolved member is Jordan, and she has exactly her one knee injury —
    // no Marcus shoulder / Dana low-back injury leaked into the constraint set.
    expect(constraints.memberId).toBe("mbr_01HX9JORDAN");
    expect(constraints.injuries).toHaveLength(1);
    expect(constraints.injuries[0].label.toLowerCase()).toMatch(/knee|pfp|patellofemoral/);
  });

  it("the clients added NO injury nodes to the graph (still exactly one member-context injury)", () => {
    const memberInjuries = sqlite
      .prepare(
        "SELECT id FROM nodes WHERE type = 'injury' AND json_extract(props, '$.sourced') = 'member-context'",
      )
      .all() as { id: string }[];
    expect(memberInjuries).toHaveLength(1);
    expect(memberInjuries[0].id).toBe("injury-knee-left-pfp");
    // No shoulder / low-back / lumbar injury node from the sample clients.
    const all = sqlite.prepare("SELECT id FROM nodes WHERE type = 'injury'").all() as {
      id: string;
    }[];
    const leaked = all.find((i) => /shoulder|low.?back|lumbar|dana|marcus/i.test(i.id));
    expect(leaked).toBeUndefined();
  });
});

describe("U2 seed — idempotency / offline", () => {
  it("is idempotent: a second seed leaves the same node/edge counts (no duplication, no network)", async () => {
    const { db, sqlite } = makeSeeded();
    const first = await seedInto(db, sqlite, { offline: true });
    const nodesAfterFirst = (sqlite.prepare("SELECT COUNT(*) AS n FROM nodes").get() as CountRow).n;
    const edgesAfterFirst = (sqlite.prepare("SELECT COUNT(*) AS n FROM edges").get() as CountRow).n;

    const second = await seedInto(db, sqlite, { offline: true });
    const nodesAfterSecond = (sqlite.prepare("SELECT COUNT(*) AS n FROM nodes").get() as CountRow).n;
    const edgesAfterSecond = (sqlite.prepare("SELECT COUNT(*) AS n FROM edges").get() as CountRow).n;

    expect(nodesAfterSecond).toBe(nodesAfterFirst);
    expect(edgesAfterSecond).toBe(edgesAfterFirst);
    expect(second.nodes).toBe(first.nodes);
    expect(second.edges).toBe(first.edges);
    // Both runs took the offline path (no network).
    expect(first.snomedSource).toBe("offline-cache");
    expect(second.snomedSource).toBe("offline-cache");
  });

  it("writes a Float32 embedding blob per concept label", () => {
    const { db, sqlite } = makeSeeded();
    // synchronous wrapper is fine — beforeAll-free single-shot check.
    return seedInto(db, sqlite, { offline: true }).then((res) => {
      const n = (sqlite.prepare("SELECT COUNT(*) AS n FROM embeddings").get() as CountRow).n;
      expect(n).toBe(res.embeddings);
      const row = sqlite.prepare("SELECT dim, vector FROM embeddings LIMIT 1").get() as {
        dim: number;
        vector: Buffer;
      };
      expect(row.dim).toBe(384);
      expect(row.vector.byteLength).toBe(384 * 4);
    });
  });
});
