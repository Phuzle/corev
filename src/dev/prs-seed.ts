import { ciOf } from "../prs/next";
import { cannot, type HostPanel, type HostThread, listOf, ok, rulesOf } from "../prs/panel";
import { FIXTURE_KEY, type PrFixture } from "../prs/source";
import { PrGroupStore } from "../prs/store";
import type { PanelRule, PrCheck, PrHost, PrInfo, PrReviewer } from "../shared/prs";
import type { TenantStore } from "../store/tenant";

// `corev dev seed`: pull requests across five hosts and three PR groups for the PR pages
// (T-02), so they show something without a git host account. The PRs are a snapshot the
// worker reads instead of the hosts, in source checkouts only (src/prs/source.ts). Fake
// repos and people; "dev-sam" is you.

const ME = "dev-sam";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const HOSTS: Record<PrHost, { name: string; ref: (repo: string, n: number) => string; url: (repo: string, n: number) => string; key: (repo: string) => string }> = {
  github: { name: "github.com", ref: (r, n) => `github.com/${r}#${n}`, url: (r, n) => `https://github.com/${r}/pull/${n}`, key: (r) => `github:${r}` },
  gitlab: { name: "gitlab.com", ref: (r, n) => `gitlab.com/${r}!${n}`, url: (r, n) => `https://gitlab.com/${r}/-/merge_requests/${n}`, key: (r) => `gitlab:${r}` },
  gitea: { name: "git.acme.test", ref: (r, n) => `git.acme.test/${r}#${n}`, url: (r, n) => `https://git.acme.test/${r}/pulls/${n}`, key: (r) => `gitea:git.acme.test/${r}` },
  bitbucket: { name: "bitbucket.org", ref: (r, n) => `bitbucket.org/${r}#${n}`, url: (r, n) => `https://bitbucket.org/${r}/pull-requests/${n}`, key: (r) => `bitbucket:bitbucket.org/${r}` },
  azure: { name: "dev.azure.com", ref: (r, n) => `dev.azure.com/${r}#${n}`, url: (r, n) => `https://dev.azure.com/${r.replace(/\/([^/]+)$/, "/_git/$1")}/pullrequest/${n}`, key: (r) => `azure:dev.azure.com/${r}` },
};

type Std = Partial<Record<"lint" | "test" | "build" | "e2e", PrCheck["state"]>>;

interface Spec {
  host: PrHost;
  repo: string;
  n: number;
  title: string;
  author?: string;
  state?: PrInfo["state"];
  draft?: boolean;
  head: string;
  base?: string;
  labels?: string[];
  size: [number, number, number];
  updated: number;
  opened: number;
  merged?: number;
  checks: PrCheck[];
  review: PrInfo["review"]["state"];
  reviewers?: PrReviewer[];
  comments: number;
  threads: number | null;
  conflicts?: boolean;
}

function std(now: number, s: Std = {}, at = now - HOUR): PrCheck[] {
  const run = (name: string, state: PrCheck["state"], secs: number, required: boolean): PrCheck => ({
    name,
    state,
    required,
    url: null,
    started: new Date(at).toISOString(),
    ...(state === "running" || state === "queued" ? {} : { finished: new Date(at + secs * 1000).toISOString() }),
  });
  return [run("lint", s.lint ?? "passed", 41, true), run("test (ubuntu-latest)", s.test ?? "passed", 182, true), run("build", s.build ?? "passed", 108, true), run("e2e (chromium)", s.e2e ?? "passed", 390, false)];
}

function pr(now: number, s: Spec): PrInfo {
  const h = HOSTS[s.host];
  const iso = (ms: number) => new Date(now - ms).toISOString();
  const state = s.state ?? "open";
  const author = s.author ?? ME;
  return {
    ref: h.ref(s.repo, s.n),
    key: h.key(s.repo),
    host: s.host,
    host_name: h.name,
    repo: s.repo,
    number: s.n,
    title: s.title,
    url: h.url(s.repo, s.n),
    author,
    author_avatar: null,
    bot: /bot|dependabot/.test(author),
    draft: !!s.draft,
    state,
    created: iso(s.opened),
    updated: iso(s.updated),
    merged_at: state === "merged" ? iso(s.merged ?? s.updated) : null,
    closed_at: state === "open" ? null : iso(s.merged ?? s.updated),
    base: s.base ?? "main",
    head: s.head,
    head_repo: null,
    head_sha: Bun.hash(`${s.repo}#${s.n}`).toString(16).padStart(16, "0").repeat(3).slice(0, 40),
    labels: s.labels ?? [],
    additions: s.host === "azure" ? null : s.size[0],
    deletions: s.host === "azure" ? null : s.size[1],
    files: s.size[2],
    mergeable: s.conflicts ? "conflicts" : state === "open" ? "yes" : "unknown",
    ...(s.host === "github" ? { merge_state: s.conflicts ? ("unknown" as const) : ("clean" as const) } : {}),
    review: { state: s.review, reviewers: s.reviewers ?? [] },
    ci: ciOf(s.host === "bitbucket" || s.host === "azure" ? s.checks.map(({ required: _r, ...c }) => c) : s.checks),
    comments: s.comments,
    threads: s.threads === null ? null : { total: s.threads + Math.floor(s.comments / 3), unresolved: s.threads },
  };
}

