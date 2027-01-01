import { accountOf, myGitHub, type MyGitHub, refused } from "../accounts/github";
import { type Person, personOf } from "../accounts/person";
import { allowed, requireOn } from "../auth/worker";
import { enterprise } from "../edition-ext";
import { getWorkspace, type Workspace } from "../config";
import { HttpError } from "../exec";
import { ghRef, parseGitHubRef, rest } from "../providers/github";
import { graphqlRaw } from "../providers/github-pulls";
import { getJob, postReview } from "../review";
import type { DoneAsYou } from "../shared/accounts";
import type { PanelAct, PrHost, PrReviewResult, PrVerdict } from "../shared/prs";
import { policy, tenant } from "../worker/context";

// Reviewing, replying and resolving as the person who clicked (T-21), with their own GitHub account
// (src/accounts/github.ts). This is the only place in corev that approves or requests changes, and only
// a person's own call reaches it: no agent, trigger, chat command or API token does. What people write
// here goes out as they wrote it, without corev's "AI agent" line, because no agent wrote it.

const MAX_BODY = 65_536;
const PAGES = 10;
const ACTIONS: Record<string, DoneAsYou["what"]> = {
  "pr.approved": "approved",
  "pr.changes_requested": "changes",
  "pr.commented": "commented",
  "pr.replied": "replied",
  "pr.thread_resolved": "resolved",
  "pr.thread_reopened": "reopened",
  "pr.review_posted": "posted",
};

const policyAllows = (key: string) => policy<boolean>("review.act_as_self", key.slice(key.indexOf(":") + 1));

/** What the asker can do on this PR. Asks the host nothing. */
export async function actOf(p: any, pr: { key: string; host: PrHost; author: string; own_counts: boolean }): Promise<PanelAct> {
  const no: PanelAct = { state: "no", login: null, own: false, own_counts: false };
  let me: Person;
  try {
    me = personOf(p, "review");
  } catch {
    return no;
  }
  if (pr.host !== "github" || !allowed("review.act", pr.key) || !(await policyAllows(pr.key))) return no;
  const a = await accountOf(me);
  const own = !!a.login && a.login.toLowerCase() === pr.author.toLowerCase();
  return { ...no, state: a.state === "connected" ? "ready" : a.state === "none" ? "connect" : a.state, login: a.login, own, own_counts: own && pr.own_counts };
}

/** One call at a time per person and PR: a double click must not review twice. */
const going = new Set<string>();

interface Acting {
  w: Workspace;
  who: Person;
  me: MyGitHub;
  r: { host: string; owner: string; repo: string; number: number };
  ref: string;
  key: string;
}

/** Checks the person may act on this PR, then runs `fn` with their own token. */
export async function asPerson<T>(p: any, pr: { ref: string; repo_key: string }, what: string, fn: (a: Acting) => Promise<T>): Promise<T> {
  const who = personOf(p, what);
  requireOn("review.act", pr.repo_key);
  if (!pr.repo_key.startsWith("github:")) throw new HttpError(501, `corev can't ${what} as you on this host yet: do it there for now`);
  if (!(await policyAllows(pr.repo_key))) throw new HttpError(403, "reviewing as yourself is turned off by policy (review.act_as_self)");
  const w = await getWorkspace(tenant().id);
  const r = parseGitHubRef(pr.ref, w.github.host);
  // Their token goes to the workspace's own GitHub only.
  if (!r || r.host.toLowerCase() !== w.github.host.toLowerCase()) throw new HttpError(400, `not a pull request on ${w.github.host}: ${pr.ref}`);
  const lock = `${who.id}|${pr.ref.toLowerCase()}`;
  if (going.has(lock)) throw new HttpError(409, "corev is still sending what you just did");
  going.add(lock);
  try {
    const me = await myGitHub(w, who);
    try {
      return await fn({ w, who, me, r, ref: ghRef(r.host, r.owner, r.repo, r.number), key: pr.repo_key });
    } catch (e) {
      if (e instanceof HttpError && e.status === 401) throw await refused(w, who, me.token);
      throw plain(e, me, r);
    }
  } finally {
    going.delete(lock);
  }
}

