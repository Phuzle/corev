import { desc, like } from "drizzle-orm";
import type { Context } from "hono";
import { DRIVERS, validateChannel } from "../alerts/channels/index";
import { EVENTS, GROUPS, isEventType, newId } from "../alerts/events";
import { secretKeys } from "../alerts/store";
import { checkEdit, validateSubscription } from "../alerts/subscriptions";
import { CHANNEL_TYPES, type ChannelType, isChannelType } from "../alerts/types";
import { alerts, logTest, setBaseUrl, wireAlerts, withSmtp } from "../alerts/worker";
import { EDITION } from "../edition";
import { costOf } from "../engine/history";
import { priceLookup } from "../prices/lookup";
import { HttpError } from "../exec";
import { redactText } from "../policy/redact";
import { SETTINGS } from "../policy/registry";
import type { AlertCatalog, AlertChannelWrite, AlertSubscriptionWrite, PolicyRegistry, PolicyScopes, SettingGroup, UsageHistory, UsageTotals } from "../shared/governance";
import { policyLayers, tenant } from "../worker/context";
import type { ApiArea } from "./types";
import { str } from "./types";

// Policies (registry metadata and repo scopes), usage history, guardrail events,
// and alerts: channels, subscriptions, the delivery log and test sends.

const GROUP_LABELS: Record<SettingGroup, string> = {
  review: "Review",
  memory: "Memory",
  models: "Models",
  posting: "Posting",
  limits: "Limits",
  guardrails: "Guardrails",
  data: "Data",
  capacity: "Capacity",
};

/** Events corev raises today (the rest of the catalogue arrives with Enterprise sign-in, members and the supervisor). */
const RAISED = new Set([
  "auth.signin.new_device",
  "review.finished",
  "review.failed",
  "review.critical_finding",
  "review.posted",
  "review.post_blocked",
  "agents.run.failed",
  "agents.connector.error",
  "limits.budget.80",
  "limits.budget.100",
  "limits.rate_limited",
  // Approvals are Enterprise: Personal's one user is always the admin.
  ...(EDITION === "enterprise" ? ["agents.skill.needs_approval", "agents.skill.publish_asked"] : []),
]);

const origin = (c: Context) => `http://${c.req.header("host")}`;
const body = async (c: Context) => (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>;

/** Remembers the host the UI uses, for links in alerts. */
async function rememberOrigin(o: unknown) {
  if (typeof o === "string" && /^https?:\/\/[\w.:[\]-]+$/.test(o)) await setBaseUrl(o);
}

// ---- usage history

const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export async function usageHistory(days: number): Promise<UsageHistory> {
  const priceOf = await priceLookup(tenant().store);
  const n = Math.min(Math.max(1, Math.round(days) || 30), 365);
  const today = new Date();
  const since = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (n - 1)).getTime();
  const prevSince = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (2 * n - 1)).getTime();
  const rows = await tenant().store.history.runsSince(prevSince);

  const unpriced = new Set<string>();
  const empty = (): UsageTotals & { _reviews: Set<string> } => ({ tokens: 0, cost_usd: 0, runs: 0, reviews: 0, _reviews: new Set() });
  const add = (acc: ReturnType<typeof empty>, r: (typeof rows)[number], cost: number) => {
    acc.tokens += r.input + r.output;
    acc.cost_usd += cost;
    acc.runs += r.runs;
    acc._reviews.add(r.review_id);
  };
  const done = ({ _reviews, ...t }: ReturnType<typeof empty>): UsageTotals => ({ ...t, reviews: _reviews.size, cost_usd: Math.round(t.cost_usd * 10_000) / 10_000 });

  const daily = new Map<string, ReturnType<typeof empty> & { by_connector: Record<string, { tokens: number; cost_usd: number }> }>();
  for (let i = 0; i < n; i++) daily.set(dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (n - 1) + i).getTime()), { ...empty(), by_connector: {} });
  const totals = empty();
  const previous = empty();
  const models = new Map<string, ReturnType<typeof empty>>();
  const agents = new Map<string, ReturnType<typeof empty>>();
  const repos = new Map<string, ReturnType<typeof empty>>();
  const connectors = new Set<string>();
  const group = (m: Map<string, ReturnType<typeof empty>>, k: string) => m.get(k) ?? m.set(k, empty()).get(k)!;

  for (const r of rows) {
    const p = r.model && r.cost_usd === null ? priceOf(r.model) : null;
    if (r.model && r.cost_usd === null && !p) unpriced.add(r.model);
    const cost = r.cost_usd ?? (p ? costOf(r, p) : 0);
    if (r.at < since) {
      add(previous, r, cost);
      continue;
    }
    add(totals, r, cost);
    const day = daily.get(dayKey(r.at));
    if (day) {
      add(day, r, cost);
      const conn = r.model ? r.model.split("/")[0]! : "unknown";
      connectors.add(conn);
      const c = (day.by_connector[conn] ??= { tokens: 0, cost_usd: 0 });
      c.tokens += r.input + r.output;
      c.cost_usd += cost;
    }
    if (r.model) add(group(models, r.model), r, cost);
    add(group(agents, r.agent), r, cost);
    if (r.repo) add(group(repos, r.repo), r, cost);
  }
  for (const d of daily.values()) for (const c of Object.values(d.by_connector)) c.cost_usd = Math.round(c.cost_usd * 10_000) / 10_000;
  const byCost = <T extends UsageTotals>(a: T, b: T) => b.cost_usd - a.cost_usd || b.tokens - a.tokens;
  return {
    days: n,
    since: new Date(since).toISOString(),
    daily: [...daily].map(([date, d]) => ({ date, ...done(d), by_connector: d.by_connector })),
    totals: done(totals),
    previous: done(previous),
    by_model: [...models].map(([model, m]) => ({ model, priced: !unpriced.has(model), ...done(m) })).sort(byCost),
    by_agent: [...agents].map(([agent, m]) => ({ agent, ...done(m) })).sort(byCost),
    by_repo: [...repos].map(([repo, m]) => ({ repo, ...done(m) })).sort(byCost),
    connectors: [...connectors].sort(),
    unpriced: [...unpriced].sort(),
  };
}