/** The snapshot's PRs, as of `now`. */
export function fixturePrs(now: number): PrInfo[] {
  const specs: Spec[] = [
    { host: "github", repo: "acme/api", n: 1184, title: "Notification digests: batch events per user per hour", head: "feat/notify-digest", labels: ["notifications"], size: [642, 88, 14], updated: 12 * 60_000, opened: 3 * DAY, checks: std(now, { test: "failed" }), review: "approved", reviewers: [{ login: "mira", state: "approved" }], comments: 9, threads: 0 },
    { host: "github", repo: "acme/web", n: 2291, title: "Digest settings page and email preview", head: "feat/notify-digest", labels: ["notifications", "ui"], size: [418, 37, 11], updated: 40 * 60_000, opened: 2 * DAY, checks: std(now), review: "changes", reviewers: [{ login: "jo", state: "changes" }, { login: "mira", state: "requested" }], comments: 14, threads: 4 },
    { host: "gitlab", repo: "acme/docs", n: 77, title: "Document notification digests", state: "merged", head: "feat/notify-digest", labels: ["docs"], size: [96, 4, 3], updated: DAY, merged: DAY, opened: 2 * DAY, checks: std(now - DAY).slice(0, 2), review: "approved", reviewers: [{ login: "sam-p", state: "approved" }], comments: 2, threads: 0 },
    { host: "github", repo: "acme/payments", n: 479, title: "Digest delivery webhooks for payment events", state: "merged", head: "feat/notify-digest-hooks", labels: ["payments"], size: [120, 14, 4], updated: 2 * DAY, merged: 2 * DAY, opened: 3 * DAY, checks: std(now - 2 * DAY), review: "approved", reviewers: [{ login: "lee", state: "approved" }], comments: 3, threads: 0 },
    { host: "github", repo: "acme/payments", n: 482, title: "Retry webhook delivery with exponential backoff", head: "fix/webhook-retry", labels: ["payments"], size: [212, 61, 6], updated: HOUR, opened: 5 * HOUR, checks: std(now), review: "approved", reviewers: [{ login: "lee", state: "approved" }], comments: 5, threads: 0 },
    { host: "github", repo: "acme/payments", n: 483, title: "Show retry attempts on the delivery log", head: "feat/retry-log", base: "fix/webhook-retry", labels: ["payments", "ui"], size: [133, 12, 4], updated: 58 * 60_000, opened: 4 * HOUR, checks: std(now, { e2e: "running", build: "running" }, now - 10 * 60_000), review: "required", reviewers: [{ login: "lee", state: "requested" }], comments: 0, threads: 0 },
    { host: "bitbucket", repo: "acme/mobile", n: 318, title: "Push notification opt-in on first launch", head: "feat/push-optin", base: "develop", size: [287, 140, 9], updated: 3 * HOUR, opened: DAY, checks: [{ name: "pipeline: build", state: "passed", url: null, started: new Date(now - 3 * HOUR).toISOString() }], review: "required", reviewers: [{ login: "ana", state: "requested" }], comments: 3, threads: null },
    { host: "github", repo: "acme/api", n: 1179, title: "Rate-limit the public search endpoint", head: "feat/search-ratelimit", labels: ["security"], size: [74, 9, 3], updated: 2 * DAY, opened: 4 * DAY, checks: std(now - 2 * DAY), review: "approved", reviewers: [{ login: "mira", state: "approved" }], comments: 6, threads: 0, conflicts: true },
    { host: "github", repo: "acme/web", n: 2287, title: "Move the settings pages to the new router", draft: true, head: "chore/router-v2", labels: ["refactor"], size: [1290, 1102, 38], updated: 5 * HOUR, opened: 6 * DAY, checks: std(now - 5 * HOUR, { e2e: "cancelled", test: "cancelled" }), review: "none", comments: 1, threads: 0 },
    { host: "github", repo: "acme/web", n: 2290, title: "Fix the date picker's week start in en-GB", author: "jo", head: "fix/datepicker-week", labels: ["bug"], size: [18, 6, 2], updated: 25 * 60_000, opened: 3 * HOUR, checks: std(now), review: "required", reviewers: [{ login: ME, state: "requested" }], comments: 0, threads: 0 },
    { host: "gitea", repo: "acme/infra", n: 56, title: "Terraform: move the cache to its own subnet", author: "sam-p", head: "infra/cache-subnet", labels: ["infra"], size: [120, 44, 5], updated: HOUR, opened: DAY, checks: [{ name: "plan", state: "passed", url: null, started: new Date(now - HOUR).toISOString() }], review: "required", reviewers: [{ login: ME, state: "requested" }], comments: 2, threads: null },
    { host: "azure", repo: "acme/billing/billing-svc", n: 902, title: "Invoice PDF: right-to-left layouts", author: "ana", head: "feat/rtl-invoices", size: [205, 31, 7], updated: 4 * HOUR, opened: 2 * DAY, checks: [{ name: "Build pipeline", state: "failed", url: null, started: new Date(now - 4 * HOUR).toISOString() }], review: "required", reviewers: [{ login: ME, state: "requested" }], comments: 4, threads: 2 },
    { host: "github", repo: "acme/api", n: 1186, title: "Bump hono from 4.9.2 to 4.9.4", author: "dependabot[bot]", head: "dependabot/npm/hono-4.9.4", labels: ["dependencies"], size: [6, 6, 2], updated: 6 * HOUR, opened: 6 * HOUR, checks: std(now - 6 * HOUR), review: "required", comments: 0, threads: 0 },
    { host: "github", repo: "acme/web", n: 2280, title: "Accessible focus rings on every button", state: "merged", head: "fix/focus-rings", labels: ["a11y"], size: [58, 21, 6], updated: 3 * DAY, merged: 3 * DAY, opened: 8 * DAY, checks: std(now - 3 * DAY), review: "approved", reviewers: [{ login: "jo", state: "approved" }], comments: 3, threads: 0 },
    { host: "gitlab", repo: "acme/docs", n: 74, title: "Rewrite the self-hosting guide", state: "merged", head: "docs/self-hosting", labels: ["docs"], size: [410, 290, 7], updated: 4 * DAY, merged: 4 * DAY, opened: 9 * DAY, checks: [], review: "approved", reviewers: [{ login: "sam-p", state: "approved" }], comments: 8, threads: 0 },
    { host: "github", repo: "acme/api", n: 1181, title: "Self-hosting: read the database URL from a file", head: "feat/db-url-file", size: [44, 3, 2], updated: DAY, opened: 2 * DAY, checks: std(now - DAY), review: "commented", reviewers: [{ login: "lee", state: "commented" }], comments: 4, threads: 2 },
    { host: "github", repo: "acme/web", n: 2275, title: "Self-hosting banner in the admin area", state: "closed", head: "feat/selfhost-banner", size: [30, 0, 1], updated: 8 * DAY, opened: 12 * DAY, checks: [], review: "none", comments: 1, threads: 0 },
    { host: "github", repo: "acme/api", n: 1188, title: "PAY-412: refunds API returns the processor's reference", author: "lee", head: "lee/refund-ref", labels: ["payments"], size: [66, 12, 3], updated: 2 * HOUR, opened: DAY, checks: std(now - 2 * HOUR), review: "required", reviewers: [{ login: "mira", state: "requested" }], comments: 1, threads: 0 },
    { host: "github", repo: "acme/payments", n: 486, title: "PAY-412 show the processor reference on refunds", author: "lee", head: "lee/pay-412-ui", labels: ["payments"], size: [91, 8, 4], updated: 2 * HOUR, opened: DAY, checks: std(now - 2 * HOUR, { e2e: "running" }), review: "required", reviewers: [{ login: "mira", state: "requested" }], comments: 0, threads: 0 },
  ];
  return specs.map((s) => pr(now, s));
}

