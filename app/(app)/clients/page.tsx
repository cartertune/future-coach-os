import { getSqlite } from "@/src/lib/db/client";
import { getGraphKernel } from "@/src/lib/graph/kernel";
import { buildMemberView } from "@/src/lib/artifact/member-view";
import { MemberSpine } from "@/components/build/MemberSpine";
import { ClientRoster, type ClientSummary } from "@/components/clients/ClientRoster";

export const runtime = "nodejs";
// Read live member rows + graph per request (kernel cache still avoids the
// per-request rebuild). The roster + selected panel are server-rendered.
export const dynamic = "force-dynamic";

interface MemberRow {
  id: string;
  name: string;
  data: string;
}

/** A thin roster summary derived from a member's JSON (primary injury + tier). */
function toSummary(row: MemberRow): ClientSummary {
  let injury = "";
  let tier = "";
  try {
    const data = JSON.parse(row.data);
    const first = (data.injuries ?? [])[0];
    injury = first ? String(first.region ?? first.joint ?? "") : "no flags";
    tier = String(data.profile?.tier ?? "");
  } catch {
    injury = "—";
  }
  return { id: row.id, name: row.name, injury, tier };
}

/**
 * Clients page (U3) — the coach's roster. Lists every seeded client; clicking one
 * shows the SAME member side-panel the Build tab renders (MemberSpine), built for
 * that client via the generalized buildMemberView. Selection is URL-driven
 * (`?client=<id>`); the server rebuilds the selected client's view per request.
 */
export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ client?: string }>;
}) {
  const sqlite = getSqlite();
  const { graph } = getGraphKernel(sqlite);

  const rows = sqlite
    .prepare("SELECT id, name, data FROM members ORDER BY name")
    .all() as MemberRow[];

  const { client } = await searchParams;
  // Default to the first client; fall back to the first if the id is unknown.
  const selected = rows.find((r) => r.id === client) ?? rows[0];
  const summaries = rows.map(toSummary);

  // Build the selected client's panel view. Guard the parse — a malformed row
  // must not 500 the whole page (consistent with toSummary's tolerance).
  let selectedView = null;
  if (selected) {
    try {
      selectedView = buildMemberView(graph, JSON.parse(selected.data));
    } catch {
      selectedView = null;
    }
  }

  return (
    <div className="flex-1 overflow-hidden bg-center-bg p-6">
      <span className="text-[9px] uppercase text-mono2" style={{ letterSpacing: "0.2em", fontFamily: "var(--font-mono)" }}>04 / CLIENTS</span>
      <h1 className="mb-1 mt-2 text-[18px] font-extrabold text-ink">Clients</h1>
      <p className="mb-5 text-[11px] text-ink2">
        {summaries.length} clients · select one to open their profile panel.
      </p>
      <div className="grid gap-4" style={{ gridTemplateColumns: "minmax(240px, 320px) 1fr", height: "calc(100% - 86px)" }}>
        {/* LEFT — the roster list. */}
        <ClientRoster clients={summaries} selectedId={selected?.id ?? null} />

        {/* RIGHT — the SAME member spine the Build tab shows, for the selected
            client. railOpen renders the full stacked rail (the richer view that
            suits a dedicated panel column). */}
        <div className="min-h-0 overflow-hidden rounded-md bg-bg" style={{ padding: "0 0 0 4px" }}>
          {selectedView ? (
            <MemberSpine view={selectedView} railOpen />
          ) : (
            <div className="flex h-full items-center justify-center text-[11px] text-ink3">
              No clients yet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
