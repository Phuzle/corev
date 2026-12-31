import { afterEach, describe, expect, test } from "bun:test";
import { newWorkspace } from "../../src/config";
import { azure } from "../../src/providers/azure";
import { bitbucket } from "../../src/providers/bitbucket";
import { branchMatches } from "../../src/providers/bitbucket-panel";
import { gitea } from "../../src/providers/gitea";
import { github } from "../../src/providers/github";
import { gitlab } from "../../src/providers/gitlab";
import type { HostAccount, HostProvider } from "../../src/providers/host";
import { type HostPanel, LIMITS, tidy } from "../../src/prs/panel";
import type { PanelPart, PrInfo, PrReviewer } from "../../src/shared/prs";
import { account, basic, replay, type Route } from "./replay";

// The review panel (T-21) on every host, against made-up answers (never the network): who
// reviewed, what the host's own rule still needs, and the threads. Each part must say why it
// has nothing to show, and never take the others with it. Every request only reads.

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const data = <T>(p: PanelPart<T>): T => {
  if (p.state !== "ok") throw new Error(`expected data, got ${p.state}: ${p.why}`);
  return p.data;
};
const rules = (p: Omit<HostPanel, "link_hosts">) => data(p.rules).items.map((r) => [r.state, r.text]);
const people = (p: Omit<HostPanel, "link_hosts">) => data(p.people).items.map((r) => [r.login, r.state]);
const why = (p: PanelPart<unknown>) => (p.state === "ok" ? "" : p.why);
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

function pr(host: PrInfo["host"], ref: string, over: Partial<PrInfo> = {}, reviewers: PrReviewer[] = []): PrInfo {
  return {
    ref, key: "", host, host_name: ref.split("/")[0]!, repo: "acme/widgets", number: 7, title: "Validate", url: null, author: "alice", author_avatar: null, bot: false, draft: false,
    state: "open", created: "", updated: "", merged_at: null, closed_at: null, base: "main", head: "feat", head_repo: null, head_sha: "h7", labels: [], additions: null, deletions: null, files: null,
    mergeable: "unknown", review: { state: "none", reviewers }, ci: { state: "none", checks: [], superseded: 0 }, comments: null, threads: null, ...over,
  };
}

/** Runs a v2 provider's reader on `routes` and checks it only made those requests. */
async function read(hp: HostProvider, acc: HostAccount, info: PrInfo, routes: Route[], auth: string) {
  const r = replay(routes, auth);
  const out = tidy(await hp.panel!(acc, info, r.fetch), info);
  r.done();
  expect(r.calls.filter((c) => c.method !== "GET")).toEqual([]);
  return out;
}

// ---------------------------------------------------------------- GitHub

