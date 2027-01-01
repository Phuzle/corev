import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { open, seal } from "../crypto";
import { AgentStore } from "../engine/agents";
import { HistoryStore } from "../engine/history";
import { ConnectorStore } from "../engine/models";
import { MemoryStore } from "../memory";
import type { RedactOptions } from "../policy/redact";
import { paths } from "../paths";
import type { PolicyEntry } from "../policy/resolve";
import { and, asc, desc, eq, inArray, isNotNull, like, notInArray } from "drizzle-orm";
import { jsonText, type Orm, type OrmDb, type TenantTables, tenantOrm } from "./orm";
import { openStoreDb } from "./sqlite";
import { type OpenedDb, openTenantDb } from "./open";

// tenant.db: one per tenant, opened only by that tenant's worker. Secrets are
// sealed with the tenant's data key, bound to the tenant id and secret name.

export const tenantDbFile = (id: string) => join(paths.tenant(id), "tenant.db");

const sqliteTenant = (db: Database): OpenedDb<TenantTables> => ({ orm: tenantOrm(db), sqlite: db, close: async () => db.close() });

export interface StoredReview {
  id: string;
  created: number;
  state: string;
  title: string;
}

export class TenantStore {
  readonly orm: Orm<TenantTables>;
  private readonly sqlite: Database | null;
  private readonly closeDb: () => Promise<void>;

  /** A SQLite tenant.db (tests and tools); workers and the server open with TenantStore.open(). */
  constructor(
    readonly id: string,
    private key: Buffer,
    src: string | OpenedDb<TenantTables> = tenantDbFile(id),
  ) {
    const o = typeof src === "string" ? sqliteTenant(openStoreDb(src, "tenant")) : src;
    this.orm = o.orm;
    this.sqlite = o.sqlite;
    this.closeDb = o.close;
  }

  /** tenant.db, or the tenant's schema on PostgreSQL when a database is configured; migrated first. */
  static async open(id: string, key: Buffer, file = tenantDbFile(id)): Promise<TenantStore> {
    return new TenantStore(id, key, await openTenantDb(id, file));
  }

  /** The SQLite handle, for SQLite-only maintenance. Throws on PostgreSQL: check `dialect` first. */
  get db(): Database {
    if (!this.sqlite) throw new Error(`workspace ${this.id} is on PostgreSQL: this needs the SQLite file`);
    return this.sqlite;
  }

  get dialect() {
    return this.orm.dialect;
  }

  close() {
    this.closeDb().catch((e) => console.error(`[store] closing ${this.id}:`, (e as Error).message));
  }

  /** Agents and groups: built-ins plus this tenant's copies. */
  get agents() {
    return new AgentStore(this.orm);
  }

  get connectors() {
    return new ConnectorStore(this.orm, this);
  }

  get history() {
    return new HistoryStore(this.orm);
  }

  /** Memory, with every change in this tenant's audit log. Pass the policy's redaction so saved notes are masked. */
  memory(redact?: RedactOptions) {
    return new MemoryStore(this.orm, { redact, onAudit: (e) => this.audit({ actor: e.actor, action: e.action, target: e.target, detail: { scope: e.scope, ...e.detail } }) });
  }

  // ---- key/value settings (never secrets)

  async get<T>(key: string, db: OrmDb = this.orm.db): Promise<T | undefined> {
    const kv = this.orm.t.kv;
    const [r] = await db.select({ value: kv.value }).from(kv).where(eq(kv.key, key));
    return r ? (JSON.parse(r.value) as T) : undefined;
  }

  async set(key: string, value: unknown, db: OrmDb = this.orm.db): Promise<void> {
    const kv = this.orm.t.kv;
    const row = { key, value: JSON.stringify(value), updated_at: Date.now() };
    await db.insert(kv).values(row).onConflictDoUpdate({ target: kv.key, set: { value: row.value, updated_at: row.updated_at } });
  }

  async delete(key: string): Promise<void> {
    const kv = this.orm.t.kv;
    await this.orm.db.delete(kv).where(eq(kv.key, key));
  }

  /** Keys that start with `prefix`, in order. */
  async keys(prefix: string): Promise<string[]> {
    const kv = this.orm.t.kv;
    // "_" and "%" in the prefix match more than they should in LIKE: the filter drops those.
    const rows = await this.orm.db.select({ key: kv.key }).from(kv).where(like(kv.key, `${prefix}%`)).orderBy(asc(kv.key));
    return rows.map((r) => r.key).filter((k) => k.startsWith(prefix));
  }

