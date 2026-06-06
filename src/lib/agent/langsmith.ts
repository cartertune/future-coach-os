/**
 * LangSmith observability for the coach agent.
 *
 * This is the real backend for the G4 trace seam: when LANGSMITH_TRACING=true and
 * a LANGSMITH_API_KEY is set, every coach `streamText` run — model calls, tool
 * calls, token usage, latency — auto-exports to LangSmith via the AI SDK wrapper
 * (`wrapAISDK` from langsmith/experimental/vercel). No per-call instrumentation:
 * we wrap `streamText` once and `runCoach` uses the wrapped function.
 *
 * Env-gated and fail-open: when tracing is OFF (no key / flag), we return the
 * plain AI SDK `streamText` unchanged, so the agent runs key-free with zero
 * tracing overhead. A wrapper construction failure also falls back to plain
 * streamText — tracing must never break a coach turn (the same never-throws
 * principle as the in-process TraceSink).
 *
 * The key is read from the environment (.env.local, gitignored). It is reused
 * from the futurefit app; this module never logs or echoes it.
 */

import { streamText as baseStreamText } from "ai";

/** True when LangSmith tracing is configured and enabled. */
export function isLangSmithEnabled(): boolean {
  const flag = (process.env.LANGSMITH_TRACING ?? "").toLowerCase();
  const on = flag === "true" || flag === "1";
  return on && !!process.env.LANGSMITH_API_KEY;
}

/**
 * Return a `streamText` to use for the coach agent: the LangSmith-wrapped version
 * when tracing is enabled, otherwise the plain AI SDK one. Lazily wraps so the
 * langsmith dependency is only touched when tracing is on.
 */
export function getTracedStreamText(): typeof baseStreamText {
  if (!isLangSmithEnabled()) return baseStreamText;
  try {
    // Require lazily so a tracing-off process never loads the tracer. The
    // wrapper takes the AI SDK module and returns traced versions of its fns.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { wrapAISDK } = require("langsmith/experimental/vercel") as {
      wrapAISDK: (ai: { streamText: typeof baseStreamText }) => {
        streamText: typeof baseStreamText;
      };
    };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ai = require("ai") as { streamText: typeof baseStreamText };
    const { streamText } = wrapAISDK(ai);
    return streamText;
  } catch (err) {
    // Tracing must never break a coach turn — fall back to the plain stream.
    // eslint-disable-next-line no-console
    console.warn(
      `[langsmith] tracing enabled but the wrapper failed to load (${
        err instanceof Error ? err.message : String(err)
      }); running without LangSmith tracing.`,
    );
    return baseStreamText;
  }
}