describe("github", () => {
  const URL_ = "https://github.com/acme/widgets/pull/7";
  const info = (over: Partial<PrInfo> = {}) => pr("github", "github.com/acme/widgets#7", { url: URL_, ...over });
  const thread = (n: number, over: Record<string, unknown> = {}) => ({ id: `T${n}`, isResolved: false, path: "src/a.ts", line: n, comments: { nodes: [{ url: `${URL_}#discussion_r${n}`, bodyText: `Note ${n}`, author: { login: "bob" } }] }, ...over });
  const node = (over: Record<string, unknown> = {}) => ({
    headRefOid: "h7",
    reviewDecision: null,
    reviewRequests: { totalCount: 0, nodes: [] },
    latestOpinionatedReviews: { totalCount: 0, nodes: [] },
    latestReviews: { totalCount: 0, nodes: [] },
    reviewThreads: { totalCount: 0, pageInfo: { hasNextPage: false }, nodes: [] },
    ...over,
  });
  const user = (login: string) => ({ __typename: "User", login });

  async function gh(answers: { data?: unknown; errors?: unknown[]; status?: number }[], over: Partial<PrInfo> = {}) {
    const w = newWorkspace("t", "t");
    w.github.actor = "token";
    w.github.token = "ghp_test";
    const r = replay(answers.map(({ status, ...json }) => ({ method: "POST", url: "https://api.github.com/graphql", status, json })), "Bearer ghp_test");
    globalThis.fetch = r.fetch as typeof fetch;
    const out = tidy(await github.panel!(w, info(over)), info(over));
    r.done();
    for (const c of r.calls) expect((c.body as any).query).not.toContain("mutation");
    return { out, calls: r.calls };
  }
  const one = (n: unknown, errors?: unknown[]) => ({ data: { repository: { pullRequest: n } }, ...(errors ? { errors } : {}) });

  test("the rule: none, still needed, met, blocked; nothing to wait for once merged", async () => {
    const of = async (reviewDecision: string | null, over?: Partial<PrInfo>) => rules((await gh([one(node({ reviewDecision }))], over)).out);
    expect(await of(null)).toEqual([["none", "No review rule on this branch"]]);
    expect(await of("REVIEW_REQUIRED")).toEqual([["needs", "A review is still required"]]);
    expect(await of("APPROVED")).toEqual([["met", "Approved"]]);
    expect(await of("CHANGES_REQUESTED")).toEqual([["blocked", "Changes requested"]]);
    expect(await of("APPROVED", { state: "merged" })).toEqual([]);
  });

  test("people: the latest opinion of someone who reviewed twice, a bot, a team, an approval of an older commit", async () => {
    const { out, calls } = await gh([
      one(
        node({
          // GitHub gives one row per person: carol approved, then commented; the comment doesn't undo it.
          latestOpinionatedReviews: { totalCount: 3, nodes: [{ state: "APPROVED", author: user("carol"), commit: { oid: "h6" } }, { state: "CHANGES_REQUESTED", author: user("dan"), commit: { oid: "h6" } }, { state: "DISMISSED", author: user("eve") }] },
          latestReviews: { totalCount: 3, nodes: [{ state: "COMMENTED", author: user("carol") }, { state: "COMMENTED", author: { __typename: "Bot", login: "acme-helper" } }, { state: "COMMENTED", author: null }] },
          reviewRequests: { totalCount: 3, nodes: [{ requestedReviewer: user("eve") }, { requestedReviewer: { __typename: "Team", slug: "core" } }, { requestedReviewer: null }] },
        }),
      ),
    ]);
    expect(calls).toHaveLength(1);
    expect(data(out.people).items).toEqual([
      { login: "carol", state: "approved", stale: true },
      { login: "dan", state: "changes" },
      { login: "acme-helper", state: "commented", bot: true },
      { login: "eve", state: "requested" },
      { login: "core", state: "requested", team: true },
    ]);
  });

  test("threads: open and resolved, with file, line and link; an outdated one keeps its old line", async () => {
    const { out } = await gh([one(node({ reviewThreads: { totalCount: 2, pageInfo: { hasNextPage: false }, nodes: [thread(4), thread(9, { isResolved: true, line: null, originalLine: 12 })] } }))]);
    expect(data(out.threads)).toEqual({
      total: 2,
      cut: false,
      items: [
        { id: "4", author: "bob", file: "src/a.ts", line: 4, text: "Note 4", state: "open", url: `${URL_}#discussion_r4` },
        { id: "9", author: "bob", file: "src/a.ts", line: 12, text: "Note 9", state: "resolved", url: `${URL_}#discussion_r9` },
      ],
    });
  });

  test("more threads than the limit: two pages, then it stops and says so", async () => {
    const page = (from: number, more: boolean) => ({ totalCount: 340, pageInfo: { hasNextPage: more, endCursor: `c${from}` }, nodes: range(100).map((i) => thread(from + i)) });
    const { out, calls } = await gh([one(node({ reviewThreads: page(0, true) })), one({ reviewThreads: page(100, true) })]);
    expect(calls).toHaveLength(2);
    expect((calls[1]!.body as any).variables.after).toBe("c0");
    expect(data(out.threads).items).toHaveLength(LIMITS.threads);
    expect(data(out.threads)).toMatchObject({ total: 340, cut: true });
  });

  test("a second page that fails keeps the first", async () => {
    const { out } = await gh([one(node({ reviewThreads: { totalCount: 101, pageInfo: { hasNextPage: true, endCursor: "c" }, nodes: [thread(1)] } })), { status: 502 }]);
    expect(data(out.threads)).toMatchObject({ total: 101, cut: true, note: "GitHub stopped answering partway through the list." });
  });

  test("a field the token may not read is denied on its own; the rest shows", async () => {
    const err = (field: string) => ({ type: "FORBIDDEN", message: "Resource not accessible by personal access token", path: ["repository", "pullRequest", field] });
    const { out } = await gh([one(node({ reviewThreads: null, reviewDecision: null, latestReviews: { totalCount: 1, nodes: [{ state: "COMMENTED", author: user("bob") }] } }), [err("reviewThreads"), err("reviewDecision")])]);
    expect(out.threads).toEqual({ state: "denied", why: "GitHub: Resource not accessible by personal access token" });
    expect(out.rules.state).toBe("denied");
    expect(people(out)).toEqual([["bob", "commented"]]);
  });

  test("no access to the PR, a rate limit, and a host that is down", async () => {
    const gone = (await gh([{ data: { repository: null }, errors: [{ type: "NOT_FOUND", message: "Could not resolve to a Repository", path: ["repository"] }] }])).out;
    expect([gone.people.state, gone.rules.state, gone.threads.state]).toEqual(["denied", "denied", "denied"]);
    expect((await gh([{ status: 403, message: "API rate limit exceeded" } as never])).out.people.state).toBe("failed");
    expect((await gh([{ status: 500 }])).out.threads.state).toBe("failed");
  });
});

// ---------------------------------------------------------------- GitLab

