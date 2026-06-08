import { getSqlite } from "@/src/lib/db/client";
import { getGraphKernel } from "@/src/lib/graph/kernel";
import { readDisabledExerciseIds } from "@/src/lib/db/exercise-settings";
import { ExerciseToggle } from "@/components/exercises/ExerciseToggle";

export const runtime = "nodejs";
// Read live graph state per request. Without this the page prerenders to static
// HTML at build time and a post-build re-seed would serve a frozen catalog. The
// kernel cache still prevents the per-request rebuild (G1) — only the render is
// dynamic.
export const dynamic = "force-dynamic";

/**
 * Exercises page (U13 + catalog toggles U7) — a real read of the catalog from the
 * seeded graph, with each exercise's muscle/joint/equipment taxonomy and an on/off
 * toggle. Disabled exercises are dimmed and the agent will not use them to build or
 * edit plans. Synthetic history entries are excluded (they aren't catalog items).
 */
export default function ExercisesPage() {
  const sqlite = getSqlite();
  // B-U5: the process-cached graph (built once — G1).
  const { graph } = getGraphKernel(sqlite);
  // The disabled set is read live (NOT from the kernel memo) so the column
  // reflects the current state on every load.
  const disabled = readDisabledExerciseIds(sqlite);
  const exercises = graph
    .nodesOfType("exercise")
    .filter((n) => n.props?.synthetic !== true)
    .sort((a, b) => a.label.localeCompare(b.label));
  const enabledCount = exercises.length - exercises.filter((e) => disabled.has(e.id)).length;

  const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);

  return (
    <div className="flex-1 overflow-y-auto bg-center-bg p-6">
      <span className="text-[9px] uppercase text-mono2" style={{ letterSpacing: "0.2em", fontFamily: "var(--font-mono)" }}>03 / EXERCISES</span>
      <h1 className="mb-1 mt-2 text-[18px] font-extrabold text-ink">Exercise Catalog</h1>
      <p className="mb-5 text-[11px] text-ink2">
        {enabledCount} of {exercises.length} enabled · grounded in the movement / clinical knowledge graph. Toggle an exercise off and the coach won&apos;t use it to build or edit plans.
      </p>
      <table className="w-full table-fixed border-collapse border border-seam" style={{ borderWidth: "var(--seam-w)" }}>
        <thead>
          <tr>
            {["Exercise", "Muscles", "Joints", "Equipment", "Status"].map((h) => (
              <th key={h} className="border-b border-seam bg-panel2 px-3 py-2 text-left text-[9px] font-normal uppercase text-mono2" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.16em" }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {exercises.map((ex) => {
            const isOff = disabled.has(ex.id);
            return (
              <tr key={ex.id} className={`hover:bg-panel2 ${isOff ? "opacity-45" : ""}`}>
                <td className="border-b border-seam2 px-3 py-2 text-[12px] font-medium text-ink">{ex.label}</td>
                <td className="border-b border-seam2 px-3 py-2 text-[10px] text-ink2">{arr(ex.props.muscle_groups).join(", ")}</td>
                <td className="border-b border-seam2 px-3 py-2 text-[10px] text-ink3">{arr(ex.props.joints_loaded).join(", ")}</td>
                <td className="border-b border-seam2 px-3 py-2 text-[10px] text-ink3" style={{ fontFamily: "var(--font-mono)" }}>{arr(ex.props.equipment_required).join(", ")}</td>
                <td className="border-b border-seam2 px-3 py-2">
                  <ExerciseToggle exerciseId={ex.id} initialEnabled={!isOff} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
