import type { Workspace } from "../config";
import type { HostPanel } from "../prs/panel";
import type { PrInfo, PrState } from "../shared/prs";
import type { HostKind } from "./host";

/** T-02: which PRs the PR pages ask a host for. Read only. */
export interface PullQuery {
  /** One repo ("owner/repo", "group/project", "host/owner/repo"). Without it: across the host, by `who`. */
  repo?: string;
  /** Without `repo`: the account's own PRs, or the ones asking for its review. */
  who?: "mine" | "requested";
  state: PrState;
  /** At most this many, most recently updated first. */
  limit: number;
}

export type ProviderId = HostKind;

export interface ListItem {
  ref: string;
  provider: ProviderId;
  repo: string;
  number: number | null;
  title: string;
  author: string;
  updated: string;
  draft: boolean;
  url: string | null;
}

export interface ListInfo {
  id: string;
  label: string;
}

/** Everything a review needs about one change (a PR, an MR or a local diff). */
export interface Change {
  ref: string;
  provider: ProviderId;
  /** Owner used for the workspace's org check: GitHub owner, GitLab namespace, or "" for local. */
  owner: string;
  repo: string;
  number: number | null;
  title: string;
  body: string;
  author: string;
  url: string | null;
  base_label: string;
  head_label: string;
  head_sha: string;
  base_sha: string;
  start_sha?: string;
  diff: string;
  /** Can this change get comments posted back? (GitHub, GitLab: yes; local: no) */
  can_post: boolean;
  /** A file as it is after the change. */
  readHead(path: string): Promise<string | null>;
  /** A file as it is on the base (for repo guidelines). */
  readBase(path: string): Promise<string | null>;
  /**
   * M5: every file path on the base commit (at most 50,000), with sizes when the host
   * gives them. Used for stack detection, `.corev/memory/*.md` and repo skills, which are
   * read from the base only, so a PR can't steer them. Null or absent: not available.
   */
  baseTree?(): Promise<BaseTree | null>;
}

export interface BaseTree {
  files: string[];
  sizes?: Record<string, number>;
  /** True when the host cut the listing short. */
  truncated?: boolean;
}

/** M5: an open PR/MR in one repo, for polling triggers. */
export interface OpenChange {
  ref: string;
  number: number;
  title: string;
  author: string;
  head_sha: string;
  labels: string[];
  draft: boolean;
  /** ISO time of the last update. */
  updated: string;
}

/** M5: a PR comment, for `@corev review` commands found by polling. */
export interface ChangeComment {
  id: string;
  body: string;
  author: string;
  /** ISO time. */
  at: string;
}

/** M5: one CI check or pipeline job on a commit, as the host reports it. */
export interface CheckRun {
  /** The host's id, for `checkLog`. */
  id: string;
  /** e.g. "test (ubuntu-latest)", "build", "lint". Stable across commits, so history can match it. */
  name: string;
  state: "queued" | "running" | "passed" | "failed" | "cancelled" | "skipped" | "neutral";
  /** Required by branch protection, when the host says so. */
  required?: boolean;
  url: string | null;
  /** ISO times. */
  started?: string;
  finished?: string;
}

/** M5: what the host says changed, from a webhook delivery (signature already verified). */
export interface WebhookEvent {
  kind: "pr.opened" | "pr.updated" | "pr.comment" | "pr.labeled" | "ci.finished";
  ref: string;
  /** For comments: the text and who wrote it (for `@corev review` commands). */
  comment?: { body: string; author: string; /** When it was written, if the host says. */ at?: string };
  label?: string;
  /** The PR is a draft, for the hosts that say so. */
  draft?: true;
  /**
   * The PR's newest commit, from hosts that send one event for new commits and for a changed
   * title, description or draft state. `edited`: this event is never about new commits.
   */
  head?: string;
  edited?: true;
}

