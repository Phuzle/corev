import type { CheckRun } from "../providers/types";
import type { CheckClass, CheckState, CiCheck } from "../shared/ci";
import type { BaseRun, HistoryState } from "./history";

// Which failures a change brought and which it inherited (plan §4a). Pure: the base
// branch's recent runs and the head commit's recorded history come in as data.

export const PENDING: ReadonlySet<CheckState> = new Set(["queued", "running"]);

/** Failures the change most likely caused come first: in lists, and when only some logs are read. */
export const CLASS_ORDER: Record<CheckClass, number> = { new: 0, flaky: 1, failing_on_base: 2, known_failing: 3 };

export interface ClassifyOptions {
  /** The base branch's latest commits with results, newest first. */
  base: BaseRun[];
  baseBranch: string;
  /** A check failing on this many of the base's latest commits (that ran it) is known failing. */
  after: number;
  /** ci.skip_known_failing: off means known-failing checks are treated like any other failure. */
  skipKnownFailing: boolean;
  /** States recorded earlier for the head commit (a re-run that flipped is "flaky" there). */
  headHistory?: Map<string, HistoryState>;
}

/** Same-named runs on the head commit folded to one, keeping what the host reports last. */
export function latestRuns(runs: CheckRun[]): { run: CheckRun; flipped: boolean }[] {
  const by = new Map<string, CheckRun[]>();
  for (const r of runs) by.set(r.name, [...(by.get(r.name) ?? []), r]);
  return [...by.values()].map((list) => {
    const states = new Set(list.map((r) => r.state));
    const pending = list.find((r) => PENDING.has(r.state));
    const latest = pending ?? [...list].sort((a, b) => (b.started ?? "").localeCompare(a.started ?? ""))[0];
    return { run: latest, flipped: states.has("passed") && states.has("failed") };
  });
}

const short = (sha: string) => sha.slice(0, 7);

/** Checks that failed on each of the base's last `after` commits that ran them: name → newest such commit. */
export function knownFailing(base: BaseRun[], after: number): Map<string, string> {
  const out = new Map<string, string>();
  const names = new Set(base.flatMap((b) => [...b.checks.keys()]));
  for (const name of names) {
    const ran = base.filter((b) => b.checks.has(name)).slice(0, after);
    if (ran.length >= after && ran.every((b) => b.checks.get(name) === "failed")) out.set(name, ran[0].sha);
  }
  return out;
}

/** A check whose latest run on the base failed, short of known failing: the newest such commit and how many in a row failed. */
function failingOnBase(base: BaseRun[], name: string): { sha: string; runs: number } | null {
  const ran = base.filter((b) => b.checks.has(name));
  const other = ran.findIndex((b) => b.checks.get(name) !== "failed");
  const runs = other < 0 ? ran.length : other;
  return runs ? { sha: ran[0].sha, runs } : null;
}

function flakyOnBase(base: BaseRun[], name: string): string | null {
  const hit = base.find((b) => b.checks.get(name) === "flaky");
  return hit ? `passed and failed on one base commit (${short(hit.sha)})` : null;
}

/** The head commit's checks with a class on each failure. */
export function classify(runs: CheckRun[], o: ClassifyOptions): CiCheck[] {
  const known = o.skipKnownFailing ? knownFailing(o.base, o.after) : new Map<string, string>();
  return latestRuns(runs).map(({ run, flipped }) => {
    const c: CiCheck = { id: run.id, name: run.name, state: run.state, url: run.url };
    if (run.required !== undefined) c.required = run.required;
    if (run.started) c.started = run.started;
    if (run.finished) c.finished = run.finished;
    if (run.state !== "failed") return c;
    const k = known.get(run.name);
    const flaky = flipped || o.headHistory?.get(run.name) === "flaky" ? "passed and failed on this commit" : flakyOnBase(o.base, run.name);
    const onBase = failingOnBase(o.base, run.name);
    if (k) {
      c.class = "known_failing";
      c.why = `failed on the last ${o.after} commit${o.after === 1 ? "" : "s"} of ${o.baseBranch} too`;
    } else if (flaky) {
      c.class = "flaky";
      c.why = flaky;
    } else if (o.skipKnownFailing && onBase) {
      c.class = "failing_on_base";
      c.why = `failed on ${o.baseBranch} at ${short(onBase.sha)} too, ${onBase.runs} failed run${onBase.runs === 1 ? "" : "s"} seen there`;
    } else {
      c.class = "new";
      const last = o.base.find((b) => b.checks.has(run.name));
      c.why = last ? `${last.checks.get(run.name) === "passed" ? "passes" : `was ${last.checks.get(run.name)}`} on ${o.baseBranch} (${short(last.sha)})` : `no runs on ${o.baseBranch} to compare with`;
    }
    return c;
  });
}

/** Checks a wait still holds for: queued or running, minus known-failing ones when they're skipped. */
export function pendingChecks(runs: CheckRun[], skip: ReadonlySet<string>): { pending: string[]; skipped: string[] } {
  const latest = latestRuns(runs).map((x) => x.run).filter((r) => PENDING.has(r.state));
  return { pending: latest.filter((r) => !skip.has(r.name)).map((r) => r.name), skipped: latest.filter((r) => skip.has(r.name)).map((r) => r.name) };
}
