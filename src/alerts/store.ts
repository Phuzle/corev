// Alerts on tenant.db: channels (secret fields sealed in the tenant's vault),
// subscriptions, delivery jobs and the delivery log. The SQL is plain so it can
// move to Postgres with the rest of the tenant store.

import type { Database } from "bun:sqlite";
import { HttpError } from "../exec";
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
  secret(name: string): string | undefined;
  hasSecret(name: string): boolean;
  setSecret(name: string, value: string | null | undefined): void;
}

const secretName = (channel: string, field: string) => `alert_channel:${channel}:${field}`;

/** Splits a config into what's stored as JSON and the secret fields (top-level names, e.g. "url", "headers", "smtp"). */
export function secretKeys(type: ChannelType): string[] {
  // Email's only secret is smtp.pass, and email channels don't hold SMTP settings
  // (they come from the workspace's email setup), so nothing of theirs is sealed.
  // Every HTTP channel's URL is sealed too: webhook receivers often carry a token in it, like chat webhooks do.
  return type === "email" ? [] : [...new Set(["url", ...SECRET_FIELDS[type].map((f) => f.split(".")[0]!)])];
}

interface ChannelRow {
  id: string;
  type: ChannelType;
  name: string;
  enabled: number;
  config: string;
  created_at: number;
  updated_at: number;
}

