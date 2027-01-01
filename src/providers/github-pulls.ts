import type { Workspace } from "../config";
import { HttpError } from "../exec";
import { ciOf, isBot } from "../prs/next";
import type { CheckState, PrCheck, PrInfo, PrReviewer, PrState, ReviewState } from "../shared/prs";
import { failure, ghRef, githubToken, ownCheck, parseGitHubRef, scopeQuery, send } from "./github";
import type { PullQuery } from "./types";

// GitHub for the PR pages (T-02): one GraphQL search covers a repo's PRs, or the account's
// own PRs and review requests across GitHub; PRs by ref are read 30 to a query. Read only.

const FIELDS = `
fragment F on PullRequest {
  number title url isDraft state createdAt updatedAt mergedAt closedAt
  author { __typename login avatarUrl }
  repository { nameWithOwner }
  baseRefName headRefName headRefOid isCrossRepository headRepository { nameWithOwner }
  additions deletions changedFiles mergeable mergeStateStatus reviewDecision totalCommentsCount
  autoMergeRequest { enabledAt }
  labels(first: 20) { nodes { name } }
  reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login avatarUrl } ... on Team { slug } ... on Bot { login avatarUrl } ... on Mannequin { login avatarUrl } } } }
  latestOpinionatedReviews(first: 20) { nodes { author { login avatarUrl } state } }
  reviewThreads(first: 100) { totalCount nodes { isResolved } }
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { __typename
    ... on CheckRun { name status conclusion detailsUrl startedAt completedAt checkSuite { app { databaseId } workflowRun { workflow { name } } } }
    ... on StatusContext { context state targetUrl createdAt } } } } } } }
}`;

const SEARCH = `
query($q: String!, $first: Int!, $after: String) {
  search(query: $q, type: ISSUE, first: $first, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { ...F }
  }
}
${FIELDS}`;

