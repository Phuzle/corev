// Fake data for the Pull requests mockups (overview, list, PR groups). T-02.
import { CircleCheck, CircleDashed, CircleDot, Eye, GitMerge, GitPullRequestDraft, Hourglass, type LucideIcon, MessageSquareWarning, MessagesSquare, OctagonX, Swords } from "lucide-react";
import type { HostId } from "./data";

export type NextStep = "fix-conflicts" | "fix-ci" | "address-changes" | "resolve-threads" | "review-it" | "wait-ci" | "wait-review" | "ready" | "draft" | "merged" | "closed";
export type CiState = "failed" | "running" | "passed" | "cancelled" | "none";
export type ReviewState = "approved" | "changes" | "required" | "commented" | "none";
export type CheckState = "failed" | "running" | "passed" | "cancelled" | "skipped";

export interface Check {
  name: string;
  state: CheckState;
  /** e.g. "2m 14s" */
  took?: string;
  required?: boolean;
}

export interface Reviewer {
  login: string;
  initials: string;
  state: "approved" | "changes" | "commented" | "requested";
}

export interface PR {
  id: string;
  host: HostId;
  repo: string;
  number: number;
  title: string;
  author: string;
  mine: boolean;
  bot?: boolean;
  draft?: boolean;
  state: "open" | "merged" | "closed";
  branch: string;
  base: string;
  /** Number of the PR this one is stacked on (same repo). */
  stackedOn?: number;
  labels: string[];
  additions: number;
  deletions: number;
  files: number;
  updated: string;
  opened: string;
  ci: CiState;
  checks: Check[];
  review: ReviewState;
  reviewers: Reviewer[];
  /** A review is asked of you. */
  askedOfMe?: boolean;
  comments: number;
  /** null: the host can't say. */
  threads: number | null;
  conflicts?: boolean;
  next: NextStep;
  group?: string;
  /** corev's own review of it. */
  corev?: { state: "reviewed" | "running" | "queued"; findings?: number; when?: string };
  mergedAgo?: string;
}

export const nextMeta: Record<NextStep, { label: string; short: string; icon: LucideIcon; tone: string; help: string; rank: number; bar: string }> = {
  "fix-conflicts": {
    label: "Fix conflicts",
    short: "Conflicts",
    icon: Swords,
    tone: "bg-destructive/10 text-destructive",
    help: "The branch can't merge into its base until the conflicts are resolved.",
    rank: 0,
    bar: "bg-destructive",
  },
  "fix-ci": {
    label: "Fix CI",
    short: "CI failing",
    icon: OctagonX,
    tone: "bg-destructive/10 text-destructive",
    help: "A check that counts failed on the latest commit.",
    rank: 1,
    bar: "bg-destructive",
  },
  "address-changes": {
    label: "Address changes",
    short: "Changes asked",
    icon: MessageSquareWarning,
    tone: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    help: "A reviewer asked for changes.",
    rank: 2,
    bar: "bg-amber-500",
  },
  "resolve-threads": {
    label: "Resolve threads",
    short: "Open threads",
    icon: MessagesSquare,
    tone: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    help: "Review threads are still unresolved.",
    rank: 3,
    bar: "bg-amber-500",
  },
  "review-it": { label: "Review it", short: "Your review", icon: Eye, tone: "bg-primary/10 text-primary", help: "Someone asked you to review this.", rank: 4, bar: "bg-primary" },
  "wait-ci": { label: "Wait for CI", short: "CI running", icon: Hourglass, tone: "bg-sky-500/15 text-sky-700 dark:text-sky-400", help: "Checks are still running.", rank: 5, bar: "bg-sky-500" },
  "wait-review": {
    label: "Wait for review",
    short: "Awaiting review",
    icon: CircleDot,
    tone: "bg-muted text-muted-foreground",
    help: "Nothing to do until a reviewer answers.",
    rank: 6,
    bar: "bg-muted-foreground/50",
  },
  ready: {
    label: "Merge it",
    short: "Ready",
    icon: GitMerge,
    tone: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    help: "Approved, CI passing, no open threads: ready to merge.",
    rank: 7,
    bar: "bg-emerald-500",
  },
  draft: {
    label: "Finish the draft",
    short: "Draft",
    icon: GitPullRequestDraft,
    tone: "bg-muted text-muted-foreground",
    help: "Still a draft. Mark it ready when it is.",
    rank: 8,
    bar: "bg-muted-foreground/30",
  },
  merged: { label: "Merged", short: "Merged", icon: GitMerge, tone: "bg-violet-500/15 text-violet-700 dark:text-violet-400", help: "Merged.", rank: 9, bar: "bg-violet-500" },
  closed: {
    label: "Closed",
    short: "Closed",
    icon: CircleDashed,
    tone: "bg-muted text-muted-foreground",
    help: "Closed without merging. It doesn't count toward a group's progress.",
    rank: 10,
    bar: "bg-muted-foreground/30",
  },
};

