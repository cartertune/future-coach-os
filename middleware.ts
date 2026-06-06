import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE, expectedToken } from "@/src/lib/auth/shared-password";

/**
 * Shared-password gate. COACH·OS has no real auth (mock member), and the deploy
 * is internet-reachable — so a single shared password keeps the agent (which
 * spends the Anthropic budget) and the member data behind a wall.
 *
 * The login route sets an httpOnly `coachos_auth` cookie whose value is the
 * sha256 of the configured password; this middleware lets a request through only
 * when that cookie matches. Everything except the login page, the auth API, the
 * health check, and Next's own assets is gated.
 *
 * The expected cookie value is computed from APP_PASSWORD via Web Crypto (no Node
 * APIs — works on the edge). When APP_PASSWORD is unset the gate is OPEN (local
 * dev convenience); set it in production.
 */

// Paths that must stay reachable without a session.
const PUBLIC_PREFIXES = ["/login", "/api/auth", "/healthz"];

export async function middleware(req: NextRequest) {
  const password = process.env.APP_PASSWORD;
  // No password configured → gate disabled (local dev). In production APP_PASSWORD
  // is set, so this branch never opens the door there.
  if (!password) return NextResponse.next();

  const { pathname } = req.nextUrl;
  if (PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return NextResponse.next();
  }

  const token = req.cookies.get(AUTH_COOKIE)?.value;
  if (token && token === (await expectedToken(password))) {
    return NextResponse.next();
  }

  // Not authenticated → bounce to the login page, remembering where they wanted
  // to go so the login action can send them back.
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname !== "/" ? `?next=${encodeURIComponent(pathname)}` : "";
  return NextResponse.redirect(url);
}

// Run on everything except Next's static assets + the favicon. The PUBLIC_PREFIXES
// check above handles the in-app allow-list; this matcher just keeps the
// middleware off the static pipeline for performance.
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
