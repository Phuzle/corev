import { lazy, type ReactNode, Suspense, useCallback, useMemo, useState } from "react";
import { NewReviewContext, type NewReviewPrefill } from "./new-review-context";

const Dialog = lazy(() => import("@/pages/reviews/new-review-dialog"));

/** Holds the one New review dialog; anything inside can open it with useNewReview(). */
export function NewReviewProvider({ ws, children }: { ws: string; children: ReactNode }) {
  const [state, setState] = useState<{ open: boolean; prefill: NewReviewPrefill; n: number }>({ open: false, prefill: {}, n: 0 });
  const open = useCallback((prefill: NewReviewPrefill = {}) => setState((s) => ({ open: true, prefill, n: s.n + 1 })), []);
  const value = useMemo(() => ({ open }), [open]);
  return (
    <NewReviewContext.Provider value={value}>
      {children}
      {state.n > 0 && (
        <Suspense fallback={null}>
          <Dialog key={state.n} ws={ws} open={state.open} onOpenChange={(o) => setState((s) => ({ ...s, open: o }))} prefill={state.prefill} />
        </Suspense>
      )}
    </NewReviewContext.Provider>
  );
}