export const ciMeta: Record<CiState, { label: string; tone: string }> = {
  failed: { label: "Failing", tone: "text-destructive" },
  running: { label: "Running", tone: "text-sky-600 dark:text-sky-400" },
  passed: { label: "Passing", tone: "text-emerald-600 dark:text-emerald-400" },
  cancelled: { label: "Cancelled", tone: "text-muted-foreground" },
  none: { label: "No checks", tone: "text-muted-foreground" },
};

export const reviewMeta: Record<ReviewState, { label: string; tone: string; icon: LucideIcon }> = {
  approved: { label: "Approved", tone: "text-emerald-600 dark:text-emerald-400", icon: CircleCheck },
  changes: { label: "Changes asked", tone: "text-amber-600 dark:text-amber-400", icon: MessageSquareWarning },
  required: { label: "Review required", tone: "text-muted-foreground", icon: CircleDot },
  commented: { label: "Commented", tone: "text-muted-foreground", icon: MessagesSquare },
  none: { label: "No review", tone: "text-muted-foreground", icon: CircleDashed },
};

const std = (s: Partial<Record<"lint" | "test" | "build" | "e2e", CheckState>>): Check[] => [
  { name: "lint", state: s.lint ?? "passed", took: "41s", required: true },
  { name: "test (ubuntu-latest)", state: s.test ?? "passed", took: "3m 02s", required: true },
  { name: "build", state: s.build ?? "passed", took: "1m 48s", required: true },
  { name: "e2e (chromium)", state: s.e2e ?? "passed", took: "6m 30s" },
];

