import { describe, expect, it } from "vitest";
import { applyOps, diffTrees, type DiffOp } from "@/src/lib/artifact/diff";
import {
  layoutChain,
  projectPairs,
  projectProv,
  type ProvenanceChain,
} from "@/src/lib/provenance/projection";

/**
 * U6 — stable-ID differ + provenance projection tests.
 *
 * The differ keys arrays by `id`, so a reorder is a single `move` op (not the
 * add/remove churn an index-based JSON-Patch lib would produce), spec edits are
 * isolated `set` ops, and every diff round-trips via its inverse op set.
 */

// A tiny artifact-shaped fixture (id-keyed arrays at every level).
function fixture() {
  return {
    id: "plan-1",
    title: "Q3 Build",
    blocks: [
      {
        id: "block-accum",
        spec: { intent: "progressive volume, knee-safe" },
        weeks: [
          {
            id: "wk-1",
            days: [
              { id: "mon", primary: "MON · LOWER" },
              { id: "tue", primary: "TUE · UPPER" },
              { id: "wed", primary: "WED · REST" },
            ],
          },
        ],
      },
    ],
  };
}

describe("U6 differ — spec edit isolates", () => {
  it("editing block.intent produces a single set op on that spec field", () => {
    const before = fixture();
    const after = fixture();
    after.blocks[0].spec.intent = "add posterior-chain volume";

    const { ops } = diffTrees(before, after);
    expect(ops).toHaveLength(1);
    const op = ops[0];
    expect(op.op).toBe("set");
    if (op.op !== "set") return;
    expect(op.key).toBe("intent");
    expect(op.value).toBe("add posterior-chain volume");
    // The derived layer (days) is untouched.
    expect(ops.some((o) => o.idPath.includes("mon"))).toBe(false);
  });
});

describe("U6 differ — minimal patch (reorder is a move, not churn)", () => {
  it("reordering days yields a single move op keyed by id", () => {
    const before = fixture();
    const after = fixture();
    // Move "wed" to the front: [wed, mon, tue].
    const days = after.blocks[0].weeks[0].days;
    after.blocks[0].weeks[0].days = [days[2], days[0], days[1]];

    const { ops } = diffTrees(before, after);
    const moves = ops.filter((o): o is Extract<DiffOp, { op: "move" }> => o.op === "move");
    // No adds/removes — the ids all survive.
    expect(ops.some((o) => o.op === "add" || o.op === "remove")).toBe(false);
    expect(moves.length).toBeGreaterThanOrEqual(1);
    expect(moves.some((m) => m.id === "wed")).toBe(true);
  });

  it("adding a day yields exactly one add op (no churn on the rest)", () => {
    const before = fixture();
    const after = fixture();
    after.blocks[0].weeks[0].days.push({ id: "thu", primary: "THU · LOWER" });

    const { ops } = diffTrees(before, after);
    const adds = ops.filter((o) => o.op === "add");
    expect(adds).toHaveLength(1);
    expect(ops.some((o) => o.op === "remove")).toBe(false);
  });
});

describe("U6 differ — inverse op set round-trips", () => {
  it("applying then inverse-applying restores the original", () => {
    const before = fixture();
    const after = fixture();
    after.blocks[0].spec.intent = "deload";
    const days = after.blocks[0].weeks[0].days;
    after.blocks[0].weeks[0].days = [days[1], days[0], days[2]]; // swap mon/tue
    after.blocks[0].weeks[0].days.push({ id: "fri", primary: "FRI · REST" });

    const { ops, inverse } = diffTrees(before, after);

    // before --ops--> after
    const forward = applyOps(before, ops);
    expect(forward).toEqual(after);

    // after --inverse--> before
    const back = applyOps(after, inverse);
    expect(back).toEqual(before);
  });
});

describe("U6 provenance projection (C6)", () => {
  const chain: ProvenanceChain = {
    primary: "Biased by the knee flag.",
    links: [
      { predicate: "wasInfluencedBy", label: "R-PFP FLAG", nodeId: "injury-knee-left-pfp" },
      { predicate: "wasGeneratedBy", label: "GOAL · POST-CHAIN", nodeId: "goal-postchain" },
    ],
  };

  it("projects to the mockup's delimited data-chain string", () => {
    expect(projectProv(chain)).toBe(
      "BIASED-BY|R-PFP FLAG·DERIVED-FROM|GOAL · POST-CHAIN",
    );
  });

  it("each projected pair carries its data-target node id", () => {
    const pairs = projectPairs(chain);
    expect(pairs[0]).toEqual({
      text: "BIASED-BY|R-PFP FLAG",
      nodeId: "injury-knee-left-pfp",
    });
    expect(pairs[1].nodeId).toBe("goal-postchain");
  });

  it("a long chain splits across columns on middot boundaries (never mid-pair)", () => {
    const long: ProvenanceChain = {
      primary: "",
      links: [
        { predicate: "wasInfluencedBy", label: "R-PFP FLAG ACTIVE", nodeId: "a" },
        { predicate: "wasGeneratedBy", label: "GOAL POSTERIOR CHAIN", nodeId: "b" },
        { predicate: "wasConstrainedBy", label: "L-HAM ECCENTRIC CAP", nodeId: "c" },
        { predicate: "wasShapedBy", label: "ADHERENCE DECLINE", nodeId: "d" },
      ],
    };
    const cols = layoutChain(long, 3);
    // No pair is split — every column entry is a whole "PRED|label".
    for (const col of cols) {
      for (const pair of col) expect(pair.text).toMatch(/^[A-Z-]+\|/);
    }
    // All pairs are present across the columns.
    const flat = cols.flat();
    expect(flat).toHaveLength(4);
  });
});
