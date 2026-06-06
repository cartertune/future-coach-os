import { getSqlite } from "@/src/lib/db/client";
import { getGraphKernel } from "@/src/lib/graph/kernel";

export const runtime = "nodejs";
// Read live graph state per request. Without this the page prerenders to static
// HTML at build time and a post-build re-seed would serve a frozen catalog. The
// kernel cache still prevents the per-request rebuild (G1) — only the render is
// dynamic.
export const dynamic = "force-dynamic";

/**
 * Exercises page (U13) — a real read of the 50-exercise catalog from the seeded
 * graph, with each exercise's muscle/joint/equipment taxonomy. Synthetic history
 * entries are excluded (they aren't part of the catalog).
 */
export default function ExercisesPage() {
  const sqlite = getSqlite();
  // B-U5: the process-cached graph (built once — G1).
  const { graph } = getGraphKernel(sqlite);
  const exercises = graph
    .nodesOfType("exercise")
    .filter((n) => n.props?.synthetic !== true)
    .sort((a, b) => a.label.localeCompare(b.label));

  const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);

  return (
    <div className="flex-1 overflow-y-auto bg-center-bg p-6">
      <span className="text-[9px] uppercase text-mono2" style={{ letterSpacing: "0.2em", fontFamily: "var(--font-mono)" }}>03 / EXERCISES</span>
      <h1 className="mb-1 mt-2 text-[18px] font-extrabold text-ink">Exercise Catalog</h1>
      <p className="mb-5 text-[11px] text-ink2">{exercises.length} exercises · grounded in the movement / clinical knowledge graph.</p>
      <table className="w-full table-fixed border-collapse border border-seam" style={{ borderWidth: "var(--seam-w)" }}>
        <thead>
          <tr>
            {["Exercise", "Muscles", "Joints", "Equipment"].map((h) => (
              <th key={h} className="border-b border-seam bg-panel2 px-3 py-2 text-left text-[9px] font-normal uppercase text-mono2" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.16em" }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {exercises.map((ex) => (
            <tr key={ex.id} className="hover:bg-panel2">
              <td className="border-b border-seam2 px-3 py-2 text-[12px] font-medium text-ink">{ex.label}</td>
              <td className="border-b border-seam2 px-3 py-2 text-[10px] text-ink2">{arr(ex.props.muscle_groups).join(", ")}</td>
              <td className="border-b border-seam2 px-3 py-2 text-[10px] text-ink3">{arr(ex.props.joints_loaded).join(", ")}</td>
              <td className="border-b border-seam2 px-3 py-2 text-[10px] text-ink3" style={{ fontFamily: "var(--font-mono)" }}>{arr(ex.props.equipment_required).join(", ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
