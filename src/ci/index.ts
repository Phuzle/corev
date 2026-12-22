import type { Workspace } from "../config";
import { HttpError } from "../exec";
import type { RedactOptions } from "../policy/redact";
import { branchChecks, changeChecks, checkLog, fetchChange } from "../providers";
import type { CheckRun, ProviderId } from "../providers/types";
import type { CiCheck, CiReport, CiWait } from "../shared/ci";
import { CLASS_ORDER, classify, knownFailing } from "./classify";
import { agentBlock, type CheckLog, LOG_FETCH_BYTES, MAX_LOGS, safeLog, DOCTOR_TAIL_CHARS } from "./context";
import { type DoctorCheck, doctorChecks } from "./doctor";
import { type BaseRun, CiHistory } from "./history";
import { waitForChecks, type WaitDeps } from "./wait";

// CI-aware reviews (plan §4a): wait for the head commit's checks, tell failures the
// change brought from ones it inherited, and hand failed checks (with redacted log
// tails) to the agents and the CI doctor. Hosts answer 501 until they can report CI;
// that means "no CI info": nothing waits and nothing is blamed.

export { CiHistory } from "./history";
export { ciComment } from "./doctor";

export interface CiSettings {
  wait: boolean;
  timeoutMin: number;
  after: number;
  skipKnownFailing: boolean;
  post: "with_review" | "manual" | "off";
}

/** Base commits read to judge known-failing and flaky checks. */
const BASE_COMMITS = 10;
/** Read back to here when too few of those have results: a push of many commits runs CI on its last one only. */
const BASE_COMMITS_MAX = 50;

/** ci.* policy values, plus whether this run waits. */
export function ciSettings(values: Record<string, unknown>, run: { option?: boolean; triggered: boolean; locked: boolean }): CiSettings {
  const policy = values["ci.wait"] === "off" ? "off" : "wait";
  // A lock decides for every run; otherwise the run dialog's box, and triggered runs follow the policy.
  const wait = run.locked ? policy === "wait" : (run.option ?? (run.triggered && policy === "wait"));
  const num = (k: string, d: number) => (typeof values[k] === "number" && (values[k] as number) > 0 ? (values[k] as number) : d);
  const post = values["ci.post_suggestions"];
  return {
    wait,
    timeoutMin: num("ci.wait_timeout_min", 30),
    after: Math.round(num("ci.known_failing_after", 3)),
    skipKnownFailing: values["ci.skip_known_failing"] !== false,
    post: post === "manual" || post === "off" ? post : "with_review",
  };
}

// ---------------------------------------------------------------- hosts

/** What CI-aware reviews need of a git host. Tests pass fakes. */
export interface CiHost {
  checks(ref: string, sha: string): Promise<CheckRun[]>;
  log(ref: string, checkId: string, maxBytes: number): Promise<string | null>;
  branch(provider: ProviderId, repo: string, branch: string, commits: number): Promise<{ sha: string; checks: CheckRun[] }[]>;
  /** The change's current head commit. */
  head(ref: string): Promise<string | null>;
}

export function hostFor(w: Workspace): CiHost {
  return {
    checks: (ref, sha) => changeChecks(w, ref, sha),
    log: (ref, id, max) => checkLog(w, ref, id, max),
    branch: (p, repo, branch, n) => branchChecks(w, p, repo, branch, n),
    head: async (ref) => (await fetchChange(w, ref)).head_sha || null,
  };
}

/** What CI needs to know about one change. */
export interface CiChange {
  ref: string;
  provider: ProviderId;
  repo: string;
  number: number | null;
  head_sha: string;
  head_label: string;
  base_label: string;
}

const isPr = (c: CiChange) => c.provider !== "local" && c.number !== null && !!c.head_sha;
const historyKey = (c: Pick<CiChange, "provider" | "repo">) => `${c.provider}:${c.repo}`;
const unsupported = (e: unknown) => e instanceof HttpError && e.status === 501;

