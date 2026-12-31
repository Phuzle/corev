import type { Workspace } from "../config";
import { HttpError } from "../exec";
import { broken, type HostPanel, type HostReviewer, type HostThread, LIMITS, listOf, ok, part, rulesOf } from "../prs/panel";
import type { PanelList, PanelPart, PanelRules, PrInfo } from "../shared/prs";
import { githubToken, parseGitHubRef } from "./github";
import { graphqlRaw, type GraphqlError } from "./github-pulls";

// GitHub for the review panel: one GraphQL query, and a second one when a PR has more than
// 100 review threads. GitHub can refuse single fields (a token without the permission), so
// each part looks for its own error. Read only.

const PAGE = 100;
const THREADS = `reviewThreads(first: ${PAGE}, after: $after) { totalCount pageInfo { hasNextPage endCursor }
    nodes { id isResolved path line originalLine comments(first: 1) { nodes { url bodyText author { login } } } } }`;
const WHO = "__typename ... on User { login } ... on Team { slug } ... on Bot { login } ... on Mannequin { login }";
const query = (fields: string) => `
query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${fields} } }
}`;
const FIRST = query(`headRefOid reviewDecision
  reviewRequests(first: ${LIMITS.people}) { totalCount nodes { requestedReviewer { ${WHO} } } }
  latestOpinionatedReviews(first: ${LIMITS.people}) { totalCount nodes { state url author { __typename login } commit { oid } } }
  latestReviews(first: ${LIMITS.people}) { totalCount nodes { state url author { __typename login } } }
  ${THREADS}`);
const MORE = query(THREADS);

const REFUSED = new Set(["FORBIDDEN", "INSUFFICIENT_SCOPES", "NOT_FOUND"]);
const SOURCE = "From GitHub's branch rules. GitHub says if a review is still required, not how many.";

/** GitHub's error for one field (or for the whole PR), or null. */
function errorFor(errors: GraphqlError[], fields: string[]): HttpError | null {
  const e = errors.find((x) => !x.path || x.path.length <= 2 || fields.some((f) => x.path!.includes(f)));
  return e ? new HttpError(REFUSED.has(e.type ?? "") || /not accessible|not authorized/i.test(e.message) ? 403 : 502, `GitHub: ${e.message}`) : null;
}

export async function githubPanel(w: Workspace, pr: PrInfo): Promise<HostPanel> {
  const r = parseGitHubRef(pr.ref, w.github.host);
  if (!r) throw new HttpError(400, `not a GitHub pull request: ${pr.ref}`);
  const vars = { owner: r.owner, name: r.repo, number: r.number };
  const ask = async (q: string, after: string | null) => {
    const auth = await githubToken({ ...w, github: { ...w.github, host: r.host } }, r.owner, r.repo);
    const { data, errors } = await graphqlRaw<{ repository: { pullRequest: any } | null }>(r.host, auth, q, { ...vars, after });
    return { node: data?.repository?.pullRequest ?? null, errors };
  };
  const first = ask(FIRST, null);
  /** One part, from its own fields of the first query. */
  const from = <T>(fields: string[], read: (node: any) => PanelPart<T> | Promise<PanelPart<T>>) =>
    part<T>(async () => {
      const { node, errors } = await first;
      const err = errorFor(errors, fields);
      if (!node || (err && fields.some((f) => node[f] == null))) return broken(err ?? new HttpError(404, `GitHub: ${pr.ref} wasn't found, or the token can't see it`));
      return read(node);
    });
  const [people, rules, threads] = await Promise.all([
    from(["reviewRequests", "latestOpinionatedReviews", "latestReviews"], (n) => ok(peopleOf(n))),
    from(["reviewDecision"], (n) => rulesFor(pr, n.reviewDecision)),
    from(["reviewThreads"], async (n) => ok(await threadsOf(n.reviewThreads, (after) => ask(MORE, after).then((x) => x.node?.reviewThreads)))),
  ]);
  return { people, rules, threads };
}

/** A person's latest approval or change request counts, even when they commented after it. */
function peopleOf(n: any): PanelList<HostReviewer> {
  const by = new Map<string, HostReviewer>();
  const bot = (a: any) => (a.__typename === "Bot" ? { bot: true } : {});
  for (const v of n.latestOpinionatedReviews?.nodes ?? []) {
    const state = v?.state === "APPROVED" ? "approved" : v?.state === "CHANGES_REQUESTED" ? "changes" : null;
    if (!state || !v.author?.login) continue;
    const stale = state === "approved" && v.commit?.oid && n.headRefOid && v.commit.oid !== n.headRefOid;
    by.set(v.author.login, { login: v.author.login, state, url: v.url ?? null, ...bot(v.author), ...(stale ? { stale: true } : {}) });
  }
  for (const v of n.latestReviews?.nodes ?? []) {
    if (v?.state === "COMMENTED" && v.author?.login && !by.has(v.author.login)) by.set(v.author.login, { login: v.author.login, state: "commented", url: v.url ?? null, ...bot(v.author) });
  }
  for (const q of n.reviewRequests?.nodes ?? []) {
    const who = q?.requestedReviewer;
    const team = who?.__typename === "Team";
    const login = team ? who.slug : who?.login;
    const key = team ? `team:${login}` : login;
    if (login && (!by.has(key) || by.get(key)!.state === "commented")) by.set(key, { login, state: "requested", ...(team ? { team: true } : bot(who)) });
  }
  const lists = [n.latestOpinionatedReviews, n.latestReviews, n.reviewRequests];
  const cut = lists.some((l) => (l?.totalCount ?? 0) > (l?.nodes?.length ?? 0));
  return { items: [...by.values()], total: cut ? null : by.size, cut };
}

function rulesFor(pr: PrInfo, decision: unknown): PanelPart<PanelRules> {
  if (pr.state !== "open") return rulesOf(SOURCE, []);
  if (decision === "APPROVED") return rulesOf(SOURCE, [{ state: "met", text: "Approved" }]);
  if (decision === "CHANGES_REQUESTED") return rulesOf(SOURCE, [{ state: "blocked", text: "Changes requested" }]);
  if (decision === "REVIEW_REQUIRED") return rulesOf(SOURCE, [{ state: "needs", text: "A review is still required" }]);
  return rulesOf(SOURCE, [{ state: "none", text: "No review rule on this branch" }]);
}

async function threadsOf(page: any, next: (after: string) => Promise<any>): Promise<PanelList<HostThread>> {
  const total: number = page?.totalCount ?? 0;
  const nodes: any[] = [...(page?.nodes ?? [])];
  let note: string | undefined;
  while (page?.pageInfo?.hasNextPage && nodes.length < LIMITS.threads) {
    page = await next(page.pageInfo.endCursor).catch(() => null);
    if (!page) {
      note = "GitHub stopped answering partway through the list.";
      break;
    }
    nodes.push(...(page.nodes ?? []));
  }
  const items = nodes.filter(Boolean).map((t): HostThread => {
    const c = t.comments?.nodes?.[0];
    return {
      id: String(c?.url ?? "").match(/#discussion_r(\d+)$/)?.[1] ?? String(t.id ?? ""),
      author: c?.author?.login ?? "ghost",
      file: t.path ?? null,
      line: t.line ?? t.originalLine ?? null,
      text: c?.bodyText ?? "",
      state: t.isResolved ? "resolved" : "open",
      url: c?.url ?? null,
    };
  });
  return listOf(items, { total, cut: total > items.length, ...(note ? { note } : {}) });
}
