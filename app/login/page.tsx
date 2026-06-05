import Link from "next/link";

/** Mock login (U13). Auth is out of scope — this is a styled placeholder that
 *  links straight into the coach's member view. */
export default function LoginPage() {
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-bg">
      <div className="flex w-[320px] flex-col gap-4 rounded-[18px] border border-seam bg-panel p-8" style={{ borderWidth: "var(--seam-w)", boxShadow: "var(--shadow-pop)" }}>
        <span className="text-[11px] uppercase text-ink" style={{ letterSpacing: "0.22em", fontFamily: "var(--font-mono)" }}>
          COACH<span className="text-accent">·</span>OS
        </span>
        <p className="text-[11px] leading-[1.5] text-ink3">Coach sign-in. (Mock auth — authentication is out of scope for this build.)</p>
        <input className="rounded border border-seam bg-panel2 px-3 py-2 text-[11px] text-ink2 placeholder:text-ink4" style={{ borderWidth: "var(--seam-w)" }} placeholder="coach@future.co" />
        <input className="rounded border border-seam bg-panel2 px-3 py-2 text-[11px] text-ink2 placeholder:text-ink4" style={{ borderWidth: "var(--seam-w)" }} placeholder="••••••••" type="password" />
        <Link
          href="/build"
          className="rounded border px-3 py-2 text-center text-[10px] uppercase text-accent-ink"
          style={{ borderColor: "var(--accent)", background: "rgba(var(--accent-rgb),0.22)", fontFamily: "var(--font-mono)", letterSpacing: "0.14em" }}
        >
          Sign in → Jordan Rivera
        </Link>
      </div>
    </div>
  );
}
