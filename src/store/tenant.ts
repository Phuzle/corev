import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { open, seal } from "../crypto";
import { AgentStore } from "../engine/agents";
import { HistoryStore } from "../engine/history";
import { ConnectorStore } from "../engine/models";
import { MEMORY_MIGRATION, MemoryStore } from "../memory";
import type { RedactOptions } from "../policy/redact";
import { paths } from "../paths";
import type { PolicyEntry } from "../policy/resolve";
import { SKILLS_MIGRATION } from "../skills/store";
import { ALERTS_MIGRATION } from "../alerts/store";
import { INTEGRATIONS_MIGRATION } from "../integrations/store";
import { and, asc, desc, eq, like, notInArray } from "drizzle-orm";
import { type Orm, type OrmDb, type TenantTables, tenantOrm } from "./orm";
import { openStoreDb } from "./sqlite";
import { type OpenedDb, openTenantDb } from "./open";

// tenant.db: one per tenant, opened only by that tenant's worker. Secrets are
// sealed with the tenant's data key, bound to the tenant id and secret name.

// The hand-written migrations from before Drizzle, frozen: their end state is the Drizzle
// baseline (src/store/schema), and they only upgrade a file made before it. Change the
// schema in src/store/schema/{sqlite,pg}/tenant.ts and run `bun run db:generate` instead.
export const LEGACY_MIGRATIONS = [
  `CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
   CREATE TABLE secrets (name TEXT PRIMARY KEY, sealed TEXT NOT NULL, updated_at INTEGER NOT NULL);
   CREATE TABLE reviews (
     id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, state TEXT NOT NULL,
     title TEXT NOT NULL, data TEXT NOT NULL
   );
   CREATE INDEX reviews_created ON reviews(created_at DESC);
   CREATE TABLE policies (
     layer TEXT NOT NULL, scope TEXT NOT NULL, key TEXT NOT NULL,
     value TEXT NOT NULL, locked INTEGER NOT NULL DEFAULT 0,
     updated_at INTEGER NOT NULL, updated_by TEXT,
     PRIMARY KEY (layer, scope, key)
   );
   CREATE TABLE audit (
     id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL,
     actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT, detail TEXT, ip TEXT
   );
   CREATE INDEX audit_at ON audit(at DESC);`,
  // 2: the review engine (M3): agents, groups, model connectors, agent run history, review threads.
  `CREATE TABLE agents (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
   CREATE TABLE agent_groups (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
   CREATE TABLE connectors (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
   CREATE TABLE agent_runs (
     id INTEGER PRIMARY KEY AUTOINCREMENT, review_id TEXT NOT NULL, at INTEGER NOT NULL,
     node TEXT NOT NULL, agent TEXT NOT NULL, agent_version INTEGER NOT NULL, task TEXT NOT NULL, state TEXT NOT NULL,
     model TEXT NOT NULL, effort TEXT NOT NULL, repo TEXT NOT NULL, languages TEXT NOT NULL,
     files INTEGER NOT NULL, changed_lines INTEGER NOT NULL,
     input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cache_read_tokens INTEGER NOT NULL, cache_write_tokens INTEGER NOT NULL,
     ms INTEGER NOT NULL, tool_calls INTEGER NOT NULL, findings INTEGER NOT NULL, kept INTEGER NOT NULL
   );
   CREATE INDEX agent_runs_agent ON agent_runs(agent, at DESC);
   CREATE INDEX agent_runs_review ON agent_runs(review_id);
   ALTER TABLE reviews ADD COLUMN thread TEXT;
   CREATE INDEX reviews_thread ON reviews(thread, created_at DESC);`,
  // 3: memory tabs, entries and proposals (plan §5d).
  MEMORY_MIGRATION,
  // 4: the tenant skill library (M4).
  SKILLS_MIGRATION,
  // 5: alert channels, subscriptions, delivery jobs and log (M4).
  ALERTS_MIGRATION,
  // 6: M5. Git host accounts (v2 hosts; secrets live in "secrets" as "host:<id>"), triggers,
  // polling state, webhook dedupe, trigger history, and CI check history per repo.
  `CREATE TABLE host_accounts (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
   CREATE TABLE triggers (repo TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
   CREATE TABLE poll_state (repo TEXT PRIMARY KEY, etag TEXT, data TEXT NOT NULL, polled_at INTEGER NOT NULL);
   CREATE TABLE webhook_seen (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
   CREATE TABLE trigger_events (
     id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, repo TEXT NOT NULL,
     source TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT, actor TEXT,
     outcome TEXT NOT NULL, review_id TEXT, detail TEXT
   );
   CREATE INDEX trigger_events_at ON trigger_events(at DESC);
   CREATE TABLE ci_history (
     repo TEXT NOT NULL, check_name TEXT NOT NULL, sha TEXT NOT NULL, branch TEXT,
     ref TEXT, state TEXT NOT NULL, at INTEGER NOT NULL,
     PRIMARY KEY (repo, check_name, sha)
   );
   CREATE INDEX ci_history_name ON ci_history(repo, check_name, at DESC);`,
  // 7: M7. Integrations (chat bots, issue trackers), chat threads, issue links, MCP call log.
  INTEGRATIONS_MIGRATION,
];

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
    const o = typeof src === "string" ? sqliteTenant(openStoreDb(src, "tenant", LEGACY_MIGRATIONS)) : src;
    this.orm = o.orm;
    this.sqlite = o.sqlite;
    this.closeDb = o.close;
  }

  /** tenant.db, or the tenant's schema on PostgreSQL when a database is configured; migrated first. */
  static async open(id: string, key: Buffer, file = tenantDbFile(id)): Promise<TenantStore> {
    return new TenantStore(id, key, await openTenantDb(id, file, LEGACY_MIGRATIONS));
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

  async deleteReview(id: string): Promise<boolean> {
    const { db, t } = this.orm;
    return (await db.delete(t.reviews).where(eq(t.reviews.id, id)).returning({ id: t.reviews.id })).length > 0;
  }

  /** Reviews a crash or restart cut off; returns how many it marked. */
  async failUnfinished(reason: string): Promise<number> {
    const { db, t } = this.orm;
    const rows = await db.select({ data: t.reviews.data }).from(t.reviews).where(notInArray(t.reviews.state, ["done", "error"]));
    for (const r of rows) await this.saveReview({ ...JSON.parse(r.data), state: "error", error: reason });
    return rows.length;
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

  async auditLog(limit = 200) {
    const { db, t } = this.orm;
    const rows = await db.select().from(t.audit).orderBy(desc(t.audit.id)).limit(limit);
    return rows.map((r) => ({ ...r, detail: r.detail ? (JSON.parse(r.detail) as unknown) : null }));
  }
}
