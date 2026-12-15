import {
  type CiState,
  type CheckState,
  NEEDS_YOU_STEPS,
  NEXT_STEPS,
  type NextStep,
  type PrCheck,
  type PrGroupProgress,
  type PrGroupStatus,
  type PrInfo,
  type PrView,
  type RepoGlance,
  WAITING_STEPS,
} from "../shared/prs";

// What each pull request needs next, the "needs attention" order, the overview's buckets,
// PR group progress and suggested groups. Pure: no hosts, no stores, so every case is a
// unit test (test/prs/next.test.ts).

// ---------------------------------------------------------------- CI

const SERIOUS: Record<CheckState, number> = { failed: 0, running: 1, queued: 2, cancelled: 3, passed: 4, neutral: 5, skipped: 6 };

/**
 * A commit can carry several runs of the same check: a re-run after a failure, or a run
 * cancelled when a newer one started. Only the latest run of each name says where it
 * stands (newest start wins; without times, the more serious state), so a check that
 * failed and then passed counts as passing.
 */
export function latestChecks(all: PrCheck[]): { checks: PrCheck[]; superseded: number } {
  const latest = new Map<string, PrCheck>();
  for (const c of all) {
    const had = latest.get(c.name);
    const newer = (c.started ?? "") > (had?.started ?? "");
    const worse = !c.started && !had?.started && had && SERIOUS[c.state] < SERIOUS[had.state];
    if (!had || newer || worse) latest.set(c.name, c);
  }
  const checks = [...latest.values()].sort((a, b) => SERIOUS[a.state] - SERIOUS[b.state] || a.name.localeCompare(b.name));
  return { checks, superseded: all.length - checks.length };
}

/** The PR's CI from the latest runs: failing if any failed, running if any is still going. */
export function ciState(checks: PrCheck[]): CiState {
  if (!checks.length) return "none";
  if (checks.some((c) => c.state === "failed")) return "failed";
  if (checks.some((c) => c.state === "running" || c.state === "queued")) return "running";
  if (checks.some((c) => c.state === "passed")) return "passed";
  if (checks.some((c) => c.state === "cancelled")) return "cancelled";
  return "passed"; // only skipped / neutral checks: nothing blocks
}

/** latestChecks + ciState, as providers fill PrInfo.ci. */
export function ciOf(all: PrCheck[]): PrInfo["ci"] {
  const { checks, superseded } = latestChecks(all);
  return { state: ciState(checks), checks, superseded };
}

// ---------------------------------------------------------------- who

/** "github:octocat": a host login, lower-cased, as `me` holds them. */
export const loginKey = (host: string, login: string) => `${host}:${login.replace(/^@/, "").toLowerCase()}`;

export const isMine = (p: PrInfo, me: Set<string>) => me.has(loginKey(p.host, p.author));

export const askedOfMe = (p: PrInfo, me: Set<string>) => p.state === "open" && p.review.reviewers.some((r) => r.state === "requested" && !r.team && me.has(loginKey(p.host, r.login)));

const BOT = /\[bot\]$|-bot$|^dependabot|^renovate/i;
export const isBot = (login: string) => BOT.test(login);

// ---------------------------------------------------------------- next step

/**
 * The next step a PR needs. Someone else's PR that asks for your review is yours to
 * review, whatever its CI says; otherwise the step is what the PR needs from its author,
 * most pressing first: conflicts, failing CI, requested changes, open threads, then a
 * draft, running CI and reviews still to come. `threads: null` (the host can't say)
 * never blocks.
 */
export function nextStep(p: PrInfo, who: { mine: boolean; asked: boolean }): NextStep {
  if (p.state === "merged") return "merged";
  if (p.state === "closed") return "closed";
  if (!who.mine && who.asked && !p.draft) return "review-it";
  if (p.mergeable === "conflicts") return "fix-conflicts";
  if (p.ci.state === "failed") return "fix-ci";
  if (p.review.state === "changes") return "address-changes";
  if (p.threads && p.threads.unresolved > 0) return "resolve-threads";
  if (p.draft) return "draft";
  if (p.ci.state === "running") return "wait-ci";
  if (p.review.state === "required") return "wait-review";
  if (p.review.state !== "approved" && p.review.reviewers.some((r) => r.state === "requested")) return "wait-review";
  if (p.merge_state === "blocked") return "wait-review";
  return "ready";
}

