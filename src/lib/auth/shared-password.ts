/**
 * Shared-password gate primitives, runtime-agnostic (Web Crypto only — works on
 * both the edge middleware and the Node route handler). Keeping these in one
 * module avoids importing the middleware entrypoint into a route, and keeps the
 * cookie name + token derivation in a single place so the two sides never drift.
 */

export const AUTH_COOKIE = "coachos_auth";

/**
 * The cookie value for a given password: sha256("coachos:<password>") as hex. We
 * store this token (not the raw password) so a leaked cookie never reveals the
 * password, and the middleware can verify by recomputing it from APP_PASSWORD.
 */
export async function expectedToken(password: string): Promise<string> {
  const data = new TextEncoder().encode(`coachos:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
