import { createContext, useContext } from "react";
import type { RunOptions } from "@/lib/client";

/** What the New review dialog opens with: refs (PR links, local refs) and options, e.g. from a rerun. */
export interface NewReviewPrefill {
  refs?: string[];
  options?: RunOptions;
  /** The review being rerun, if any: the dialog shows what changed. */
  from?: string;
}

// In its own module (no components), so hot reloads of the provider keep the same context.
export const NewReviewContext = createContext<{ open: (p?: NewReviewPrefill) => void } | null>(null);

export function useNewReview() {
  const v = useContext(NewReviewContext);
  if (!v) throw new Error("useNewReview outside NewReviewProvider");
  return v.open;
}
