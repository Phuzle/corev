// PR descriptions written with a skill (T-22), shared by the server and the web app: types,
// and the defaults. No imports with runtime code.
import type { DescriptionState } from "../describe/machine";
import type { TriggerHost } from "./triggers";

export type { DescriptionState };
export type DescribeMode = "off" | "approval" | "auto";

export interface DescribeSkill {
  /** repo: from the base branch. library: the workspace's own and installed skills. */
  source: "repo" | "library";
  name: string;
}

/** One repo's setting. Off until someone turns it on. */
export interface DescribeConfig {
  mode: DescribeMode;
  skill: DescribeSkill | null;
  /** USD for all drafts of one PR together. */
  cap_usd: number;
  on_open: boolean;
  on_push: boolean;
  /** `@corev describe` in a PR comment. */
  comment: boolean;
  /** The `corev:describe` label. */
  label: boolean;
}

export const DESCRIBE_LABEL = "corev:describe";
export const CAP_MAX = 100;
export const DESCRIBE_DEFAULTS: DescribeConfig = { mode: "off", skill: null, cap_usd: 0.5, on_open: true, on_push: true, comment: false, label: false };

/** A policy that decides something here: its value, and who locked it, if anyone. */
export interface DescribePolicy {
  allowed: boolean;
  lock: { layer: string; by: string | null } | null;
}

/** GET /api/w/:ws/repos/describe?key= */
export interface DescribeSettingResponse {
  key: string;
  config: DescribeConfig;
  /** May corev change descriptions at all (review.edit_description)? */
  edit: DescribePolicy;
  /** May it do so with nobody approving (review.auto_description)? */
  auto: DescribePolicy;
  skills: { repo: string[]; library: string[] };
  /** Why the repo's own skills aren't listed, if they couldn't be read. */
  repo_note: string | null;
  base_label: string | null;
}

/** One PR's description, as GET /api/w/:ws/descriptions?ref= shows it. */
export interface DescriptionView {
  ref: string;
  provider: TriggerHost;
  /** `${provider}:${repo}` */
  key: string;
  number: number | null;
  title: string;
  url: string | null;
  state: DescriptionState;
  updated_at: number;
  skill: DescribeSkill | null;
  base_label: string;
  head_sha: string;
  model: string | null;
  spent_usd: number;
  cap_usd: number;
  /** The model has no price, so its tokens are counted at a high one. */
  spent_guess: boolean;
  /** The author's text around corev's part, and corev's part: the draft, or what's on the PR. */
  before: string;
  text: string;
  after: string;
  /** The draft alone, as Edit changes it. */
  body: string;
  /** What had to go to fit the host, and the host's limit. */
  shortened: { left_out: string; limit: number } | null;
  /** The draft was rewritten for new commits. */
  refreshed: boolean;
  /** It would take the place of words a person wrote, which are on the PR now. */
  replacing: boolean;
  /** corev's own text on the PR now, and how it got there. */
  on_pr: { at: number; by: string; auto: boolean } | null;
  error: string | null;
  /** Someone else's change to corev's part: "edited", or "gone" when the part was taken out. */
  edit_kind: "edited" | "gone" | null;
  mode: DescribeMode;
  edit_allowed: boolean;
}

export type DescriptionListItem = Pick<DescriptionView, "ref" | "provider" | "key" | "number" | "title" | "url" | "state" | "updated_at" | "spent_usd" | "cap_usd">;
export interface DescriptionListResponse {
  items: DescriptionListItem[];
  /** The repos with the setting on. */
  repos: { key: string; mode: Exclude<DescribeMode, "off"> }[];
}

/** POST /api/w/:ws/descriptions/act */
export interface DescriptionActionRequest {
  ref: string;
  action: "apply" | "edit" | "dismiss" | "restore" | "keep" | "replace" | "remove";
  /** The new draft, for edit. */
  text?: string;
  /** `updated_at` of the draft on screen: a newer one is never applied or overwritten unread. */
  seen?: number;
}
