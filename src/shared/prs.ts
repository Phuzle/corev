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
  /** The host's rule names this person (Azure DevOps). */
  required?: boolean;
  /** Approved, then new commits came. Absent when the host doesn't say. */
  stale?: boolean;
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

// ---- the review panel of one PR (prs.panel)

/** One part of the panel: what was read, or why it can't be shown. Parts fail on their own. */
export type PanelPart<T> =
  | { state: "ok"; data: T }
  /** The host has no way to say. */
  | { state: "cannot"; why: string }
  /** The account corev reads with isn't allowed to see it. */
  | { state: "denied"; why: string }
  /** The host didn't answer, or answered with an error: worth another try. */
  | { state: "failed"; why: string };

/** A list that may stop before the host's own end. */
export interface PanelList<T> {
  items: T[];
  /** How many the host has; null when it doesn't say. */
  total: number | null;
  /** The host has more than `items`. */
  cut: boolean;
  /** Something about the list the host or the token couldn't give, in a sentence. */
  note?: string;
}

export interface PanelReviewer {
  login: string;
  state: PrReviewer["state"];
  team?: boolean;
  bot?: boolean;
  required?: boolean;
  stale?: boolean;
}

export interface PanelRule {
  /** "none": the branch has no such rule. "unknown": there is one, and corev can't tell if it is met. */
  state: "met" | "needs" | "blocked" | "unknown" | "none";
  text: string;
}

export interface PanelRules extends PanelList<PanelRule> {
  /** Where the host keeps these rules, in a sentence. */
  source: string;
}

export interface PanelThread {
  id: string;
  author: string;
  /** Started by a comment corev posted. */
  corev: boolean;
  /** null: the thread is about the whole PR. */
  file: string | null;
  line: number | null;
  /** The first comment as plain text, shortened. */
  text: string;
  /** "unknown": the host doesn't say whether it is resolved. */
  state: "open" | "resolved" | "unknown";
  /** On the PR's own host only. */
  url: string | null;
}

/** One corev review that covered this PR. */
export interface PanelRun {
  review_id: string;
  /** 1 is the oldest. */
  n: number;
  /** ms since epoch. */
  at: number;
  /** Short commit; null until corev has fetched the PR. */
  commit: string | null;
  state: "queued" | "running" | "done" | "failed" | "cancelled";
  findings: Partial<Record<"critical" | "major" | "minor" | "nit", number>>;
  /** Only the asker sees it, until they post it. */
  private?: boolean;
}

/** What the asker can do on this PR with their own account. */
export interface PanelAct {
  /**
   * ready: their account is connected. connect / expired: they have to (again). no_app / old_app: the
   * workspace needs a (new) GitHub App of its own. no: nothing to offer (another host, no permission,
   * turned off by policy).
   */
  state: "ready" | "connect" | "expired" | "no_app" | "old_app" | "no";
  /** Their login there, when known. */
  login: string | null;
  /** They wrote this pull request. */
  own: boolean;
  /** And an approval rule of corev's counts their own approval. */
  own_counts: boolean;
}

/** One of corev's approval rules, as it stands on a pull request (Enterprise). */
export interface PanelApproval {
  name: string;
  have: number;
  need: number;
  /** "anyone who can write", or teams and people by name. */
  from: string;
  /** Logins whose approval counts. */
  approved: string[];
  /** Approvals that don't count. old: of an earlier commit. moved: given while the PR pointed at another branch. not_asked: the rule asks for others. no_write: can't write there. */
  ignored: { login: string; why: "old" | "moved" | "not_asked" | "no_write" }[];
}

export type PrVerdict = "approve" | "changes" | "comment";

/** prs.act.review: POST /prs/pr/review */
export interface PrReviewRequest {
  ref: string;
  verdict: PrVerdict;
  body: string;
  /** The commit the person looked at. Answers 412 when the PR has a newer one. */
  head_sha: string;
}
export interface PrReviewResult {
  url: string | null;
  /** An approval of their own pull request: it counts for corev's rules, and GitHub doesn't know of it. */
  corev_only: boolean;
}

/** prs.panel: who reviewed one PR, what its host still asks for, corev's runs, and its threads. */
export interface PrPanelResponse {
  ref: string;
  host: PrHost;
  /** An open PR: only then is there something left to wait for. */
  open: boolean;
  people: PanelPart<PanelList<PanelReviewer>>;
  rules: PanelPart<PanelRules>;
  runs: PanelPart<PanelList<PanelRun>>;
  threads: PanelPart<PanelList<PanelThread>>;
  act: PanelAct;
  /** corev's own approval rules for it; null when there are none to show. */
  approvals: PanelPart<PanelApproval[]> | null;
  /** The head commit when the host was read; "" when it couldn't be. */
  head_sha: string;
  /** ms since epoch: when the host was read. */
  fetched_at: number;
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
  sources: ("tracked" | "setup" | "triggers" | "descriptions")[];
}

/** prs.repos.list */
export interface PrReposResponse {
  repos: PrRepo[];
}