// ---- alerts: input checks

const SEVERITIES = ["info", "warning", "critical"];

function channelInput(b: AlertChannelWrite, type: ChannelType, current?: Record<string, unknown>) {
  const name = typeof b.name === "string" ? b.name.trim() : undefined;
  if (name !== undefined && (!name || name.length > 80)) throw new HttpError(400, "name must be 1 to 80 characters");
  if (b.config !== undefined && (typeof b.config !== "object" || b.config === null || Array.isArray(b.config))) throw new HttpError(400, "config must be an object");
  const config: Record<string, unknown> = { ...(b.config ?? {}) };
  if (type === "email") {
    delete config.smtp; // the sender comes from Integrations → Email
    const list = (v: unknown) => (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,\s]+/) : []).map((x) => String(x).trim()).filter(Boolean);
    if (config.to !== undefined) config.to = list(config.to);
    if (config.cc !== undefined) config.cc = list(config.cc);
  }
  return { name, config };
}

/** Checks the merged config (secrets kept from `stored` when absent from the write). */
function checkChannel(type: ChannelType, merged: Record<string, unknown>) {
  const probe = type === "email" ? { ...merged, smtp: { host: "smtp.example.com", from: "corev <alerts@example.com>" } } : merged;
  const errs = validateChannel(type, probe);
  if (errs.length) throw new HttpError(400, errs.join("; "));
}

function subscriptionInput(b: AlertSubscriptionWrite) {
  const out: { channel_id?: string; events?: string[]; filters?: { repos?: string[]; min_severity?: "info" | "warning" | "critical" }; enabled?: boolean } = {};
  if (b.channel_id !== undefined) out.channel_id = str(b.channel_id);
  if (b.events !== undefined) {
    if (!Array.isArray(b.events)) throw new HttpError(400, "events must be a list");
    out.events = [...new Set(b.events.map((e) => str(e).trim()).filter(Boolean))];
  }
  if (b.filters !== undefined) {
    const f = b.filters ?? {};
    out.filters = {};
    if (Array.isArray(f.repos) && f.repos.length) out.filters.repos = f.repos.map((r) => str(r).trim()).filter(Boolean);
    if (f.min_severity !== undefined && f.min_severity !== null) {
      if (!SEVERITIES.includes(f.min_severity)) throw new HttpError(400, "filters.min_severity must be info, warning or critical");
      out.filters.min_severity = f.min_severity;
    }
  }
  if (b.enabled !== undefined) out.enabled = b.enabled === true;
  return out;
}