interface SubRow {
  id: string;
  channel_id: string;
  events: string;
  filters: string;
  enabled: number;
  locked: number;
  created_at: number;
  updated_at: number;
}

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
    private db: Database,
    private tenant: string,
    private box: SecretBox,
  ) {}

  // ---- channels

  private channelRow(id: string): ChannelRow | null {
    return this.db.query("SELECT * FROM alert_channels WHERE id = ?").get(id) as ChannelRow | null;
  }

  /** A channel with its secret fields opened, for sending. Null if it doesn't exist. */
  channel(id: string): Channel | null {
    const r = this.channelRow(id);
    if (!r) return null;
    const config = JSON.parse(r.config) as Record<string, unknown>;
    for (const f of secretKeys(r.type)) {
      const v = this.box.secret(secretName(r.id, f));
      if (v !== undefined) config[f] = f === "headers" ? JSON.parse(v) : v;
    }
    return { id: r.id, type: r.type, name: r.name, enabled: !!r.enabled, config } as unknown as Channel;
  }

  private item(r: ChannelRow): AlertChannelItem {
    const config = JSON.parse(r.config) as Record<string, unknown>;
    const secrets = Object.fromEntries(secretKeys(r.type).map((f) => [f, this.box.hasSecret(secretName(r.id, f))]));
    const url = r.type === "email" ? undefined : this.box.secret(secretName(r.id, "url"));
    const subs = (this.db.query("SELECT COUNT(*) AS n FROM alert_subscriptions WHERE channel_id = ?").get(r.id) as { n: number }).n;
    const last = this.db.query("SELECT status, at, last_error FROM alert_delivery_log WHERE channel_id = ? ORDER BY at DESC LIMIT 1").get(r.id) as { status: "sent" | "failed" | "retrying"; at: string; last_error: string | null } | null;
    return {
      id: r.id,
      type: r.type,
      name: r.name,
      enabled: !!r.enabled,
      config,
      secrets,
      target: targetOf(r.type, config, url),
      subscriptions: subs,
      ...(last ? { last: { status: last.status, at: last.at, error: last.last_error } } : {}),
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  }

  channels(): AlertChannelItem[] {
    return (this.db.query("SELECT * FROM alert_channels ORDER BY created_at").all() as ChannelRow[]).map((r) => this.item(r));
  }

  channelItem(id: string): AlertChannelItem {
    const r = this.channelRow(id);
    if (!r) throw new HttpError(404, `no alert channel "${id}"`);
    return this.item(r);
  }

  /**
   * Saves a channel. `config` is the full config the caller validated, with secret
   * fields set to a string (replace), null (clear) or undefined (keep).
   */
  saveChannel(c: { id?: string; type: ChannelType; name: string; enabled: boolean; config: Record<string, unknown> }): AlertChannelItem {
    const now = Date.now();
    const id = c.id ?? newId("ch");
    const plain = { ...c.config };
    const secrets: Record<string, unknown> = {};
    for (const f of secretKeys(c.type)) {
      secrets[f] = plain[f];
      delete plain[f];
    }
    this.db.transaction(() => {
      this.db
        .query(
          `INSERT INTO alert_channels (id, type, name, enabled, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, enabled = excluded.enabled, config = excluded.config, updated_at = excluded.updated_at`,
        )
        .run(id, c.type, c.name, c.enabled ? 1 : 0, JSON.stringify(plain), now, now);
      for (const [f, v] of Object.entries(secrets)) {
        if (v === undefined) continue;
        this.box.setSecret(secretName(id, f), v === null ? null : f === "headers" ? JSON.stringify(v) : String(v));
      }
    })();
    return this.channelItem(id);
  }

  deleteChannel(id: string): boolean {
    const r = this.channelRow(id);
    if (!r) return false;
    this.db.transaction(() => {
      this.db.query("DELETE FROM alert_channels WHERE id = ?").run(id);
      for (const f of secretKeys(r.type)) this.box.setSecret(secretName(id, f), null);
      // Pending retries would only fail with "the channel was deleted".
      this.db.query("UPDATE alert_deliveries SET status = 'failed', last_error = 'the channel was deleted', updated_at = ? WHERE channel_id = ? AND status = 'pending'").run(Date.now(), id);
    })();
    return true;
  }

  // ---- subscriptions

  private sub(r: SubRow): AlertSubscriptionItem {
    return { id: r.id, channel_id: r.channel_id, events: JSON.parse(r.events), filters: JSON.parse(r.filters), enabled: !!r.enabled, created_at: r.created_at, updated_at: r.updated_at };
  }

  subscriptions(): AlertSubscriptionItem[] {
    return (this.db.query("SELECT * FROM alert_subscriptions ORDER BY created_at").all() as SubRow[]).map((r) => this.sub(r));
  }

  subscription(id: string): AlertSubscriptionItem {
    const r = this.db.query("SELECT * FROM alert_subscriptions WHERE id = ?").get(id) as SubRow | null;
    if (!r) throw new HttpError(404, `no alert subscription "${id}"`);
    return this.sub(r);
  }

  /** Enabled subscriptions as the bus matches them. */
  active(): Subscription[] {
    return (this.db.query("SELECT * FROM alert_subscriptions WHERE enabled = 1").all() as SubRow[]).map((r) => ({
      id: r.id,
      channel_id: r.channel_id,
      events: JSON.parse(r.events),
      filters: JSON.parse(r.filters),
      locked: !!r.locked,
      scope: { tenant: this.tenant },
    }));
  }

  saveSubscription(s: { id?: string; channel_id: string; events: string[]; filters: { repos?: string[]; min_severity?: AlertSeverity }; enabled: boolean }): AlertSubscriptionItem {
    if (!this.channelRow(s.channel_id)) throw new HttpError(400, `no alert channel "${s.channel_id}"`);
    const now = Date.now();
    const id = s.id ?? newId("sub");
    this.db
      .query(
        `INSERT INTO alert_subscriptions (id, channel_id, events, filters, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET channel_id = excluded.channel_id, events = excluded.events, filters = excluded.filters, enabled = excluded.enabled, updated_at = excluded.updated_at`,
      )
      .run(id, s.channel_id, JSON.stringify(s.events), JSON.stringify(s.filters), s.enabled ? 1 : 0, now, now);
    return this.subscription(id);
  }

  deleteSubscription(id: string): boolean {
    return this.db.query("DELETE FROM alert_subscriptions WHERE id = ?").run(id).changes > 0;
  }

  // ---- AlertStore: jobs

  insertJob(j: DeliveryJob) {
    this.db
      .query(
        `INSERT INTO alert_deliveries (id, event_id, event_type, severity, channel_id, channel_type, rendered, status, attempts, next_at, last_error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(j.id, j.event_id, j.event_type, j.severity, j.channel_id, j.channel_type, JSON.stringify(j.rendered), j.status, j.attempts, j.next_at, j.last_error, j.created_at, j.updated_at);
  }

  updateJob(j: DeliveryJob) {
    const r = this.db
      .query("UPDATE alert_deliveries SET status = ?, attempts = ?, next_at = ?, last_error = ?, updated_at = ? WHERE id = ?")
      .run(j.status, j.attempts, j.next_at, j.last_error, j.updated_at, j.id);
    if (!r.changes) throw new Error(`delivery ${j.id} not found`);
  }

  private job(r: any): DeliveryJob {
    return { ...r, tenant: this.tenant, rendered: JSON.parse(r.rendered) };
  }

  getJob(id: string): DeliveryJob | null {
    const r = this.db.query("SELECT * FROM alert_deliveries WHERE id = ?").get(id);
    return r ? this.job(r) : null;
  }

  dueJobs(now: number, limit: number): DeliveryJob[] {
    return this.db.query("SELECT * FROM alert_deliveries WHERE status = 'pending' AND next_at <= ? ORDER BY next_at LIMIT ?").all(now, limit).map((r) => this.job(r));
  }

  /** Puts a finished job back in the queue, due now (the log's "Retry"). */
  requeue(id: string): DeliveryJob {
    const j = this.getJob(id);
    if (!j) throw new HttpError(404, `no delivery "${id}"`);
    if (j.status === "sent") throw new HttpError(409, "this delivery was already sent");
    if (j.status === "pending") return j;
    const now = Date.now();
    // One more try: the queue fails it again at once if that try fails too.
    this.db.query("UPDATE alert_deliveries SET status = 'pending', next_at = ?, updated_at = ? WHERE id = ? AND status = 'failed'").run(now, now, id);
    return this.getJob(id)!;
  }

  // ---- AlertStore: log

  appendLog(r: DeliveryRecord & { response?: string | null }) {
    this.db
      .query("INSERT INTO alert_delivery_log (id, delivery_id, event_type, channel_id, status, attempts, last_error, response, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(r.id, r.delivery_id, r.event_type, r.channel_id, r.status, r.attempts, r.last_error, r.response ?? null, r.at);
  }

  listLog(q: LogQuery & { channel_ids?: string[] } = {}): AlertDelivery[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (q.channel_id) where.push("channel_id = ?"), args.push(q.channel_id);
    if (q.channel_ids) where.push(`channel_id IN (${q.channel_ids.map(() => "?").join(", ") || "''"})`), args.push(...q.channel_ids);
    if (q.event_type) where.push("event_type = ?"), args.push(q.event_type);
    if (q.delivery_id) where.push("delivery_id = ?"), args.push(q.delivery_id);
    if (q.status) where.push("status = ?"), args.push(q.status);
    if (q.before) where.push("at < ?"), args.push(q.before);
    args.push(Math.min(Math.max(1, q.limit ?? 100), 1000));
    return this.db.query(`SELECT * FROM alert_delivery_log ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY at DESC, rowid DESC LIMIT ?`).all(...args) as AlertDelivery[];
  }

  prune(before: number) {
    const jobs = this.db.query("DELETE FROM alert_deliveries WHERE status != 'pending' AND updated_at < ?").run(before).changes;
    const log = this.db.query("DELETE FROM alert_delivery_log WHERE at < ?").run(new Date(before).toISOString()).changes;
    return { jobs, log };
  }
}
