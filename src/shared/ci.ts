// CI-aware reviews (plan §4a): the payloads the server and the web app share.
// Self-contained like api.ts: no imports, no runtime code.

export type CheckState = "queued" | "running" | "passed" | "failed" | "cancelled" | "skipped" | "neutral";

/**
 * Why a failed check failed, as far as history tells:
 * - new: this change broke it (it passes on the base branch, or there is no history);
 * - known_failing: it failed on the base branch's last runs too, so the change isn't blamed;
 * - failing_on_base: its latest run on the base branch failed too, but there are too few failed
 *   runs there to call it known failing; corev waits for it and still doesn't blame the change;
 * - flaky: it passed and failed on one commit.
 */
export type CheckClass = "new" | "failing_on_base" | "known_failing" | "flaky";

export interface CiCheck {
  /** The host's id, for its log. */
  id: string;
  name: string;
  state: CheckState;
  required?: boolean;
  url: string | null;
  started?: string;
  finished?: string;
  /** Set on failed checks. */
  class?: CheckClass;
  /** Why it got its class, e.g. "failed on the last 3 commits of main". */
  why?: string;
  /** Characters of its log tail the agents saw, after redaction. */
  log_chars?: number;
}

/** The CI doctor's read of one broken check. Not a finding: it lives in its own thread. */
export interface CiSuggestion {
  check: string;
  class: CheckClass;
  /** What is breaking, in a sentence or two. */
  cause: string;
  /** The suggested fix, in Markdown. Empty when the log doesn't show one. */
  fix: string;
  path: string | null;
  line: number | null;
  confidence: "high" | "medium" | "low";
}

export interface CiWait {
  started: number;
  /** When the wait gives up and the review starts with what's done. */
  deadline: number;
  /** The head commit being waited on; a push while waiting restarts the wait on the new one. */
  sha: string;
  /** Checks still queued or running. */
  pending: string[];
  /** Known-failing checks the wait doesn't hold for. */
  skipped: string[];
  restarts: number;
  ended?: number;
  outcome?: "finished" | "timeout" | "cancelled" | "unavailable";
}

export interface CiReport {
  /** The commit the checks belong to. */
  sha: string;
  /** unavailable: the host can't report CI (yet), so nothing else is known. */
  status: "ok" | "none" | "unavailable";
  checks: CiCheck[];
  wait?: CiWait;
  suggestions: CiSuggestion[];
  /** The CI doctor's overview, one short paragraph. */
  summary: string;
  model?: string;
  /** Posted as its own PR comment, apart from the review. */
  posted?: { url: string | null; at: number; by: string };
  /** A post began then and corev doesn't know how it ended: it stopped in between. */
  posting?: number;
  note?: string;
}

/** POST /api/w/:ws/reviews/:id/ci/post */
export interface CiPostRequest {
  change: number;
}
