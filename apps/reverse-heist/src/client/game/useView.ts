import { useEffect, useState } from "react";
import type { OpView } from "../../sim/views";
import type { OpSource } from "./source";

/**
 * Re-renders the panels when a new snapshot arrives, at most every `minMs`.
 * CCTV feeds and the map draw on their own animation loops, so React only has
 * to keep the controls and readouts current.
 */
export function useView(source: OpSource, minMs = 120): OpView | null {
  const [view, setView] = useState<OpView | null>(() => source.current()?.view ?? null);
  useEffect(() => {
    let last = 0;
    let timer: number | null = null;
    const push = () => {
      timer = null;
      last = performance.now();
      setView(source.current()?.view ?? null);
    };
    const off = source.subscribe(() => {
      const since = performance.now() - last;
      if (since >= minMs) push();
      else if (timer === null) timer = window.setTimeout(push, minMs - since);
    });
    push();
    return () => {
      off();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [source, minMs]);
  return view;
}
