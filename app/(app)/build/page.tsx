import { Suspense } from "react";
import { getSqlite } from "@/src/lib/db/client";
import { getGraphKernel } from "@/src/lib/graph/kernel";
import { computeModeDisabledIds, readCatalogMode } from "@/src/lib/db/catalog-settings";
import { ACTIVE_MEMBER_ID } from "@/src/lib/db/member-ids";
import { buildJordanPlan } from "@/src/lib/artifact/build-plan";
import { ensurePlan, listPlans } from "@/src/lib/db/plan-store";
import { buildMemberView } from "@/src/lib/artifact/member-view";
import { constraintsInScope } from "@/src/lib/safety/safety-filter";
import { BuildShell } from "@/components/build/BuildShell";
import { PlanStartScreen } from "@/components/build/PlanStartScreen";
import type { Zoom } from "@/store/artifact-store";

// better-sqlite3 is native — pin the Node runtime.
export const runtime = "nodejs";

/**
 * The Build page (U10). An async Server Component that reads the seeded graph +
 * builds Jordan's periodized plan, computes the per-zoom CONSTRAINTS counts from
 * the safety layer (C3), and hands PLAIN JSON to the client shell (Risk R9 — no
 * Map/Set/Date/class crosses the boundary; Plan is plain JSON, graph is consumed
 * server-side only).
 */
export default async function BuildPage({
  searchParams,
}: {
  searchParams: Promise<{ zoom?: string; plan?: string }>;
}) {
  const params = await searchParams;
  const initialZoom = (["plan", "block", "week", "day"].includes(params.zoom ?? "")
    ? params.zoom
    : "day") as Zoom;
  const planId = params.plan;

  const sqlite = getSqlite();
  // B-U5: graph/resolver/constraints from the process-cached kernel (built once,
  // not rebuilt per page load — G1).
  const { graph, constraints, resolver } = getGraphKernel(sqlite);

  // No ?plan= param: show the start screen (create-from-scratch or open-existing).
  if (!planId) {
    // The active member's plans. (Plans are keyed by member_id; only the active
    // member has plan rows today, but pin the id so adding clients can't shift it.)
    const existingPlans = listPlans(sqlite, ACTIVE_MEMBER_ID);
    return (
      <Suspense fallback={null}>
        <PlanStartScreen existingPlans={existingPlans} />
      </Suspense>
    );
  }

  // A-U3: read the PERSISTED plan when one exists; materialize + persist it once
  // on first load. After this, an applied edit (via the Server Action) survives a
  // reload because the page reads the saved row, not a fresh generation. The
  // generator (buildJordanPlan) is now the bootstrap, not the per-load source.
  const plan = ensurePlan(
    sqlite,
    planId,
    () =>
      planId === "plan-jordan-q3"
        ? buildJordanPlan({ graph, constraints, resolver, disabledIds: computeModeDisabledIds(graph, readCatalogMode(sqlite)) })
        : (() => { throw new Error(`No builder for plan id "${planId}"`); })(),
  );

  // Member spine view (injuries/labs/signals/history + KG subgraph), built from
  // the seeded member context — plain JSON for the client boundary. Select the
  // active member by id (the members table now also holds roster clients, KTD-6).
  const memberRow = sqlite
    .prepare("SELECT data FROM members WHERE id = ?")
    .get(ACTIVE_MEMBER_ID) as { data: string } | undefined;
  const member = memberRow ? JSON.parse(memberRow.data) : {};
  const memberView = buildMemberView(graph, member);

  // Charts data for the coach panel (PRD Copilot), from Jordan's real context.
  const adherence = (member.adherence ?? {}) as { weekly_completion_pct?: { week_of: string; pct: number }[]; trend?: string };
  const churn = ((member.coach_brief ?? {}) as { churn_risk?: { level: string; reasons: string[] } }).churn_risk;
  const briefTasks = ((member.coach_brief ?? {}) as { morning_tasks?: { type: string; text: string }[] }).morning_tasks ?? [];
  const charts = {
    adherence: (adherence.weekly_completion_pct ?? []).map((a) => ({ weekOf: a.week_of, pct: a.pct })),
    adherenceTrend: adherence.trend ?? "",
    sleep: ((member.biomarkers ?? {}) as { sleep_hours_last_7_days?: number[] }).sleep_hours_last_7_days ?? [],
    churn: churn ?? { level: "—", reasons: [] },
    brief: briefTasks.map((t) => ({ type: t.type, text: t.text })),
  };

  // Per-zoom constraint counts (computed, not hardcoded — C3). PLAN = all active;
  // the deeper levels scope to the current block/week/day's exercise ids.
  const curBlock = plan.blocks.find((b) => b.isCurrent) ?? plan.blocks[0];
  const curWeek = curBlock?.weeks.find((w) => w.isCurrent) ?? curBlock?.weeks[0];
  const curDay = curWeek?.days.find((d) => d.isFlagged) ?? curWeek?.days[0];
  const constraintCounts: Record<Zoom, number> = {
    plan: constraintsInScope(graph, constraints),
    block: constraintsInScope(
      graph,
      constraints,
      curBlock?.weeks.flatMap((w) => w.days.flatMap((d) => d.exercises.map((e) => e.exerciseId))) ?? [],
    ),
    week: constraintsInScope(
      graph,
      constraints,
      curWeek?.days.flatMap((d) => d.exercises.map((e) => e.exerciseId)) ?? [],
    ),
    day: constraintsInScope(graph, constraints, curDay?.exercises.map((e) => e.exerciseId) ?? []),
  };

  return (
    <Suspense fallback={null}>
      <BuildShell plan={plan} planId={planId} memberView={memberView} charts={charts} constraintCounts={constraintCounts} initialZoom={initialZoom} />
    </Suspense>
  );
}
