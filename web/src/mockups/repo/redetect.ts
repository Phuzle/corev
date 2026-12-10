// Re-detect: a short running state, then "no changes" or "N changes".
// `outcomes` cycles on each press, so a screen can show both results.
import { useEffect, useRef, useState } from "react";

export type RedetectState = { phase: "idle" } | { phase: "running" } | { phase: "done"; changes: number };

export function useRedetect(outcomes: number[]) {
  const [state, setState] = useState<RedetectState>({ phase: "idle" });
  const runs = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const run = () => {
    if (state.phase === "running") return;
    const changes = outcomes[runs.current % outcomes.length] ?? 0;
    runs.current += 1;
    setState({ phase: "running" });
    timer.current = window.setTimeout(() => setState({ phase: "done", changes }), 1400);
  };

  return { state, run };
}