describe("gitlab", () => {
  const P = "https://gitlab.com/api/v4/projects/acme%2Fwidgets/merge_requests/7";
  const WEB = "https://gitlab.com/acme/widgets/-/merge_requests/7";
  const note = (id: number, over: Record<string, unknown> = {}) => ({ id, resolvable: true, resolved: false, body: `Note ${id}`, author: { username: "bob" }, position: { new_path: "src/a.ts", new_line: id }, ...over });
  const who = (username: string) => ({ user: { username } });

  async function gl(o: { approvals?: Partial<Route>; reviewers?: Partial<Route>; discussions?: Route[]; over?: Partial<PrInfo>; reviewersBefore?: PrReviewer[] }) {
    const w = newWorkspace("t", "t");
    w.gitlab.actor = "token";
    w.gitlab.token = "oauth-test";
    const info = pr("gitlab", "gitlab.com/acme/widgets!7", { url: WEB, ...o.over }, o.reviewersBefore);
    const r = replay(
      [
        { url: `${P}/approvals`, json: { approved: true, approved_by: [], approvals_required: 0, approvals_left: 0 }, ...o.approvals },
        { url: `${P}/reviewers`, json: [], ...o.reviewers },
        ...(o.discussions ?? [{ url: `${P}/discussions?per_page=100`, json: [] }]),
      ],
      "Bearer oauth-test",
    );
    globalThis.fetch = r.fetch as typeof fetch;
    const out = tidy(await gitlab.panel!(w, info), info);
    r.done();
    expect(r.calls.filter((c) => c.method !== "GET")).toEqual([]);
    return out;
  }

  test("the rule: none, met, not met with the rules left, changes requested", async () => {
    expect(rules(await gl({}))).toEqual([["none", "No approval rule on this branch"]]);
    expect(rules(await gl({ approvals: { json: { approvals_required: 2, approvals_left: 0 } } }))).toEqual([["met", "2 of 2 approvals"]]);
    const left = { approvals_required: 3, approvals_left: 2, approval_rules_left: [{ name: "Security" }, { name: "Ruby" }] };
    expect(rules(await gl({ approvals: { json: left } }))).toEqual([["needs", "2 more approvals needed (Security, Ruby)"]]);
    expect(rules(await gl({ approvals: { json: { ...left, approvals_left: 1, approval_rules_left: [] } }, over: { review: { state: "changes", reviewers: [] } } }))).toEqual([["blocked", "Changes requested"], ["needs", "1 more approval needed"]]);
  });

  test("Community Edition reports no rules: the panel says so instead of showing none", async () => {
    const out = await gl({ approvals: { json: { approved: true, approved_by: [who("carol")], user_can_approve: true } } });
    expect(out.rules).toEqual({ state: "cannot", why: "This GitLab doesn't report approval rules. GitLab Community Edition has none." });
    expect(people(out)).toEqual([["carol", "approved"]]);
  });

  test("people: someone who approved and then asked for changes wants changes; a token's bot user", async () => {
    const out = await gl({
      approvals: { json: { approvals_left: 0, approvals_required: 0, approved_by: [who("carol"), who("dan")] } },
      reviewers: { json: [{ ...who("carol"), state: "requested_changes" }, { ...who("bob"), state: "unreviewed" }, { ...who("eve"), state: "reviewed" }, { ...who("project_12_bot_ab"), state: "reviewed" }] },
    });
    expect(data(out.people).items).toEqual([
      { login: "carol", state: "changes" },
      { login: "bob", state: "requested" },
      { login: "eve", state: "commented" },
      { login: "project_12_bot_ab", state: "commented", bot: true },
      { login: "dan", state: "approved" },
    ]);
  });

  test("threads: only discussions that can be resolved; one is resolved when all its notes are", async () => {
    const rows = [
      { id: "d1", notes: [note(11), note(12, { resolved: true })] },
      { id: "d2", notes: [note(21, { resolved: true, position: { old_path: "src/b.ts", old_line: 3 } })] },
      { id: "d3", notes: [note(31, { position: undefined })] },
      { id: "d4", individual_note: true, notes: [note(41, { resolvable: false })] },
    ];
    const t = data((await gl({ discussions: [{ url: `${P}/discussions?per_page=100`, json: rows }] })).threads);
    expect(t.items.map((x) => [x.id, x.state, x.file, x.line, x.url])).toEqual([
      ["d1", "open", "src/a.ts", 11, `${WEB}#note_11`],
      ["d2", "resolved", "src/b.ts", 3, `${WEB}#note_21`],
      ["d3", "open", null, null, `${WEB}#note_31`],
    ]);
  });

  test("more discussions than the limit: two pages, no total", async () => {
    const page = (from: number, next: number) => ({ json: range(100).map((i) => ({ id: `d${from + i}`, notes: [note(from + i)] })), headers: { link: `<${P}/discussions?per_page=100&page=${next}>; rel="next"` } });
    const out = await gl({ discussions: [{ url: `${P}/discussions?per_page=100`, ...page(0, 2) }, { url: `${P}/discussions?per_page=100&page=2`, ...page(100, 3) }] });
    expect(data(out.threads).items).toHaveLength(LIMITS.threads);
    expect(data(out.threads)).toMatchObject({ total: null, cut: true });
  });

  test("a token without permission: the refused parts say so, the others show", async () => {
    const out = await gl({ approvals: { status: 403, json: { message: "403 Forbidden" } }, reviewers: { json: [{ ...who("bob"), state: "reviewed" }] } });
    expect(out.rules.state).toBe("denied");
    expect(why(out.rules)).toContain("403 Forbidden");
    expect(people(out)).toEqual([["bob", "commented"]]);
    expect(out.threads.state).toBe("ok");
    // An older GitLab has no list of reviewer states.
    const old = await gl({ reviewers: { status: 404, json: { message: "404 Not Found" } }, reviewersBefore: [{ login: "bob", state: "requested" }] });
    expect(data(old.people)).toMatchObject({ items: [{ login: "bob", state: "requested" }], note: "GitLab didn't say who asked for changes or only commented." });
  });
});

