import { getSqlite } from "@/src/lib/db/client";
import { getGraphKernel } from "@/src/lib/graph/kernel";
import { computeModeDisabledIds, readCatalogMode } from "@/src/lib/db/catalog-settings";
import { CatalogModeSwitch } from "@/components/exercises/CatalogModeSwitch";

export const runtime = "nodejs";
// Read live graph state per request. Without this the page prerenders to static
// HTML at build time and a post-build re-seed would serve a frozen catalog. The
// kernel cache still prevents the per-request rebuild (G1) — only the render is
// dynamic.
export const dynamic = "force-dynamic";

/**
 * Exercises page (U13 + global catalog toggle M3) — a real read of the catalog
 * from the seeded graph, with each exercise's muscle/joint/equipment taxonomy and
 * a tier badge (CORE / EXPANDED). A single global switch at the top flips between
 * the original-50 "core" catalog and the full "expanded" one. In core mode the
 * expanded rows are dimmed and the coach won't use them to build or edit plans.
 * Synthetic history entries are excluded (they aren't catalog items).
 */
export default function ExercisesPage() {
  const sqlite = getSqlite();
  // B-U5: the process-cached graph (built once — G1).
  const { graph } = getGraphKernel(sqlite);
  // Mode + the implied out-of-pool set are read live (NOT from the kernel memo)
  // so the page reflects the current state on every load.
  const mode = readCatalogMode(sqlite);
  const disabled = computeModeDisabledIds(graph, mode);
  const exercises = graph
    .nodesOfType("exercise")
    .filter((n) => n.props?.synthetic !== true)
    .sort((a, b) => a.label.localeCompare(b.label));
  const activeCount = exercises.length - exercises.filter((e) => disabled.has(e.id)).length;

  const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);

  return (
    <div className="flex-1 overflow-y-auto bg-center-bg p-6">
      <span className="text-[9px] uppercase text-mono2" style={{ letterSpacing: "0.2em", fontFamily: "var(--font-mono)" }}>03 / EXERCISES</span>
      <h1 className="mb-1 mt-2 text-[18px] font-extrabold text-ink">Exercise Catalog</h1>
      <p className="mb-4 text-[11px] text-ink2">
        {activeCount} of {exercises.length} exercises active · grounded in the movement / clinical knowledge graph. The global switch picks which catalog the coach builds and edits plans from.
      </p>
      <div className="mb-5 flex items-center justify-between rounded border border-seam bg-panel2 px-4 py-3" style={{ borderWidth: "var(--seam-w)" }}>
        <CatalogModeSwitch initialMode={mode} />
        <span className="text-[10px] text-ink3">
          {mode === "core"
            ? "Core: only the original 50 exercises are in play."
            : "Expanded: the full catalog (incl. running & cardio) is in play."}
        </span>
      </div>
      <table className="w-full table-fixed border-collapse border border-seam" style={{ borderWidth: "var(--seam-w)" }}>
        <thead>
          <tr>
            {["Exercise", "Tier", "Muscles", "Joints", "Equipment"].map((h) => (
              <th key={h} className="border-b border-seam bg-panel2 px-3 py-2 text-left text-[9px] font-normal uppercase text-mono2" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.16em" }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {exercises.map((ex) => {
            const isOff = disabled.has(ex.id);
            const tier = ex.props?.tier === "core" ? "CORE" : "EXPANDED";
            return (
              <tr key={ex.id} className={`hover:bg-panel2 ${isOff ? "opacity-40" : ""}`}>
                <td className="border-b border-seam2 px-3 py-2 text-[12px] font-medium text-ink">{ex.label}</td>
                <td className="border-b border-seam2 px-3 py-2">
                  <span
                    className={`text-[8px] uppercase ${tier === "CORE" ? "text-accent-ink" : "text-ink4"}`}
                    style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.1em" }}
                  >
                    {tier}
                  </span>
                </td>
                <td className="border-b border-seam2 px-3 py-2 text-[10px] text-ink2">{arr(ex.props.muscle_groups).join(", ")}</td>
                <td className="border-b border-seam2 px-3 py-2 text-[10px] text-ink3">{arr(ex.props.joints_loaded).join(", ")}</td>
                <td className="border-b border-seam2 px-3 py-2 text-[10px] text-ink3" style={{ fontFamily: "var(--font-mono)" }}>{arr(ex.props.equipment_required).join(", ")}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