export const prs: PR[] = [
  {
    id: "p1",
    host: "github",
    repo: "acme/api",
    number: 1184,
    title: "Notification digests: batch events per user per hour",
    author: "you",
    mine: true,
    state: "open",
    branch: "feat/notify-digest",
    base: "main",
    labels: ["notifications"],
    additions: 642,
    deletions: 88,
    files: 14,
    updated: "12m ago",
    opened: "3d",
    ci: "failed",
    checks: std({ test: "failed" }),
    review: "approved",
    reviewers: [{ login: "mira", initials: "MK", state: "approved" }],
    comments: 9,
    threads: 0,
    next: "fix-ci",
    group: "g1",
    corev: { state: "reviewed", findings: 3, when: "2h ago" },
  },
  {
    id: "p2",
    host: "github",
    repo: "acme/web",
    number: 2291,
    title: "Digest settings page and email preview",
    author: "you",
    mine: true,
    state: "open",
    branch: "feat/notify-digest",
    base: "main",
    stackedOn: undefined,
    labels: ["notifications", "ui"],
    additions: 418,
    deletions: 37,
    files: 11,
    updated: "40m ago",
    opened: "2d",
    ci: "passed",
    checks: std({}),
    review: "changes",
    reviewers: [
      { login: "jo", initials: "JO", state: "changes" },
      { login: "mira", initials: "MK", state: "requested" },
    ],
    comments: 14,
    threads: 4,
    next: "address-changes",
    group: "g1",
  },
  {
    id: "p3",
    host: "gitlab",
    repo: "acme/docs",
    number: 77,
    title: "Document notification digests",
    author: "you",
    mine: true,
    state: "merged",
    branch: "feat/notify-digest",
    base: "main",
    labels: ["docs"],
    additions: 96,
    deletions: 4,
    files: 3,
    updated: "yesterday",
    opened: "2d",
    ci: "passed",
    checks: std({}).slice(0, 2),
    review: "approved",
    reviewers: [{ login: "sam", initials: "SP", state: "approved" }],
    comments: 2,
    threads: 0,
    next: "merged",
    group: "g1",
    mergedAgo: "yesterday",
  },
  {
    id: "p4",
    host: "github",
    repo: "acme/payments",
    number: 482,
    title: "Retry webhook delivery with exponential backoff",
    author: "you",
    mine: true,
    state: "open",
    branch: "fix/webhook-retry",
    base: "main",
    labels: ["payments"],
    additions: 212,
    deletions: 61,
    files: 6,
    updated: "1h ago",
    opened: "5h",
    ci: "passed",
    checks: std({}),
    review: "approved",
    reviewers: [{ login: "lee", initials: "LW", state: "approved" }],
    comments: 5,
    threads: 0,
    next: "ready",
    corev: { state: "reviewed", findings: 0, when: "1h ago" },
  },
  {
    id: "p5",
    host: "github",
    repo: "acme/payments",
    number: 483,
    title: "Show retry attempts on the delivery log",
    author: "you",
    mine: true,
    state: "open",
    branch: "feat/retry-log",
    base: "fix/webhook-retry",
    stackedOn: 482,
    labels: ["payments", "ui"],
    additions: 133,
    deletions: 12,
    files: 4,
    updated: "58m ago",
    opened: "4h",
    ci: "running",
    checks: std({ e2e: "running", build: "running" }),
    review: "required",
    reviewers: [{ login: "lee", initials: "LW", state: "requested" }],
    comments: 0,
    threads: 0,
    next: "wait-ci",
  },
  {
    id: "p6",
    host: "bitbucket",
    repo: "acme/mobile",
    number: 318,
    title: "Push notification opt-in on first launch",
    author: "you",
    mine: true,
    state: "open",
    branch: "feat/push-optin",
    base: "develop",
    labels: [],
    additions: 287,
    deletions: 140,
    files: 9,
    updated: "3h ago",
    opened: "1d",
    ci: "passed",
    checks: [{ name: "pipeline: build", state: "passed", took: "8m 12s" }],
    review: "required",
    reviewers: [{ login: "ana", initials: "AR", state: "requested" }],
    comments: 3,
    threads: null,
    next: "wait-review",
  },
  {
    id: "p7",
    host: "github",
    repo: "acme/api",
    number: 1179,
    title: "Rate-limit the public search endpoint",
    author: "you",
    mine: true,
    state: "open",
    branch: "feat/search-ratelimit",
    base: "main",
    labels: ["security"],
    additions: 74,
    deletions: 9,
    files: 3,
    updated: "2d ago",
    opened: "4d",
    ci: "passed",
    checks: std({}),
    review: "approved",
    reviewers: [{ login: "mira", initials: "MK", state: "approved" }],
    comments: 6,
    threads: 0,
    conflicts: true,
    next: "fix-conflicts",
  },
  {
    id: "p8",
    host: "github",
    repo: "acme/web",
    number: 2287,
    title: "Move the settings pages to the new router",
    author: "you",
    mine: true,
    draft: true,
    state: "open",
    branch: "chore/router-v2",
    base: "main",
    labels: ["refactor"],
    additions: 1290,
    deletions: 1102,
    files: 38,
    updated: "5h ago",
    opened: "6d",
    ci: "cancelled",
    checks: std({ e2e: "cancelled", test: "cancelled" }),
    review: "none",
    reviewers: [],
    comments: 1,
    threads: 0,
    next: "draft",
  },
  {
    id: "p9",
    host: "github",
    repo: "acme/web",
    number: 2290,
    title: "Fix the date picker's week start in en-GB",
    author: "jo",
    mine: false,
    state: "open",
    askedOfMe: true,
    branch: "fix/datepicker-week",
    base: "main",
    labels: ["bug"],
    additions: 18,
    deletions: 6,
    files: 2,
    updated: "25m ago",
    opened: "3h",
    ci: "passed",
    checks: std({}),
    review: "required",
    reviewers: [{ login: "you", initials: "YO", state: "requested" }],
    comments: 0,
    threads: 0,
    next: "review-it",
    corev: { state: "reviewed", findings: 1, when: "20m ago" },
  },
  {
    id: "p10",
    host: "gitea",
    repo: "ops/infra",
    number: 56,
    title: "Terraform: move the cache to its own subnet",
    author: "sam",
    mine: false,
    state: "open",
    askedOfMe: true,
    branch: "infra/cache-subnet",
    base: "main",
    labels: ["infra"],
    additions: 120,
    deletions: 44,
    files: 5,
    updated: "1h ago",
    opened: "1d",
    ci: "passed",
    checks: [{ name: "plan", state: "passed", took: "1m 10s", required: true }],
    review: "required",
    reviewers: [{ login: "you", initials: "YO", state: "requested" }],
    comments: 2,
    threads: 1,
    next: "review-it",
    corev: { state: "running" },
  },
  {
    id: "p11",
    host: "azure",
    repo: "acme/billing-svc",
    number: 902,
    title: "Invoice PDF: right-to-left layouts",
    author: "ana",
    mine: false,
    state: "open",
    askedOfMe: true,
    branch: "feat/rtl-invoices",
    base: "main",
    labels: [],
    additions: 205,
    deletions: 31,
    files: 7,
    updated: "4h ago",
    opened: "2d",
    ci: "failed",
    checks: [{ name: "Build pipeline", state: "failed", took: "4m 02s", required: true }],
    review: "required",
    reviewers: [{ login: "you", initials: "YO", state: "requested" }],
    comments: 4,
    threads: 2,
    next: "review-it",
  },
  {
    id: "p12",
    host: "github",
    repo: "acme/api",
    number: 1186,
    title: "Bump hono from 4.9.2 to 4.9.4",
    author: "dependabot",
    mine: false,
    bot: true,
    state: "open",
    branch: "dependabot/npm/hono-4.9.4",
    base: "main",
    labels: ["dependencies"],
    additions: 6,
    deletions: 6,
    files: 2,
    updated: "6h ago",
    opened: "6h",
    ci: "passed",
    checks: std({}),
    review: "required",
    reviewers: [],
    comments: 0,
    threads: 0,
    next: "wait-review",
  },
  {
    id: "p13",
    host: "github",
    repo: "acme/web",
    number: 2280,
    title: "Accessible focus rings on every button",
    author: "you",
    mine: true,
    state: "merged",
    branch: "fix/focus-rings",
    base: "main",
    labels: ["a11y"],
    additions: 58,
    deletions: 21,
    files: 6,
    updated: "Mon",
    opened: "8d",
    ci: "passed",
    checks: std({}),
    review: "approved",
    reviewers: [{ login: "jo", initials: "JO", state: "approved" }],
    comments: 3,
    threads: 0,
    next: "merged",
    mergedAgo: "Mon",
  },
  {
    id: "p14",
    host: "gitlab",
    repo: "acme/docs",
    number: 74,
    title: "Rewrite the self-hosting guide",
    author: "you",
    mine: true,
    state: "merged",
    branch: "docs/self-hosting",
    base: "main",
    labels: ["docs"],
    additions: 410,
    deletions: 290,
    files: 7,
    updated: "Tue",
    opened: "9d",
    ci: "passed",
    checks: [],
    review: "approved",
    reviewers: [{ login: "sam", initials: "SP", state: "approved" }],
    comments: 8,
    threads: 0,
    next: "merged",
    group: "g2",
    mergedAgo: "Tue",
  },
  {
    id: "p15",
    host: "github",
    repo: "acme/api",
    number: 1181,
    title: "Self-hosting: read the database URL from a file",
    author: "you",
    mine: true,
    state: "open",
    branch: "feat/db-url-file",
    base: "main",
    labels: [],
    additions: 44,
    deletions: 3,
    files: 2,
    updated: "1d ago",
    opened: "2d",
    ci: "passed",
    checks: std({}),
    review: "commented",
    reviewers: [{ login: "lee", initials: "LW", state: "commented" }],
    comments: 4,
    threads: 2,
    next: "resolve-threads",
    group: "g2",
  },
  {
    id: "p16",
    host: "github",
    repo: "acme/web",
    number: 2275,
    title: "Self-hosting banner in the admin area",
    author: "you",
    mine: true,
    state: "closed",
    branch: "feat/selfhost-banner",
    base: "main",
    labels: [],
    additions: 30,
    deletions: 0,
    files: 1,
    updated: "last week",
    opened: "12d",
    ci: "passed",
    checks: [],
    review: "none",
    reviewers: [],
    comments: 1,
    threads: 0,
    next: "closed",
    group: "g2",
  },
  {
    id: "p17",
    host: "github",
    repo: "acme/api",
    number: 1188,
    title: "PAY-412: refunds API returns the processor's reference",
    author: "lee",
    mine: false,
    state: "open",
    branch: "lee/refund-ref",
    base: "main",
    labels: ["payments"],
    additions: 66,
    deletions: 12,
    files: 3,
    updated: "2h ago",
    opened: "1d",
    ci: "passed",
    checks: std({}),
    review: "required",
    reviewers: [{ login: "mira", initials: "MK", state: "requested" }],
    comments: 1,
    threads: 0,
    next: "wait-review",
  },
  {
    id: "p18",
    host: "github",
    repo: "acme/payments",
    number: 486,
    title: "PAY-412 show the processor reference on refunds",
    author: "lee",
    mine: false,
    state: "open",
    branch: "lee/pay-412-ui",
    base: "main",
    labels: ["payments"],
    additions: 91,
    deletions: 8,
    files: 4,
    updated: "2h ago",
    opened: "1d",
    ci: "running",
    checks: std({ e2e: "running" }),
    review: "required",
    reviewers: [{ login: "mira", initials: "MK", state: "requested" }],
    comments: 0,
    threads: 0,
    next: "wait-ci",
  },
];

