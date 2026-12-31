import { broken, cannot, count, type HostPanel, type HostReviewer, type HostThread, hostOfUrl, listOf, ok, part, rulesOf } from "../prs/panel";
import type { PanelPart, PanelRule, PanelRules, PrInfo } from "../shared/prs";
import { call, prRef, repoApi, reviewComments, SCOPE } from "./gitea";
import { type Fetch, type HostAccount, type HostRef, pool } from "./host";

// Gitea and Forgejo for the review panel: the reviews, the base branch (it says how many
// approvals it needs, without the admin rights branch protection takes), and the comments of
// each review that has any. Gitea has no list of a PR's threads, so comments on the same
// line are put together the way its own page does. Read only.

const SOURCE = "From Gitea's branch protection.";
const PAGE = 50;
/** Reviews read: 3 pages of 50. */
const REVIEW_PAGES = 3;
/** Each review's comments take a request of their own. */
const COMMENT_REVIEWS = 10;

export async function giteaPanel(acc: HostAccount, pr: PrInfo, f: Fetch): Promise<HostPanel> {
  const r = prRef(acc, pr.ref);
  const reading = readReviews(acc, r, f).then(
    (v) => ({ ...v, error: null }),
    (error: unknown) => ({ rows: [] as any[], cut: false, error }),
  );
  const [people, rules, threads] = await Promise.all([
    part(async () => {
      const v = await reading;
      return v.error ? broken(v.error) : ok(listOf(peopleOf(v.rows, pr), v.cut ? { total: null, cut: true } : {}));
    }),
    part(async () => {
      if (pr.state !== "open") return rulesOf(SOURCE, []);
      const branch = await call(acc, f, `${repoApi(r)}/branches/${encodeURIComponent(pr.base)}`, { scope: SCOPE.read, what: `branch ${pr.base}` });
      return rulesFor(branch, await reading);
    }),
    part(async () => {
      const v = await reading;
      if (v.error) return broken(v.error);
      const withComments = v.rows.filter((x) => x.id && x.comments_count > 0 && x.state !== "PENDING");
      const pages = await pool(withComments.slice(0, COMMENT_REVIEWS), 4, (x) => reviewComments(acc, f, r, String(x.id)));
      const cut = v.cut || withComments.length > COMMENT_REVIEWS;
      return ok(listOf(threadsOf(pages.flat()), cut ? { total: null, cut: true, note: `Gitea lists comments review by review: corev read the first ${count(pages.length, "review")} that have any.` } : {}));
    }),
  ]);
  return { people, rules, threads, link_hosts: hostOfUrl(acc.api_base) };
}

async function readReviews(acc: HostAccount, r: HostRef, f: Fetch): Promise<{ rows: any[]; cut: boolean }> {
  const rows: any[] = [];
  for (let page = 1; page <= REVIEW_PAGES; page++) {
    const batch: any[] = (await call(acc, f, `${repoApi(r)}/pulls/${r.number}/reviews?limit=${PAGE}&page=${page}`, { scope: SCOPE.read, what: `pull request ${r.ref}` })) ?? [];
    rows.push(...batch);
    if (batch.length < PAGE) return { rows, cut: false };
  }
  return { rows, cut: true };
}

const OPINION: Record<string, HostReviewer["state"]> = { APPROVED: "approved", REQUEST_CHANGES: "changes" };

/** Each person's latest approval or change request that wasn't dismissed. */
function opinions(rows: any[]): Map<string, any> {
  const by = new Map<string, any>();
  for (const v of rows) if (OPINION[v?.state] && v.user?.login && !v.dismissed) by.set(v.user.login, v);
  return by;
}

function peopleOf(rows: any[], pr: PrInfo): HostReviewer[] {
  const by = new Map<string, HostReviewer>();
  for (const [login, v] of opinions(rows)) by.set(login, { login, state: OPINION[v.state]!, url: v.html_url ?? null, ...(v.state === "APPROVED" && v.stale ? { stale: true } : {}) });
  for (const v of rows) {
    const login = v?.user?.login;
    if (v?.state === "COMMENT" && login && (!by.has(login) || by.get(login)!.state === "commented")) by.set(login, { login, state: "commented", url: v.html_url ?? null });
    if (v?.state === "REQUEST_REVIEW" && v.team?.name) by.set(`team:${v.team.name}`, { login: v.team.name, state: "requested", team: true });
  }
  for (const v of pr.review.reviewers) if (v.state === "requested" && (!by.has(v.login) || by.get(v.login)!.state === "commented")) by.set(v.login, { login: v.login, state: "requested" });
  return [...by.values()];
}

function rulesFor(branch: any, reviews: { rows: any[]; cut: boolean; error: unknown }): PanelPart<PanelRules> {
  if (typeof branch?.protected !== "boolean") return cannot("This server doesn't say which rules the branch has.");
  const need = Number(branch.required_approvals) || 0;
  if (!branch.protected || need < 1) return rulesOf(SOURCE, [{ state: "none", text: "No review rule on this branch" }]);
  if (reviews.error) return rulesOf(SOURCE, [{ state: "unknown", text: `${count(need, "approval")} needed. corev couldn't read how many there are.` }]);
  const all = [...opinions(reviews.rows).values()];
  // Only "official" reviews count: from people the branch's rule accepts.
  const given = all.filter((v) => v.state === "APPROVED" && v.official !== false);
  const current = given.filter((v) => !v.stale).length;
  const items: PanelRule[] = [];
  if (all.some((v) => v.state === "REQUEST_CHANGES" && v.official !== false)) items.push({ state: "unknown", text: "Changes requested. Gitea blocks the merge on that only if the branch is set to, and doesn't say." });
  if (current >= need) items.push({ state: "met", text: `${current} of ${count(need, "approval")}` });
  else if (given.length >= need) items.push({ state: "unknown", text: `${given.length} of ${count(need, "approval")}, but ${given.length - current} for an older commit. Gitea doesn't say if those count.` });
  else if (reviews.cut) items.push({ state: "unknown", text: `${count(need, "approval")} needed. This pull request has more reviews than corev reads.` });
  else items.push({ state: "needs", text: `${given.length} of ${count(need, "approval")}` });
  return rulesOf(SOURCE, items);
}

/** Comments on the same side and line of a file are one thread; its first comment carries who resolved it. */
function threadsOf(comments: any[]): HostThread[] {
  const by = new Map<string, any[]>();
  const sorted = comments.filter((c) => c?.id).sort((a, b) => a.id - b.id);
  for (const c of sorted) {
    const key = JSON.stringify([c.path, c.position || 0, c.original_position || 0]);
    by.set(key, [...(by.get(key) ?? []), c]);
  }
  return [...by.values()].map((list): HostThread => {
    const c = list[0];
    const says = list.some((x) => "resolver" in x);
    return {
      id: `${c.pull_request_review_id}/${c.id}`,
      author: c.user?.login ?? "",
      file: c.path ?? null,
      line: c.position || c.original_position || null,
      text: c.body ?? "",
      state: !says ? "unknown" : list.some((x) => x.resolver) ? "resolved" : "open",
      url: c.html_url ?? null,
    };
  });
}
