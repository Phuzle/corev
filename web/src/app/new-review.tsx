import { createContext, lazy, type ReactNode, Suspense, useCallback, useContext, useMemo, useState } from "react";
import type { RunOptions } from "@/lib/client";

/** What the New review dialog opens with: refs (PR links, local refs) and options, e.g. from a rerun. */
export interface NewReviewPrefill {
  refs?: string[];
  options?: RunOptions;
  /** The review being rerun, if any: the dialog shows what changed. */
  from?: string;
}

const Ctx = createContext<{ open: (p?: NewReviewPrefill) => void } | null>(null);
const Dialog = lazy(() => import("@/pages/reviews/new-review-dialog"));

/** Holds the one New review dialog; anything inside can open it with useNewReview(). */
export function NewReviewProvider({ ws, children }: { ws: string; children: ReactNode }) {
  const [state, setState] = useState<{ open: boolean; prefill: NewReviewPrefill; n: number }>({ open: false, prefill: {}, n: 0 });
  const open = useCallback((prefill: NewReviewPrefill = {}) => setState((s) => ({ open: true, prefill, n: s.n + 1 })), []);
  const value = useMemo(() => ({ open }), [open]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {state.n > 0 && (
        <Suspense fallback={null}>
          <Dialog key={state.n} ws={ws} open={state.open} onOpenChange={(o) => setState((s) => ({ ...s, open: o }))} prefill={state.prefill} />
        </Suspense>
      )}
    </Ctx.Provider>
  );
}

export function useNewReview() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useNewReview outside NewReviewProvider");
  return v.open;
}
