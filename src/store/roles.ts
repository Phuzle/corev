import type { SQL } from "bun";
import { createHmac, createHash, pbkdf2Sync, randomBytes } from "node:crypto";
import { openText, seal } from "../crypto";
import { type DbConfig, dbConfig, redact, schemaName } from "./config";
import type { ControlStore } from "./control";
import { dropTenantDb } from "./open";
import { connectPg, MIGRATIONS_TABLE, migratePg, pgClient, quoteIdent, withSchemaLock } from "./pg";

// On PostgreSQL each tenant's worker signs in as its own role, which can read and write the
// rows of that tenant's schema and nothing else: no other tenant's schema, not control, no
// DDL. Main creates the role with its own login the first time the tenant's worker starts,
// and keeps the password in control's settings, sealed with the tenant's data key.
//
// Some servers don't let corev's user create roles (no CREATEROLE), or don't let a new role
// in (a PgBouncer with a fixed user list). There the worker gets corev's own login and the
// System page says so, but only while the workspace never had a login of its own.
// COREV_DATABASE_TENANT_ROLES decides otherwise: "require" never shares, "off" always does.

interface SavedLogin {
  /** The schema the role was made for; another one (a new prefix) gets a new role. */
  schema: string;
  /** The database it was made in: roles belong to the whole server. */
  database?: string;
  role?: string;
  /** Sealed with the tenant's data key. */
  password?: string;
  /** It has worked, so the worker never goes back to corev's login by itself. */
  own?: boolean;
  /** Why the worker shares corev's login instead. */
  shared?: string;
}

export interface TenantLogin {
  mode: "own" | "shared";
  reason?: string;
}

const settingKey = (tenant: string) => `dbrole.${tenant}`;
const aad = (tenant: string) => `dbrole:${tenant}`;