const NOTES: [file: string | null, line: number | null, text: string][] = [
  ["src/webhooks/retry.ts", 42, "This retries on 4xx too, so a bad request is sent six times."],
  ["src/webhooks/sign.ts", 18, "Compare the signature in constant time."],
  ["src/jobs/digest.ts", 97, "What happens when the queue is empty here?"],
  [null, null, "Can we split the refactor out of this? It hides the one line that matters."],
  ["README.md", 12, "The new setting isn't in the docs yet."],
];

/** What the review panel shows for a PR: its reviewers and thread counts, with a rule its host could give. */
export function fixturePanel(p: PrInfo): HostPanel {
  const people = p.review.reviewers.map((r) => ({ ...r, ...(p.host === "azure" ? { required: true } : {}), ...(p.number === 1184 ? { stale: true } : {}) }));
  const waiting = people.filter((r) => r.state !== "approved").length;
  const done = p.review.state === "approved";
  const rule: Record<PrHost, () => HostPanel["rules"]> = {
    github: () => rulesOf("From GitHub's branch rules. GitHub says if a review is still required, not how many.", [GITHUB_RULE[p.review.state] ?? { state: "none", text: "No review rule on this branch" }]),
    gitlab: () => rulesOf("From GitLab's approval rules.", [done ? { state: "met", text: "1 of 1 approval" } : { state: "needs", text: "1 more approval needed" }]),
    azure: () =>
      rulesOf("From the branch policies in Azure DevOps.", [
        { state: waiting ? "needs" : "met", text: waiting ? `Waiting for ${waiting} required ${waiting === 1 ? "reviewer" : "reviewers"}` : "Required reviewers approved" },
        { state: p.ci.state === "failed" ? "blocked" : "met", text: "Build pipeline" },
      ]),
    gitea: () => rulesOf("From Gitea's branch protection.", [{ state: "needs", text: `${people.length - waiting} of 2 approvals` }]),
    bitbucket: () => ({ state: "denied", why: 'Bitbucket Cloud (bitbucket.org) refused the merge checks (403): the token is missing a permission; it needs "Repositories: Admin"' }),
  };
  const open = p.threads?.unresolved ?? 1;
  const total = Math.min(NOTES.length, open + (p.comments ? 1 : 0));
  const threads = NOTES.slice(0, total).map(([file, line, text], i): HostThread => ({ id: `seed-${p.number}-${i}`, author: people[i % Math.max(1, people.length)]?.login ?? "lee", file, line, text, state: i < open ? "open" : "resolved", url: p.url }));
  return {
    people: ok(listOf([...people, ...(p.number === 2291 ? [{ login: "lint-helper[bot]", state: "commented" as const, bot: true }] : [])])),
    rules: p.state === "open" ? rule[p.host]() : rulesOf("", []),
    threads: p.number === 2287 ? cannot("The dev snapshot leaves this one out, to show a part that can't be read.") : ok(listOf(threads)),
  };
}