/** People on the fake hosts. The real page uses each host's avatar URL. */
export const people: Record<string, { initials: string; name: string }> = {
  you: { initials: "YO", name: "You" },
  jo: { initials: "JO", name: "Jo Okafor" },
  sam: { initials: "SP", name: "Sam Patel" },
  ana: { initials: "AR", name: "Ana Ruiz" },
  lee: { initials: "LW", name: "Lee Wong" },
  mira: { initials: "MK", name: "Mira Kim" },
  dependabot: { initials: "DB", name: "dependabot[bot]" },
};

/** Minutes since an "updated" label like "12m ago", "yesterday" or "Mon", for sorting the fake data. */
export function ageMins(s: string) {
  const m = s.match(/^(\d+)([mhd])/);
  if (m) return Number(m[1]) * ({ m: 1, h: 60, d: 1440 } as const)[m[2] as "m" | "h" | "d"];
  return ({ yesterday: 1440, Mon: 2 * 1440, Tue: 1440 * 1.5, "last week": 7 * 1440 } as Record<string, number>)[s] ?? 99999;
}

export const prRef = (p: PR) => (p.host === "gitlab" ? `${p.repo}!${p.number}` : `${p.repo}#${p.number}`);

export interface PrGroup {
  id: string;
  name: string;
  description: string;
  archived?: boolean;
  created: string;
  prs: string[];
  /** Enterprise: PRs in repos this member's teams can't read. */
  hidden?: number;
}

