import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { beforeAll, describe, expect, it } from "vitest";
import { createMemoryDb } from "@/src/lib/db/client";
import { seedInto } from "@/src/lib/db/seed";
import { KnowledgeGraph } from "@/src/lib/graph/knowledge-graph";
import { buildMemberConstraints } from "@/src/lib/safety/constraints";
import { createResolver } from "@/src/lib/graph/resolver";
import { getOfflineEmbedder } from "@/src/lib/graph/embeddings";
import { buildJordanPlan } from "@/src/lib/artifact/build-plan";
import { buildViewContext, type ViewState } from "@/src/lib/artifact/view-context";
import type { Plan } from "@/src/lib/artifact/model";

/**
 * The view-context string is the agent's ONLY handle on "what the coach is
 * looking at." The load-bearing fix: at WEEK (and BLOCK) zoom it must expose REAL
 * day ids. Before this, week zoom listed only the week label, so the agent had no
 * day to target and hallucinated `wk3-thursday` — and the apply 404'd with "day
 * wk3-thursday not found". This asserts every day's real id is present at week
 * zoom (and every week's id at block zoom).
 */

const MIGRATIONS = fileURLToPath(new URL("../../src/lib/db/migrations", import.meta.url));

let plan: Plan;

beforeAll(async () => {
  const { db, sqlite } = createMemoryDb();
  migrate(db, { migrationsFolder: MIGRATIONS });
  await seedInto(db, sqlite, { offline: true });
  const graph = KnowledgeGraph.fromDb(sqlite);
  const constraints = buildMemberConstraints(graph);
  const resolver = createResolver({ graph, embeddings: [], embedder: getOfflineEmbedder() });
  plan = buildJordanPlan({ graph, constraints, resolver });
});

const baseView = (zoom: ViewState["zoom"]): ViewState => ({
  zoom,
  scope: { blockId: null, weekId: null, dayId: null },
  selectedId: null,
});

function currentWeek(p: Plan) {
  const block = p.blocks.find((b) => b.isCurrent) ?? p.blocks[0];
  return block.weeks.find((w) => w.isCurrent) ?? block.weeks[0];
}

describe("buildViewContext — WEEK zoom exposes day ids", () => {
  it("lists every day of the focused week with its real id", () => {
    const ctx = buildViewContext(plan, baseView("week"));
    const week = currentWeek(plan);
    expect(week.days.length).toBeGreaterThan(0);
    for (const day of week.days) {
      expect(ctx).toContain(`id="${day.id}"`);
    }
  });

  it("exposes the real block-scoped Thursday id (the hallucination this fixes)", () => {
    const ctx = buildViewContext(plan, baseView("week"));
    const week = currentWeek(plan);
    const thu = week.days.find((d) => d.weekday === "Thu")!;
    expect(thu.id).toMatch(/-wk\d+-thu$/); // block-scoped, e.g. block-02-…-wk3-thu
    expect(ctx).toContain(`id="${thu.id}"`);
    // It must NOT instead surface the bare guessed token.
    expect(ctx).not.toContain('id="wk3-thursday"');
  });

  it("marks rest/empty days so the agent doesn't edit a session-less day", () => {
    const ctx = buildViewContext(plan, baseView("week"));
    // Jordan's plan rests on Tue/Fri (no training session). The week context
    // should annotate at least one day as having no session.
    expect(ctx.toLowerCase()).toMatch(/no session|rest day/);
  });
});

describe("buildViewContext — BLOCK zoom exposes week ids", () => {
  it("lists every week of the focused block with its real id", () => {
    const ctx = buildViewContext(plan, baseView("block"));
    const block = plan.blocks.find((b) => b.isCurrent) ?? plan.blocks[0];
    for (const week of block.weeks) {
      expect(ctx).toContain(`id="${week.id}"`);
    }
  });
});

describe("buildViewContext — DAY zoom still lists exercise ids (unchanged)", () => {
  it("includes each exercise instance id on the focused day", () => {
    const ctx = buildViewContext(plan, baseView("day"));
    const week = currentWeek(plan);
    const day = week.days.find((d) => d.isFlagged) ?? week.days[0];
    for (const ex of day.exercises) {
      expect(ctx).toContain(`id="${ex.id}"`);
    }
  });
});