// ---------------------------------------------------------------- Gitea

describe("gitea", () => {
  const API = "https://git.acme.test/api/v1/repos/acme/widgets";
  const WEB = "https://git.acme.test/acme/widgets/pulls/7";
  const acc = account({ kind: "gitea", host: "git.acme.test", auth: { type: "token", token: "gt_test" } });
  const review = (id: number, login: string, state: string, over: Record<string, unknown> = {}) => ({ id, state, user: { login }, official: true, stale: false, dismissed: false, comments_count: 0, ...over });
  const comment = (id: number, over: Record<string, unknown> = {}) => ({ id, pull_request_review_id: 1, path: "src/a.ts", position: 4, original_position: 0, body: `Note ${id}`, user: { login: "bob" }, resolver: null, html_url: `${WEB}#issuecomment-${id}`, ...over });

  const go = (o: { reviews?: unknown[]; reviewPages?: Route[]; branch?: Partial<Route>; comments?: Record<number, unknown[]>; over?: Partial<PrInfo>; asked?: PrReviewer[] }) =>
    read(
      gitea,
      acc,
      pr("gitea", "git.acme.test/acme/widgets#7", { url: WEB, ...o.over }, o.asked),
      [
        ...(o.reviewPages ?? [{ url: `${API}/pulls/7/reviews?limit=50&page=1`, json: o.reviews ?? [] }]),
        ...(o.over?.state === "merged" ? [] : [{ url: `${API}/branches/${encodeURIComponent(o.over?.base ?? "main")}`, json: { protected: true, required_approvals: 2 }, ...o.branch }]),
        ...Object.entries(o.comments ?? {}).map(([id, json]) => ({ url: `${API}/pulls/7/reviews/${id}/comments`, json })),
      ],
      "token gt_test",
    );

  test("the rule: none, not met, met; the base branch's name is escaped", async () => {
    expect(rules(await go({ branch: { json: { protected: false, required_approvals: 0 } } }))).toEqual([["none", "No review rule on this branch"]]);
    expect(rules(await go({ branch: { json: { protected: true, required_approvals: 0 } } }))).toEqual([["none", "No review rule on this branch"]]);
    expect(rules(await go({ reviews: [review(1, "bob", "APPROVED")], over: { base: "release/1.x" } }))).toEqual([["needs", "1 of 2 approvals"]]);
    expect(rules(await go({ reviews: [review(1, "bob", "APPROVED"), review(2, "carol", "APPROVED")] }))).toEqual([["met", "2 of 2 approvals"]]);
    expect(rules(await go({ over: { state: "merged" } }))).toEqual([]);
  });

  test("approvals that may not count: not official, dismissed, for an older commit", async () => {
    expect(rules(await go({ reviews: [review(1, "bob", "APPROVED", { official: false }), review(2, "carol", "APPROVED", { dismissed: true }), review(3, "dan", "APPROVED")] }))).toEqual([["needs", "1 of 2 approvals"]]);
    const old = await go({ reviews: [review(1, "bob", "APPROVED", { stale: true }), review(2, "carol", "APPROVED")] });
    expect(rules(old)).toEqual([["unknown", "2 of 2 approvals, but 1 for an older commit. Gitea doesn't say if those count."]]);
    expect(data(old.people).items[0]).toEqual({ login: "bob", state: "approved", stale: true });
  });

  test("people: the later of two reviews counts, a comment doesn't undo it; a bot and a team", async () => {
    const out = await go({
      reviews: [review(1, "bob", "APPROVED"), review(2, "bob", "REQUEST_CHANGES"), review(3, "bob", "COMMENT"), review(4, "renovate-bot", "COMMENT"), review(5, "", "REQUEST_REVIEW", { user: null, team: { name: "core" } })],
      asked: [{ login: "eve", state: "requested" }],
    });
    expect(data(out.people).items).toEqual([
      { login: "bob", state: "changes" },
      { login: "renovate-bot", state: "commented", bot: true },
      { login: "core", state: "requested", team: true },
      { login: "eve", state: "requested" },
    ]);
    expect(rules(out)[0]![0]).toBe("unknown");
    expect(rules(out)[1]).toEqual(["needs", "0 of 2 approvals"]);
  });

  test("threads: comments on one line are a thread, resolved when its first one is; old servers don't say", async () => {
    const out = await go({
      reviews: [review(1, "bob", "COMMENT", { comments_count: 2 }), review(2, "carol", "COMMENT", { comments_count: 1 }), review(3, "dan", "COMMENT")],
      comments: { 1: [comment(11), comment(12, { position: 0, original_position: 9, resolver: { login: "alice" } })], 2: [comment(21, { pull_request_review_id: 2 })] },
    });
    expect(data(out.threads).items.map((t) => [t.id, t.state, t.line, t.author])).toEqual([["1/11", "open", 4, "bob"], ["1/12", "resolved", 9, "bob"]]);
    const old = await go({ reviews: [review(1, "bob", "COMMENT", { comments_count: 1 })], comments: { 1: [comment(11, { resolver: undefined })] } });
    expect(data(old.threads).items[0]!.state).toBe("unknown");
  });

  test("more reviews with comments than it reads: ten requests, and it says the list was cut", async () => {
    const out = await go({
      reviews: range(14).map((n) => review(n, `r${n}`, "COMMENT", { comments_count: 1 })),
      comments: Object.fromEntries(range(10).map((n) => [n, [comment(n * 10, { position: n })]])),
    });
    expect(data(out.threads)).toMatchObject({ total: null, cut: true, note: "Gitea lists comments review by review: corev read the first 10 reviews that have any." });
    expect(data(out.threads).items).toHaveLength(10);
  });

  test("more reviews than it reads: people are cut, and the count of approvals isn't guessed", async () => {
    const full = (page: number) => ({ url: `${API}/pulls/7/reviews?limit=50&page=${page}`, json: range(50).map((n) => review(page * 100 + n, "bob", "COMMENT")) });
    const out = await go({ reviewPages: [full(1), full(2), full(3)] });
    expect(data(out.people).cut).toBe(true);
    expect(rules(out)).toEqual([["unknown", "2 approvals needed. This pull request has more reviews than corev reads."]]);
  });

  test("no permission on the branch: that part is denied with the scope it needs, the rest shows", async () => {
    const out = await go({ reviews: [review(1, "bob", "APPROVED")], branch: { status: 403, json: { message: "token scope" } } });
    expect(out.rules.state).toBe("denied");
    expect(why(out.rules)).toContain('"read:repository" scope');
    expect(people(out)).toEqual([["bob", "approved"]]);
  });

  test("reviews that can't be read: the rule still says how many approvals it needs", async () => {
    const out = await go({ reviewPages: [{ url: `${API}/pulls/7/reviews?limit=50&page=1`, status: 500, json: {} }] });
    expect([out.people.state, out.threads.state]).toEqual(["failed", "failed"]);
    expect(rules(out)).toEqual([["unknown", "2 approvals needed. corev couldn't read how many there are."]]);
  });
});