  /** Entries whose key starts with `prefix`, in key order. A value that isn't JSON is left out. */
  async entries<T>(prefix: string): Promise<{ key: string; value: T }[]> {
    const kv = this.orm.t.kv;
    const rows = await this.orm.db.select({ key: kv.key, value: kv.value }).from(kv).where(like(kv.key, `${prefix}%`)).orderBy(asc(kv.key));
    const out: { key: string; value: T }[] = [];
    for (const r of rows) {
      if (!r.key.startsWith(prefix)) continue;
      try {
        out.push({ key: r.key, value: JSON.parse(r.value) as T });
      } catch {}
    }
    return out;
  }

  // ---- secrets

  private aad = (name: string) => `secret:${this.id}:${name}`;

  async secret(name: string, db: OrmDb = this.orm.db): Promise<string | undefined> {
    const s = this.orm.t.secrets;
    const [r] = await db.select({ sealed: s.sealed }).from(s).where(eq(s.name, name));
    return r ? open(this.key, r.sealed, this.aad(name)).toString("utf8") : undefined;
  }

  async hasSecret(name: string, db: OrmDb = this.orm.db): Promise<boolean> {
    const s = this.orm.t.secrets;
    return (await db.select({ name: s.name }).from(s).where(eq(s.name, name))).length > 0;
  }

  async setSecret(name: string, value: string | null | undefined, db: OrmDb = this.orm.db) {
    const s = this.orm.t.secrets;
    if (!value) {
      await db.delete(s).where(eq(s.name, name));
      return;
    }
    const r = { name, sealed: seal(this.key, value, this.aad(name)), updated_at: Date.now() };
    await db.insert(s).values(r).onConflictDoUpdate({ target: s.name, set: { sealed: r.sealed, updated_at: r.updated_at } });
  }

  async secretNames(): Promise<string[]> {
    const s = this.orm.t.secrets;
    return (await this.orm.db.select({ name: s.name }).from(s).orderBy(asc(s.name))).map((r) => r.name);
  }

  // ---- reviews (the whole job as JSON for now; split into tables with the M3 engine)

  async saveReview(job: { id: string; created: number; state: string; title: string; thread?: string | null }) {
    const { db, t } = this.orm;
    const row = { id: job.id, created_at: job.created, state: job.state, title: job.title, data: JSON.stringify(job), thread: job.thread ?? null };
    await db.insert(t.reviews).values(row).onConflictDoUpdate({ target: t.reviews.id, set: { state: row.state, title: row.title, data: row.data, thread: row.thread } });
  }

  /** Saves a review that exists already. False when it was deleted meanwhile: an edit never brings one back. */
  async updateReview(job: { id: string; state: string; title: string; thread?: string | null }): Promise<boolean> {
    const { db, t } = this.orm;
    const set = { state: job.state, title: job.title, data: JSON.stringify(job), thread: job.thread ?? null };
    return (await db.update(t.reviews).set(set).where(eq(t.reviews.id, job.id)).returning({ id: t.reviews.id })).length > 0;
  }

  /** Earlier reviews of the same PR, newest first. */
  async thread<T>(thread: string, limit = 20): Promise<T[]> {
    const { db, t } = this.orm;
    const rows = await db.select({ data: t.reviews.data }).from(t.reviews).where(eq(t.reviews.thread, thread)).orderBy(desc(t.reviews.created_at)).limit(limit);
    return rows.map((r) => JSON.parse(r.data));
  }

  async review<T>(id: string): Promise<T | undefined> {
    const { db, t } = this.orm;
    const [r] = await db.select({ data: t.reviews.data }).from(t.reviews).where(eq(t.reviews.id, id));
    return r ? (JSON.parse(r.data) as T) : undefined;
  }

  async reviews<T>(limit = 200): Promise<T[]> {
    const { db, t } = this.orm;
    const rows = await db.select({ data: t.reviews.data }).from(t.reviews).orderBy(desc(t.reviews.created_at)).limit(limit);
    return rows.map((r) => JSON.parse(r.data));
  }

