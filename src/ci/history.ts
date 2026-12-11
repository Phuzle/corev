import type { Database } from "bun:sqlite";
import type { CheckRun } from "../providers/types";

// Each check's results per repo and commit (the `ci_history` table, tenant migration 6).
// One row per (repo, check, commit): a check that passed and failed on the same commit
// is stored as "flaky", so a re-run that changes the outcome is remembered.

export type HistoryState = "passed" | "failed" | "flaky" | "cancelled";

export interface BaseRun {
  sha: string;
  at: number;
  /** check name → state on that commit */
  checks: Map<string, HistoryState>;
}

const RECORDED = new Set(["passed", "failed", "cancelled"]);

/** Same-named runs on one commit (re-runs, matrix retries) folded to one state. */
export function foldRuns(runs: Pick<CheckRun, "name" | "state">[]): Map<string, HistoryState> {
  const out = new Map<string, HistoryState>();
  for (const r of runs) {
    if (!RECORDED.has(r.state)) continue;
    const had = out.get(r.name);
    const now = r.state as HistoryState;
    if (!had || had === "cancelled") out.set(r.name, now);
    else if (now !== "cancelled" && had !== now) out.set(r.name, "flaky");
  }
  return out;
}

export class CiHistory {
  constructor(private db: Database) {}

  /** Records the finished checks of one commit. Queued and running checks aren't kept. */
  record(repo: string, sha: string, runs: Pick<CheckRun, "name" | "state">[], meta: { branch?: string | null; ref?: string | null; at?: number } = {}) {
    if (!repo || !sha) return;
    const q = this.db.query(
      `INSERT INTO ci_history (repo, check_name, sha, branch, ref, state, at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(repo, check_name, sha) DO UPDATE SET
         state = CASE
           WHEN ci_history.state = excluded.state THEN excluded.state
           WHEN excluded.state = 'cancelled' THEN ci_history.state
           WHEN ci_history.state = 'cancelled' THEN excluded.state
           ELSE 'flaky' END,
         branch = COALESCE(excluded.branch, ci_history.branch),
         ref = COALESCE(excluded.ref, ci_history.ref),
         at = MAX(ci_history.at, excluded.at)`,
    );
    const at = meta.at ?? Date.now();
    this.db.transaction(() => {
      for (const [name, state] of foldRuns(runs)) q.run(repo, name.slice(0, 300), sha, meta.branch ?? null, meta.ref ?? null, state, at);
    })();
  }

  /** States recorded for one commit. */
  commit(repo: string, sha: string): Map<string, HistoryState> {
    const rows = this.db.query("SELECT check_name, state FROM ci_history WHERE repo = ? AND sha = ?").all(repo, sha) as { check_name: string; state: HistoryState }[];
    return new Map(rows.map((r) => [r.check_name, r.state]));
  }

  /** The latest commits of a branch with recorded results, newest first. */
  branch(repo: string, branch: string, commits: number): BaseRun[] {
    const shas = this.db
      .query("SELECT sha, MAX(at) AS at FROM ci_history WHERE repo = ? AND branch = ? GROUP BY sha ORDER BY at DESC LIMIT ?")
      .all(repo, branch, commits) as { sha: string; at: number }[];
    return shas.map((s) => ({ sha: s.sha, at: s.at, checks: this.commit(repo, s.sha) }));
  }

  /** Drops rows older than `days`. */
  prune(days = 90) {
    this.db.query("DELETE FROM ci_history WHERE at < ?").run(Date.now() - days * 86_400_000);
  }
}
