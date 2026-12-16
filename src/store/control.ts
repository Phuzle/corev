import type { Database } from "bun:sqlite";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { type ControlTables, controlOrm, type Orm, type OrmDb } from "./orm";

const sqliteOpened = (db: Database): OpenedDb<ControlTables> => ({ orm: controlOrm(db), sqlite: db, close: async () => db.close() });
import { paths } from "../paths";
import type { PolicyEntry } from "../policy/resolve";
import { openStoreDb } from "./sqlite";
import { openControlDb, type OpenedDb } from "./open";

// control.db belongs to the main process: the tenant list (with each tenant's
// wrapped data key), instance settings and policies, and the instance audit log.
// It never holds a tenant's secrets in the clear or any review data.

// The hand-written migrations from before Drizzle, frozen: their end state is the Drizzle
// baseline (src/store/schema), and they only upgrade a file made before it. Change the
// schema in src/store/schema/{sqlite,pg}/control.ts and run `bun run db:generate` instead.
export const LEGACY_MIGRATIONS = [
  `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
   CREATE TABLE tenants (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     wrapped_key TEXT NOT NULL,
     host_credentials INTEGER NOT NULL DEFAULT 0,
     position INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE policies (
     layer TEXT NOT NULL, scope TEXT NOT NULL, key TEXT NOT NULL,
     value TEXT NOT NULL, locked INTEGER NOT NULL DEFAULT 0,
     updated_at INTEGER NOT NULL, updated_by TEXT,
     PRIMARY KEY (layer, scope, key)
   );
   CREATE TABLE audit (
     id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, tenant TEXT,
     actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT, detail TEXT, ip TEXT
   );
   CREATE INDEX audit_at ON audit(at DESC);`,
  // 2: Enterprise (M6). People and how they sign in, org memberships, teams, invites,
  // API tokens and one-time sign-in codes. Tokens, sessions, invites and codes are
  // stored as SHA-256 hashes only. Instance secrets (OAuth client secrets, SMTP) are
  // sealed with the master key. Personal leaves these tables empty.
  `CREATE TABLE users (
     id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL DEFAULT '',
     avatar TEXT, instance_admin INTEGER NOT NULL DEFAULT 0, disabled INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL, last_seen INTEGER, data TEXT NOT NULL DEFAULT '{}'
   );
   CREATE TABLE identities (
     provider TEXT NOT NULL, subject TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     email TEXT, login TEXT, created_at INTEGER NOT NULL, last_used INTEGER, data TEXT NOT NULL DEFAULT '{}',
     PRIMARY KEY (provider, subject)
   );
   CREATE INDEX identities_user ON identities(user_id);
   CREATE TABLE sessions (
     hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires_at INTEGER NOT NULL,
     ip TEXT, user_agent TEXT, method TEXT, data TEXT NOT NULL DEFAULT '{}'
   );
   CREATE INDEX sessions_user ON sessions(user_id);
   CREATE TABLE memberships (
     tenant TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     role TEXT NOT NULL, created_at INTEGER NOT NULL, invited_by TEXT, data TEXT NOT NULL DEFAULT '{}',
     PRIMARY KEY (tenant, user_id)
   );
   CREATE INDEX memberships_user ON memberships(user_id);
   CREATE TABLE teams (
     id TEXT PRIMARY KEY, tenant TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, name TEXT NOT NULL,
     created_at INTEGER NOT NULL, data TEXT NOT NULL DEFAULT '{}', UNIQUE (tenant, name)
   );
   CREATE TABLE team_members (
     team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     role TEXT NOT NULL DEFAULT 'member', PRIMARY KEY (team_id, user_id)
   );
   CREATE TABLE invites (
     hash TEXT PRIMARY KEY, tenant TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, email TEXT, role TEXT NOT NULL,
     teams TEXT NOT NULL DEFAULT '[]', created_by TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
     max_uses INTEGER NOT NULL DEFAULT 1, uses INTEGER NOT NULL DEFAULT 0, revoked_at INTEGER
   );
   CREATE TABLE api_tokens (
     id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, tenant TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
     user_id TEXT REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, scopes TEXT NOT NULL DEFAULT '[]',
     created_at INTEGER NOT NULL, last_used INTEGER, expires_at INTEGER, revoked_at INTEGER
   );
   CREATE TABLE signin_codes (
     hash TEXT PRIMARY KEY, email TEXT NOT NULL COLLATE NOCASE, purpose TEXT NOT NULL, created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL, used_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL DEFAULT '{}'
   );
   CREATE TABLE instance_secrets (name TEXT PRIMARY KEY, sealed TEXT NOT NULL, updated_at INTEGER NOT NULL);
   CREATE TABLE org_settings (tenant TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE, data TEXT NOT NULL, updated_at INTEGER NOT NULL);`,
  // 3: M7. Linking a chat account to a member (a one-time link the bot sends; hashed), and
  // OAuth 2.1 for corev's MCP server: registered clients, and codes and refresh tokens (hashed).
  `CREATE TABLE chat_links (
     hash TEXT PRIMARY KEY, tenant TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
     provider TEXT NOT NULL, subject TEXT NOT NULL, display TEXT,
     created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER, user_id TEXT
   );
   CREATE TABLE oauth_clients (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at INTEGER NOT NULL);
   CREATE TABLE oauth_grants (
     hash TEXT PRIMARY KEY, kind TEXT NOT NULL, client_id TEXT NOT NULL, tenant TEXT NOT NULL, user_id TEXT NOT NULL,
     scopes TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER, data TEXT NOT NULL DEFAULT '{}'
   );
   CREATE INDEX oauth_grants_user ON oauth_grants(user_id);`,
];

