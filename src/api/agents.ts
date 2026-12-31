import { asc } from "drizzle-orm";
import { BUILTIN_AGENTS, BUILTIN_GROUPS } from "../engine/agents";
import { costOfSpend, dayOf } from "../engine/history";
import { priceLookup } from "../prices/lookup";
import type { AgentStats, AgentStatsResponse } from "../shared/engine";
import { tenant } from "../worker/context";
import type { ApiArea } from "./types";

// agents: what the agent cards and editor need beyond src/server.ts's
// list/save/delete/history routes. DELETE agents/:id (and groups/:id) on a
// built-in already resets it to the shipped version; `edited` says which
// built-ins have a saved copy, so the UI can offer that reset.

async function stats(days: number): Promise<AgentStatsResponse> {
  const priceOf = await priceLookup(tenant().store);
  // From midnight: usage of deleted reviews is kept per day.
  const since = dayOf(Date.now() - days * 86_400_000);
  const rows = await tenant().store.history.statsSince(since);
  const agents: Record<string, AgentStats> = {};
  const prices: AgentStatsResponse["prices"] = {};
  for (const r of rows) {
    const a = (agents[r.agent] ??= { runs: 0, failed: 0, findings: 0, kept: 0, tokens: 0, ms: 0, cost_usd: 0, last: null });
    if (r.model) prices[r.model] = priceOf(r.model);
    a.runs += r.runs;
    a.failed += r.failed ?? 0;
    a.findings += r.findings ?? 0;
    a.kept += r.kept ?? 0;
    a.tokens += r.input + r.output + r.cache_read + r.cache_write;
    a.ms += r.ms ?? 0;
    a.last = Math.max(a.last ?? 0, r.last);
    // A model without a price makes the agent's cost unknown rather than too low. Runs that never reached a model cost nothing.
    const cost = costOfSpend(r, priceOf);
    if (a.cost_usd !== null) a.cost_usd = cost.known ? a.cost_usd + cost.usd : null;
  }
  for (const a of Object.values(agents)) if (a.cost_usd !== null) a.cost_usd = Math.round(a.cost_usd * 10_000) / 10_000;
  const { db, t } = tenant().store.orm;
  const saved = async (table: typeof t.agents | typeof t.agent_groups, builtin: { id: string }[]) => {
    const names = new Set(builtin.map((b) => b.id));
    return (await db.select({ id: table.id }).from(table).orderBy(asc(table.id))).map((r) => r.id).filter((id) => names.has(id));
  };
  return { days, agents, prices, edited: { agents: await saved(t.agents, BUILTIN_AGENTS), groups: await saved(t.agent_groups, BUILTIN_GROUPS) } };
}

export const agents: ApiArea = {
  routes(app, call) {
    app.get("/api/w/:ws/agents/stats", async (c) => c.json(await call(c, "agents.stats", { days: c.req.query("days") })));
  },
  handlers: () => ({
    "agents.stats": (p) => stats(Math.min(365, Math.max(1, Math.round(Number(p.days)) || 30))),
  }),
};