export const prGroups: PrGroup[] = [
  { id: "g1", name: "Notification digests", description: "Hourly digests: API batching, the settings page and the docs.", created: "3d ago", prs: ["p1", "p2", "p3"], hidden: 1 },
  { id: "g2", name: "Self-hosting polish", description: "Database URL from a file and the rewritten guide.", created: "9d ago", prs: ["p14", "p15", "p16"] },
  { id: "g3", name: "Focus rings", description: "Keyboard focus across the app.", created: "3w ago", archived: true, prs: ["p13"] },
];

export interface Suggestion {
  id: string;
  why: "branch" | "ticket";
  key: string;
  prs: string[];
}

export const suggestions: Suggestion[] = (
  [
    { id: "s1", why: "ticket", key: "PAY-412", prs: ["p17", "p18"] },
    { id: "s2", why: "branch", key: "feat/retry-log", prs: ["p5"] },
  ] satisfies Suggestion[]
).filter((s) => s.prs.length > 1);

export const byId = (id: string) => prs.find((p) => p.id === id)!;

export function groupProgress(g: PrGroup) {
  const list = g.prs.map(byId);
  const counted = list.filter((p) => p.state !== "closed");
  const merged = counted.filter((p) => p.state === "merged").length;
  return { merged, total: counted.length, open: list.filter((p) => p.state === "open"), closed: list.filter((p) => p.state === "closed").length };
}

/** What each host can't tell corev, shown wherever the missing value would be. */
export const hostGaps: Partial<Record<HostId, string[]>> = {
  bitbucket: ["unresolved review threads", "whether a check is required"],
  azure: ["whether a check is required"],
  gitea: ["re-runs of a check (every run is shown)"],
};

export const repoGlance = [
  { repo: "acme/api", host: "github" as HostId, open: 5, failing: 1, awaiting: 2, merged: 3 },
  { repo: "acme/web", host: "github" as HostId, open: 4, failing: 0, awaiting: 1, merged: 4 },
  { repo: "acme/payments", host: "github" as HostId, open: 3, failing: 0, awaiting: 2, merged: 1 },
  { repo: "acme/docs", host: "gitlab" as HostId, open: 0, failing: 0, awaiting: 0, merged: 2 },
  { repo: "acme/mobile", host: "bitbucket" as HostId, open: 1, failing: 0, awaiting: 1, merged: 0 },
  { repo: "ops/infra", host: "gitea" as HostId, open: 1, failing: 0, awaiting: 1, merged: 0 },
  { repo: "acme/billing-svc", host: "azure" as HostId, open: 1, failing: 1, awaiting: 1, merged: 0 },
];