/** GitHub's refusals, in words that say whose access is missing. */
function plain(e: unknown, me: MyGitHub, r: Acting["r"]): unknown {
  if (!(e instanceof HttpError)) return e;
  const repo = `${r.owner}/${r.repo}`;
  if (e.status === 404) return new HttpError(404, `GitHub doesn't show this pull request to @${me.login}: you need access to ${repo}, and corev's GitHub App has to be installed there`);
  if (e.status === 403 && /rate limit/i.test(e.message)) return new HttpError(429, "GitHub asks you to wait a few minutes: too many requests from your account");
  if (e.status === 403) return new HttpError(403, `GitHub didn't let @${me.login} do this on ${repo}: ${e.message.replace(/^GitHub[^:]*:\s*/, "")}`);
  if (e.status === 502) return new HttpError(502, `${e.message}. Look at the pull request on GitHub before you try again: it may have arrived`);
  return e;
}

const audit = (a: Acting, action: string, detail: Record<string, unknown> = {}) =>
  tenant().store.audit({ actor: a.who.name, action, target: a.ref, detail: { ...detail, github: a.me.login, member: a.who.id } });

const text = (v: unknown) => {
  const s = String(v ?? "").trim();
  if (s.length > MAX_BODY) throw new HttpError(400, `GitHub takes comments up to ${MAX_BODY} characters; this one has ${s.length}`);
  return s;
};

export async function review(p: any, pr: { ref: string; repo_key: string }): Promise<PrReviewResult> {
  const verdict = p.verdict as PrVerdict;
  if (!["approve", "changes", "comment"].includes(verdict)) throw new HttpError(400, "verdict is approve, changes or comment");
  const body = text(p.body);
  if (!body && verdict !== "approve") throw new HttpError(400, "GitHub needs a comment with this");
  const seen = String(p.head_sha ?? "");
  if (!/^[0-9a-f]{40,64}$/.test(seen)) throw new HttpError(400, "say which commit you reviewed");
  return asPerson(p, pr, "review", async (a) => {
    const path = `/repos/${a.r.owner}/${a.r.repo}/pulls/${a.r.number}`;
    const now = await rest(a.w.github.host, a.me.token, "GET", path);
    if (now.state !== "open" && verdict !== "comment") throw new HttpError(409, "this pull request isn't open any more");
    if (now.head?.sha !== seen) throw new HttpError(412, "new commits came since you opened this");
    const own = now.user?.id === a.me.id && verdict !== "comment";
    const rules = enterprise()?.approvals;
    if (own && (verdict !== "approve" || !rules)) throw new HttpError(409, "GitHub doesn't allow this on your own pull request");
    // GitHub takes no approval from an author, so it counts for corev's rules only; what they wrote goes out as a comment.
    if (own) await rules!.approveOwn({ ref: a.ref, key: a.key }, { person: a.who.id, login: a.me.login, github_id: a.me.id, sha: seen });
    if (own && !body) {
      await audit(a, "pr.approved", { commit: seen.slice(0, 12), corev_only: true });
      return { url: null, corev_only: true };
    }
    const event = own ? "COMMENT" : { approve: "APPROVE", changes: "REQUEST_CHANGES", comment: "COMMENT" }[verdict];
    // commit_id: a push that lands right now leaves the review on the commit the person read.
    const out = await rest(a.w.github.host, a.me.token, "POST", `${path}/reviews`, { body: { commit_id: seen, event, ...(body ? { body } : {}) } });
    await audit(a, { approve: "pr.approved", changes: "pr.changes_requested", comment: "pr.commented" }[verdict], { commit: seen.slice(0, 12), ...(own ? { corev_only: true } : {}) });
    return { url: out?.html_url ?? null, corev_only: own };
  });
}

// ---------------------------------------------------------------- threads

