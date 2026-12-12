import type { IssueLink, IssueTracker } from "@shared/issues";
import { guessBrand } from "@/components/brand-icon";
import { useWsQuery } from "@/lib/client";

// Issue trackers as the review page and the Integrations pages see them.

export const TRACKER_NAME: Record<string, string> = { jira: "Jira", linear: "Linear", github_issues: "GitHub Issues", gitlab_issues: "GitLab Issues" };
export const trackerBrand = (kind: string | null | undefined) => guessBrand(TRACKER_NAME[kind ?? ""] ?? kind ?? "");

/** Links of every finding of a review, by finding id. */
export function useIssueLinks(ws: string, review: string) {
  const q = useWsQuery<IssueLink[]>(ws, `/reviews/${review}/issues`, { key: ["reviews", review, "issues"], staleTime: 30_000 });
  const byFinding = new Map<string, IssueLink[]>();
  for (const l of q.data ?? []) byFinding.set(l.finding_id, [...(byFinding.get(l.finding_id) ?? []), l]);
  return { ...q, byFinding };
}

export const useTrackers = (ws: string, enabled = true) => useWsQuery<IssueTracker[]>(ws, "/issues/trackers", { key: ["issues", "trackers"], staleTime: 60_000, enabled });
