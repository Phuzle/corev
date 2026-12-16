import { costOf, DEFAULT_PRICES, type Price } from "../engine/history";
import { safeDiff } from "../engine/run";
import { HttpError } from "../exec";
import { resolveAll } from "../policy/resolve";
import { getJob } from "../review";
import { policyLayers, tenant } from "../worker/context";
import { type ApiArea, str } from "./types";

// reviews: routes and worker methods added during M4. Existing ones still live in
// src/server.ts and src/worker/handlers.ts.
export const reviews: ApiArea = {
  routes(app, call) {
    app.get("/api/w/:ws/reviews/:id/diff", async (c) => c.json(await call(c, "reviews.diff", { id: c.req.param("id"), change: c.req.query("change") ?? "0" })));
    app.get("/api/w/:ws/reviews/:id/cost", async (c) => c.json(await call(c, "reviews.cost", { id: c.req.param("id") })));
  },
  handlers: () => ({
    /**
     * One change's diff as the agents saw it: never-send files removed and secrets
     * masked when the run fetched it. The current policy is applied again on the
     * way out, so a never-send path or redaction added since then still holds.
     */
    "reviews.diff": async (p) => {
      const job = await getJob(tenant().id, str(p.id));
      const n = Number(p.change);
      const c = Number.isInteger(n) && n >= 0 ? job.changes[n] : undefined;
      if (!c) throw new HttpError(400, "no such change in this review");
      const stored = job.diffs?.[n];
      if (stored === undefined) throw new HttpError(404, job.state === "queued" || job.state === "fetching" ? "the diff isn't fetched yet" : "this review has no stored diff");
      const values = Object.fromEntries(Object.entries(resolveAll(await policyLayers(c.repo))).map(([k, v]) => [k, v.value]));
      if (values["data.store_code"] === false) throw new HttpError(404, "code isn't kept with reviews (data.store_code is off)");
      return { change: n, diff: safeDiff(stored, values) };
    },

    /** What the review's agent runs cost, from the workspace's prices; models without a price are listed. */
    "reviews.cost": async (p) => {
      const job = await getJob(tenant().id, str(p.id));
      const prices = tenant().store.get<Record<string, Price>>("prices") ?? {};
      const priceOf = (ref: string): Price | null => prices[ref] ?? DEFAULT_PRICES[ref.slice(ref.indexOf("/") + 1)] ?? (ref.startsWith("mock/") ? { input: 0, output: 0, cache_read: 0, cache_write: 0 } : null);
      let usd = 0;
      const unpriced = new Set<string>();
      for (const r of job.runs ?? []) {
        const price = priceOf(r.model);
        if (!price) {
          if (r.model) unpriced.add(r.model);
          continue;
        }
        usd += costOf({ input: r.usage.input_tokens, output: r.usage.output_tokens, cache_read: r.usage.cache_read_tokens, cache_write: r.usage.cache_write_tokens }, price);
      }
      return { usd: Math.round(usd * 10_000) / 10_000, unpriced: [...unpriced] };
    },
  }),
};