const PAGE = 50;
const REFS_PER_QUERY = 30;
const STATE_Q: Record<PrState, string> = { open: "is:open", merged: "is:merged", closed: "is:closed is:unmerged" };
const FAIL = new Set(["FAILURE", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);

const graphqlUrl = (host: string) => (host === "github.com" ? "https://api.github.com/graphql" : `https://${host}/api/graphql`);

export interface GraphqlError {
  message: string;
  type?: string;
  path?: (string | number)[];
}

/** One query, with the errors GitHub gave for parts of it. */
export async function graphqlRaw<T>(host: string, auth: string, query: string, variables: Record<string, unknown>): Promise<{ data: T; errors: GraphqlError[] }> {
  const res = await send(host, auth, "POST", graphqlUrl(host), { body: { query, variables } });
  if (!res.ok) throw await failure(res, "POST", "/graphql");
  const j = (await res.json()) as { data?: T; errors?: GraphqlError[] };
  // Partial answers (one repo of many not found) still carry data: keep it.
  if (!j.data) throw new HttpError(502, `GitHub GraphQL: ${(j.errors ?? []).map((e) => e.message).join("; ") || "no data"}`);
  return { data: j.data, errors: j.errors ?? [] };
}

const graphql = async <T>(host: string, auth: string, query: string, variables: Record<string, unknown>): Promise<T> => (await graphqlRaw<T>(host, auth, query, variables)).data;

function checkOf(n: any): PrCheck {
  if (n.__typename === "StatusContext") {
    const state: CheckState = n.state === "SUCCESS" ? "passed" : FAIL.has(n.state) ? "failed" : "running";
    return { name: n.context, state, url: n.targetUrl ?? null, ...(n.createdAt ? { started: n.createdAt } : {}) };
  }
  const workflow = n.checkSuite?.workflowRun?.workflow?.name;
  let state: CheckState = n.status === "IN_PROGRESS" ? "running" : "queued";
  if (n.status === "COMPLETED") {
    if (n.conclusion === "SUCCESS") state = "passed";
    else if (FAIL.has(n.conclusion)) state = "failed";
    else if (n.conclusion === "CANCELLED") state = "cancelled";
    else if (n.conclusion === "SKIPPED") state = "skipped";
    else state = "neutral";
  }
  return {
    name: workflow ? `${workflow} / ${n.name}` : n.name,
    state,
    url: n.detailsUrl ?? null,
    ...(n.startedAt ? { started: n.startedAt } : {}),
    ...(n.completedAt ? { finished: n.completedAt } : {}),
  };
}

const REVIEW: Record<string, PrReviewer["state"]> = { APPROVED: "approved", CHANGES_REQUESTED: "changes", COMMENTED: "commented" };

function reviewOf(n: any): PrInfo["review"] {
  const reviewers: PrReviewer[] = [];
  for (const r of n.latestOpinionatedReviews?.nodes ?? []) {
    const state = REVIEW[r.state];
    if (state && r.author?.login) reviewers.push({ login: r.author.login, avatar: r.author.avatarUrl ?? null, state });
  }
  for (const r of n.reviewRequests?.nodes ?? []) {
    const who = r.requestedReviewer;
    if (!who) continue;
    if (who.__typename === "Team") reviewers.push({ login: who.slug, state: "requested", team: true });
    else if (who.login && !reviewers.some((x) => x.login === who.login)) reviewers.push({ login: who.login, avatar: who.avatarUrl ?? null, state: "requested" });
  }
  let state: ReviewState;
  if (n.reviewDecision === "APPROVED") state = "approved";
  else if (n.reviewDecision === "CHANGES_REQUESTED") state = "changes";
  else if (n.reviewDecision === "REVIEW_REQUIRED") state = "required";
  else if (reviewers.some((r) => r.state === "changes")) state = "changes";
  else if (reviewers.some((r) => r.state === "approved")) state = "approved";
  else if (reviewers.some((r) => r.state === "commented")) state = "commented";
  else state = "none";
  return { state, reviewers };
}

const MERGE_STATE: Record<string, NonNullable<PrInfo["merge_state"]>> = { CLEAN: "clean", HAS_HOOKS: "clean", BEHIND: "behind", BLOCKED: "blocked", UNSTABLE: "unstable" };

/** One GraphQL PullRequest node → PrInfo. `app`: the workspace's own. Exported for tests. */
export function githubPr(host: string, n: any, app?: number): PrInfo {
  const repo: string = n.repository.nameWithOwner;
  const [owner, name] = repo.split("/");
  const contexts = (n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? []).filter((c: any) => !ownCheck(app, c?.name, c?.checkSuite?.app?.databaseId));
  const threads = n.reviewThreads?.nodes ?? [];
  const login = n.author?.login ?? "ghost";
  return {
    ref: ghRef(host, owner, name, n.number),
    key: `github:${repo}`,
    host: "github",
    host_name: host,
    repo,
    number: n.number,
    title: n.title,
    url: n.url ?? null,
    author: login,
    author_avatar: n.author?.avatarUrl ?? null,
    bot: n.author?.__typename === "Bot" || isBot(login),
    draft: !!n.isDraft,
    state: n.state === "MERGED" ? "merged" : n.state === "CLOSED" ? "closed" : "open",
    created: n.createdAt,
    updated: n.updatedAt,
    merged_at: n.mergedAt ?? null,
    closed_at: n.closedAt ?? null,
    base: n.baseRefName ?? "",
    head: n.headRefName ?? "",
    head_repo: n.isCrossRepository ? (n.headRepository?.nameWithOwner ?? "(deleted fork)") : null,
    head_sha: n.headRefOid ?? "",
    labels: (n.labels?.nodes ?? []).map((l: any) => l.name),
    additions: n.additions ?? null,
    deletions: n.deletions ?? null,
    files: n.changedFiles ?? null,
    mergeable: n.mergeable === "CONFLICTING" || n.mergeStateStatus === "DIRTY" ? "conflicts" : n.mergeable === "MERGEABLE" ? "yes" : "unknown",
    merge_state: MERGE_STATE[n.mergeStateStatus] ?? "unknown",
    auto_merge: !!n.autoMergeRequest,
    review: reviewOf(n),
    ci: ciOf(contexts.map(checkOf)),
    comments: n.totalCommentsCount ?? null,
    threads: { total: n.reviewThreads?.totalCount ?? 0, unresolved: threads.filter((t: any) => !t.isResolved).length },
  };
}

/** "owner/repo" or "host/owner/repo". */
function repoOf(w: Workspace, repo: string) {
  const parts = repo.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "").split("/");
  let host = w.github.host;
  if (parts.length === 3 && parts[0].includes(".")) host = parts.shift()!;
  if (parts.length !== 2 || !parts.every((p) => /^[\w.-]+$/.test(p))) throw new HttpError(400, `not a GitHub repo: ${repo} (use owner/repo)`);
  return { host, owner: parts[0], name: parts[1] };
}