  /** Reviews only one member may see (Enterprise), and who that is: all of them, or one person's. */
  async privateReviews(person?: string): Promise<{ id: string; person: string }[]> {
    const { db, t } = this.orm;
    const to = jsonText(this.orm, t.reviews.data, "private_to");
    return (await db.select({ id: t.reviews.id, person: to }).from(t.reviews).where(person === undefined ? isNotNull(to) : eq(to, person))) as { id: string; person: string }[];
  }

  async deleteReview(id: string): Promise<boolean> {
    const { db, t } = this.orm;
    return (await db.delete(t.reviews).where(eq(t.reviews.id, id)).returning({ id: t.reviews.id })).length > 0;
  }

  /** Reviews a crash or restart cut off; returns how many it marked. */
  async failUnfinished(reason: string, except: string[] = []): Promise<number> {
    const { db, t } = this.orm;
    const v = t.reviews;
    const rows = await db.select({ id: v.id, state: v.state, data: v.data }).from(v).where(notInArray(v.state, ["done", "error", "cancelled"]));
    let n = 0;
    for (const r of rows) {
      if (except.includes(r.id)) continue;
      const data = JSON.stringify({ ...JSON.parse(r.data), state: "error", error: reason });
      // Only as it was read: deleted or finished meanwhile stays that way.
      n += (await db.update(v).set({ state: "error", data }).where(and(eq(v.id, r.id), eq(v.state, r.state))).returning({ id: v.id })).length;
    }
    return n;
  }

  // ---- policies (tenant layer: scope ""; repo layer: scope = repo key)

  async policyLayer(layer: "tenant" | "team" | "repo", scope = ""): Promise<Record<string, PolicyEntry>> {
    const { db, t } = this.orm;
    const p = t.policies;
    const out: Record<string, PolicyEntry> = {};
    for (const r of await db.select().from(p).where(and(eq(p.layer, layer), eq(p.scope, scope)))) {
      out[r.key] = { value: JSON.parse(r.value), locked: !!r.locked, by: r.updated_by ?? undefined };
    }
    return out;
  }

  async policyScopes(layer: "repo"): Promise<string[]> {
    const { db, t } = this.orm;
    const p = t.policies;
    return (await db.selectDistinct({ scope: p.scope }).from(p).where(eq(p.layer, layer)).orderBy(asc(p.scope))).map((r) => r.scope);
  }

  async setPolicy(layer: "tenant" | "team" | "repo", scope: string, key: string, entry: PolicyEntry | null, by?: string) {
    const { db, t } = this.orm;
    const p = t.policies;
    if (!entry) {
      await db.delete(p).where(and(eq(p.layer, layer), eq(p.scope, scope), eq(p.key, key)));
      return;
    }
    const row = { layer, scope, key, value: JSON.stringify(entry.value), locked: entry.locked ? 1 : 0, updated_at: Date.now(), updated_by: by ?? null };
    await db
      .insert(p)
      .values(row)
      .onConflictDoUpdate({ target: [p.layer, p.scope, p.key], set: { value: row.value, locked: row.locked, updated_at: row.updated_at, updated_by: row.updated_by } });
  }

  // ---- audit

  async audit(e: { actor: string; action: string; target?: string | null; detail?: unknown; ip?: string | null }): Promise<void> {
    const { db, t } = this.orm;
    await db.insert(t.audit).values({ at: Date.now(), actor: e.actor, action: e.action, target: e.target ?? null, detail: e.detail === undefined ? null : JSON.stringify(e.detail), ip: e.ip ?? null });
  }

  /** The latest rows of these actions whose detail says they were `member`'s. */
  async auditOf(member: string, actions: string[], limit: number) {
    const { db, t } = this.orm;
    // The id is matched as the JSON writes it, then checked: LIKE's "_" and "%" match too much.
    const rows = await db.select().from(t.audit).where(and(inArray(t.audit.action, actions), like(t.audit.detail, `%${JSON.stringify({ member }).slice(1, -1)}%`))).orderBy(desc(t.audit.id)).limit(limit * 2);
    return rows
      .map((r) => ({ at: r.at, action: r.action, target: r.target, detail: JSON.parse(r.detail ?? "{}") as Record<string, unknown> }))
      .filter((r) => r.detail.member === member)
      .slice(0, limit);
  }

  async auditLog(limit = 200) {
    const { db, t } = this.orm;
    const rows = await db.select().from(t.audit).orderBy(desc(t.audit.id)).limit(limit);
    return rows.map((r) => ({ ...r, detail: r.detail ? (JSON.parse(r.detail) as unknown) : null }));
  }
}
