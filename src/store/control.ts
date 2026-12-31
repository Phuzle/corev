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
    const o = typeof src === "string" ? sqliteOpened(openStoreDb(src, "control")) : src;
    this.orm = o.orm;
    this.sqlite = o.sqlite;
    this.closeDb = o.close;
  }

  /** control.db, or the control schema on PostgreSQL when COREV_DATABASE_URL is set; migrated first. */
  static async open(file = paths.control): Promise<ControlStore> {
    return new ControlStore(await openControlDb(file));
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

  async audit(e: AuditEntry, db: OrmDb = this.orm.db) {
    await db.insert(this.orm.t.audit).values({
      at: Date.now(), tenant: e.tenant ?? null, actor: e.actor, action: e.action, target: e.target ?? null, detail: e.detail === undefined ? null : JSON.stringify(e.detail), ip: e.ip ?? null,
    });
  }

  async auditLog(limit = 200) {
    const a = this.orm.t.audit;
    return (await this.orm.db.select().from(a).orderBy(desc(a.id)).limit(limit)).map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null }));
  }
}
