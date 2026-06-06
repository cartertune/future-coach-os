import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE, expectedToken } from "@/src/lib/auth/shared-password";

/**
 * Shared-password login. Verifies the submitted password against APP_PASSWORD and,
 * on match, sets the httpOnly `coachos_auth` cookie the proxy checks. The
 * cookie holds the sha256 token (never the raw password), so a leaked cookie does
 * not reveal the password. Pairs with proxy.ts (Next 16 request interceptor).
 *
 * When APP_PASSWORD is unset (local dev), any submit succeeds — the gate is open
 * anyway, so this keeps the login page from blocking local work.
 */

// Web Crypto + cookies — runs fine on the Node runtime; pin it for parity with
// the rest of the app's native-dependent routes.
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const form = await req.formData();
  const password = String(form.get("password") ?? "");
  const next = sanitizeNext(String(form.get("next") ?? "/build"));

  const configured = process.env.APP_PASSWORD;
  const ok = !configured || password === configured;

  if (!ok) {
    // Bounce back to the login page with an error flag (no password echoed).
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?error=1${next !== "/build" ? `&next=${encodeURIComponent(next)}` : ""}`;
    return NextResponse.redirect(url, { status: 303 });
  }

  const res = NextResponse.redirect(new URL(next, req.nextUrl.origin), { status: 303 });
  if (configured) {
    res.cookies.set(AUTH_COOKIE, await expectedToken(configured), {
      httpOnly: true,
      sameSite: "lax",
      secure: req.nextUrl.protocol === "https:",
      path: "/",
      maxAge: 60 * 60 * 24 * 30, // 30 days
    });
  }
  return res;
}

/** Only allow same-origin internal paths as the post-login redirect target. */
function sanitizeNext(next: string): string {
  if (!next.startsWith("/") || next.startsWith("//")) return "/build";
  return next;
}
