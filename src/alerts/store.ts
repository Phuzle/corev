// Alerts on tenant.db: channels (secret fields sealed in the tenant's vault),
// subscriptions, delivery jobs and the delivery log. Drizzle, on SQLite or Postgres.

import { and, asc, count, desc, eq, inArray, lt, lte, ne, type SQL } from "drizzle-orm";
import { HttpError } from "../exec";
import type { Orm, OrmDb, TenantTables } from "../store/orm";
import type { AlertDelivery, AlertChannelItem, AlertSeverity, AlertSubscriptionItem } from "../shared/governance";
import type { AlertStore, DeliveryJob, DeliveryRecord, LogQuery } from "./deliver";
import { newId } from "./events";
import type { Subscription } from "./subscriptions";
import { type Channel, type ChannelType, SECRET_FIELDS } from "./types";

export const ALERTS_MIGRATION = `
  CREATE TABLE alert_channels (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('email','webhook','slack','teams','discord','googlechat','mattermost')),
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    config TEXT NOT NULL,
    scope_team TEXT, scope_member TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE alert_subscriptions (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES alert_channels(id) ON DELETE CASCADE,
    events TEXT NOT NULL,
    filters TEXT NOT NULL DEFAULT '{}',
    enabled INTEGER NOT NULL DEFAULT 1,
    locked INTEGER NOT NULL DEFAULT 0,
    scope_team TEXT, scope_member TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX alert_subscriptions_channel ON alert_subscriptions(channel_id);
  CREATE TABLE alert_deliveries (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL, event_type TEXT NOT NULL, severity TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    channel_type TEXT NOT NULL,
    rendered TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending','sent','failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL, last_error TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX alert_deliveries_due ON alert_deliveries(status, next_at);
  CREATE INDEX alert_deliveries_event ON alert_deliveries(event_id);
  CREATE TABLE alert_delivery_log (
    id TEXT PRIMARY KEY,
    delivery_id TEXT NOT NULL, event_type TEXT NOT NULL, channel_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('sent','failed','retrying')),
    attempts INTEGER NOT NULL, last_error TEXT, response TEXT,
    at TEXT NOT NULL
  );
  CREATE INDEX alert_delivery_log_at ON alert_delivery_log(at);
  CREATE INDEX alert_delivery_log_channel ON alert_delivery_log(channel_id, at);
  CREATE INDEX alert_delivery_log_delivery ON alert_delivery_log(delivery_id);`;

/** The tenant store's secret API (TenantStore implements it). */
export interface SecretBox {
  secret(name: string): Awaitable<string | undefined>;
  hasSecret(name: string): Awaitable<boolean>;
  setSecret(name: string, value: string | null | undefined): Awaitable<void>;
}

type Awaitable<T> = T | Promise<T>;

const secretName = (channel: string, field: string) => `alert_channel:${channel}:${field}`;

/** Splits a config into what's stored as JSON and the secret fields (top-level names, e.g. "url", "headers", "smtp"). */
export function secretKeys(type: ChannelType): string[] {
  // Email's only secret is smtp.pass, and email channels don't hold SMTP settings
  // (they come from the workspace's email setup), so nothing of theirs is sealed.
  // Every HTTP channel's URL is sealed too: webhook receivers often carry a token in it, like chat webhooks do.
  return type === "email" ? [] : [...new Set(["url", ...SECRET_FIELDS[type].map((f) => f.split(".")[0]!)])];
}

type ChannelRow = { id: string; type: string; name: string; enabled: number; config: string; created_at: number; updated_at: number };
type SubRow = { id: string; channel_id: string; events: string; filters: string; enabled: number; locked: number; created_at: number; updated_at: number };