export interface TenantRow {
  id: string;
  name: string;
  created_at: number;
  wrapped_key: string;
  host_credentials: boolean;
  position: number;
}

export interface AuditEntry {
  tenant?: string | null;
  actor: string;
  action: string;
  target?: string | null;
  detail?: unknown;
  ip?: string | null;
}

const row = (r: { id: string; name: string; created_at: number; wrapped_key: string; host_credentials: number; position: number }): TenantRow => ({ ...r, host_credentials: !!r.host_credentials });

export class ControlStore {
  readonly orm: Orm<ControlTables>;
  private readonly sqlite: Database | null;
  private readonly closeDb: () => Promise<void>;

  /** A SQLite control.db (tests and tools); the server opens with ControlStore.open(). */
  constructor(src: string | OpenedDb<ControlTables> = paths.control) {
    const o = typeof src === "string" ? sqliteOpened(openStoreDb(src, "control", LEGACY_MIGRATIONS)) : src;
    this.orm = o.orm;
    this.sqlite = o.sqlite;
    this.closeDb = o.close;
  }

  /** control.db, or the control schema on PostgreSQL when COREV_DATABASE_URL is set; migrated first. */
  static async open(file = paths.control): Promise<ControlStore> {
    return new ControlStore(await openControlDb(file, LEGACY_MIGRATIONS));
  }

  /** The SQLite handle, for SQLite-only maintenance (PRAGMA, VACUUM). Throws on PostgreSQL: check `dialect` first. */
  get db(): Database {
    if (!this.sqlite) throw new Error("the control store is on PostgreSQL: this needs the SQLite file");
    return this.sqlite;
  }

  get dialect() {
    return this.orm.dialect;
  }

  close() {
    this.closeDb().catch((e) => console.error("[store] closing control:", (e as Error).message));
  }

  // ---- settings

  async getSetting<T>(key: string, db: OrmDb = this.orm.db): Promise<T | undefined> {
    const s = this.orm.t.settings;
    const [r] = await db.select({ value: s.value }).from(s).where(eq(s.key, key));
    return r ? (JSON.parse(r.value) as T) : undefined;
  }

  async setSetting(key: string, value: unknown, db: OrmDb = this.orm.db) {
    const s = this.orm.t.settings;
    if (value === undefined) {
      await db.delete(s).where(eq(s.key, key));
      return;
    }
    const r = { key, value: JSON.stringify(value), updated_at: Date.now() };
    await db.insert(s).values(r).onConflictDoUpdate({ target: s.key, set: { value: r.value, updated_at: r.updated_at } });
  }

