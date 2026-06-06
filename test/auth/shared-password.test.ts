import { describe, expect, it } from "vitest";
import { AUTH_COOKIE, expectedToken } from "@/src/lib/auth/shared-password";

/**
 * Shared-password gate primitives. The deploy is internet-reachable with no real
 * auth, so the cookie token must be stable + derived from the password (never the
 * raw password), and the middleware/route must agree on the same derivation.
 */

describe("shared-password token", () => {
  it("derives a stable 64-hex-char sha256 token from a password", async () => {
    const t = await expectedToken("futur3pw");
    expect(t).toMatch(/^[0-9a-f]{64}$/);
    // Deterministic — same password → same token (so the route's set value equals
    // the middleware's expected value).
    expect(await expectedToken("futur3pw")).toBe(t);
  });

  it("is not the raw password (a leaked cookie does not reveal it)", async () => {
    const t = await expectedToken("futur3pw");
    expect(t).not.toContain("futur3pw");
  });

  it("different passwords produce different tokens", async () => {
    expect(await expectedToken("futur3pw")).not.toBe(await expectedToken("wrong"));
  });

  it("exposes a stable cookie name", () => {
    expect(AUTH_COOKIE).toBe("coachos_auth");
  });
});