// ---------------------------------------------------------------- early wake-ups

/** Waits in progress in this worker, so a "CI finished" webhook can end them early. */
const waiters = new Set<{ ws: string; ref: string; sha: () => string; wake: () => void }>();

/**
 * A host says CI finished on `sha` of `ref` (from a webhook; m5 triggers call this).
 * Any review waiting on that change (or that commit) polls again at once.
 */
export function notifyCiFinished(ws: string, ref: string, sha: string): void {
  for (const w of waiters) if (w.ws === ws && (w.ref === ref || (!!sha && w.sha() === sha))) w.wake();
}

/** Something about a change moved (a new push, a second start of the same review): look again now. */
export function wakeWaiting(ws: string, ref: string): void {
  for (const w of waiters) if (w.ws === ws && w.ref === ref) w.wake();
}

/** A sleep that a wake-up or an abort ends early. */
function wakeableSleep(): { sleep: WaitDeps["sleep"]; wake: () => void } {
  let wakeNow: (() => void) | null = null;
  let woken = false;
  return {
    wake: () => {
      woken = true;
      wakeNow?.();
    },
    sleep: (ms, signal) =>
      new Promise<void>((resolve) => {
        if (woken || signal?.aborted) {
          woken = false;
          return resolve();
        }
        const done = () => {
          clearTimeout(t);
          signal?.removeEventListener("abort", done);
          wakeNow = null;
          woken = false;
          resolve();
        };
        const t = setTimeout(done, ms);
        signal?.addEventListener("abort", done);
        wakeNow = done;
      }),
  };
}

// ---------------------------------------------------------------- base branch

/**
 * The base branch's latest runs: read from the host and recorded, then read back from history
 * (which also has older runs). Commits without results don't count: it reads further back, up to
 * BASE_COMMITS_MAX, until `after` commits have some. A base with no checks at all isn't searched.
 */
export async function baseRuns(host: CiHost, history: CiHistory, c: CiChange, after: number): Promise<BaseRun[]> {
  if (!c.base_label) return [];
  const read = async (commits: number) => {
    const runs = await host.branch(c.provider, c.repo, c.base_label, commits);
    // The host lists newest first: give newer commits later times, so history keeps the branch's order.
    const now = Date.now();
    await Promise.all(runs.map((r, i) => history.record(historyKey(c), r.sha, r.checks, { branch: c.base_label, at: now - i })));
    return runs;
  };
  const known = () => history.branch(historyKey(c), c.base_label, Math.max(BASE_COMMITS, after));
  try {
    const runs = await read(BASE_COMMITS);
    const seen = await known();
    if (seen.length >= after || runs.length < BASE_COMMITS || !runs.some((r) => r.checks.length)) return seen;
    await read(BASE_COMMITS_MAX);
  } catch {
    // Not supported or not reachable: history alone tells what it can.
  }
  return known();
}

// ---------------------------------------------------------------- waiting

export interface WaitOptions {
  ws: string;
  host: CiHost;
  history: CiHistory;
  settings: CiSettings;
  signal?: AbortSignal;
  /** Called for each change whenever its wait changes (pending checks, head, outcome). */
  onUpdate?(index: number, wait: CiWait): void;
  /** For tests: poll schedule and grace period. */
  backoffMs?: number[];
  graceMs?: number;
  now?: () => number;
}