/** The SCRAM verifier PostgreSQL stores, so the password itself never reaches the server's log. */
export function scramVerifier(password: string, salt: Buffer = randomBytes(16), iterations = 4096): string {
  const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  const hmac = (k: Buffer, s: string) => createHmac("sha256", k).update(s).digest();
  const stored = createHash("sha256").update(hmac(salted, "Client Key")).digest("base64");
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${stored}:${hmac(salted, "Server Key").toString("base64")}`;
}

/** The SQLSTATE of a server error, else the client's own error code. */
function codeOf(e: unknown): string {
  const err = e as { code?: string; errno?: string | number };
  return err?.code === "ERR_POSTGRES_SERVER_ERROR" && err.errno ? String(err.errno) : (err?.code ?? "");
}

/**
 * True when the server answered and said no: it won't create the role, or won't let it in.
 * A connection that failed, a server that is out of resources or shutting down, and a
 * conflict with another session say nothing about that, so they fail the start instead of
 * quietly giving the worker more access.
 */
export function refused(e: unknown): boolean {
  const code = codeOf(e);
  // PgBouncer answers 08P01 for almost everything, being out of connections too: only these are about the user.
  if (code === "08P01") return /no such user|authentication failed|login rejected/i.test((e as Error).message);
  if (/^[0-9A-Z]{5}$/.test(code)) return !/^(08|40|53|55|57|58|XX)/.test(code);
  return /^ERR_POSTGRES_(AUTHENTICATION|PASSWORD|SASL|INVALID_SERVER_KEY|INVALID_SERVER_SIGNATURE|UNSUPPORTED_AUTHENTICATION|UNKNOWN_AUTHENTICATION)/.test(code);
}

/** `cfg` for a tenant's worker: its schema and role, without corev's own user, password or password file. */
export function restrictedConfig(cfg: DbConfig, schema: string, login: { user: string; password: string }): DbConfig {
  const u = new URL(cfg.url);
  u.username = "";
  u.password = "";
  for (const k of [...u.searchParams.keys()]) if (/^(user|username|pass|passwd|password|passfile|service|servicefile)$/i.test(k)) u.searchParams.delete(k);
  const { passwordFile: _file, ...rest } = cfg;
  return { ...rest, url: u.toString(), schema, login, migrated: true };
}

/** Signs in once as the role. Throws the server's refusal. */
async function tryLogin(cfg: DbConfig, schema: string) {
  const sql = pgClient(cfg, schema, 1);
  try {
    await sql`SELECT 1`;
  } finally {
    await sql.close().catch(() => {});
  }
}

/** Rows of the schema's tables, reading its migration list, and nothing else. */
async function grant(sql: SQL, schema: string, role: string) {
  const [s, r] = [quoteIdent(schema), quoteIdent(role)];
  const [db] = (await sql`SELECT current_database() AS name, has_database_privilege(${role}, current_database(), 'CONNECT') AS ok`) as { name: string; ok: boolean }[];
  if (!db!.ok) await sql.unsafe(`GRANT CONNECT ON DATABASE ${quoteIdent(db!.name)} TO ${r}`);
  // Every GRANT rewrites the catalog rows it touches, so only when something is missing (a new role or a migration's new table).
  const [missing] = (await sql`
    SELECT NOT has_schema_privilege(${role}, ${schema}, 'USAGE') OR EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = ${schema} AND c.relkind IN ('r', 'p') AND c.relname <> ${MIGRATIONS_TABLE}
        AND NOT (has_table_privilege(${role}, c.oid, 'SELECT') AND has_table_privilege(${role}, c.oid, 'INSERT')
          AND has_table_privilege(${role}, c.oid, 'UPDATE') AND has_table_privilege(${role}, c.oid, 'DELETE'))
    ) OR EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = ${schema} AND c.relname = ${MIGRATIONS_TABLE} AND has_table_privilege(${role}, c.oid, 'INSERT, UPDATE, DELETE')
    ) AS yes`) as { yes: boolean }[];
  if (!missing!.yes) return;
  // All or nothing: the REVOKE takes back what the GRANT on all tables gave on the migration list.
  await sql.begin(async (tx) => {
    await tx.unsafe(`GRANT USAGE ON SCHEMA ${s} TO ${r}`);
    await tx.unsafe(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${s} TO ${r}`);
    await tx.unsafe(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${s} TO ${r}`);
    await tx.unsafe(`REVOKE INSERT, UPDATE, DELETE ON ${s}.${MIGRATIONS_TABLE} FROM ${r}`);
  });
}

/**
 * Prepares a tenant's schema (migrations, role, grants) with corev's own login and returns
 * the config its worker gets; null on SQLite.
 */
export async function workerDbConfig(control: ControlStore, tenant: string, dek: Buffer): Promise<DbConfig | null> {
  const cfg = dbConfig();
  if (!cfg) return null;
  const schema = schemaName(cfg, "tenant", tenant);
  await migratePg(cfg, schema, "tenant");
  const sql = await connectPg(cfg, schema, 1);
  let out: DbConfig;
  try {
    out = await withSchemaLock(sql, schema, () => login(sql, cfg, control, tenant, schema, dek));
  } finally {
    await sql.close();
  }
  // Deleted meanwhile: the schema and role may have been made again after the deletion dropped them.
  if (!(await control.tenant(tenant))) {
    await dropTenantDb(tenant);
    await dropTenantRole(control, tenant);
    throw new Error("it was deleted while its worker was starting");
  }
  return out;
}

async function login(sql: SQL, cfg: DbConfig, control: ControlStore, tenant: string, schema: string, dek: Buffer): Promise<DbConfig> {
  const [db] = (await sql`SELECT current_database() AS name`) as { name: string }[];
  const old = await control.getSetting<SavedLogin>(settingKey(tenant));
  // A copy of corev's data in another database of the same server gets a role of its own.
  const saved: SavedLogin = old?.schema === schema && old.database === db!.name ? old : { schema, database: db!.name };
  const save = (s: SavedLogin) => control.setSetting(settingKey(tenant), s);
  const share = async (shared: string) => {
    if (saved.shared !== shared) {
      console.warn(`corev: ${tenant}'s worker uses corev's own database login: ${shared}`);
      await save({ ...saved, shared });
    }
    return { ...cfg, schema, migrated: true };
  };
  if (cfg.tenantRoles === "off") return share("COREV_DATABASE_TENANT_ROLES is off");
  try {
    const own = await conflictRetry(() => ownLogin(sql, cfg, tenant, dek, saved, save));
    if (saved.shared || !saved.own) await save({ ...saved, shared: undefined, own: true });
    return own;
  } catch (e) {
    const why = redact((e as Error).message);
    // Only a workspace that never had a login of its own may share corev's. Otherwise code in a
    // worker could change its role's password, or an admin could lock the role, and the next
    // worker would get a login that reads every workspace.
    if (refused(e) && !saved.own && cfg.tenantRoles !== "require") return share(`the server refused one of its own: ${why}`);
    throw new Error(`its own database login doesn't work: ${why}. Fix the role${saved.role ? ` ${saved.role}` : ""}, or, if this server can't give each workspace a role, set COREV_DATABASE_TENANT_ROLES=off (every worker then uses corev's login, which reads every workspace)`);
  }
}

/** Two sessions changing the same catalog row: the server fails one of them, and trying again works. */
async function conflictRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= 4 || !/tuple concurrently (updated|deleted)/.test((e as Error).message)) throw e;
      await Bun.sleep(50 * i);
    }
  }
}

