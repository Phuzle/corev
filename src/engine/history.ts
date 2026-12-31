import type { Database } from "bun:sqlite";
import { and, asc, count, countDistinct, desc, eq, gte, inArray, isNotNull, isNull, like, lt, ne, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { randomBytes } from "node:crypto";
import { type Orm, type OrmDb, type TenantTables, tenantOrm } from "../store/orm";
import type { agent_runs } from "../store/schema/sqlite/tenant";
import type { Effort } from "../connectors";
import type { ForecastRun } from "./run";
import type { AgentRun } from "./types";

// Each agent run is kept as a row: the agent page charts them, and the run
// dialog's estimate is built from them. A model or prompt-version change
// starts a new segment, so old runs don't skew the estimate.

export interface HistoryRow {
  id: number;
  review_id: string;
  at: number;
  node: string;
  agent: string;
  agent_version: number;
  task: string;
  state: string;
  model: string;
  effort: string;
  repo: string;
  languages: string[];
  files: number;
  lines: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  ms: number;
  tool_calls: number;
  findings: number;
  kept: number;
  /** USD, fixed when it finished; null when no price was known then. */
  cost_usd: number | null;
}

/** Tokens, as the queries add them up. */
interface Tokens {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

/** Tokens and what they cost: `cost_usd` was fixed when the runs finished, and the open_ ones had no price then. */
export interface Spend extends Tokens {
  cost_usd: number;
  open_input: number;
  open_output: number;
  open_cache_read: number;
  open_cache_write: number;
}

export interface Price {
  /** USD per million tokens. */
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

// Defaults for Claude models whose list prices are known here (from the Claude API
// reference); anything else needs a price set on its connector to show a cost.
// Opus 5.5: $4 / $20, cache reads 0.05x input, 5-minute cache writes 1.25x.
// Fable 5.2: $8 / $40, cache reads 0.025x input, 5-minute cache writes 1.25x.
export const DEFAULT_PRICES: Record<string, Price> = {
  "claude-opus-5-5": { input: 4, output: 20, cache_read: 0.2, cache_write: 5 },
  "claude-fable-5-2": { input: 8, output: 40, cache_read: 0.2, cache_write: 10 },
};

/** Local midnight of the day `t` is in: usage is shown per day of the server's time zone. */
export const dayOf = (t: number) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** The runs that write PR descriptions (src/describe/): they cost, and aren't reviews. */
export const DESCRIBE_AGENT = "pr-description";

export class HistoryStore {
  private o: Orm<TenantTables>;
  constructor(db: Database | Orm<TenantTables>) {
    this.o = tenantOrm(db);
  }

  /** `kept`: per agent, how many of its findings survived verification. */
  async record(review: string, repo: string, runs: AgentRun[], versions: Map<string, number>, kept: Map<string, number>) {
    const credited = new Set<string>();
    const rows = runs
      .filter((r) => r.state !== "queued" && r.state !== "running")
      .map((r) => ({
        review_id: review,
        at: r.started ?? Date.now(),
        node: r.node,
        agent: r.agent,
        agent_version: versions.get(r.agent) ?? 1,
        task: r.task,
        state: r.state,
        model: r.model,
        effort: r.effort,
        repo,
        languages: JSON.stringify(r.languages),
        files: r.files,
        changed_lines: r.lines,
        input_tokens: r.usage.input_tokens,
        output_tokens: r.usage.output_tokens,
        cache_read_tokens: r.usage.cache_read_tokens,
        cache_write_tokens: r.usage.cache_write_tokens,
        ms: r.started && r.finished ? r.finished - r.started : 0,
        tool_calls: r.tool_calls,
        findings: r.findings,
        // Kept findings are credited once per agent, to its first run, so fan-out copies don't count them twice.
        kept: r.task === "review" && !credited.has(r.agent) && credited.add(r.agent) ? (kept.get(r.agent) ?? 0) : 0,
        cost_usd: r.cost_usd ?? null,
      }));
    if (rows.length) await this.o.db.insert(this.o.t.agent_runs).values(rows);
  }

  /** Runs of one agent, newest first, with optional filters. */
  async forAgent(agent: string, f: { repo?: string; model?: string; effort?: string; language?: string; since?: number; limit?: number } = {}): Promise<HistoryRow[]> {
    const r = this.o.t.agent_runs;
    const where = [eq(r.agent, agent)];
    if (f.repo) where.push(eq(r.repo, f.repo));
    if (f.model) where.push(eq(r.model, f.model));
    if (f.effort) where.push(eq(r.effort, f.effort));
    if (f.since) where.push(gte(r.at, f.since));
    if (f.language) where.push(like(r.languages, `%"${f.language.replace(/[%_"\\]/g, "")}"%`));
    const rows = await this.o.db.select().from(r).where(and(...where)).orderBy(desc(r.at)).limit(Math.min(f.limit ?? 500, 5000));
    return rows.map(row);
  }

  /** Recent finished runs for the agents in a forecast, for the estimate. */
  async recent(agents: string[], perAgent = 50): Promise<HistoryRow[]> {
    const r = this.o.t.agent_runs;
    const out: HistoryRow[] = [];
    for (const a of new Set(agents)) {
      const rows = await this.o.db.select().from(r).where(and(eq(r.agent, a), eq(r.state, "done"))).orderBy(desc(r.at)).limit(perAgent);
      out.push(...rows.map(row));
    }
    return out;
  }

  async forReview(review: string): Promise<HistoryRow[]> {
    const r = this.o.t.agent_runs;
    return (await this.o.db.select().from(r).where(eq(r.review_id, review)).orderBy(asc(r.id))).map(row);
  }

  /**
   * Deletes some reviews' runs, first folding them into usage_kept so usageSince, statsSince and
   * runsSince still count them. Works on the rows the DELETE returns, inside the caller's
   * transaction, so no run is ever counted twice or lost. `about`: who started each review, and when.
   */
  async retire(reviews: string[], about: Map<string, { member: string | null; created: number }>, db: OrmDb): Promise<number> {
    if (!reviews.length) return 0;
    const { agent_runs: r, usage_kept: k } = this.o.t;
    const gone = await db.delete(r).where(inArray(r.review_id, reviews)).returning();
    const keys = new Map<string, string>();
    const rows = new Map<string, typeof k.$inferInsert>();
    for (const x of gone) {
      const id = JSON.stringify([x.review_id, dayOf(x.at), x.model, x.agent, x.repo, x.cost_usd === null]);
      const review = keys.get(x.review_id) ?? keys.set(x.review_id, randomBytes(9).toString("base64url")).get(x.review_id)!;
      const a = rows.get(id) ?? rows.set(id, { review, member: about.get(x.review_id)?.member ?? null, created: about.get(x.review_id)?.created ?? null, at: x.at, last: x.at, model: x.model, agent: x.agent, repo: x.repo, runs: 0, failed: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, ms: 0, findings: 0, kept: 0, cost_usd: x.cost_usd === null ? null : 0 }).get(id)!;
      a.at = Math.min(a.at, x.at);
      a.last = Math.max(a.last, x.at);
      a.runs++;
      if (x.state === "failed") a.failed++;
      if (x.cost_usd !== null) a.cost_usd! += x.cost_usd;
      for (const c of ["input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "ms", "findings", "kept"] as const) a[c] += x[c];
    }
    const all = [...rows.values()];
    for (let i = 0; i < all.length; i += 500) await db.insert(k).values(all.slice(i, i + 500));
    return gone.length;
  }

  /** Runs from before `cutoff` whose review was deleted by hand. */
  async orphans(cutoff: number, limit: number): Promise<string[]> {
    const { agent_runs: r, reviews: v } = this.o.t;
    return (await this.o.db.selectDistinct({ id: r.review_id }).from(r).leftJoin(v, eq(v.id, r.review_id)).where(and(lt(r.at, cutoff), isNull(v.id))).limit(limit)).map((x) => x.id);
  }

  /** What members used in deleted reviews created since `at`, for their budgets (which count a review by its creation). */
  async keptByMember(at: number): Promise<({ member: string | null; model: string; cost_usd: number | null } & Tokens)[]> {
    const k = this.o.t.usage_kept;
    return this.o.db
      .select({ member: k.member, model: k.model, cost_usd: k.cost_usd, input: k.input_tokens, output: k.output_tokens, cache_read: k.cache_read_tokens, cache_write: k.cache_write_tokens })
      .from(k)
      .where(and(gte(k.created, at), isNotNull(k.member)));
  }

  /** Forgets who started reviews created before `at`: budgets only look at the current month. */
  async forgetMembers(at: number) {
    const k = this.o.t.usage_kept;
    await this.o.db.update(k).set({ member: null }).where(and(lt(k.created, at), isNotNull(k.member)));
  }

  /** Tokens per model since `at`, for limits and the usage page. */
  async usageSince(at: number): Promise<({ model: string; runs: number; reviews: number } & Spend)[]> {
    const k = this.o.t.usage_kept;
    const kept = await this.o.db
      .select({ model: k.model, ...spend(k), runs: totalOf(k.runs), reviews: countDistinct(sql`case when ${k.agent} <> ${DESCRIBE_AGENT} then ${k.review} end`) })
      .from(k)
      .where(and(gte(k.at, at), ne(k.model, "")))
      .groupBy(k.model);
    return merge(await this.liveUsageSince(at), kept, (x) => x.model, [...SPEND, "runs", "reviews"]).sort((a, b) => order(a.model, b.model));
  }

  private async liveUsageSince(at: number) {
    const r = this.o.t.agent_runs;
    return this.o.db
      .select({
        model: r.model,
        ...spend(r),
        runs: count(),
        reviews: countDistinct(sql`case when ${r.agent} <> ${DESCRIBE_AGENT} then ${r.review_id} end`),
      })
      .from(r)
      .where(and(gte(r.at, at), ne(r.model, "")))
      .groupBy(r.model)
      .orderBy(asc(r.model));
  }

  /** Totals per agent and model since `at`, for the agent cards. */
  async statsSince(at: number): Promise<({ agent: string; model: string; runs: number; failed: number; findings: number; kept: number; ms: number; last: number } & Spend)[]> {
    const k = this.o.t.usage_kept;
    const kept = await this.o.db
      .select({
        agent: k.agent,
        model: k.model,
        runs: totalOf(k.runs),
        failed: totalOf(k.failed),
        findings: totalOf(k.findings),
        kept: totalOf(k.kept),
        ...spend(k),
        ms: totalOf(k.ms),
        last: sql<number>`MAX(${k.last})`.mapWith(Number),
      })
      .from(k)
      .where(gte(k.at, at))
      .groupBy(k.agent, k.model);
    const live = await this.liveStatsSince(at);
    return merge(live, kept, (x) => JSON.stringify([x.agent, x.model]), ["runs", "failed", "findings", "kept", ...SPEND, "ms"], (a, b) => (a.last = Math.max(a.last, b.last))).sort((a, b) => order(a.agent, b.agent) || order(a.model, b.model));
  }

  private async liveStatsSince(at: number) {
    const r = this.o.t.agent_runs;
    const total = totalOf;
    return this.o.db
      .select({
        agent: r.agent,
        model: r.model,
        runs: count(),
        failed: sql<number>`COALESCE(SUM(CASE WHEN ${r.state} = 'failed' THEN 1 ELSE 0 END), 0)`.mapWith(Number),
        findings: total(r.findings),
        kept: total(r.kept),
        ...spend(r),
        ms: total(r.ms),
        last: sql<number>`MAX(${r.at})`.mapWith(Number),
      })
      .from(r)
      .where(gte(r.at, at))
      .groupBy(r.agent, r.model)
      .orderBy(asc(r.agent), asc(r.model));
  }

  /** Every run since `at`, oldest first, with only what the usage page needs. Runs of deleted reviews come added up (`runs` of them). */
  async runsSince(at: number): Promise<({ at: number; review_id: string; model: string; agent: string; repo: string; runs: number; cost_usd: number | null } & Tokens)[]> {
    const { agent_runs: r, usage_kept: k } = this.o.t;
    const kept = await this.o.db
      .select({ at: k.at, review_id: k.review, model: k.model, agent: k.agent, repo: k.repo, runs: k.runs, cost_usd: k.cost_usd, input: k.input_tokens, output: k.output_tokens, cache_read: k.cache_read_tokens, cache_write: k.cache_write_tokens })
      .from(k)
      .where(gte(k.at, at))
      .orderBy(asc(k.at), asc(k.id));
    const live = await this.o.db
      .select({ at: r.at, review_id: r.review_id, model: r.model, agent: r.agent, repo: r.repo, cost_usd: r.cost_usd, input: r.input_tokens, output: r.output_tokens, cache_read: r.cache_read_tokens, cache_write: r.cache_write_tokens })
      .from(r)
      .where(gte(r.at, at))
      .orderBy(asc(r.at), asc(r.id));
    const all = live.map((x) => ({ ...x, runs: 1 }));
    return kept.length ? [...kept, ...all].sort((a, b) => a.at - b.at) : all;
  }

  /** Repos agents have run on, sorted. */
  async repos(): Promise<string[]> {
    const { agent_runs: r, usage_kept: k } = this.o.t;
    const live = await this.o.db.selectDistinct({ repo: r.repo }).from(r).where(ne(r.repo, ""));
    const kept = await this.o.db.selectDistinct({ repo: k.repo }).from(k).where(ne(k.repo, ""));
    return [...new Set([...live, ...kept].map((x) => x.repo))].sort(order);
  }
}

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** SUM of a bigint is numeric on Postgres (a string through the driver): map to numbers. */
const totalOf = (c: SQLiteColumn) => sql<number>`COALESCE(SUM(${c}), 0)`.mapWith(Number);

/** The columns of Spend, for either table. */
const spend = (t: Pick<TenantTables["agent_runs"], "input_tokens" | "output_tokens" | "cache_read_tokens" | "cache_write_tokens" | "cost_usd"> | Pick<TenantTables["usage_kept"], "input_tokens" | "output_tokens" | "cache_read_tokens" | "cache_write_tokens" | "cost_usd">) => {
  const open = (c: SQLiteColumn) => sql<number>`COALESCE(SUM(CASE WHEN ${t.cost_usd} IS NULL THEN ${c} ELSE 0 END), 0)`.mapWith(Number);
  return {
    input: totalOf(t.input_tokens),
    output: totalOf(t.output_tokens),
    cache_read: totalOf(t.cache_read_tokens),
    cache_write: totalOf(t.cache_write_tokens),
    cost_usd: totalOf(t.cost_usd),
    open_input: open(t.input_tokens),
    open_output: open(t.output_tokens),
    open_cache_read: open(t.cache_read_tokens),
    open_cache_write: open(t.cache_write_tokens),
  };
};
const SPEND = ["input", "output", "cache_read", "cache_write", "cost_usd", "open_input", "open_output", "open_cache_read", "open_cache_write"] as const satisfies (keyof Spend)[];

/** Adds `b`'s rows to `a`'s: the same key adds up its `sums`. */
function merge<T extends object, K extends keyof T>(a: T[], b: T[], key: (x: T) => string, sums: K[], also?: (into: T, from: T) => void): T[] {
  const out = new Map(a.map((x) => [key(x), { ...x }]));
  for (const x of b) {
    const y = out.get(key(x));
    if (!y) {
      out.set(key(x), { ...x });
      continue;
    }
    for (const c of sums) (y[c] as number) += x[c] as number;
    also?.(y, x);
  }
  return [...out.values()];
}

/** Estimated USD for some usage at a price (per million tokens). */
export function costOf(u: { input: number; output: number; cache_read: number; cache_write: number }, p: Price): number {
  return (u.input * p.input + u.output * p.output + u.cache_read * p.cache_read + u.cache_write * p.cache_write) / 1_000_000;
}

/** What some usage of one model cost: what was fixed, plus the rest at today's price. `known` is false when the rest has no price. */
export function costOfSpend(x: { model: string } & Spend, priceOf: (ref: string) => Price | null): { usd: number; known: boolean } {
  const open = { input: x.open_input, output: x.open_output, cache_read: x.open_cache_read, cache_write: x.open_cache_write };
  if (!x.model || !(open.input + open.output + open.cache_read + open.cache_write)) return { usd: x.cost_usd, known: true };
  const p = priceOf(x.model);
  return { usd: x.cost_usd + (p ? costOf(open, p) : 0), known: !!p };
}

/** What one agent run cost, or null when its model has no known price. A run that reached no model cost nothing. */
export function costOfRun(r: Pick<AgentRun, "model" | "usage" | "cost_usd">, priceOf: (ref: string) => Price | null): number | null {
  if (typeof r.cost_usd === "number") return r.cost_usd;
  if (!r.model) return 0;
  const p = priceOf(r.model);
  return p && costOf({ input: r.usage.input_tokens, output: r.usage.output_tokens, cache_read: r.usage.cache_read_tokens, cache_write: r.usage.cache_write_tokens }, p);
}

function row(r: typeof agent_runs.$inferSelect): HistoryRow {
  const { changed_lines, languages, ...rest } = r;
  return { ...rest, lines: changed_lines, languages: JSON.parse(languages) };
}

// ---- estimates

const EFFORT_SCALE: Record<Effort, number> = { low: 0.5, medium: 0.75, high: 1, xhigh: 1.5, max: 2 };
/** A run's fixed cost (instructions, skills, change header) in changed-line equivalents. */
const OVERHEAD_LINES = 60;
const MIN_SAMPLES = 3;

/** Static guesses used until an agent has history, in tokens: a fixed part plus a part per changed line. */
const STATIC: Record<string, { base: number; perLine: number; msPerToken: number }> = {
  review: { base: 9_000, perLine: 45, msPerToken: 2 },
  plan: { base: 3_000, perLine: 4, msPerToken: 2 },
  verify: { base: 4_000, perLine: 8, msPerToken: 2 },
  summarize: { base: 2_500, perLine: 2, msPerToken: 2 },
};

const tokens = (r: HistoryRow) => r.input_tokens + r.output_tokens + r.cache_read_tokens + r.cache_write_tokens;

function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
}

export interface Estimate {
  tokens: { low: number; high: number };
  /** USD, or null when a model has no known price. */
  cost: { low: number; high: number } | null;
  /** Wall-clock: agents run in parallel, so the slowest stage chain, not the sum. */
  ms: { low: number; high: number };
  /** "history" when every run had enough past runs to go on. */
  basis: "history" | "mixed" | "static";
  runs: { node: string; agent: string; tokens: { low: number; high: number }; samples: number }[];
}

/**
 * Estimates a forecast from history: per agent, tokens per changed line (plus a
 * fixed overhead) from runs on the same model and prompt version, median to
 * 90th percentile, scaled for effort when past runs used another one.
 */
export function estimate(runs: ForecastRun[], history: HistoryRow[], opts: { model(agent: string): string; version(agent: string): number; price(model: string): Price | null }): Estimate {
  let lowT = 0;
  let highT = 0;
  let lowC = 0;
  let highC = 0;
  let priced = true;
  let fromHistory = 0;
  const stageMs = new Map<string, { low: number; high: number }>();
  const out: Estimate["runs"] = [];
  for (const r of runs) {
    const model = opts.model(r.agent);
    const seg = history.filter((h) => h.agent === r.agent && h.model === model && h.agent_version === opts.version(r.agent) && h.task === r.task);
    const scale = (e: string) => EFFORT_SCALE[r.effort] / (EFFORT_SCALE[e as Effort] ?? 1);
    let lo: number;
    let hi: number;
    let msLo: number;
    let msHi: number;
    let inShare = 0.85;
    if (seg.length >= MIN_SAMPLES) {
      fromHistory++;
      const rates = seg.map((h) => (tokens(h) * scale(h.effort)) / (h.lines + OVERHEAD_LINES));
      const speed = seg.filter((h) => h.ms > 0).map((h) => h.ms / Math.max(1, tokens(h)));
      lo = quantile(rates, 0.5) * (r.lines + OVERHEAD_LINES);
      hi = quantile(rates, 0.9) * (r.lines + OVERHEAD_LINES);
      const sp = speed.length ? quantile(speed, 0.5) : STATIC[r.task].msPerToken;
      msLo = lo * sp;
      msHi = hi * sp;
      inShare = quantile(seg.map((h) => (h.input_tokens + h.cache_read_tokens + h.cache_write_tokens) / Math.max(1, tokens(h))), 0.5);
    } else {
      const s = STATIC[r.task] ?? STATIC.review;
      const mid = (s.base + s.perLine * r.lines) * EFFORT_SCALE[r.effort];
      lo = mid * 0.6;
      hi = mid * 1.8;
      msLo = lo * s.msPerToken;
      msHi = hi * s.msPerToken;
    }
    lowT += lo;
    highT += hi;
    out.push({ node: r.node, agent: r.agent, tokens: { low: Math.round(lo), high: Math.round(hi) }, samples: seg.length });
    const price = opts.price(model);
    if (!price) priced = false;
    else {
      const per = (t: number) => (t * inShare * price.input + t * (1 - inShare) * price.output) / 1e6;
      lowC += per(lo);
      highC += per(hi);
    }
    const stage = r.task === "review" ? "review" : r.task;
    const cur = stageMs.get(stage) ?? { low: 0, high: 0 };
    stageMs.set(stage, { low: Math.max(cur.low, msLo), high: Math.max(cur.high, msHi) });
  }
  const ms = [...stageMs.values()].reduce((a, b) => ({ low: a.low + b.low, high: a.high + b.high }), { low: 0, high: 0 });
  return {
    tokens: { low: Math.round(lowT), high: Math.round(highT) },
    cost: priced && runs.length ? { low: Math.round(lowC * 100) / 100, high: Math.round(highC * 100) / 100 } : null,
    ms: { low: Math.round(ms.low), high: Math.round(ms.high) },
    basis: fromHistory === runs.length && runs.length ? "history" : fromHistory ? "mixed" : "static",
    runs: out,
  };
}
