// Payload types for the pull request pages (Overview, Pull requests, PR groups) and the
// PR group MCP tools. Self-contained: no imports, so the web build can include it.

export type PrHost = "github" | "gitlab" | "gitea" | "bitbucket" | "azure";
export type PrState = "open" | "merged" | "closed";

/** What a PR needs next, most pressing first (see NEXT_STEPS for the order). */
export type NextStep =
  | "fix-conflicts"
  | "fix-ci"
  | "address-changes"
  | "resolve-threads"
  | "review-it"
  | "wait-ci"
  | "wait-review"
  | "ready"
  | "draft"
  | "merged"
  | "closed";

/** Every next step in "needs attention" order: index = rank. */
export const NEXT_STEPS: readonly NextStep[] = ["fix-conflicts", "fix-ci", "address-changes", "resolve-threads", "review-it", "wait-ci", "wait-review", "ready", "draft", "merged", "closed"];

/** Steps on the author's side: the overview's "needs you". */
export const NEEDS_YOU_STEPS: readonly NextStep[] = ["fix-conflicts", "fix-ci", "address-changes", "resolve-threads", "ready", "draft"];
/** Steps where the author waits on someone or something else. */
export const WAITING_STEPS: readonly NextStep[] = ["wait-review", "wait-ci"];

export type CiState = "failed" | "running" | "passed" | "cancelled" | "none";
export type ReviewState = "approved" | "changes" | "required" | "commented" | "none";
export type CheckState = "failed" | "running" | "queued" | "passed" | "cancelled" | "skipped" | "neutral";

/** The latest run of one CI check (older runs of the same name are left out and counted in `ci.superseded`). */
export interface PrCheck {
  name: string;
  state: CheckState;
  /** Required by branch protection; absent when the host can't say. */
  required?: boolean;
  url: string | null;
  /** ISO times. */
  started?: string;
  finished?: string;
}

export interface PrReviewer {
  login: string;
  /** Where the host gives one. */
  avatar?: string | null;
  state: "approved" | "changes" | "commented" | "requested";
  /** A team asked for review (GitHub, Azure groups). */
  team?: boolean;
}

/** One pull/merge request as its host reports it, reduced to what the pages show. Read only. */
export interface PrInfo {
  /** corev's ref for it: "github.com/acme/api#12", "gitlab.com/acme/docs!7", "codeberg.org/acme/w#3". */
  ref: string;
  /** The repo key team scopes match: "github:acme/api", "gitlab:acme/docs", "gitea:codeberg.org/acme/w". */
  key: string;
  host: PrHost;
  /** "github.com", "gitlab.example.com", "dev.azure.com". */
  host_name: string;
  /** The repo as the host names it: "acme/api", "group/sub/project", "org/project/repo". */
  repo: string;
  number: number;
  title: string;
  url: string | null;
  author: string;
  /** The author's avatar URL, where the host gives one. */
  author_avatar: string | null;
  bot: boolean;
  draft: boolean;
  state: PrState;
  /** ISO times. */
  created: string;
  updated: string;
  merged_at: string | null;
  closed_at: string | null;
  base: string;
  head: string;
  /** The repo the head branch lives in when it isn't this one (a fork). */
  head_repo: string | null;
  head_sha: string;
  labels: string[];
  /** null: the host can't say. */
  additions: number | null;
  deletions: number | null;
  files: number | null;
  /** "unknown" while the host works it out, or when it can't say. */
  mergeable: "yes" | "conflicts" | "unknown";
  /** GitHub's merge state: blocked by rules, behind the base… Absent on other hosts. */
  merge_state?: "clean" | "behind" | "blocked" | "unstable" | "unknown";
  auto_merge?: boolean;
  review: { state: ReviewState; reviewers: PrReviewer[] };
  ci: { state: CiState; checks: PrCheck[]; superseded: number };
  /** Conversation and review comments; null when the host can't say. */
  comments: number | null;
  /** Review threads; null when the host can't say. */
  threads: { total: number; unresolved: number } | null;
}

/** corev's own latest review of a PR. */
export interface PrCorevState {
  review_id: string;
  state: "queued" | "running" | "reviewed" | "error";
  findings: number;
  /** ms since epoch. */
  at: number;
}

/** A PR with what corev works out from it for the person asking. */
export interface PrView extends PrInfo {
  next: NextStep;
  /** Opened by one of the asker's host logins. */
  mine: boolean;
  /** A review is asked of one of the asker's host logins. */
  asked_of_me: boolean;
  /** Number of the open PR in the same repo whose head branch is this PR's base. */
  stacked_on: number | null;
  /** Ids of the PR groups it is in (that the asker can see). */
  groups: string[];
  corev: PrCorevState | null;
}

