"use client";

import { createContext, useCallback, useContext, useState } from "react";

/**
 * Coordinates the evidence-chip → knowledge-graph-node highlight (U11). An
 * evidence chip (in the drawer or the coach ReAct panel) sets the highlighted
 * node id; the KnowledgeGraphView reads it and applies the `.hl` style, opening
 * the graph view if needed.
 */
interface HighlightCtx {
  highlightedNodeId: string | null;
  graphVisible: boolean;
  highlight: (nodeId: string | null) => void;
  ensureGraphVisible: () => void;
}

const Ctx = createContext<HighlightCtx | null>(null);

export function HighlightProvider({ children }: { children: React.ReactNode }) {
  const [highlightedNodeId, setHighlighted] = useState<string | null>(null);
  const [graphVisible, setGraphVisible] = useState(false);

  const highlight = useCallback((nodeId: string | null) => setHighlighted(nodeId), []);
  const ensureGraphVisible = useCallback(() => setGraphVisible(true), []);

  return (
    <Ctx.Provider value={{ highlightedNodeId, graphVisible, highlight, ensureGraphVisible }}>
      {children}
    </Ctx.Provider>
  );
}

export function useHighlight(): HighlightCtx {
  const ctx = useContext(Ctx);
  if (!ctx) {
    // Safe no-op fallback so components render outside a provider (e.g. tests).
    return {
      highlightedNodeId: null,
      graphVisible: false,
      highlight: () => {},
      ensureGraphVisible: () => {},
    };
  }
  return ctx;
}
