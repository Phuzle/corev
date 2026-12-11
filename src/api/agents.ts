import { BUILTIN_AGENTS, BUILTIN_GROUPS } from "../engine/agents";
import { costOf, DEFAULT_PRICES, type Price } from "../engine/history";
import type { AgentStats, AgentStatsResponse } from "../shared/engine";
import { tenant } from "../worker/context";
import type { ApiArea } from "./types";

// agents: what the agent cards and editor need beyond src/server.ts's
// list/save/delete/history routes. DELETE agents/:id (and groups/:id) on a
// built-in already resets it to the shipped version; `edited` says which
// built-ins have a saved copy, so the UI can offer that reset.

/** Same lookup as the usage page: a price set on the connector, else a known list price; mock is free. */
function priceOf(ref: string): Price | null {
  const prices = tenant().store.get<Record<string, Price>>("prices") ?? {};
  return prices[ref] ?? DEFAULT_PRICES[ref.slice(ref.indexOf("/") + 1)] ?? (ref.startsWith("mock/") ? { input: 0, output: 0, cache_read: 0, cache_write: 0 } : null);
}

function stats(days: number): AgentStatsResponse {
  const db = tenant().store.db;
  const since = Date.now() - days * 86_400_000;
  const rows = db
    .query(
      `SELECT agent, model, COUNT(*) AS runs, SUM(state = 'failed') AS failed, SUM(findings) AS findings, SUM(kept) AS kept,
              SUM(input_tokens) AS input, SUM(output_tokens) AS output, SUM(cache_read_tokens) AS cache_read, SUM(cache_write_tokens) AS cache_write,
              SUM(ms) AS ms, MAX(at) AS last
       FROM agent_runs WHERE at >= ? GROUP BY agent, model`,
    )
    .all(since) as { agent: string; model: string; runs: number; failed: number; findings: number; kept: number; input: number; output: number; cache_read: number; cache_write: number; ms: number; last: number }[];
  const agents: Record<string, AgentStats> = {};
  const prices: AgentStatsResponse["prices"] = {};
  for (const r of rows) {
    const a = (agents[r.agent] ??= { runs: 0, failed: 0, findings: 0, kept: 0, tokens: 0, ms: 0, cost_usd: 0, last: null });
    const price = r.model ? priceOf(r.model) : null;
    if (r.model) prices[r.model] = price;
    a.runs += r.runs;
    a.failed += r.failed ?? 0;
    a.findings += r.findings ?? 0;
    a.kept += r.kept ?? 0;
    a.tokens += r.input + r.output + r.cache_read + r.cache_write;
    a.ms += r.ms ?? 0;
    a.last = Math.max(a.last ?? 0, r.last);
    // A model without a price makes the agent's cost unknown rather than too low. Runs that never reached a model cost nothing.
    if (a.cost_usd !== null) a.cost_usd = r.model && !price ? null : a.cost_usd + (price ? costOf(r, price) : 0);
  }
  for (const a of Object.values(agents)) if (a.cost_usd !== null) a.cost_usd = Math.round(a.cost_usd * 10_000) / 10_000;
  const saved = (table: string, builtin: { id: string }[]) => {
    const names = new Set(builtin.map((b) => b.id));
    return (db.query(`SELECT id FROM ${table} ORDER BY id`).all() as { id: string }[]).map((r) => r.id).filter((id) => names.has(id));
  };
  return { days, agents, prices, edited: { agents: saved("agents", BUILTIN_AGENTS), groups: saved("agent_groups", BUILTIN_GROUPS) } };
}

export const agents: ApiArea = {
  routes(app, call) {
    app.get("/api/w/:ws/agents/stats", async (c) => c.json(await call(c, "agents.stats", { days: c.req.query("days") })));
  },
  handlers: () => ({
    "agents.stats": (p) => stats(Math.min(365, Math.max(1, Math.round(Number(p.days)) || 30))),
  }),
};
