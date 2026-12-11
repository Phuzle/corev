// Triggers (plan §4): per-repo settings for starting reviews without a click, and the
// log of every decision. Shared by the server and the web app: no imports, no runtime code
// besides the defaults.

/** Hosts that can carry triggers. Local repos are reviewed by hand. */
export type TriggerHost = "github" | "gitlab" | "gitea" | "bitbucket" | "azure";

export type TriggerMode = "review" | "approve" | "autopost";
export type TriggerEffort = "low" | "medium" | "high" | "xhigh" | "max";

/** What one repo starts reviews on. Everything is off until someone turns it on. */
export interface RepoTriggers {
  /** When a PR opens (or leaves draft). */
  on_open: boolean;
  /** When a PR gets new commits. */
  on_push: boolean;
  /** Also review draft PRs automatically. */
  drafts: boolean;
  /** `@corev review [quick|standard|deep]` in a PR comment, from people on the allowlist. */
  comment: boolean;
  /** Adding this label to a PR starts a review. Empty: off. */
  label: string;
  /** Group, effort and mode for runs these triggers start. Empty group/effort: the repo's setup, then policy. */
  run: { group?: string; effort?: TriggerEffort; mode: TriggerMode };
  /** How corev learns about PRs: polling the host, webhooks from it, or both. */
  poll: boolean;
  /** Minutes between polls (1–1440). */
  interval_min: number;
  webhook: boolean;
}

export const TRIGGER_DEFAULTS: RepoTriggers = {
  on_open: false,
  on_push: false,
  drafts: false,
  comment: false,
  label: "",
  run: { mode: "review" },
  poll: true,
  interval_min: 5,
  webhook: false,
};

export interface PollStatus {
  polled_at: number | null;
  next_at: number | null;
  /** Polls that failed in a row; the interval backs off with each one. */
  failures: number;
  error: string | null;
  /** Open PRs corev is watching. */
  open: number;
}

export interface RepoTriggersView {
  provider: TriggerHost;
  /** "owner/repo", "group/sub/project", as the host names it. */
  repo: string;
  /** `${provider}:${repo}`, the same key the repo's setup uses. */
  key: string;
  config: RepoTriggers;
  /** A webhook secret is set (it is shown only once, when made). */
  has_secret: boolean;
  /** Path to give the host: POST it at corev's public address. */
  webhook_path: string;
  poll: PollStatus;
  updated_at: number;
}

export interface TriggersResponse {
  repos: RepoTriggersView[];
  /** Host logins allowed to run `@corev review` in comments, as "github:alice". */
  allow: string[];
  edition: "personal" | "enterprise";
}

export type TriggerSource = "poll" | "webhook" | "comment" | "label" | "manual";
export type TriggerOutcome = "started" | "skipped" | "denied" | "error";

export interface TriggerEvent {
  id: number;
  at: number;
  /** Repo key ("github:acme/app"), or "" when a delivery named no repo corev knows. */
  repo: string;
  source: TriggerSource;
  /** What happened on the host: pr.opened, pr.updated, pr.comment, pr.labeled, ci.finished, poll, webhook. */
  kind: string;
  ref: string | null;
  /** Who did it on the host, when known. */
  actor: string | null;
  outcome: TriggerOutcome;
  review_id: string | null;
  /** Why, in a few words. */
  detail: string | null;
}

export interface TriggerEventsResponse {
  events: TriggerEvent[];
}

/** PUT /api/w/:ws/triggers */
export interface SaveTriggersRequest {
  provider: TriggerHost;
  repo: string;
  config: RepoTriggers;
}

/** POST /api/w/:ws/triggers/secret: the new secret, shown once. */
export interface WebhookSecretResponse {
  secret: string;
  webhook_path: string;
}
