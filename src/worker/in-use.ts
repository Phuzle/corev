// Reviews something is working on besides a run: posting it, filing its findings, editing it.
// These wait for a git host or tracker and save the review afterwards, so the daily retention
// pass (retention.ts) leaves them alone meanwhile. One worker per tenant, so memory is enough.

import { HttpError } from "../exec";

const held = new Map<string, number>();
const going = new Set<string>();

export const inUse = (review: string) => held.has(review);

/** Runs fn while these reviews are deleted: nothing new starts on them, so no comment goes out for a review that's gone. */
export async function deleting<T>(reviews: string[], fn: () => Promise<T>): Promise<T> {
  for (const r of reviews) going.add(r);
  try {
    return await fn();
  } finally {
    for (const r of reviews) going.delete(r);
  }
}

/** Runs fn while `review` counts as in use. */
export async function using<T>(review: string, fn: () => Promise<T>): Promise<T> {
  if (going.has(review)) throw new HttpError(409, "this review is old enough that corev is deleting it now (data.retention_days)");
  held.set(review, (held.get(review) ?? 0) + 1);
  try {
    return await fn();
  } finally {
    const n = held.get(review)! - 1;
    if (n) held.set(review, n);
    else held.delete(review);
  }
}