const THREADS = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { reviewThreads(first: 100, after: $after) {
    pageInfo { hasNextPage endCursor } nodes { id comments(first: 1) { nodes { url } } } } } } }`;

/** The thread the panel shows as `id`, looked up on this very PR: an id from elsewhere finds nothing. */
async function threadOf(a: Acting, id: string): Promise<{ node: string; comment: string | null }> {
  let after: string | null = null;
  for (let i = 0; i < PAGES; i++) {
    const got: { data: any; errors: { message: string }[] } = await graphqlRaw<any>(a.w.github.host, a.me.token, THREADS, { owner: a.r.owner, name: a.r.repo, number: a.r.number, after });
    const page: any = got.data?.repository?.pullRequest?.reviewThreads;
    if (!page) throw new HttpError(404, got.errors[0]?.message ?? "not found");
    for (const t of page.nodes ?? []) {
      const comment = String(t?.comments?.nodes?.[0]?.url ?? "").match(/#discussion_r(\d+)$/)?.[1] ?? null;
      if (t && (comment === id || t.id === id)) return { node: t.id, comment };
    }
    if (!page.pageInfo?.hasNextPage) break;
    after = page.pageInfo.endCursor;
  }
  throw new HttpError(410, "this thread isn't on the pull request any more");
}

export async function reply(p: any, pr: { ref: string; repo_key: string }): Promise<{ url: string | null }> {
  const body = text(p.body);
  if (!body) throw new HttpError(400, "write a reply first");
  return asPerson(p, pr, "reply", async (a) => {
    const t = await threadOf(a, String(p.thread ?? ""));
    if (!t.comment) throw new HttpError(409, "this thread has no comment to reply to");
    const out = await rest(a.w.github.host, a.me.token, "POST", `/repos/${a.r.owner}/${a.r.repo}/pulls/${a.r.number}/comments/${t.comment}/replies`, { body: { body } });
    await audit(a, "pr.replied", { thread: t.comment });
    return { url: out?.html_url ?? null };
  });
}

export async function resolve(p: any, pr: { ref: string; repo_key: string }): Promise<{ resolved: boolean }> {
  const want = p.resolved === true;
  return asPerson(p, pr, want ? "resolve threads" : "reopen threads", async (a) => {
    const t = await threadOf(a, String(p.thread ?? ""));
    const name = want ? "resolveReviewThread" : "unresolveReviewThread";
    const { data, errors } = await graphqlRaw<any>(a.w.github.host, a.me.token, `mutation($id: ID!) { ${name}(input: { threadId: $id }) { thread { isResolved } } }`, { id: t.node });
    if (data?.[name]?.thread?.isResolved !== want) throw new HttpError(403, errors[0]?.message ?? "GitHub didn't change the thread");
    await audit(a, want ? "pr.thread_resolved" : "pr.thread_reopened", { thread: t.comment ?? t.node });
    return { resolved: want };
  });
}

/**
 * Posts one change of the person's private review with their own account. It still says that AI agents
 * wrote it. After this everyone who can see the repo sees the review.
 */
export async function postAsMe(p: any) {
  const id = String(p.id ?? "");
  const change = Number(p.change) || 0;
  const c = (await getJob(tenant().id, id)).changes[change];
  if (!c) throw new HttpError(400, "no such change in this review");
  const key = `${c.provider}:${c.repo}`;
  return asPerson(p, { ref: c.ref, repo_key: key }, "post", async (a) => {
    const w: Workspace = { ...a.w, github: { ...a.w.github, actor: "token", token: a.me.token } };
    const posted = await postReview(tenant().id, id, { change, summary: String(p.summary ?? ""), findings: Array.isArray(p.findings) ? p.findings : [] }, { as: { w, login: a.me.login } });
    await audit(a, "pr.review_posted", { review: id });
    return posted;
  });
}

/** The person's last actions, for "Done as you". From the audit log, so only what it still keeps. */
export async function recentActs(me: Person): Promise<DoneAsYou[]> {
  const rows = await tenant().store.auditOf(me.id, Object.keys(ACTIONS), 20);
  return rows.flatMap((r) => (r.target ? [{ what: ACTIONS[r.action]!, ref: r.target, at: r.at }] : []));
}
