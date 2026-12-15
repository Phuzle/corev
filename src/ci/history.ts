import type { Database } from "bun:sqlite";
import type { SQL } from "bun";
import { and, desc, eq, lt, max, sql } from "drizzle-orm";
import type { CheckRun } from "../providers/types";
import { type Orm, type TenantTables, tenantOrm } from "../store/orm";

// Each check's results per repo and commit (the `ci_history` table). Async, through
// Drizzle, so it runs on SQLite and Postgres alike.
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
  private o: Orm<TenantTables>;
  /** A tenant.db, a Postgres client on the tenant's schema, or a handle from tenantOrm(). */
  constructor(db: Database | SQL | Orm<TenantTables>) {
    this.o = tenantOrm(db);
  }

  /** Records the finished checks of one commit. Queued and running checks aren't kept. */
  async record(repo: string, sha: string, runs: Pick<CheckRun, "name" | "state">[], meta: { branch?: string | null; ref?: string | null; at?: number } = {}) {
    if (!repo || !sha) return;
    const h = this.o.t.ci_history;
    const at = meta.at ?? Date.now();
    const folded = [...foldRuns(runs)];
    if (!folded.length) return;
    await this.o.tx(async (db) => {
      for (const [name, state] of folded) {
        await db
          .insert(h)
          .values({ repo, check_name: name.slice(0, 300), sha, branch: meta.branch ?? null, ref: meta.ref ?? null, state, at })
          .onConflictDoUpdate({
            target: [h.repo, h.check_name, h.sha],
            set: {
              state: sql`CASE
                WHEN ${h.state} = excluded.state THEN excluded.state
                WHEN excluded.state = 'cancelled' THEN ${h.state}
                WHEN ${h.state} = 'cancelled' THEN excluded.state
                ELSE 'flaky' END`,
              branch: sql`COALESCE(excluded.branch, ${h.branch})`,
              ref: sql`COALESCE(excluded.ref, ${h.ref})`,
              at: sql`CASE WHEN excluded.at > ${h.at} THEN excluded.at ELSE ${h.at} END`,
            },
          });
      }
    });
  }

  /** States recorded for one commit. */
  async commit(repo: string, sha: string): Promise<Map<string, HistoryState>> {
    const h = this.o.t.ci_history;
    const rows = await this.o.db.select({ check_name: h.check_name, state: h.state }).from(h).where(and(eq(h.repo, repo), eq(h.sha, sha)));
    return new Map(rows.map((r) => [r.check_name, r.state as HistoryState]));
  }

  /** The latest commits of a branch with recorded results, newest first. */
  async branch(repo: string, branch: string, commits: number): Promise<BaseRun[]> {
    const h = this.o.t.ci_history;
    const shas = await this.o.db
      .select({ sha: h.sha, at: max(h.at) })
      .from(h)
      .where(and(eq(h.repo, repo), eq(h.branch, branch)))
      .groupBy(h.sha)
      .orderBy(desc(max(h.at)))
      .limit(commits);
    return Promise.all(shas.map(async (s) => ({ sha: s.sha, at: Number(s.at), checks: await this.commit(repo, s.sha) })));
  }

  /** Drops rows older than `days`. */
  async prune(days = 90) {
    const h = this.o.t.ci_history;
    await this.o.db.delete(h).where(lt(h.at, Date.now() - days * 86_400_000));
  }
}
