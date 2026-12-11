import type { Workspace } from "../config";
import { HttpError } from "../exec";
import type { Provider } from "../providers/types";
import type { CiReport } from "../shared/ci";
import { ciComment } from "./doctor";

// Posting the CI doctor's suggestions: their own PR comment (own thread), apart from
// the review, with the AI header; once per change. The caller loads and saves the review.

export interface CiPostTarget {
  ref: string;
  provider: string;
  head_sha: string;
  base_sha: string;
  start_sha?: string;
  can_post: boolean;
  ci?: CiReport;
}

/** Why the suggestions can't be posted, or null when they can. */
export function ciPostBlocked(c: CiPostTarget | undefined, values: Record<string, unknown>): { status: number; message: string } | null {
  if (!c) return { status: 400, message: "no such change in this review" };
  if (!c.ci?.suggestions.length) return { status: 409, message: "there are no CI suggestions for this change" };
  if (c.ci.posted) return { status: 409, message: `already posted: ${c.ci.posted.url}` };
  if (!c.can_post) return { status: 400, message: "local changes can't be posted: copy the suggestions instead" };
  if (values["posting.enabled"] === false) return { status: 403, message: "posting is turned off by policy (posting.enabled)" };
  if (values["ci.post_suggestions"] === "off") return { status: 403, message: "posting CI suggestions is turned off by policy (ci.post_suggestions)" };
  const text = JSON.stringify([c.ci.summary, c.ci.suggestions]);
  if (text.includes("«redacted:")) return { status: 400, message: "the suggestions contain a masked secret, so they stay in corev" };
  return null;
}

/** Changes with a CI post in flight, so two clicks (or Post plus with-review) can't post twice. */
const inFlight = new Set<string>();

/** Posts the suggestions as a comment and returns what to store in `ci.posted`. */
export async function postCi(w: Workspace, key: string, c: CiPostTarget, provider: Provider | undefined, values: Record<string, unknown>): Promise<NonNullable<CiReport["posted"]>> {
  const blocked = ciPostBlocked(c, values);
  if (blocked) throw new HttpError(blocked.status, blocked.message);
  if (!provider?.post) throw new HttpError(400, `posting to ${c.provider} isn't supported yet`);
  if (inFlight.has(key)) throw new HttpError(409, "already posting these CI suggestions");
  inFlight.add(key);
  try {
    const who = await provider.whoami(w);
    if (!who) throw new HttpError(401, `not signed in to ${c.provider} in this workspace`);
    const body = ciComment(c.ci!, who.login, c.ci!.model || "unknown model");
    const res = await provider.post(w, { ref: c.ref, head_sha: c.head_sha, base_sha: c.base_sha, start_sha: c.start_sha, body, comments: [] });
    return { url: res.url, at: Date.now(), by: who.login };
  } finally {
    inFlight.delete(key);
  }
}
