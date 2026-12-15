import type { Database } from "bun:sqlite";
import { paths } from "../paths";
import type { PolicyEntry } from "../policy/resolve";
import { openStoreDb } from "./sqlite";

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

const row = (r: any): TenantRow => ({ ...r, host_credentials: !!r.host_credentials });

export class ControlStore {
  readonly db: Database;
  constructor(file = paths.control) {
    this.db = openStoreDb(file, "control", LEGACY_MIGRATIONS);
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
