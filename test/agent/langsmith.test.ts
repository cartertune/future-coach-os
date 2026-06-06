import { afterEach, describe, expect, it, vi } from "vitest";
import { streamText } from "ai";
import { getTracedStreamText, isLangSmithEnabled } from "@/src/lib/agent/langsmith";

/**
 * LangSmith gating tests. Tracing is env-gated and fail-open: when off, the agent
 * uses the plain AI SDK streamText (no dependency loaded, no overhead); when on,
 * it uses the LangSmith-wrapped streamText. The agent's behavior is identical
 * either way — tracing is observe-only and must never break a coach turn.
 */

const ORIGINAL = {
  tracing: process.env.LANGSMITH_TRACING,
  key: process.env.LANGSMITH_API_KEY,
};

afterEach(() => {
  process.env.LANGSMITH_TRACING = ORIGINAL.tracing;
  process.env.LANGSMITH_API_KEY = ORIGINAL.key;
  vi.restoreAllMocks();
});

describe("isLangSmithEnabled", () => {
  it("is false when the flag is unset", () => {
    delete process.env.LANGSMITH_TRACING;
    expect(isLangSmithEnabled()).toBe(false);
  });

  it("is false when the flag is on but no key is set", () => {
    process.env.LANGSMITH_TRACING = "true";
    delete process.env.LANGSMITH_API_KEY;
    expect(isLangSmithEnabled()).toBe(false);
  });

  it("is true only when the flag is on AND a key is set", () => {
    process.env.LANGSMITH_TRACING = "true";
    process.env.LANGSMITH_API_KEY = "lsv2_pt_test";
    expect(isLangSmithEnabled()).toBe(true);
  });
});

describe("getTracedStreamText", () => {
  it("returns the PLAIN streamText when tracing is off", () => {
    delete process.env.LANGSMITH_TRACING;
    expect(getTracedStreamText()).toBe(streamText);
  });

  it("returns a wrapped function (not the plain one) when tracing is on", () => {
    process.env.LANGSMITH_TRACING = "true";
    process.env.LANGSMITH_API_KEY = "lsv2_pt_test";
    const traced = getTracedStreamText();
    expect(typeof traced).toBe("function");
    expect(traced).not.toBe(streamText); // it's the LangSmith-wrapped version
  });
});