export const rank = (s: NextStep) => NEXT_STEPS.indexOf(s);

/** "Needs attention": blocked first (conflicts, failing CI), then changes asked, open threads…; newest update first within a step. */
export function byAttention(a: PrView, b: PrView): number {
  return rank(a.next) - rank(b.next) || b.updated.localeCompare(a.updated);
}

/** The open PR in the same repo whose head branch is this PR's base: the PR it is stacked on. */
export function stackedOn(p: PrInfo, all: PrInfo[]): number | null {
  if (p.state !== "open") return null;
  const parent = all.find((x) => x !== p && x.key === p.key && x.state === "open" && !x.head_repo && x.head === p.base);
  return parent?.number ?? null;
}

/** PrInfo → PrView for the person asking. `groupsOf` maps a lower-cased ref to group ids. */
export function viewsOf(prs: PrInfo[], me: Set<string>, groupsOf: (ref: string) => string[] = () => [], corevOf: (ref: string) => PrView["corev"] = () => null): PrView[] {
  return prs.map((p) => {
    const mine = isMine(p, me);
    const asked = askedOfMe(p, me);
    return { ...p, next: nextStep(p, { mine, asked }), mine, asked_of_me: asked, stacked_on: stackedOn(p, prs), groups: groupsOf(p.ref.toLowerCase()), corev: corevOf(p.ref) };
  });
}

// ---------------------------------------------------------------- overview

const WEEK = 7 * 86_400_000;
const mergedSince = (p: PrInfo, since: number) => p.state === "merged" && !!p.merged_at && Date.parse(p.merged_at) >= since;

/** The overview's four buckets, my open PRs by step, and each repository at a glance. */
export function overviewOf(prs: PrView[], now = Date.now()) {
  const since = now - WEEK;
  const mineOpen = prs.filter((p) => p.mine && p.state === "open");
  const needs_you = mineOpen.filter((p) => NEEDS_YOU_STEPS.includes(p.next)).sort(byAttention);
  const asked_of_you = prs.filter((p) => p.asked_of_me && p.state === "open").sort(byAttention);
  const waiting = mineOpen.filter((p) => WAITING_STEPS.includes(p.next)).sort(byAttention);
  const merged_this_week = prs.filter((p) => p.mine && mergedSince(p, since)).sort((a, b) => (b.merged_at ?? "").localeCompare(a.merged_at ?? ""));
  const by_step = NEXT_STEPS.filter((s) => s !== "merged" && s !== "closed" && s !== "review-it")
    .map((step) => ({ step, count: mineOpen.filter((p) => p.next === step).length }))
    .filter((x) => x.count > 0);
  const repos = new Map<string, RepoGlance>();
  for (const p of prs) {
    const r = repos.get(p.key) ?? { key: p.key, host: p.host, repo: p.repo, open: 0, failing: 0, awaiting: 0, merged: 0 };
    if (p.state === "open") {
      r.open++;
      if (p.ci.state === "failed") r.failing++;
      if (p.next === "wait-review" || p.next === "review-it") r.awaiting++;
    } else if (mergedSince(p, since)) r.merged++;
    repos.set(p.key, r);
  }
  return { needs_you, asked_of_you, waiting, merged_this_week, by_step, repos: [...repos.values()].sort((a, b) => b.open - a.open || a.repo.localeCompare(b.repo)) };
}

// ---------------------------------------------------------------- groups

const FAILING: NextStep[] = ["fix-conflicts", "fix-ci", "address-changes"];

