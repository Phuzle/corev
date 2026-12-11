import type { Workspace } from "../config";
import type { HostKind } from "./host";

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
}

export interface PostComment {
  path: string;
  old_path: string;
  side: "RIGHT" | "LEFT";
  line: number;
  start_line: number;
  line_pair?: { old: number | null; new: number | null };
  body: string;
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
}

/** "Apply to PR" for a suggested description: the only edit corev makes to a PR. */
export interface DescriptionUpdate {
  /** Left as it is when omitted. */
  title?: string;
  body: string;
}

export interface Provider {
  id: ProviderId;
  /** Who acts for this workspace, e.g. "shivam-lyzr" or "corev-lyzr[bot]"; null when not set up. */
  whoami(w: Workspace): Promise<{ login: string; via: string } | null>;
  lists(w: Workspace): ListInfo[];
  list(w: Workspace, list: string): Promise<ListItem[]>;
  fetch(w: Workspace, ref: string): Promise<Change>;
  /** Posts a comment-only review. Never approves or requests changes. */
  post?(w: Workspace, input: PostInput): Promise<PostResult>;
  /** Replaces the title (when given) and description. Never touches reviewers, votes, state or labels. */
  updateDescription?(w: Workspace, ref: string, update: DescriptionUpdate): Promise<{ url: string | null }>;
}