async function sendTest(channelId: string) {
  const { bus, store } = alerts();
  const ch = await withSmtp(await store.channel(channelId));
  if (!ch) throw new HttpError(404, `no alert channel "${channelId}"`);
  if (ch.type === "email" && !(ch.config as { smtp: { host: string } }).smtp.host) throw new HttpError(409, "set up email in Integrations → Email first");
  const deliveryId = newId("tst");
  try {
    const r = await bus.test(ch, deliveryId);
    const out = { ok: true, status: r.status, response: r.response ?? (r.status ? `HTTP ${r.status}` : "accepted") };
    await logTest(channelId, out, deliveryId);
    return out;
  } catch (e) {
    const out = { ok: false, error: (e as Error).message };
    await logTest(channelId, out, deliveryId);
    return out;
  }
}

export const governance: ApiArea = {
  routes(app, call) {
    // Not under /policy/: server.ts's /policy/:layer would take these.
    app.get("/api/w/:ws/policies/registry", async (c) => c.json(await call(c, "governance.registry")));
    app.get("/api/w/:ws/policies/scopes", async (c) => c.json(await call(c, "governance.scopes")));
    app.get("/api/w/:ws/usage/history", async (c) => c.json(await call(c, "governance.usage.history", { days: c.req.query("days") })));
    app.get("/api/w/:ws/guardrails/events", async (c) => c.json(await call(c, "governance.guardrails.events", { limit: c.req.query("limit") })));
    app.post("/api/w/:ws/guardrails/try", async (c) => c.json(await call(c, "governance.guardrails.try", await body(c))));

    app.get("/api/w/:ws/alerts/catalog", async (c) => c.json(await call(c, "governance.alerts.catalog")));
    app.get("/api/w/:ws/alerts/channels", async (c) => c.json(await call(c, "governance.alerts.channels", { origin: origin(c) })));
    app.post("/api/w/:ws/alerts/channels", async (c) => c.json(await call(c, "governance.alerts.channel.create", { channel: await body(c), origin: origin(c) }), 201));
    app.put("/api/w/:ws/alerts/channels/:id", async (c) => c.json(await call(c, "governance.alerts.channel.update", { id: c.req.param("id"), channel: await body(c) })));
    app.delete("/api/w/:ws/alerts/channels/:id", async (c) => c.json(await call(c, "governance.alerts.channel.delete", { id: c.req.param("id") })));
    app.post("/api/w/:ws/alerts/channels/:id/test", async (c) => c.json(await call(c, "governance.alerts.channel.test", { id: c.req.param("id"), origin: origin(c) }, 90_000)));
    app.get("/api/w/:ws/alerts/subscriptions", async (c) => c.json(await call(c, "governance.alerts.subscriptions")));
    app.post("/api/w/:ws/alerts/subscriptions", async (c) => c.json(await call(c, "governance.alerts.subscription.create", { subscription: await body(c) }), 201));
    app.put("/api/w/:ws/alerts/subscriptions/:id", async (c) => c.json(await call(c, "governance.alerts.subscription.update", { id: c.req.param("id"), subscription: await body(c) })));
    app.delete("/api/w/:ws/alerts/subscriptions/:id", async (c) => c.json(await call(c, "governance.alerts.subscription.delete", { id: c.req.param("id") })));
    app.get("/api/w/:ws/alerts/log", async (c) =>
      c.json(await call(c, "governance.alerts.log", { channel: c.req.query("channel"), status: c.req.query("status"), event: c.req.query("event"), before: c.req.query("before"), limit: c.req.query("limit") })),
    );
    app.get("/api/w/:ws/alerts/deliveries/:delivery", async (c) => c.json(await call(c, "governance.alerts.delivery", { delivery: c.req.param("delivery") })));
    app.post("/api/w/:ws/alerts/log/:delivery/retry", async (c) => c.json(await call(c, "governance.alerts.retry", { delivery: c.req.param("delivery") }, 90_000)));
  },

  handlers: () => {
    // The worker installs its handlers once, after its tenant is set: start alerts then.
    wireAlerts();
    return {
    "governance.registry": (): PolicyRegistry => ({
      groups: (Object.keys(GROUP_LABELS) as SettingGroup[]).map((id) => ({ id, label: GROUP_LABELS[id] })),
      settings: Object.values(SETTINGS),
    }),

    "governance.scopes": async (): Promise<PolicyScopes> => {
      const t = tenant();
      const seen = await t.store.history.repos();
      const instance = (await policyLayers()).find((l) => l.name === "instance")?.entries ?? {};
      return { with_entries: await t.store.policyScopes("repo"), seen, instance };
    },

    "governance.usage.history": (p) => usageHistory(Number(p.days) || 30),

    "governance.guardrails.events": async (p) => {
      const { db, t } = tenant().store.orm;
      const a = t.audit;
      const rows = await db
        .select({ id: a.id, at: a.at, action: a.action, target: a.target, detail: a.detail })
        .from(a)
        .where(like(a.action, "guardrail.%"))
        .orderBy(desc(a.id))
        .limit(Math.min(Math.max(1, Number(p.limit) || 20), 200));
      return rows.map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null }));
    },

    "governance.guardrails.try": (p) => {
      const pattern = str(p.pattern);
      const sample = str(p.sample).slice(0, 20_000);
      if (!pattern) throw new HttpError(400, "pattern is required");
      try {
        new RegExp(pattern);
      } catch (e) {
        throw new HttpError(400, `not a valid regular expression: ${(e as Error).message}`);
      }
      const r = redactText(sample, { secrets: false, emails: false, custom: [pattern] });
      return { hits: r.hits.length, lines: new Set(r.hits.map((h) => h.line)).size, text: r.text };
    },

    "governance.alerts.catalog": (): AlertCatalog => ({
      groups: Object.entries(GROUPS).map(([id, label]) => ({ id, label })),
      events: Object.entries(EVENTS).map(([type, e]) => ({ type, ...e, raised: RAISED.has(type) })),
      channel_types: CHANNEL_TYPES.map((type) => ({ type, label: DRIVERS[type].label, secret_fields: secretKeys(type) })),
    }),

    "governance.alerts.channels": async (p) => {
      await rememberOrigin(p.origin);
      return await alerts().store.channels();
    },

    "governance.alerts.channel.create": async (p) => {
      await rememberOrigin(p.origin);
      const b = (p.channel ?? {}) as AlertChannelWrite;
      if (!isChannelType(b.type)) throw new HttpError(400, `type must be one of ${CHANNEL_TYPES.join(", ")}`);
      const { name, config } = channelInput(b, b.type);
      checkChannel(b.type, config);
      const item = await alerts().store.saveChannel({ type: b.type, name: name || DRIVERS[b.type].label, enabled: b.enabled !== false, config });
      await tenant().store.audit({ actor: "user", action: "alerts.channel.create", target: item.id, detail: { type: item.type, name: item.name } });
      return item;
    },

    "governance.alerts.channel.update": async (p) => {
      const { store } = alerts();
      const id = str(p.id);
      const cur = await store.channel(id);
      if (!cur) throw new HttpError(404, `no alert channel "${id}"`);
      const b = (p.channel ?? {}) as AlertChannelWrite;
      if (b.type !== undefined && b.type !== cur.type) throw new HttpError(400, "a channel's type can't change; add a new channel");
      const { name, config } = channelInput(b, cur.type);
      const sent = b.config ? config : {};
      // Plain fields merge into the stored ones; secret fields absent from the write keep
      // their stored value; null clears either.
      const merged: Record<string, unknown> = { ...(cur.config as unknown as Record<string, unknown>), ...sent };
      for (const [k, v] of Object.entries(merged)) if (v === null) delete merged[k];
      delete merged.smtp;
      checkChannel(cur.type, merged);
      const secret = new Set(secretKeys(cur.type));
      const plain = Object.fromEntries(Object.entries(merged).filter(([k]) => !secret.has(k)));
      const secrets = Object.fromEntries(Object.entries(sent).filter(([k]) => secret.has(k)));
      const item = await store.saveChannel({ id, type: cur.type, name: name ?? cur.name ?? cur.type, enabled: b.enabled ?? cur.enabled !== false, config: { ...plain, ...secrets } });
      await tenant().store.audit({ actor: "user", action: "alerts.channel.update", target: id, detail: { fields: Object.keys(b.config ?? {}), enabled: item.enabled } });
      return item;
    },

    "governance.alerts.channel.delete": async (p) => {
      const id = str(p.id);
      if (!await alerts().store.deleteChannel(id)) throw new HttpError(404, `no alert channel "${id}"`);
      await tenant().store.audit({ actor: "user", action: "alerts.channel.delete", target: id });
      return { ok: true };
    },

    "governance.alerts.channel.test": async (p) => {
      await rememberOrigin(p.origin);
      return sendTest(str(p.id));
    },

    "governance.alerts.subscriptions": async () => await alerts().store.subscriptions(),

    "governance.alerts.subscription.create": async (p) => {
      const s = subscriptionInput((p.subscription ?? {}) as AlertSubscriptionWrite);
      const full = { id: "new", channel_id: s.channel_id ?? "", events: s.events ?? [], filters: s.filters ?? {}, scope: { tenant: tenant().id } };
      const errs = validateSubscription(full);
      if (errs.length) throw new HttpError(400, errs.join("; "));
      const item = await alerts().store.saveSubscription({ channel_id: full.channel_id, events: full.events, filters: full.filters, enabled: s.enabled !== false });
      await tenant().store.audit({ actor: "user", action: "alerts.subscription.create", target: item.id, detail: { channel: item.channel_id, events: item.events } });
      return item;
    },

    "governance.alerts.subscription.update": async (p) => {
      const { store } = alerts();
      const cur = await store.subscription(str(p.id));
      const s = subscriptionInput((p.subscription ?? {}) as AlertSubscriptionWrite);
      const next = { ...cur, ...s, scope: { tenant: tenant().id } };
      const errs = validateSubscription(next);
      if (errs.length) throw new HttpError(400, errs.join("; "));
      // Personal workspaces have no locks, but keep the check where Enterprise will need it.
      checkEdit({ ...cur, scope: { tenant: tenant().id } }, { tenant: tenant().id }, next);
      const item = await store.saveSubscription({ id: cur.id, channel_id: next.channel_id, events: next.events, filters: next.filters, enabled: next.enabled });
      await tenant().store.audit({ actor: "user", action: "alerts.subscription.update", target: item.id, detail: { events: item.events, enabled: item.enabled } });
      return item;
    },

    "governance.alerts.subscription.delete": async (p) => {
      const id = str(p.id);
      if (!await alerts().store.deleteSubscription(id)) throw new HttpError(404, `no alert subscription "${id}"`);
      await tenant().store.audit({ actor: "user", action: "alerts.subscription.delete", target: id });
      return { ok: true };
    },

    "governance.alerts.log": async (p) => {
      const status = str(p.status);
      return await alerts().store.listLog({
        ...(p.channel ? { channel_id: str(p.channel) } : {}),
        ...(status === "sent" || status === "failed" || status === "retrying" ? { status } : {}),
        ...(p.event && isEventType(p.event) ? { event_type: str(p.event) } : p.event === "test" ? { event_type: "test" } : {}),
        ...(p.before ? { before: str(p.before) } : {}),
        limit: Number(p.limit) || 100,
      });
    },

    // One delivery: the message as rendered for its channel, and every attempt. Rendered
    // messages hold no secrets: webhook signatures and channel URLs are added at send time.
    "governance.alerts.delivery": async (p) => {
      const { store } = alerts();
      const id = str(p.delivery);
      const job = await store.getJob(id);
      const attempts = await store.listLog({ delivery_id: id, limit: 50 });
      if (!job && !attempts.length) throw new HttpError(404, `no delivery "${id}"`);
      const rendered = job ? (job.channel_type === "email" ? { ...(job.rendered as { subject: string; text: string }), html: undefined } : job.rendered) : null;
      return {
        id,
        job: job ? { event_type: job.event_type, severity: job.severity, channel_id: job.channel_id, channel_type: job.channel_type, status: job.status, attempts: job.attempts, next_at: job.status === "pending" ? job.next_at : null, last_error: job.last_error, created_at: job.created_at, rendered } : null,
        attempts,
      };
    },

    "governance.alerts.retry": async (p) => {
      const { bus, store } = alerts();
      const job = await store.requeue(str(p.delivery));
      const r = await bus.queue.attempt(job);
      if (!r) throw new HttpError(409, "this delivery is being sent right now");
      return r;
    },
    };
  },
};