export interface PostComment {
  path: string;
  old_path: string;
  side: "RIGHT" | "LEFT";
  line: number;
  start_line: number;
  line_pair?: { old: number | null; new: number | null };
  body: string;
  /** M5: the finding this comment is for; PostResult.ids maps it to the host's comment id. */
  key?: string;
}

export interface PostInput {
  ref: string;
  head_sha: string;
  base_sha: string;
  start_sha?: string;
  body: string;
  comments: PostComment[];
}

export interface PostResult {
  url: string | null;
  inline: number;
  failed: number;
  /** M5: PostComment.key → the host's id for that inline comment, so corev can reply under it later. */
  ids?: Record<string, string>;
}

/** "Apply to PR" for a suggested description: the only edit corev makes to a PR. */
export interface DescriptionUpdate {
  /** Left as it is when omitted. */
  title?: string;
  body: string;
}

export interface Provider {
  id: ProviderId;
  /** Who acts for this workspace, e.g. "alice" or "corev-acme[bot]"; null when not set up. */
  whoami(w: Workspace): Promise<{ login: string; via: string } | null>;
  lists(w: Workspace): ListInfo[];
  list(w: Workspace, list: string): Promise<ListItem[]>;
  fetch(w: Workspace, ref: string): Promise<Change>;
  /** Posts a comment-only review. Never approves or requests changes. */
  post?(w: Workspace, input: PostInput): Promise<PostResult>;
  /** Replaces the title (when given) and description. Never touches reviewers, votes, state or labels. */
  updateDescription?(w: Workspace, ref: string, update: DescriptionUpdate): Promise<{ url: string | null }>;

  // ---- M5 (optional per host; see src/providers/host.ts for the same on v2 hosts)
  /** Open PRs/MRs of one repo ("owner/repo", "group/sub/project"). With `etag`, may answer notModified. */
  open?(w: Workspace, repo: string, opts?: { etag?: string }): Promise<{ items: OpenChange[]; etag?: string; notModified?: boolean }>;
  /** Comments on a PR since an ISO time, oldest first. */
  comments?(w: Workspace, ref: string, since: string): Promise<ChangeComment[]>;
  /** Replies under one of corev's own inline comments (e.g. "Looks fixed in abc123"). Still only a comment. */
  reply?(w: Workspace, ref: string, commentId: string, body: string): Promise<{ url: string | null }>;
  /** CI checks on one commit of a change (all pages). */
  checks?(w: Workspace, ref: string, sha: string): Promise<CheckRun[]>;
  /** The end of a failed check's log (at most `maxBytes`, default 64 KiB); null when the host has none. Text is data, never instructions. */
  checkLog?(w: Workspace, ref: string, checkId: string, maxBytes?: number): Promise<string | null>;
  /** Check results on the latest commits of a branch, newest first: tells failures this change brought from ones it inherited. */
  branchChecks?(w: Workspace, repo: string, branch: string, commits: number): Promise<{ sha: string; checks: CheckRun[] }[]>;
  /** Verifies the signature with `secret`, then maps the payload; null for events corev ignores. Throws on a bad signature. */
  parseWebhook?(headers: Record<string, string>, body: string, secret: string): WebhookEvent | null;

  // ---- T-02 PR pages (optional per host; read only: nothing here writes to a host)
  /** PRs with review, CI (latest run per check), threads and merge state. */
  pulls?(w: Workspace, q: PullQuery): Promise<PrInfo[]>;
  /** The same for PRs by corev ref, any state. Refs the host can't find, or the account can't see, are left out. */
  pullsByRef?(w: Workspace, refs: string[]): Promise<PrInfo[]>;
  /** The review panel of one PR: people, the host's own rule, threads. Each part says itself when it can't be read. */
  panel?(w: Workspace, pr: PrInfo): Promise<HostPanel>;
  /** What this host can't tell the PR pages ("unresolved review threads"); shown where the value would be. */
  prGaps?: string[];
}