// ---------------------------------------------------------------- Bitbucket

describe("bitbucket cloud", () => {
  const API = "https://api.bitbucket.org/2.0/repositories/acme/widgets";
  const WEB = "https://bitbucket.org/acme/widgets/pull-requests/7";
  const acc = account({ kind: "bitbucket", host: "bitbucket.org", auth: { type: "token", token: "bb_test" } });
  const COMMENTS = `${API}/pullrequests/7/comments?pagelen=100&sort=created_on`;
  const comment = (id: number, over: Record<string, unknown> = {}) => ({ id, content: { raw: `Note ${id}` }, user: { nickname: "bob" }, inline: { path: "src/a.ts", to: id }, links: { html: { href: `${WEB}#comment-${id}` } }, ...over });
  const on = (kind: string, value: number | null = null, over: Record<string, unknown> = {}) => ({ kind, value, branch_match_kind: "glob", pattern: "main", ...over });

  const go = (o: { restrictions?: Partial<Route>; checks?: unknown[]; comments?: Route[]; extra?: Route[]; over?: Partial<PrInfo>; reviewers?: PrReviewer[] }) =>
    read(
      bitbucket,
      acc,
      pr("bitbucket", "bitbucket.org/acme/widgets#7", { url: WEB, ...o.over }, o.reviewers),
      [...(o.comments ?? [{ url: COMMENTS, json: { values: [] } }]), { url: `${API}/branch-restrictions?pagelen=100`, json: { values: o.checks ?? [] }, ...o.restrictions }, ...(o.extra ?? [])],
      "Bearer bb_test",
    );

  test("the rule: none on this branch, met, not met; without enforcement it only warns", async () => {
    expect(rules(await go({ checks: [on("push"), on("require_approvals_to_merge", 2, { pattern: "release/*" })] }))).toEqual([["none", "No merge check on this branch"]]);
    const checks = [on("enforce_merge_checks"), on("require_approvals_to_merge", 1), on("require_no_changes_requested")];
    const met = await go({ checks, reviewers: [{ login: "bob", state: "approved" }] });
    expect(rules(met)).toEqual([["met", "1 of 1 approval"], ["met", "No changes requested"]]);
    expect(data(met.rules).source).toBe("From Bitbucket's merge checks.");
    const not = await go({ checks: checks.slice(1), reviewers: [{ login: "bob", state: "changes" }] });
    expect(rules(not)).toEqual([["needs", "0 of 1 approval"], ["blocked", "Changes requested"]]);
    expect(data(not.rules).source).toContain("don't block it");
  });

  test("builds, comments, and the checks corev can't work out", async () => {
    const out = await go({
      checks: [on("require_passing_builds_to_merge", 1), on("require_all_comments_resolved"), on("require_default_reviewer_approvals_to_merge", 1), on("require_tasks_to_be_completed"), on("require_something_new")],
      comments: [{ url: COMMENTS, json: { values: [comment(1), comment(2, { inline: undefined })] } }],
      reviewers: [{ login: "bob", state: "approved" }],
      over: { ci: { state: "passed", superseded: 0, checks: [{ name: "build", state: "passed", url: null }] } },
    });
    expect(rules(out)).toEqual([
      ["met", "Passing builds"],
      ["needs", "All comments resolved: 2 left"],
      ["unknown", "1 approval from default reviewers. corev can't tell who they are."],
      ["unknown", "All tasks completed. corev doesn't read tasks."],
      ["unknown", "require something new"],
    ]);
  });

  test("a rule on a kind of branch reads the branching model", async () => {
    const out = await go({
      checks: [on("require_approvals_to_merge", 2, { branch_match_kind: "branching_model", branch_type: "development", pattern: "" }), on("require_approvals_to_merge", 5, { branch_match_kind: "branching_model", branch_type: "release", pattern: "" })],
      extra: [{ url: `${API}/branching-model`, json: { development: { name: "main" }, branch_types: [{ kind: "release", prefix: "release/" }] } }],
    });
    expect(rules(out)).toEqual([["needs", "0 of 2 approvals"]]);
  });

  test("merge checks take an admin token: denied with the permission it needs, threads still show", async () => {
    const out = await go({ restrictions: { status: 403, json: { error: { message: "Access denied" } } }, comments: [{ url: COMMENTS, json: { values: [comment(1), comment(2, { resolution: { type: "comment_resolution" } }), comment(3, { parent: { id: 1 } }), comment(4, { deleted: true }), comment(5, { inline: { path: "src/b.ts", from: 8 } })] } }] });
    expect(out.rules.state).toBe("denied");
    expect(why(out.rules)).toContain('"Repositories: Admin"');
    expect(data(out.threads).items.map((t) => [t.id, t.state, t.file, t.line])).toEqual([["1", "open", "src/a.ts", 1], ["2", "resolved", "src/a.ts", 2], ["5", "open", "src/b.ts", 8]]);
  });

  test("more comments than the limit; a next link to another host isn't followed", async () => {
    const page = (from: number, next: string) => ({ json: { values: range(100).map((n) => comment(from + n)), next } });
    const out = await go({ comments: [{ url: COMMENTS, ...page(0, `${API}/c?page=2`) }, { url: `${API}/c?page=2`, ...page(100, `${API}/c?page=3`) }, { url: `${API}/c?page=3`, ...page(200, `${API}/c?page=4`) }] });
    expect(data(out.threads).items).toHaveLength(LIMITS.threads);
    expect(data(out.threads)).toMatchObject({ total: null, cut: true });
    expect(data((await go({ comments: [{ url: COMMENTS, ...page(0, "https://evil.example/2.0/x") }] })).threads).items).toHaveLength(100);
  });

  test("a participant is one person however often they reviewed; a bot is marked", async () => {
    const pullRequest = {
      id: 7, title: "V", state: "OPEN", source: { branch: { name: "feat" } }, destination: { branch: { name: "main" } },
      participants: [{ user: { nickname: "bob" }, role: "REVIEWER", approved: true, state: "changes_requested" }, { user: { nickname: "renovate-bot" }, role: "PARTICIPANT", approved: true }],
      reviewers: [{ nickname: "bob" }],
    };
    const r = replay([{ url: `${API}/pullrequests/7`, json: pullRequest }, { url: `${API}/pullrequests/7/diffstat?pagelen=500`, json: { values: [] } }], "Bearer bb_test");
    const [info] = await bitbucket.pullsByRef!(acc, ["bitbucket.org/acme/widgets#7"], r.fetch);
    const out = await go({ reviewers: info!.review.reviewers });
    expect(data(out.people).items).toEqual([{ login: "bob", state: "changes" }, { login: "renovate-bot", state: "approved", bot: true }]);
  });

  test("branch patterns", () => {
    expect(branchMatches("main", "main")).toBe(true);
    expect(branchMatches("release/*", "release/1/2")).toBe(true);
    expect(branchMatches("*", "x")).toBe(true);
    expect(branchMatches("*-hotfix", "a-hotfix-b")).toBe(false);
    expect(branchMatches("a.b", "axb")).toBe(false);
    // Would take a backtracking pattern far too long.
    expect(branchMatches("*a".repeat(40), "a".repeat(5000) + "b")).toBe(false);
  });
});

