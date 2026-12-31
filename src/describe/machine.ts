// The life of one PR's description (T-22). One row per PR; corev changes the PR only on the
// way into "applied" and "removed".

export const STATES = ["writing", "waiting", "applied", "edited", "kept", "dismissed", "removed", "skipped", "limit", "failed"] as const;
export type DescriptionState = (typeof STATES)[number];

/**
 *   writing    a draft is being written (or waits for CI first)
 *   waiting    a draft waits for someone to apply it
 *   applied    corev's part on the PR is the newest draft
 *   edited     a person changed corev's part: corev stopped, and asks what to do
 *   kept       they chose to keep their words: corev leaves the PR alone until asked by hand
 *   dismissed  someone turned the draft down; the next commits bring a new one
 *              (a draft that would replace a person's words goes back to edited instead)
 *   removed    someone had corev take its part out: left alone until asked by hand
 *   skipped    the PR changes the skill itself, so corev doesn't use it here
 *   limit      the PR's limit is spent; the last version stays
 *   failed     something went wrong; `error` says what
 */
const NEXT: Record<DescriptionState, readonly DescriptionState[]> = {
  writing: ["waiting", "applied", "edited", "kept", "dismissed", "removed", "skipped", "limit", "failed"],
  waiting: ["writing", "applied", "edited", "dismissed"],
  applied: ["writing", "edited", "removed"],
  edited: ["writing", "kept", "applied"],
  kept: ["writing"],
  dismissed: ["writing", "waiting", "removed", "edited"],
  removed: ["writing"],
  skipped: ["writing", "edited", "removed"],
  limit: ["writing", "edited", "removed"],
  failed: ["writing", "waiting", "edited", "removed"],
};

export const canMove = (from: DescriptionState, to: DescriptionState) => NEXT[from].includes(to);

/** What starts a draft. A person asking by hand goes further than an event does. */
export type Cause = "open" | "push" | "comment" | "label" | "person";
const BY_HAND: readonly Cause[] = ["comment", "label", "person"];
export const byHand = (c: Cause) => BY_HAND.includes(c);

/** Why an event starts nothing here, or null when it may. */
export function heldBy(state: DescriptionState | undefined, cause: Cause): string | null {
  if (!state || byHand(cause)) return null;
  if (state === "edited") return "someone edited corev's part: it waits for them to decide";
  if (state === "kept") return "someone chose to keep their own words";
  if (state === "removed") return "corev's part was taken out of this PR";
  return null;
}
