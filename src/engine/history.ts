import type { Database } from "bun:sqlite";
import { and, asc, count, countDistinct, desc, eq, gte, like, ne, sql } from "drizzle-orm";
import { type Orm, type TenantTables, tenantOrm } from "../store/orm";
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

/** A price lookup from the workspace's prices (kv "prices"): a price set on the connector, else a list price; mock is free. */
export async function priceLookup(store: { get<T>(key: string): Promise<T | undefined> }): Promise<(ref: string) => Price | null> {
  const prices = (await store.get<Record<string, Price>>("prices")) ?? {};
  return (ref) => prices[ref] ?? DEFAULT_PRICES[ref.slice(ref.indexOf("/") + 1)] ?? (ref.startsWith("mock/") ? { input: 0, output: 0, cache_read: 0, cache_write: 0 } : null);
}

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

  /** Tokens per model since `at`, for limits and the usage page. */
  async usageSince(at: number): Promise<{ model: string; input: number; output: number; cache_read: number; cache_write: number; runs: number; reviews: number }[]> {
    const r = this.o.t.agent_runs;
    // SUM of a bigint is numeric on Postgres (a string through the driver): map to numbers.
    const total = (c: typeof r.input_tokens) => sql<number>`COALESCE(SUM(${c}), 0)`.mapWith(Number);
    return this.o.db
      .select({
        model: r.model,
        input: total(r.input_tokens),
        output: total(r.output_tokens),
        cache_read: total(r.cache_read_tokens),
        cache_write: total(r.cache_write_tokens),
        runs: count(),
        reviews: countDistinct(r.review_id),
      })
      .from(r)
      .where(and(gte(r.at, at), ne(r.model, "")))
      .groupBy(r.model)
      .orderBy(asc(r.model));
  }

  /** Totals per agent and model since `at`, for the agent cards. */
  async statsSince(at: number): Promise<{ agent: string; model: string; runs: number; failed: number; findings: number; kept: number; input: number; output: number; cache_read: number; cache_write: number; ms: number; last: number }[]> {
    const r = this.o.t.agent_runs;
    const total = (c: typeof r.input_tokens) => sql<number>`COALESCE(SUM(${c}), 0)`.mapWith(Number);
    return this.o.db
      .select({
        agent: r.agent,
        model: r.model,
        runs: count(),
        failed: sql<number>`COALESCE(SUM(CASE WHEN ${r.state} = 'failed' THEN 1 ELSE 0 END), 0)`.mapWith(Number),
        findings: total(r.findings),
        kept: total(r.kept),
        input: total(r.input_tokens),
        output: total(r.output_tokens),
        cache_read: total(r.cache_read_tokens),
        cache_write: total(r.cache_write_tokens),
        ms: total(r.ms),
        last: sql<number>`MAX(${r.at})`.mapWith(Number),
      })
      .from(r)
      .where(gte(r.at, at))
      .groupBy(r.agent, r.model)
      .orderBy(asc(r.agent), asc(r.model));
  }

  /** Every run since `at`, oldest first, with only what the usage page needs. */
  async runsSince(at: number): Promise<{ at: number; review_id: string; model: string; agent: string; repo: string; input: number; output: number; cache_read: number; cache_write: number }[]> {
    const r = this.o.t.agent_runs;
    return this.o.db
      .select({ at: r.at, review_id: r.review_id, model: r.model, agent: r.agent, repo: r.repo, input: r.input_tokens, output: r.output_tokens, cache_read: r.cache_read_tokens, cache_write: r.cache_write_tokens })
      .from(r)
      .where(gte(r.at, at))
      .orderBy(asc(r.at), asc(r.id));
  }

  /** Repos agents have run on, sorted. */
  async repos(): Promise<string[]> {
    const r = this.o.t.agent_runs;
    return (await this.o.db.selectDistinct({ repo: r.repo }).from(r).where(ne(r.repo, "")).orderBy(asc(r.repo))).map((x) => x.repo);
  }
}

/** Estimated USD for some usage at a price (per million tokens). */
export function costOf(u: { input: number; output: number; cache_read: number; cache_write: number }, p: Price): number {
  return (u.input * p.input + u.output * p.output + u.cache_read * p.cache_read + u.cache_write * p.cache_write) / 1_000_000;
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
