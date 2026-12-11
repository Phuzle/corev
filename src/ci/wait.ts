import { ConnectorError } from "../connectors";
import { HttpError } from "../exec";
import type { CheckRun } from "../providers/types";
import type { CiWait } from "../shared/ci";
import { pendingChecks } from "./classify";

// Waiting for CI before a review (plan §4a). Polls the head commit's checks with
// backoff; a "CI finished" webhook wakes it early; a new push restarts the wait on the
// new head; the deadline ends it with whatever finished. Everything outside the loop
// comes in through `WaitDeps`, so tests drive it with fake hosts and clocks.

/** Seconds between polls; the last one repeats. */
export const BACKOFF_S = [10, 15, 30, 45, 60, 90, 120];
/** How long to wait for checks to appear after a push before deciding the repo has no CI. */
export const GRACE_MS = 90_000;
/** Consecutive poll errors (other than "not supported") before giving up. */
const MAX_ERRORS = 5;

export interface WaitDeps {
  /** The checks on a commit. A 501 means the host can't report CI. */
  checks(sha: string): Promise<CheckRun[]>;
  /** The change's current head commit, or null when it can't be told. */
  head(): Promise<string | null>;
  /** Sleeps up to `ms`, ending early on a wake-up or abort. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  now(): number;
}

export interface WaitInput {
  sha: string;
  timeoutMs: number;
  /** Known-failing checks: not waited for. */
  skip: ReadonlySet<string>;
  signal?: AbortSignal;
  backoffMs?: number[];
  graceMs?: number;
  /** Called whenever the pending list, head or outcome changes. */
  onUpdate?(wait: CiWait): void;
}

export interface WaitResult {
  sha: string;
  /** The last checks seen on `sha` (empty when unavailable). */
  checks: CheckRun[];
  wait: CiWait;
}

const isUnsupported = (e: unknown) => e instanceof HttpError && e.status === 501;

export async function waitForChecks(input: WaitInput, deps: WaitDeps): Promise<WaitResult> {
  const backoff = input.backoffMs ?? BACKOFF_S.map((s) => s * 1000);
  const grace = input.graceMs ?? GRACE_MS;
  const start = deps.now();
  const wait: CiWait = { started: start, deadline: start + input.timeoutMs, sha: input.sha, pending: [], skipped: [], restarts: 0 };
  let checks: CheckRun[] = [];
  let polls = 0;
  let errors = 0;
  let last = "";
  const update = () => {
    const key = JSON.stringify([wait.sha, wait.pending, wait.skipped, wait.outcome]);
    if (key !== last) {
      last = key;
      input.onUpdate?.({ ...wait, pending: [...wait.pending], skipped: [...wait.skipped] });
    }
  };
  const end = (outcome: NonNullable<CiWait["outcome"]>): WaitResult => {
    wait.outcome = outcome;
    wait.ended = deps.now();
    if (outcome === "unavailable") wait.pending = [];
    update();
    return { sha: wait.sha, checks, wait };
  };
  const aborted = () => {
    if (input.signal?.aborted) {
      end("cancelled");
      throw new ConnectorError("aborted", "cancelled while waiting for CI");
    }
  };

  for (;;) {
    aborted();
    try {
      checks = await deps.checks(wait.sha);
      errors = 0;
      const p = pendingChecks(checks, input.skip);
      wait.pending = p.pending;
      wait.skipped = p.skipped;
      update();
      const settled = !p.pending.length && (checks.length > 0 || deps.now() - wait.started >= grace);
      if (settled) return end("finished");
    } catch (e) {
      if (isUnsupported(e)) return end("unavailable");
      aborted();
      if (++errors >= MAX_ERRORS) return end("unavailable");
    }
    if (deps.now() >= wait.deadline) return end("timeout");
    const ms = Math.min(backoff[Math.min(polls++, backoff.length - 1)], Math.max(0, wait.deadline - deps.now()));
    await deps.sleep(ms, input.signal);
    aborted();
    let head: string | null = null;
    try {
      head = await deps.head();
    } catch {
      // The head can't be read right now; keep waiting on the commit we have.
    }
    if (head && head !== wait.sha) {
      // A push while waiting: start over on the new commit, with a fresh deadline.
      const now = deps.now();
      Object.assign(wait, { sha: head, started: now, deadline: now + input.timeoutMs, pending: [], skipped: [], restarts: wait.restarts + 1 });
      checks = [];
      polls = 0;
      update();
    }
  }
}