async function ownLogin(sql: SQL, cfg: DbConfig, tenant: string, dek: Buffer, saved: SavedLogin, save: (s: SavedLogin) => Promise<void>): Promise<DbConfig> {
  const { schema } = saved;
  let password: string | null = null;
  try {
    if (saved.password) password = openText(dek, saved.password, aad(tenant));
  } catch {} // sealed with another key: it gets a new one
  /** Creates the role, or gives an existing one a new password, and remembers it. */
  const setPassword = async (exists: boolean) => {
    password = randomBytes(32).toString("base64url");
    // Roles belong to the whole server, schemas to one database: a random end keeps two installs apart.
    if (!exists) saved.role = `${schema.slice(0, 50)}_${randomBytes(4).toString("hex")}`;
    // Never LOGIN on an existing role: an admin who took that away meant it.
    await sql.unsafe(`${exists ? "ALTER" : "CREATE"} ROLE ${quoteIdent(saved.role!)} ${exists ? "" : "LOGIN "}PASSWORD '${scramVerifier(password)}'`);
    saved.password = seal(dek, password, aad(tenant));
    await save({ ...saved });
  };
  const exists = !!saved.role && (await sql`SELECT 1 FROM pg_roles WHERE rolname = ${saved.role}`).length > 0;
  const kept = exists && password !== null;
  if (!kept) await setPassword(exists);
  await grant(sql, schema, saved.role!);
  const own = () => restrictedConfig(cfg, schema, { user: saved.role!, password: password! });
  // A role can change its own password and settings, so a login that worked before may not now.
  // Its worker isn't running, so a session it still has open is a leftover: end it, or it could go on changing them.
  for (let i = 1; ; i++) {
    try {
      await tryLogin(own(), schema);
      return own();
    } catch (e) {
      if (!exists || i >= 4 || !/^[0-9A-Z]{5}$/.test(codeOf(e))) throw e;
      const reset = await resetSettings(sql, saved.role!);
      if (!reset && !refused(e)) throw e;
      if (refused(e)) await setPassword(true);
      await endSessions(sql, saved.role!);
    }
  }
}

/** Ends a role's sessions. Needs a superuser, pg_signal_backend or membership of the role; without them they stay. */
async function endSessions(sql: SQL, role: string) {
  await sql`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = ${role} AND pid <> pg_backend_pid()`.catch(() => {});
}

/** Clears settings a role was given (ALTER ROLE … SET): a bad one can stop it from signing in. True when it had any. */
async function resetSettings(sql: SQL, role: string): Promise<boolean> {
  const rows = (await sql`
    SELECT d.datname AS db FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole LEFT JOIN pg_database d ON d.oid = s.setdatabase
    WHERE r.rolname = ${role}`) as { db: string | null }[];
  for (const { db } of rows) await sql.unsafe(`ALTER ROLE ${quoteIdent(role)} ${db ? `IN DATABASE ${quoteIdent(db)} ` : ""}RESET ALL`);
  return rows.length > 0;
}

/** How a tenant's worker signs in to PostgreSQL; null until its first start. */
export async function tenantLogin(control: ControlStore, tenant: string): Promise<TenantLogin | null> {
  const s = await control.getSetting<SavedLogin>(settingKey(tenant));
  if (!s) return null;
  return s.shared ? { mode: "shared", reason: s.shared } : { mode: "own" };
}

/** Drops a deleted tenant's role, after its schema (and with it the role's grants) is gone. */
export async function dropTenantRole(control: ControlStore, tenant: string): Promise<void> {
  const cfg = dbConfig();
  const saved = await control.getSetting<SavedLogin>(settingKey(tenant));
  if (cfg && saved?.role) {
    const role = quoteIdent(saved.role);
    const sql = await connectPg(cfg, "public", 1);
    try {
      if ((await sql`SELECT 1 FROM pg_roles WHERE rolname = ${saved.role}`).length) {
        const [db] = (await sql`SELECT current_database() AS name`) as { name: string }[];
        await endSessions(sql, saved.role);
        // Anything it made itself (a large object, say) would keep it alive. Not every server lets corev do this.
        await sql.unsafe(`DROP OWNED BY ${role}`).catch(() => {});
        await sql.unsafe(`REVOKE ALL ON DATABASE ${quoteIdent(db!.name)} FROM ${role}`);
        await sql.unsafe(`DROP ROLE ${role}`);
      }
    } catch (e) {
      // The tenant's data is gone either way: a role that can't sign in can wait for an admin.
      const locked = await sql.unsafe(`ALTER ROLE ${role} NOLOGIN PASSWORD NULL`).then(() => true, () => false);
      console.warn(`corev: couldn't drop the database role ${saved.role}${locked ? " (it can no longer sign in)" : ""}: ${redact((e as Error).message)}`);
    } finally {
      await sql.close();
    }
  }
  if (saved) await control.setSetting(settingKey(tenant), undefined);
}