describe("bitbucket data center", () => {
  const P = "https://git.acme.test/bitbucket/rest/api/1.0/projects/ACME/repos/widgets/pull-requests/7";
  const WEB = "https://git.acme.test/bitbucket/projects/ACME/repos/widgets/pull-requests/7";
  const acc = account({ kind: "bitbucket", host: "bitbucket.acme.test", api_base: "https://git.acme.test/bitbucket", auth: { type: "token", token: "dc_test" } });
  const added = (id: number, over: Record<string, unknown> = {}) => ({ action: "COMMENTED", commentAction: "ADDED", comment: { id, text: `Note ${id}`, author: { slug: "bob" }, threadResolved: false, ...over }, commentAnchor: { path: "src/a.ts", line: id } });
  const go = (merge: Partial<Route>, activities: Route[] = [{ url: `${P}/activities?limit=100&start=0`, json: { values: [], isLastPage: true } }]) =>
    read(bitbucket, acc, pr("bitbucket", "bitbucket.acme.test/ACME/widgets#7", { url: WEB }), [{ url: `${P}/merge`, ...merge }, ...activities], "Bearer dc_test");

  test("the rule in the server's own words; met; a refusal it doesn't explain; no permission", async () => {
    expect(rules(await go({ json: { canMerge: false, conflicted: true, vetoes: [{ summaryMessage: "Not enough approvals", detailedMessage: "You need 2 more approvals." }] } }))).toEqual([["needs", "You need 2 more approvals."], ["blocked", "Merge conflicts"]]);
    expect(rules(await go({ json: { canMerge: true, conflicted: false, vetoes: [] } }))).toEqual([["met", "No merge check holds this back"]]);
    expect(rules(await go({ json: { canMerge: false, conflicted: false } }))[0]![0]).toBe("unknown");
    expect((await go({ json: {} })).rules.state).toBe("cannot");
    const denied = await go({ status: 401, json: {} });
    expect([denied.rules.state, denied.threads.state]).toEqual(["denied", "ok"]);
  });

  test("threads: resolved where the server says; an older one doesn't; links go to the configured server", async () => {
    const out = await go({ json: { canMerge: true } }, [
      { url: `${P}/activities?limit=100&start=0`, json: { values: [added(3), { ...added(4), commentAction: "REPLIED" }, { action: "APPROVED" }], isLastPage: false, nextPageStart: 100 } },
      { url: `${P}/activities?limit=100&start=100`, json: { values: [added(2, { threadResolved: true }), added(1, { threadResolved: undefined })], isLastPage: true } },
    ]);
    expect(data(out.threads).items.map((t) => [t.id, t.state, t.url])).toEqual([
      ["3", "open", `${WEB}/overview?commentId=3`],
      ["2", "resolved", `${WEB}/overview?commentId=2`],
      ["1", "unknown", `${WEB}/overview?commentId=1`],
    ]);
  });

  test("more activity than it reads: three pages, then it says the list was cut", async () => {
    const page = (start: number) => ({ url: `${P}/activities?limit=100&start=${start}`, json: { values: [added(start + 1)], isLastPage: false, nextPageStart: start + 100 } });
    expect(data((await go({ json: { canMerge: true } }, [page(0), page(100), page(200)])).threads)).toMatchObject({ total: null, cut: true });
  });
});

