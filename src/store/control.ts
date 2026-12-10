import type { Database } from "bun:sqlite";
import { paths } from "../paths";
import type { PolicyEntry } from "../policy/resolve";
import { openDb } from "./sqlite";

// control.db belongs to the main process: the tenant list (with each tenant's
// wrapped data key), instance settings and policies, and the instance audit log.
// It never holds a tenant's secrets in the clear or any review data.

const MIGRATIONS = [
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

const row = (r: any): TenantRow => ({ ...r, host_credentials: !!r.host_credentials });

export class ControlStore {
  readonly db: Database;
  constructor(file = paths.control) {
    this.db = openDb(file, MIGRATIONS);
  }

  close() {
    this.db.close();
  }

  // ---- settings

  getSetting<T>(key: string): T | undefined {
    const r = this.db.query("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | null;
    return r ? (JSON.parse(r.value) as T) : undefined;
  }

  setSetting(key: string, value: unknown) {
    if (value === undefined) this.db.query("DELETE FROM settings WHERE key = ?").run(key);
    else this.db.query("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(key, JSON.stringify(value), Date.now());
  }

  // ---- tenants

  tenants(): TenantRow[] {
    return (this.db.query("SELECT * FROM tenants ORDER BY position, created_at").all() as any[]).map(row);
  }

  tenant(id: string): TenantRow | undefined {
    const r = this.db.query("SELECT * FROM tenants WHERE id = ?").get(id);
    return r ? row(r) : undefined;
  }

  addTenant(t: Omit<TenantRow, "position" | "created_at"> & { created_at?: number }) {
    const pos = (this.db.query("SELECT COALESCE(MAX(position), -1) + 1 AS p FROM tenants").get() as { p: number }).p;
    this.db
      .query("INSERT INTO tenants (id, name, created_at, wrapped_key, host_credentials, position) VALUES (?, ?, ?, ?, ?, ?)")
      .run(t.id, t.name, t.created_at ?? Date.now(), t.wrapped_key, t.host_credentials ? 1 : 0, pos);
  }

  updateTenant(id: string, patch: Partial<Pick<TenantRow, "name" | "wrapped_key" | "host_credentials" | "position">>) {
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      this.db.query(`UPDATE tenants SET ${k} = ? WHERE id = ?`).run(typeof v === "boolean" ? (v ? 1 : 0) : (v as any), id);
    }
  }

  removeTenant(id: string) {
    this.db.transaction(() => {
      this.db.query("DELETE FROM tenants WHERE id = ?").run(id);
      this.db.query("DELETE FROM policies WHERE layer = 'tenant-admin' AND scope = ?").run(id);
    })();
  }

  // ---- policies (instance and team layers; tenant and repo layers live in tenant.db)

  policyLayer(layer: "instance" | "team", scope = ""): Record<string, PolicyEntry> {
    const out: Record<string, PolicyEntry> = {};
    for (const r of this.db.query("SELECT key, value, locked, updated_by FROM policies WHERE layer = ? AND scope = ?").all(layer, scope) as any[]) {
      out[r.key] = { value: JSON.parse(r.value), locked: !!r.locked, by: r.updated_by ?? undefined };
    }
    return out;
  }

  setPolicy(layer: "instance" | "team", scope: string, key: string, entry: PolicyEntry | null, by?: string) {
    if (!entry) this.db.query("DELETE FROM policies WHERE layer = ? AND scope = ? AND key = ?").run(layer, scope, key);
    else
      this.db
        .query("INSERT INTO policies (layer, scope, key, value, locked, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(layer, scope, key) DO UPDATE SET value = excluded.value, locked = excluded.locked, updated_at = excluded.updated_at, updated_by = excluded.updated_by")
        .run(layer, scope, key, JSON.stringify(entry.value), entry.locked ? 1 : 0, Date.now(), by ?? null);
  }

  // ---- audit

  audit(e: AuditEntry) {
    this.db
      .query("INSERT INTO audit (at, tenant, actor, action, target, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(Date.now(), e.tenant ?? null, e.actor, e.action, e.target ?? null, e.detail === undefined ? null : JSON.stringify(e.detail), e.ip ?? null);
  }

  auditLog(limit = 200) {
    return (this.db.query("SELECT * FROM audit ORDER BY id DESC LIMIT ?").all(limit) as any[]).map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null }));
  }
}