/** What a host can't tell corev, shown wherever the missing value would be. */
export interface HostGap {
  host: PrHost;
  /** Plain phrases: "unresolved review threads", "whether a check is required". */
  cannot: string[];
}

export interface PrSourceError {
  /** A repo, or a host when the whole host failed. */
  where: string;
  message: string;
}

/**
 * prs.list filters. Every list filter takes several values (any of them matches); over HTTP
 * repeat the parameter (`?repo=a&repo=b`) or separate values with commas.
 */
export interface PrListQuery {
  state?: PrState | PrState[];
  /** "mine": opened by me; "asked": a review asked of me; "all": everything corev reads. (Not `who`: that name carries the actor.) */
  show?: "mine" | "asked" | "all";
  /** Repo keys ("github:acme/api") or names ("acme/api"). */
  repo?: string[];
  author?: string[];
  next?: NextStep[];
  ci?: CiState[];
  review?: ReviewState[];
  label?: string[];
  host?: PrHost[];
  /** Updated within: "1d", "7d", "30d". */
  updated?: string;
  sort?: "attention" | "updated" | "age" | "number" | "size";
  q?: string;
  drafts?: boolean;
  bots?: boolean;
  /** Only PRs in no group. */
  ungrouped?: boolean;
  refresh?: boolean;
}

/** prs.list */
export interface PrListResponse {
  prs: PrView[];
  /** The asker's host logins, per host ("github:octocat"). */
  me: string[];
  gaps: HostGap[];
  errors: PrSourceError[];
  /** ms since epoch: when the host data was read. */
  fetched_at: number;
}

export interface RepoGlance {
  key: string;
  host: PrHost;
  repo: string;
  open: number;
  failing: number;
  awaiting: number;
  /** Merged in the last 7 days. */
  merged: number;
}

/** prs.overview */
export interface PrOverviewResponse {
  needs_you: PrView[];
  asked_of_you: PrView[];
  waiting: PrView[];
  merged_this_week: PrView[];
  /** My open PRs by next step (steps with none left out). */
  by_step: { step: NextStep; count: number }[];
  groups: PrGroupSummary[];
  repos: RepoGlance[];
  me: string[];
  gaps: HostGap[];
  errors: PrSourceError[];
  fetched_at: number;
}

export interface PrGroupProgress {
  /** Merged out of those still meant to land (closed ones don't count). */
  merged: number;
  total: number;
  open: number;
  closed: number;
  /** Open PRs whose next step is on the author's side. */
  need_you: number;
  /** Open PRs blocked: conflicts, failing CI, changes asked. */
  failing: number;
  ready: number;
  waiting: number;
}

export type PrGroupStatus = "empty" | "shipped" | "closed" | "to-fix" | "needs-you" | "waiting" | "in-progress";

export interface PrGroupSummary {
  id: string;
  name: string;
  description: string;
  archived: boolean;
  created_at: number;
  updated_at: number;
  progress: PrGroupProgress;
  status: PrGroupStatus;
  repos: string[];
  /** Open PRs with their next step, for "what's left". */
  left: { ref: string; next: NextStep }[];
  /** Enterprise: PRs in repos the asker's teams can't read, left out of everything above. */
  hidden: number;
  /** The last corev bundle review started from this group. */
  last_review: { id: string; at: number } | null;
}

export interface PrGroupDetail extends PrGroupSummary {
  prs: PrView[];
  /** Refs corev couldn't read (gone, or no account can see them), with why. */
  missing: { ref: string; why: string }[];
}

/** prs.groups.bulk: archive, bring back or delete many groups at once. */
export interface PrGroupsBulkRequest {
  ids: string[];
  action: "archive" | "unarchive" | "delete";
}

export interface PrGroupsBulkResponse {
  done: string[];
  /** Groups left as they were, with why (not found, PRs the asker can't see…). */
  failed: { id: string; why: string }[];
}

/** prs.groups.list */
export interface PrGroupsResponse {
  groups: PrGroupSummary[];
}

export interface PrGroupSuggestion {
  /** "b:<branch>" or "t:<TICKET-1>": pass to prs.groups.suggestions.dismiss. */
  key: string;
  why: "branch" | "ticket";
  /** The branch name or ticket key, also a good group name. */
  name: string;
  prs: PrView[];
}

/** prs.groups.suggestions */
export interface PrGroupSuggestionsResponse {
  suggestions: PrGroupSuggestion[];
}

export interface PrRepo {
  key: string;
  host: PrHost;
  repo: string;
  /** Why corev reads it. */
  sources: ("tracked" | "setup" | "triggers")[];
}

/** prs.repos.list */
export interface PrReposResponse {
  repos: PrRepo[];
}