/** What a row shows of an otherwise secret URL: its host, never the path or query (they carry the token). */
export function targetOf(type: ChannelType, config: Record<string, unknown>, url?: string): string {
  if (type === "email") return Array.isArray(config.to) ? (config.to as string[]).join(", ") : "";
  if (!url) return "";
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

export class SqlAlertStore implements AlertStore {
  constructor(
    private orm: Orm<TenantTables>,
    private tenant: string,
    private box: SecretBox,
  ) {}

  // ---- channels

  private async channelRow(id: string, db: OrmDb = this.orm.db): Promise<ChannelRow | null> {
    const c = this.orm.t.alert_channels;
    const [r] = await db.select().from(c).where(eq(c.id, id));
    return r ?? null;
  }

  /** A channel with its secret fields opened, for sending. Null if it doesn't exist. */
  async channel(id: string): Promise<Channel | null> {
    const r = await this.channelRow(id);
    if (!r) return null;
    const type = r.type as ChannelType;
    const config = JSON.parse(r.config) as Record<string, unknown>;
    for (const f of secretKeys(type)) {
      const v = await this.box.secret(secretName(r.id, f));
      if (v !== undefined) config[f] = f === "headers" ? JSON.parse(v) : v;
    }
    return { id: r.id, type, name: r.name, enabled: !!r.enabled, config } as unknown as Channel;
  }

  private async item(r: ChannelRow): Promise<AlertChannelItem> {
    const { db, t } = this.orm;
    const type = r.type as ChannelType;
    const config = JSON.parse(r.config) as Record<string, unknown>;
    const secrets: Record<string, boolean> = {};
    for (const f of secretKeys(type)) secrets[f] = await this.box.hasSecret(secretName(r.id, f));
    const url = type === "email" ? undefined : await this.box.secret(secretName(r.id, "url"));
    const [subs] = await db.select({ n: count() }).from(t.alert_subscriptions).where(eq(t.alert_subscriptions.channel_id, r.id));
    const lg = t.alert_delivery_log;
    const [last] = await db.select({ status: lg.status, at: lg.at, last_error: lg.last_error }).from(lg).where(eq(lg.channel_id, r.id)).orderBy(desc(lg.at), desc(lg.attempts), desc(lg.id)).limit(1);
    return {
      id: r.id,
      type,
      name: r.name,
      enabled: !!r.enabled,
      config,
      secrets,
      target: targetOf(type, config, url),
      subscriptions: subs?.n ?? 0,
      ...(last ? { last: { status: last.status as "sent" | "failed" | "retrying", at: last.at, error: last.last_error } } : {}),
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  }

  async channels(): Promise<AlertChannelItem[]> {
    const c = this.orm.t.alert_channels;
    const out: AlertChannelItem[] = [];
    for (const r of await this.orm.db.select().from(c).orderBy(asc(c.created_at), asc(c.id))) out.push(await this.item(r));
    return out;
  }

  async channelItem(id: string): Promise<AlertChannelItem> {
    const r = await this.channelRow(id);
    if (!r) throw new HttpError(404, `no alert channel "${id}"`);
    return this.item(r);
  }

  /**
   * Saves a channel. `config` is the full config the caller validated, with secret
   * fields set to a string (replace), null (clear) or undefined (keep).
   */
  async saveChannel(c: { id?: string; type: ChannelType; name: string; enabled: boolean; config: Record<string, unknown> }): Promise<AlertChannelItem> {
    const now = Date.now();
    const id = c.id ?? newId("ch");
    const plain = { ...c.config };
    const secrets: Record<string, unknown> = {};
    for (const f of secretKeys(c.type)) {
      secrets[f] = plain[f];
      delete plain[f];
    }
    const ch = this.orm.t.alert_channels;
    const row = { id, type: c.type, name: c.name, enabled: c.enabled ? 1 : 0, config: JSON.stringify(plain), created_at: now, updated_at: now };
    await this.orm.db.insert(ch).values(row).onConflictDoUpdate({ target: ch.id, set: { name: row.name, enabled: row.enabled, config: row.config, updated_at: row.updated_at } });
    for (const [f, v] of Object.entries(secrets)) {
      if (v === undefined) continue;
      await this.box.setSecret(secretName(id, f), v === null ? null : f === "headers" ? JSON.stringify(v) : String(v));
    }
    return this.channelItem(id);
  }

  async deleteChannel(id: string): Promise<boolean> {
    const r = await this.channelRow(id);
    if (!r) return false;
    const { t } = this.orm;
    await this.orm.tx(async (db) => {
      await db.delete(t.alert_channels).where(eq(t.alert_channels.id, id));
      // Pending retries would only fail with "the channel was deleted".
      const d = t.alert_deliveries;
      await db.update(d).set({ status: "failed", last_error: "the channel was deleted", updated_at: Date.now() }).where(and(eq(d.channel_id, id), eq(d.status, "pending")));
    });
    for (const f of secretKeys(r.type as ChannelType)) await this.box.setSecret(secretName(id, f), null);
    return true;
  }

  // ---- subscriptions

  private sub(r: SubRow): AlertSubscriptionItem {
    return { id: r.id, channel_id: r.channel_id, events: JSON.parse(r.events), filters: JSON.parse(r.filters), enabled: !!r.enabled, created_at: r.created_at, updated_at: r.updated_at };
  }

  async subscriptions(): Promise<AlertSubscriptionItem[]> {
    const s = this.orm.t.alert_subscriptions;
    return (await this.orm.db.select().from(s).orderBy(asc(s.created_at), asc(s.id))).map((r) => this.sub(r));
  }

  async subscription(id: string): Promise<AlertSubscriptionItem> {
    const s = this.orm.t.alert_subscriptions;
    const [r] = await this.orm.db.select().from(s).where(eq(s.id, id));
    if (!r) throw new HttpError(404, `no alert subscription "${id}"`);
    return this.sub(r);
  }

  /** Enabled subscriptions as the bus matches them. */
  async active(): Promise<Subscription[]> {
    const s = this.orm.t.alert_subscriptions;
    return (await this.orm.db.select().from(s).where(eq(s.enabled, 1)).orderBy(asc(s.created_at), asc(s.id))).map((r) => ({
      id: r.id,
      channel_id: r.channel_id,
      events: JSON.parse(r.events),
      filters: JSON.parse(r.filters),
      locked: !!r.locked,
      scope: { tenant: this.tenant },
    }));
  }

  async saveSubscription(s: { id?: string; channel_id: string; events: string[]; filters: { repos?: string[]; min_severity?: AlertSeverity }; enabled: boolean }): Promise<AlertSubscriptionItem> {
    if (!(await this.channelRow(s.channel_id))) throw new HttpError(400, `no alert channel "${s.channel_id}"`);
    const now = Date.now();
    const id = s.id ?? newId("sub");
    const t = this.orm.t.alert_subscriptions;
    const row = { id, channel_id: s.channel_id, events: JSON.stringify(s.events), filters: JSON.stringify(s.filters), enabled: s.enabled ? 1 : 0, created_at: now, updated_at: now };
    await this.orm.db
      .insert(t)
      .values(row)
      .onConflictDoUpdate({ target: t.id, set: { channel_id: row.channel_id, events: row.events, filters: row.filters, enabled: row.enabled, updated_at: row.updated_at } });
    return this.subscription(id);
  }

  async deleteSubscription(id: string): Promise<boolean> {
    const s = this.orm.t.alert_subscriptions;
    return (await this.orm.db.delete(s).where(eq(s.id, id)).returning({ id: s.id })).length > 0;
  }

  // ---- AlertStore: jobs

  async insertJob(j: DeliveryJob) {
    await this.orm.db.insert(this.orm.t.alert_deliveries).values({
      id: j.id, event_id: j.event_id, event_type: j.event_type, severity: j.severity, channel_id: j.channel_id, channel_type: j.channel_type,
      rendered: JSON.stringify(j.rendered), status: j.status, attempts: j.attempts, next_at: j.next_at, last_error: j.last_error, created_at: j.created_at, updated_at: j.updated_at,
    });
  }

  async updateJob(j: DeliveryJob) {
    const d = this.orm.t.alert_deliveries;
    const r = await this.orm.db.update(d).set({ status: j.status, attempts: j.attempts, next_at: j.next_at, last_error: j.last_error, updated_at: j.updated_at }).where(eq(d.id, j.id)).returning({ id: d.id });
    if (!r.length) throw new Error(`delivery ${j.id} not found`);
  }

  private job(r: typeof this.orm.t.alert_deliveries.$inferSelect): DeliveryJob {
    return { ...r, tenant: this.tenant, rendered: JSON.parse(r.rendered) } as DeliveryJob;
  }

  async getJob(id: string): Promise<DeliveryJob | null> {
    const d = this.orm.t.alert_deliveries;
    const [r] = await this.orm.db.select().from(d).where(eq(d.id, id));
    return r ? this.job(r) : null;
  }

  async dueJobs(now: number, limit: number): Promise<DeliveryJob[]> {
    const d = this.orm.t.alert_deliveries;
    const rows = await this.orm.db.select().from(d).where(and(eq(d.status, "pending"), lte(d.next_at, now))).orderBy(asc(d.next_at), asc(d.id)).limit(limit);
    return rows.map((r) => this.job(r));
  }

  /** Puts a finished job back in the queue, due now (the log's "Retry"). */
  async requeue(id: string): Promise<DeliveryJob> {
    const j = await this.getJob(id);
    if (!j) throw new HttpError(404, `no delivery "${id}"`);
    if (j.status === "sent") throw new HttpError(409, "this delivery was already sent");
    if (j.status === "pending") return j;
    const now = Date.now();
    const d = this.orm.t.alert_deliveries;
    // One more try: the queue fails it again at once if that try fails too.
    await this.orm.db.update(d).set({ status: "pending", next_at: now, updated_at: now }).where(and(eq(d.id, id), eq(d.status, "failed")));
    return (await this.getJob(id))!;
  }

  // ---- AlertStore: log

  async appendLog(r: DeliveryRecord & { response?: string | null }) {
    await this.orm.db.insert(this.orm.t.alert_delivery_log).values({
      id: r.id, delivery_id: r.delivery_id, event_type: r.event_type, channel_id: r.channel_id, status: r.status, attempts: r.attempts, last_error: r.last_error, response: r.response ?? null, at: r.at,
    });
  }

  /** Newest first; records of the same millisecond by attempt, latest first. */
  async listLog(q: LogQuery & { channel_ids?: string[] } = {}): Promise<AlertDelivery[]> {
    const lg = this.orm.t.alert_delivery_log;
    if (q.channel_ids && !q.channel_ids.length) return [];
    const where: SQL[] = [];
    if (q.channel_id) where.push(eq(lg.channel_id, q.channel_id));
    if (q.channel_ids) where.push(inArray(lg.channel_id, q.channel_ids));
    if (q.event_type) where.push(eq(lg.event_type, q.event_type));
    if (q.delivery_id) where.push(eq(lg.delivery_id, q.delivery_id));
    if (q.status) where.push(eq(lg.status, q.status));
    if (q.before) where.push(lt(lg.at, q.before));
    const rows = await this.orm.db
      .select()
      .from(lg)
      .where(where.length ? and(...where) : undefined)
      .orderBy(desc(lg.at), desc(lg.attempts), desc(lg.id))
      .limit(Math.min(Math.max(1, q.limit ?? 100), 1000));
    return rows as AlertDelivery[];
  }

  async prune(before: number) {
    const { t } = this.orm;
    const d = t.alert_deliveries;
    const lg = t.alert_delivery_log;
    const jobs = (await this.orm.db.delete(d).where(and(ne(d.status, "pending"), lt(d.updated_at, before))).returning({ id: d.id })).length;
    const log = (await this.orm.db.delete(lg).where(lt(lg.at, new Date(before).toISOString())).returning({ id: lg.id })).length;
    return { jobs, log };
  }
}