// ---------------------------------------------------------------- Azure DevOps

describe("azure", () => {
  const ORG = "https://dev.azure.com/acme";
  const API = "api-version=7.1";
  const REPO = `${ORG}/Storefront/_apis/git/repositories/widgets`;
  const WEB = `${ORG}/Storefront/_git/widgets/pullrequest/7`;
  const acc = account({ kind: "azure", host: "dev.azure.com", api_base: ORG, auth: { type: "token", token: "azdo-test" } });
  const APPROVERS = { id: "fa4e907d-c16b-4a4c-9dfa-4906e5d171dd", displayName: "Minimum number of reviewers" };
  const REQUIRED = { id: "fd2167ab-b0be-447a-8ec8-39368250530e", displayName: "Required reviewers" };
  const policy = (type: object, status: string, settings: object = {}, over: object = {}) => ({ status, configuration: { isEnabled: true, isBlocking: true, type, settings, ...over } });
  const thread = (id: number, status: unknown, over: Record<string, unknown> = {}) => ({ id, status, threadContext: { filePath: "/src/a.ts", rightFileStart: { line: id } }, comments: [{ id: 1, commentType: "text", content: `Note ${id}`, author: { uniqueName: "bob@acme.test" } }], ...over });

  const go = (o: { policies?: unknown[]; evaluations?: Partial<Route>; threads?: unknown[]; reviewers?: PrReviewer[]; over?: Partial<PrInfo> }) =>
    read(
      azure,
      acc,
      pr("azure", "dev.azure.com/acme/Storefront/widgets#7", { url: WEB, ...o.over }, o.reviewers),
      [
        { url: `${REPO}/pullrequests/7/threads?${API}`, json: { value: o.threads ?? [] } },
        ...(o.over?.state === "merged"
          ? []
          : [
              { url: `${REPO}/pullrequests/7?${API}`, json: { repository: { project: { id: "p-1" } } } },
              { url: `${ORG}/Storefront/_apis/policy/evaluations?artifactId=${encodeURIComponent("vstfs:///CodeReview/CodeReviewId/p-1/7")}&$top=100&${API}-preview.1`, json: { value: o.policies ?? [] }, ...o.evaluations },
            ]),
      ],
      basic("", "azdo-test"),
    );

  test("the rule: none, met, not met; optional and other branches' policies are left out", async () => {
    expect(rules(await go({}))).toEqual([["none", "No branch policy on this branch"]]);
    expect(rules(await go({ policies: [policy(APPROVERS, "approved", { minimumApproverCount: 2 }), policy(REQUIRED, "approved")] }))).toEqual([["met", "At least 2 approvals"], ["met", "Required reviewers approved"]]);
    const out = await go({
      policies: [
        policy(APPROVERS, "queued", { minimumApproverCount: 1 }),
        policy(REQUIRED, "running"),
        policy({ id: "b", displayName: "Build" }, "rejected", { displayName: "Storefront CI" }),
        policy({ id: "w", displayName: "Work item linking" }, "queued", {}, { isBlocking: false }),
        policy({ id: "c", displayName: "Comment requirements" }, "notApplicable"),
      ],
      reviewers: [{ login: "bob@acme.test", state: "requested", required: true }, { login: "carol@acme.test", state: "approved", required: true }],
    });
    expect(rules(out)).toEqual([["needs", "At least 1 approval"], ["needs", "Waiting for 1 required reviewer"], ["blocked", "Storefront CI"]]);
    expect(rules(await go({ over: { state: "merged" } }))).toEqual([]);
  });

  test("people: one vote each, however often they voted; required, a group, a bot", async () => {
    const pullRequest = { pullRequestId: 7, status: "completed", reviewers: [{ uniqueName: "bob@acme.test", vote: -10, isRequired: true }, { displayName: "[Storefront]\\Core", vote: 0, isContainer: true }, { uniqueName: "release-bot", vote: 10 }] };
    const r = replay([{ url: `${REPO}/pullrequests/7?${API}`, json: pullRequest }], basic("", "azdo-test"));
    const [info] = await azure.pullsByRef!(acc, ["dev.azure.com/acme/Storefront/widgets#7"], r.fetch);
    const out = await go({ reviewers: info!.review.reviewers });
    expect(data(out.people).items).toEqual([
      { login: "bob@acme.test", state: "changes", required: true },
      { login: "[Storefront]\\Core", state: "requested", team: true },
      { login: "release-bot", state: "approved", bot: true },
    ]);
  });

  test("threads: statuses as words or numbers; system threads and plain comments aren't threads", async () => {
    const out = await go({
      threads: [
        thread(1, "active"),
        thread(2, "wontFix"),
        thread(3, 6),
        thread(4, "active", { threadContext: null }),
        thread(5, undefined, { threadContext: null }),
        thread(6, "active", { comments: [{ id: 1, commentType: "system", content: "Bob voted 10" }] }),
        thread(7, "active", { isDeleted: true }),
        thread(8, undefined, { threadContext: { filePath: "/src/b.ts", leftFileStart: { line: 5 } } }),
      ],
    });
    expect(data(out.threads).items.map((t) => [t.id, t.state, t.file, t.line])).toEqual([["1/1", "open", "src/a.ts", 1], ["2/1", "resolved", "src/a.ts", 2], ["3/1", "open", "src/a.ts", 3], ["4/1", "open", null, null], ["8/1", "unknown", "src/b.ts", 5]]);
    expect(data(out.threads).items[0]!.url).toBe(`${WEB}?_a=overview&discussionId=1`);
  });

  test("more threads than the limit: the first ones, with the real total", async () => {
    const out = await go({ threads: range(260).map((n) => thread(n, "active")) });
    expect(data(out.threads).items).toHaveLength(LIMITS.threads);
    expect(data(out.threads)).toMatchObject({ total: 260, cut: true });
  });

  test("no permission for the policies: denied with the scope, threads and people show", async () => {
    const out = await go({ evaluations: { status: 403, json: { message: "TF401027" } }, threads: [thread(1, "active")], reviewers: [{ login: "bob@acme.test", state: "approved" }] });
    expect(out.rules.state).toBe("denied");
    expect(why(out.rules)).toContain("Code (Read)");
    expect(people(out)).toHaveLength(1);
    expect(data(out.threads).items).toHaveLength(1);
  });
});