/** Progress of a group's PRs (those the asker can read): merged out of those still meant to land. */
export function progressOf(prs: PrView[]): PrGroupProgress {
  const open = prs.filter((p) => p.state === "open");
  const merged = prs.filter((p) => p.state === "merged").length;
  const closed = prs.filter((p) => p.state === "closed").length;
  return {
    merged,
    total: prs.length - closed,
    open: open.length,
    closed,
    need_you: open.filter((p) => p.mine && NEEDS_YOU_STEPS.includes(p.next)).length,
    failing: open.filter((p) => FAILING.includes(p.next)).length,
    ready: open.filter((p) => p.next === "ready").length,
    waiting: open.filter((p) => WAITING_STEPS.includes(p.next) || p.next === "review-it").length,
  };
}

/** One word for where a group stands. `missing` refs (unreadable) keep it from counting as shipped. */
export function statusOf(members: number, p: PrGroupProgress, missing: number): PrGroupStatus {
  if (!members) return "empty";
  if (!p.open && !missing) return p.merged ? "shipped" : "closed";
  if (p.failing) return "to-fix";
  if (p.need_you) return "needs-you";
  if (p.waiting) return "waiting";
  return "in-progress";
}

// ---------------------------------------------------------------- suggestions

/** Branch names that say nothing about a change. */
const COMMON = new Set(["main", "master", "develop", "dev", "staging", "production", "prod", "release", "next", "test", "trunk"]);
/** Prefixes that look like ticket keys but aren't (versions, encodings, standards). */
const NOT_TICKET = /^(V|RC|BETA|ALPHA|UTF|SHA|ISO|RFC|MD|HTTP|ES|GPT|NODE|PY|PYTHON|K8S|PART|STEP|PHASE|CVE|GHSA)-/;

/** Ticket keys like ABC-123 in a title or branch name. */
export function ticketKeys(text: string): string[] {
  const keys = new Set<string>();
  for (const m of text.matchAll(/\b([A-Za-z][A-Za-z0-9]{1,9}-\d{1,6})\b/g)) {
    const k = m[1].toUpperCase();
    if (/^[A-Z]+[0-9]*-\d+$/.test(k) && !NOT_TICKET.test(k)) keys.add(k);
  }
  return [...keys];
}

export interface Suggestion<P> {
  key: string;
  why: "branch" | "ticket";
  name: string;
  prs: P[];
}

/**
 * PRs that look like one change across repositories: open, not by a bot, in no group,
 * sharing a branch name or a ticket key (ABC-123) in the title or branch, in at least two
 * repositories. The same PRs found both ways are suggested once (as the ticket).
 */
export function suggestGroups<P extends PrInfo>(prs: P[], grouped: Set<string>, dismissed: Set<string>): Suggestion<P>[] {
  const buckets = new Map<string, Suggestion<P>>();
  const add = (key: string, why: Suggestion<P>["why"], name: string, p: P) => {
    const b = buckets.get(key) ?? { key, why, name, prs: [] };
    if (!b.prs.includes(p)) b.prs.push(p);
    buckets.set(key, b);
  };
  for (const p of prs) {
    if (p.state !== "open" || p.bot || grouped.has(p.ref.toLowerCase())) continue;
    const head = p.head.toLowerCase();
    if (head && !COMMON.has(head)) add(`b:${head}`, "branch", p.head, p);
    for (const k of ticketKeys(`${p.title} ${p.head}`)) add(`t:${k}`, "ticket", k, p);
  }
  const seen = new Set<string>();
  return [...buckets.values()]
    .filter((b) => !dismissed.has(b.key) && b.prs.length >= 2 && new Set(b.prs.map((p) => p.key)).size >= 2)
    .sort((a, b) => b.prs.length - a.prs.length || (a.why === b.why ? a.key.localeCompare(b.key) : a.why === "ticket" ? -1 : 1))
    .filter((s) => {
      const sig = s.prs.map((p) => p.ref).sort().join(" ");
      if (seen.has(sig)) return false;
      seen.add(sig);
      return true;
    });
}
