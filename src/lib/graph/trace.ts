/**
 * B-U6 — the observability seam (closes G4).
 *
 * The graph reasons but does not EXPLAIN at runtime: there is no record tying
 * "coach said X" → "resolved to node Y via pass Z" → "traversal walked these
 * edges" → "these exercises were gated." This seam adds that record without
 * coupling to any backend.
 *
 * Adopted from futurefit's per-request trace contextvar: a `TraceSink` interface
 * with a no-op default, recording structured events along the resolve → traverse
 * → gate chain. The non-negotiable property (Risk R5): a sink call can NEVER
 * throw into the request path — every emit is wrapped. A real backend
 * (OTel / Langfuse) is a later drop-in behind this same interface.
 */

/** A structured trace event. `data` is an arbitrary JSON-serializable payload. */
export interface TraceEvent {
  name: string;
  data: Record<string, unknown>;
}

/** The sink interface. A real backend implements `event`; the default is no-op. */
export interface TraceSink {
  event(name: string, data: Record<string, unknown>): void;
}

/** The default sink: records nothing, adds no observable behavior. */
export const NoopTraceSink: TraceSink = {
  event() {
    /* intentionally empty */
  },
};

/**
 * Emit an event to a sink, swallowing ANY error the sink throws. This is the
 * wrapper that makes the seam safe to leave on by default: a broken or slow sink
 * cannot break a resolve, a traversal, or a gate decision.
 */
export function safeEmit(
  sink: TraceSink | undefined,
  name: string,
  data: Record<string, unknown>,
): void {
  if (!sink) return;
  try {
    sink.event(name, data);
  } catch {
    /* a trace sink must never throw into the request path (Risk R5) */
  }
}

/**
 * A recording sink for tests and local debugging — captures every event in
 * order. Not used in production (the default is Noop).
 */
export class RecordingTraceSink implements TraceSink {
  readonly events: TraceEvent[] = [];
  event(name: string, data: Record<string, unknown>): void {
    this.events.push({ name, data });
  }
  /** Events with a given name, for convenient assertions. */
  named(name: string): TraceEvent[] {
    return this.events.filter((e) => e.name === name);
  }
}
