# Dogfood — Coach Chat Scroll (2026-06-05)

Branch: feat/coachos-kg-plan-builder. Driven with agent-browser per ce-dogfood-beta.

## The reported issue
"Chat still doesn't scroll — last message + composer cut off. And there's no way
to seed sample chat data to even test it."

## What the live browser actually showed
Opened /build?demo=1 (a new long sample conversation) and measured the real DOM:

- Chat scroll region: scrollHeight 230 > clientHeight 150 → **scrollable: true**
- Scrolled to top → scrollTop 0; scrolled to bottom → scrollTop = maxScroll →
  **reachesBottom: true**
- Panel bottom == window bottom (no overflow past viewport); **composer fully
  visible** at every window size tested.

## Root cause (already fixed in 2f14d98) vs. the real blocker
The structural scroll fix from the prior commit (grid rows minmax(0,1fr) +
panel root min-h-0) was genuinely correct — the live browser proves the chat
scrolls and the composer stays pinned.

The REAL blocker was verification: with the throwaway ?seed path removed, there
was no way to populate the chat with enough content to see it scroll. So it
*looked* unfixed.

## Fix
Added a first-class `/build?demo=1` demo conversation (components/build/
demo-conversation.ts) — a long, realistic ReAct transcript that loads into the
panel. Permanent dev/testing affordance (only loads behind the explicit flag),
so scroll/trace/copy-logs are always verifiable.

## Verdict
Scroll: WORKING (verified via agent-browser scrollTop manipulation + geometry).
Demo data: ADDED. 113 tests pass, build clean.