export async function githubPulls(w: Workspace, q: PullQuery): Promise<PrInfo[]> {
  let host = w.github.host;
  let auth: string;
  let scope: string;
  if (q.repo) {
    const r = repoOf(w, q.repo);
    host = r.host;
    auth = await githubToken({ ...w, github: { ...w.github, host } }, r.owner, r.name);
    scope = `repo:${r.owner}/${r.name}`;
  } else {
    // Across GitHub only as a person: an app's installation token has no "me".
    if (w.github.actor !== "gh" && w.github.actor !== "token") return [];
    auth = await githubToken(w);
    scope = `${q.who === "requested" ? "review-requested:@me" : "author:@me"} archived:false ${scopeQuery(w)}`.trim();
  }
  const query = `is:pr ${STATE_Q[q.state]} ${scope} sort:updated-desc`;
  const out: PrInfo[] = [];
  let after: string | null = null;
  do {
    type Page = { search: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: any[] } };
    const page: Page = await graphql<Page>(host, auth, SEARCH, { q: query, first: Math.min(PAGE, q.limit), after });
    for (const n of page.search.nodes) if (n?.number) out.push(githubPr(host, n, w.github.app?.id));
    after = page.search.pageInfo.hasNextPage ? page.search.pageInfo.endCursor : null;
  } while (after && out.length < q.limit);
  return out.slice(0, q.limit);
}

/** PRs by ref, any state, 30 to a query (per host and owner, since an app's token is per owner). */
export async function githubPullsByRef(w: Workspace, refs: string[]): Promise<PrInfo[]> {
  const byOwner = new Map<string, { host: string; owner: string; list: { repo: string; number: number }[] }>();
  for (const ref of refs) {
    const r = parseGitHubRef(ref, w.github.host);
    if (!r) continue;
    const k = `${r.host}|${r.owner.toLowerCase()}`;
    const g = byOwner.get(k) ?? { host: r.host, owner: r.owner, list: [] };
    if (!g.list.some((x) => x.repo === r.repo && x.number === r.number)) g.list.push({ repo: r.repo, number: r.number });
    byOwner.set(k, g);
  }
  const out: PrInfo[] = [];
  for (const g of byOwner.values()) {
    const ws = { ...w, github: { ...w.github, host: g.host } };
    const auth = await githubToken(ws, g.owner, g.list[0].repo);
    for (let i = 0; i < g.list.length; i += REFS_PER_QUERY) {
      const chunk = g.list.slice(i, i + REFS_PER_QUERY);
      const byRepo = new Map<string, typeof chunk>();
      for (const x of chunk) byRepo.set(x.repo, [...(byRepo.get(x.repo) ?? []), x]);
      const parts: string[] = [];
      let r = 0;
      for (const [repo, list] of byRepo) {
        const prs = list.map((x) => `p${x.number}: pullRequest(number: ${Number(x.number)}) { ...F }`).join(" ");
        parts.push(`r${r++}: repository(owner: ${JSON.stringify(g.owner)}, name: ${JSON.stringify(repo)}) { ${prs} }`);
      }
      const data = await graphql<Record<string, Record<string, any> | null>>(g.host, auth, `query { ${parts.join("\n")} }\n${FIELDS}`, {});
      for (const repoNode of Object.values(data ?? {})) for (const n of Object.values(repoNode ?? {})) if (n?.number) out.push(githubPr(g.host, n, w.github.app?.id));
    }
  }
  return out;
}
