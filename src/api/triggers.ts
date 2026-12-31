import type { Context } from "hono";
import { EDITION } from "../edition";
import { HttpError } from "../exec";
import type { TriggerEventsResponse, TriggersResponse, WebhookSecretResponse } from "../shared/triggers";
import { handleWebhook, pollRepo, triggerStore, wireTriggers, workerDeps } from "../triggers";
import { checkRepo, cleanConfig, webhookPath } from "../triggers/store";
import { tenant } from "../worker/context";
import { requireOn, visible } from "../auth/worker";
import { actorOf, type ApiArea, str } from "./types";

// M5 triggers: per-repo trigger settings, polling, webhooks (POST /hooks/:ws/:provider in
// server.ts lands in "triggers.webhook" here), PR comment commands and the trigger log.

async function list(): Promise<TriggersResponse> {
  const s = triggerStore();
  const ws = tenant().id;
  const repos = [];
  for (const r of await s.list()) if (visible(r.key)) repos.push(await s.view(ws, r));
  return { repos, allow: await s.allow(), edition: EDITION };
}

export const triggers: ApiArea = {
  routes(app, call) {
    const body = async (c: Context) => (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    app.get("/api/w/:ws/triggers", async (c) => c.json(await call(c, "triggers.list")));
    app.put("/api/w/:ws/triggers", async (c) => c.json(await call(c, "triggers.save", await body(c))));
    app.delete("/api/w/:ws/triggers", async (c) => c.json(await call(c, "triggers.remove", { provider: c.req.query("provider"), repo: c.req.query("repo") })));
    app.post("/api/w/:ws/triggers/secret", async (c) => c.json(await call(c, "triggers.secret", await body(c))));
    app.put("/api/w/:ws/triggers/allow", async (c) => c.json(await call(c, "triggers.allow", await body(c))));
    app.post("/api/w/:ws/triggers/poll", async (c) => c.json(await call(c, "triggers.poll", await body(c), 120_000)));
    app.get("/api/w/:ws/triggers/events", async (c) => c.json(await call(c, "triggers.events", { provider: c.req.query("provider"), repo: c.req.query("repo"), limit: c.req.query("limit") })));
  },
  handlers: () => {
    // The worker installs its handlers once, after its tenant is set: start the poller then.
    wireTriggers();
    return {
      "triggers.list": () => list(),

      /** Creates or replaces a repo's triggers. Turning webhooks on makes a secret if there is none. */
      "triggers.save": async (p) => {
        const { provider, repo, key } = checkRepo(p.provider, p.repo);
        requireOn("repos.manage", key);
        const s = triggerStore();
        const config = cleanConfig(p.config);
        const before = await s.get(key);
        await s.save(key, config);
        let secret: string | undefined;
        if (config.webhook && !(await s.hasSecret(key))) secret = await s.rotateSecret(key);
        // New settings take effect on the next tick, not after the old interval.
        if (!before || before.interval_min !== config.interval_min || before.poll !== config.poll) {
          const st = await s.poll(key);
          const { etag, polled_at, ...data } = st;
          await s.savePoll(key, { ...data, next_at: null }, etag, polled_at ?? 0);
        }
        await tenant().store.audit({ actor: actorOf(p), action: before ? "triggers.update" : "triggers.create", target: key, detail: { config } });
        const view = await s.view(tenant().id, { provider, repo, key, config, updated_at: Date.now() });
        return secret ? { ...view, secret } : view;
      },

      "triggers.remove": async (p) => {
        const { key } = checkRepo(p.provider, p.repo);
        requireOn("repos.manage", key);
        if (!(await triggerStore().remove(key))) throw new HttpError(404, "this repo has no triggers");
        await tenant().store.audit({ actor: actorOf(p), action: "triggers.delete", target: key });
        return { ok: true };
      },

      /** A new webhook secret, returned this once. The old one stops working. */
      "triggers.secret": async (p): Promise<WebhookSecretResponse> => {
        const { provider, key } = checkRepo(p.provider, p.repo);
        requireOn("repos.manage", key);
        const s = triggerStore();
        if (!(await s.get(key))) throw new HttpError(404, "save the repo's triggers first");
        const secret = await s.rotateSecret(key);
        await tenant().store.audit({ actor: actorOf(p), action: "triggers.secret_rotated", target: key });
        return { secret, webhook_path: webhookPath(tenant().id, provider) };
      },

      "triggers.allow": async (p) => {
        const allow = await triggerStore().setAllow(p.allow);
        await tenant().store.audit({ actor: actorOf(p), action: "triggers.allow", detail: { count: allow.length } });
        return { allow };
      },

      /** Poll one repo now ("Check now"), whatever its interval. */
      "triggers.poll": async (p) => {
        const { provider, repo, key } = checkRepo(p.provider, p.repo);
        requireOn("repos.manage", key);
        const s = triggerStore();
        const config = await s.get(key);
        if (!config) throw new HttpError(404, "this repo has no triggers");
        const deps = workerDeps();
        const describe = (await deps.describer?.repos())?.get(key);
        const r = await pollRepo(s, deps, { provider, repo, key, config, ...(describe ? { describe } : {}) });
        return { ...r, poll: await s.pollStatus(key) };
      },

      "triggers.events": async (p): Promise<TriggerEventsResponse> => {
        const repo = p.provider || p.repo ? checkRepo(p.provider, p.repo).key : undefined;
        if (repo && !visible(repo)) return { events: [] };
        return { events: (await triggerStore().events({ repo, limit: Number(p.limit) || 100 })).filter((e) => !e.repo || visible(e.repo)) };
      },

      /** A webhook delivery from POST /hooks/:ws/:provider. Never throws: the host gets a status and a short outcome. */
      "triggers.webhook": async (p) => {
        try {
          return await handleWebhook(triggerStore(), workerDeps(), { provider: p.provider, headers: (p.headers ?? {}) as Record<string, string>, body: str(p.body) });
        } catch (e) {
          console.error("[triggers] webhook:", (e as Error).message);
          return { status: 500, outcome: "corev couldn't handle this delivery" };
        }
      },
    };
  },
};