const GITHUB_RULE: Partial<Record<PrInfo["review"]["state"], PanelRule>> = {
  approved: { state: "met", text: "Approved" },
  changes: { state: "blocked", text: "Changes requested" },
  required: { state: "needs", text: "A review is still required" },
};

const GROUPS = [
  { name: "Notification digests", description: "Hourly digests: API batching, the settings page, the webhooks and the docs.", prs: ["github.com/acme/api#1184", "github.com/acme/web#2291", "gitlab.com/acme/docs!77", "github.com/acme/payments#479"] },
  { name: "Self-hosting polish", description: "Database URL from a file and the rewritten guide.", prs: ["gitlab.com/acme/docs!74", "github.com/acme/api#1181", "github.com/acme/web#2275"] },
  { name: "Focus rings", description: "Keyboard focus across the app.", prs: ["github.com/acme/web#2280"], archived: true },
];

/** Writes the PR snapshot (fresh every seed) and the PR groups (once). */
export async function seedPrs(store: TenantStore, now = Date.now()) {
  const prs = fixturePrs(now);
  const hosts = [...new Set(prs.map((p) => p.host))];
  const fixture: PrFixture = { seeded_at: now, me: hosts.map((h) => `${h}:${ME}`), prs, panels: Object.fromEntries(prs.map((p) => [p.ref, fixturePanel(p)])) };
  await store.set(FIXTURE_KEY, fixture);
  const groups = new PrGroupStore(store);
  const have = new Set((await groups.list()).map((g) => g.name));
  const keyOf = new Map(prs.map((p) => [p.ref, p.key]));
  for (const g of GROUPS) {
    if (have.has(g.name)) continue;
    const made = await groups.create({ name: g.name, description: g.description, members: g.prs.map((ref) => ({ ref, repo_key: keyOf.get(ref)! })), by: "cli" });
    if (g.archived) await groups.update(made.id, { archived: true });
  }
}
