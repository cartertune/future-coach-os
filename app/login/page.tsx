/**
 * Shared-password login (deploy hardening). COACH·OS has no real auth; this form
 * gates the internet-reachable deploy behind one shared password (APP_PASSWORD).
 * It POSTs to /api/auth/login, which verifies the password and sets the
 * httpOnly cookie the middleware checks. When APP_PASSWORD is unset (local dev)
 * any password works and the gate is open.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const { error, next } = await searchParams;
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-bg">
      <form
        method="POST"
        action="/api/auth/login"
        className="flex w-[320px] flex-col gap-4 rounded-[18px] border border-seam bg-panel p-8"
        style={{ borderWidth: "var(--seam-w)", boxShadow: "var(--shadow-pop)" }}
      >
        <span className="text-[11px] uppercase text-ink" style={{ letterSpacing: "0.22em", fontFamily: "var(--font-mono)" }}>
          COACH<span className="text-accent">·</span>OS
        </span>
        <p className="text-[11px] leading-[1.5] text-ink3">Coach sign-in. Enter the shared access password.</p>
        {next ? <input type="hidden" name="next" value={next} /> : null}
        <input
          name="password"
          type="password"
          required
          autoFocus
          autoComplete="current-password"
          className="rounded border border-seam bg-panel2 px-3 py-2 text-[11px] text-ink2 placeholder:text-ink4"
          style={{ borderWidth: "var(--seam-w)" }}
          placeholder="Access password"
        />
        {error ? (
          <p className="text-[10px] text-[var(--st-flag)]" style={{ fontFamily: "var(--font-mono)" }}>
            Incorrect password — try again.
          </p>
        ) : null}
        <button
          type="submit"
          className="cursor-pointer rounded border px-3 py-2 text-center text-[10px] uppercase text-accent-ink"
          style={{ borderColor: "var(--accent)", background: "rgba(var(--accent-rgb),0.22)", fontFamily: "var(--font-mono)", letterSpacing: "0.14em" }}
        >
          Sign in → Jordan Rivera
        </button>
      </form>
    </div>
  );
}