  // ---- tenants

  async tenants(db: OrmDb = this.orm.db): Promise<TenantRow[]> {
    const t = this.orm.t.tenants;
    return (await db.select().from(t).orderBy(asc(t.position), asc(t.created_at), asc(t.id))).map(row);
  }

  async tenant(id: string): Promise<TenantRow | undefined> {
    const t = this.orm.t.tenants;
    const [r] = await this.orm.db.select().from(t).where(eq(t.id, id));
    return r ? row(r) : undefined;
  }

  async addTenant(t: Omit<TenantRow, "position" | "created_at"> & { created_at?: number }) {
    const tn = this.orm.t.tenants;
    await this.orm.tx(async (db) => {
      const [p] = await db.select({ p: sql<number>`COALESCE(MAX(${tn.position}), -1) + 1`.mapWith(Number) }).from(tn);
      await db.insert(tn).values({ id: t.id, name: t.name, created_at: t.created_at ?? Date.now(), wrapped_key: t.wrapped_key, host_credentials: t.host_credentials ? 1 : 0, position: p?.p ?? 0 });
    });
  }

  async updateTenant(id: string, patch: Partial<Pick<TenantRow, "name" | "wrapped_key" | "host_credentials" | "position">>, db: OrmDb = this.orm.db) {
    const set: { name?: string; wrapped_key?: string; host_credentials?: number; position?: number } = {};
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.wrapped_key !== undefined) set.wrapped_key = patch.wrapped_key;
    if (patch.host_credentials !== undefined) set.host_credentials = patch.host_credentials ? 1 : 0;
    if (patch.position !== undefined) set.position = patch.position;
    if (!Object.keys(set).length) return;
    const t = this.orm.t.tenants;
    await db.update(t).set(set).where(eq(t.id, id));
  }

  async removeTenant(id: string) {
    const { t } = this.orm;
    await this.orm.tx(async (db) => {
      await db.delete(t.tenants).where(eq(t.tenants.id, id));
      await db.delete(t.policies).where(and(eq(t.policies.layer, "tenant-admin"), eq(t.policies.scope, id)));
    });
  }

  // ---- policies (instance and team layers; tenant and repo layers live in tenant.db)

  async policyLayer(layer: "instance" | "team", scope = ""): Promise<Record<string, PolicyEntry>> {
    const p = this.orm.t.policies;
    const out: Record<string, PolicyEntry> = {};
    const rows = await this.orm.db.select({ key: p.key, value: p.value, locked: p.locked, updated_by: p.updated_by }).from(p).where(and(eq(p.layer, layer), eq(p.scope, scope))).orderBy(asc(p.key));
    for (const r of rows) out[r.key] = { value: JSON.parse(r.value), locked: !!r.locked, by: r.updated_by ?? undefined };
    return out;
  }

  async setPolicy(layer: "instance" | "team", scope: string, key: string, entry: PolicyEntry | null, by?: string) {
    const p = this.orm.t.policies;
    if (!entry) {
      await this.orm.db.delete(p).where(and(eq(p.layer, layer), eq(p.scope, scope), eq(p.key, key)));
      return;
    }
    const r = { layer, scope, key, value: JSON.stringify(entry.value), locked: entry.locked ? 1 : 0, updated_at: Date.now(), updated_by: by ?? null };
    await this.orm.db
      .insert(p)
      .values(r)
      .onConflictDoUpdate({ target: [p.layer, p.scope, p.key], set: { value: r.value, locked: r.locked, updated_at: r.updated_at, updated_by: r.updated_by } });
  }

  // ---- audit

  async audit(e: AuditEntry) {
    await this.orm.db.insert(this.orm.t.audit).values({
      at: Date.now(), tenant: e.tenant ?? null, actor: e.actor, action: e.action, target: e.target ?? null, detail: e.detail === undefined ? null : JSON.stringify(e.detail), ip: e.ip ?? null,
    });
  }

  async auditLog(limit = 200) {
    const a = this.orm.t.audit;
    return (await this.orm.db.select().from(a).orderBy(desc(a.id)).limit(limit)).map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null }));
  }
}
