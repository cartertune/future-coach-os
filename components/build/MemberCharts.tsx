"use client";

/**
 * Member charts (U12) — the PRD Copilot's chart surface, folded into the coach
 * panel. Renders Jordan's real data: adherence trend (100→50%), sleep last-7-day
 * average, churn risk + reasons, and the morning brief. All from the seeded
 * member context (passed as plain JSON), never invented.
 */

export interface MemberChartsData {
  adherence: { weekOf: string; pct: number }[];
  adherenceTrend: string;
  sleep: number[];
  churn: { level: string; reasons: string[] };
  brief: { type: string; text: string }[];
}

export function MemberCharts({ data }: { data: MemberChartsData }) {
  const sleepAvg =
    data.sleep.length > 0
      ? (data.sleep.reduce((a, b) => a + b, 0) / data.sleep.length).toFixed(1)
      : "—";
  const maxPct = 100;

  return (
    <div className="flex flex-shrink-0 flex-col gap-3 border-b border-seam2 p-2.5">
      {/* Adherence trend */}
      <div>
        <Label>ADHERENCE · {data.adherenceTrend.toUpperCase()}</Label>
        <div className="mt-1.5 flex items-end gap-1" style={{ height: 36 }}>
          {data.adherence.map((a) => (
            <div key={a.weekOf} className="flex flex-1 flex-col items-center gap-1" title={`${a.weekOf}: ${a.pct}%`}>
              <div className="flex w-full items-end" style={{ height: 28 }}>
                <div
                  className="w-full"
                  style={{
                    height: `${(a.pct / maxPct) * 100}%`,
                    background: a.pct <= 50 ? "var(--accent)" : "var(--ink4)",
                  }}
                />
              </div>
              <span className="text-[7px] text-ink4" style={{ fontFamily: "var(--font-mono)" }}>{a.pct}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Sleep + churn */}
      <div className="flex items-center justify-between">
        <div>
          <Label>SLEEP · 7-DAY AVG</Label>
          <div className="text-[15px] text-ink" style={{ fontFamily: "var(--font-mono)" }}>{sleepAvg}h</div>
        </div>
        <div className="text-right">
          <Label>CHURN RISK</Label>
          <span className="inline-flex rounded border px-[5px] py-0.5 text-[9px] uppercase" style={{ color: "var(--st-elevated)", borderColor: "var(--st-elevated-br)", fontFamily: "var(--font-mono)" }}>
            {data.churn.level}
          </span>
        </div>
      </div>

      {/* Morning brief */}
      <div>
        <Label>MORNING BRIEF</Label>
        <div className="mt-1 flex flex-col gap-1">
          {data.brief.map((b, i) => (
            <div key={i} className="flex gap-1.5 text-[10px] leading-[1.35] text-ink2">
              <span className="text-accent">{b.type === "celebrate" ? "★" : "⚠"}</span>
              <span>{b.text}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-[8px] uppercase text-mono2" style={{ fontFamily: "var(--font-mono)", letterSpacing: "0.16em" }}>
      {children}
    </span>
  );
}