/** Waits for CI on every PR in `changes`; returns each change's wait (undefined for local ones) and its head at the end. */
export async function waitForCi(changes: CiChange[], o: WaitOptions): Promise<{ waits: (CiWait | undefined)[]; heads: string[] }> {
  const heads = changes.map((c) => c.head_sha);
  const waits = await Promise.all(
    changes.map(async (c, i) => {
      if (!isPr(c)) return undefined;
      const skip = o.settings.skipKnownFailing ? new Set(knownFailing(await baseRuns(o.host, o.history, c, o.settings.after), o.settings.after).keys()) : new Set<string>();
      const s = wakeableSleep();
      let sha = c.head_sha;
      const entry = { ws: o.ws, ref: c.ref, sha: () => sha, wake: s.wake };
      waiters.add(entry);
      try {
        const r = await waitForChecks(
          {
            sha: c.head_sha,
            timeoutMs: o.settings.timeoutMin * 60_000,
            skip,
            signal: o.signal,
            backoffMs: o.backoffMs,
            graceMs: o.graceMs,
            onUpdate: (w) => {
              sha = w.sha;
              o.onUpdate?.(i, w);
            },
          },
          { checks: (x) => o.host.checks(c.ref, x), head: () => o.host.head(c.ref), sleep: s.sleep, now: o.now ?? Date.now },
        );
        heads[i] = r.sha;
        return r.wait;
      } finally {
        waiters.delete(entry);
      }
    }),
  );
  return { waits, heads };
}

// ---------------------------------------------------------------- what the agents get

export interface CiGathered {
  /** One per change; undefined for local changes. */
  reports: (CiReport | undefined)[];
  /** Redacted log tails per change (kept in memory for this run only). */
  logs: CheckLog[][];
  /** The CI section for the review agents; empty without failed or pending checks. */
  block: string;
  /** Failed checks for the CI doctor. */
  doctor: DoctorCheck[];
  redactions: number;
}

/** Reads each PR's checks on its head, records them, classifies failures and fetches their log tails. */
export async function gatherCi(changes: CiChange[], o: { host: CiHost; history: CiHistory; settings: CiSettings; redact: RedactOptions; waits?: (CiWait | undefined)[] }): Promise<CiGathered> {
  let redactions = 0;
  const logs: CheckLog[][] = changes.map(() => []);
  const reports = await Promise.all(
    changes.map(async (c, i): Promise<CiReport | undefined> => {
      if (!isPr(c)) return undefined;
      const wait = o.waits?.[i];
      let runs: CheckRun[];
      try {
        runs = await o.host.checks(c.ref, c.head_sha);
      } catch (e) {
        return { sha: c.head_sha, status: "unavailable", checks: [], suggestions: [], summary: "", wait, note: unsupported(e) ? `${c.provider} can't report CI checks yet` : `CI checks couldn't be read: ${(e as Error).message}` };
      }
      const key = historyKey(c);
      await o.history.record(key, c.head_sha, runs, { branch: c.head_label || null, ref: c.ref });
      const base = await baseRuns(o.host, o.history, c, o.settings.after);
      const checks = classify(runs, { base, baseBranch: c.base_label, after: o.settings.after, skipKnownFailing: o.settings.skipKnownFailing, headHistory: await o.history.commit(key, c.head_sha) });
      const failed = checks.filter((x) => x.state === "failed").sort((a, b) => CLASS_ORDER[a.class ?? "new"] - CLASS_ORDER[b.class ?? "new"]).slice(0, MAX_LOGS);
      await Promise.all(
        failed.map(async (f: CiCheck) => {
          try {
            const raw = await o.host.log(c.ref, f.id, LOG_FETCH_BYTES);
            if (!raw) return;
            const safe = safeLog(raw, DOCTOR_TAIL_CHARS, o.redact);
            redactions += safe.redactions;
            f.log_chars = safe.text.length;
            logs[i].push({ check: f.name, text: safe.text });
          } catch {
            // No log: the doctor works from the check's name and the diff.
          }
        }),
      );
      return { sha: c.head_sha, status: checks.length ? "ok" : "none", checks, suggestions: [], summary: "", wait };
    }),
  );
  const withChecks = reports.flatMap((r, i) => (r && r.status === "ok" ? [{ index: i, sha: r.sha, checks: r.checks, logs: logs[i] }] : []));
  return { reports, logs, block: agentBlock(withChecks), doctor: doctorChecks(withChecks), redactions };
}
