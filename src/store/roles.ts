import type { SQL } from "bun";
import { createHmac, createHash, pbkdf2Sync, randomBytes } from "node:crypto";
import { openText, seal } from "../crypto";
import { type DbConfig, dbConfig, redact, schemaName } from "./config";
import type { ControlStore } from "./control";
import { connectPg, MIGRATIONS_TABLE, migratePg, pgClient, quoteIdent, withSchemaLock } from "./pg";

// On PostgreSQL each tenant's worker signs in as its own role, which can read and write the
// rows of that tenant's schema and nothing else: no other tenant's schema, not control, no
// DDL. Main creates the role with its own login the first time the tenant's worker starts,
// and keeps the password in control's settings, sealed with the tenant's data key.
//
// Some servers don't let corev's user create roles (no CREATEROLE), or don't let a new role
// in (a PgBouncer with a fixed user list). There the worker gets corev's own login, as
// before, and the System page says so.

interface SavedLogin {
  /** The schema the role was made for; another one (a new prefix) gets a new role. */
  schema: string;
  role?: string;
  /** Sealed with the tenant's data key. */
  password?: string;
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
  if (code === "08P01") return true; // PgBouncer: no such user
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
    ) AS yes`) as { yes: boolean }[];
  if (!missing!.yes) return;
  await sql.unsafe(`GRANT USAGE ON SCHEMA ${s} TO ${r}`);
  await sql.unsafe(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${s} TO ${r}`);
  await sql.unsafe(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${s} TO ${r}`);
  await sql.unsafe(`REVOKE INSERT, UPDATE, DELETE ON ${s}.${MIGRATIONS_TABLE} FROM ${r}`);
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
  try {
    return await withSchemaLock(sql, schema, async () => {
      const old = await control.getSetting<SavedLogin>(settingKey(tenant));
      const saved: SavedLogin = old?.schema === schema ? old : { schema };
      const save = (s: SavedLogin) => control.setSetting(settingKey(tenant), s);
      try {
        const own = await ownLogin(sql, cfg, tenant, dek, saved, save);
        if (saved.shared) await save({ schema, role: saved.role, password: saved.password });
        return own;
      } catch (e) {
        if (!refused(e)) throw e;
        const shared = redact((e as Error).message);
        if (saved.shared !== shared) {
          console.warn(`corev: ${tenant}'s worker uses corev's own database login, because the server refused one of its own: ${shared}`);
          await save({ ...saved, shared });
        }
        return { ...cfg, schema, migrated: true };
      }
    });
  } finally {
    await sql.close();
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
    await sql.unsafe(`${exists ? "ALTER" : "CREATE"} ROLE ${quoteIdent(saved.role!)} LOGIN PASSWORD '${scramVerifier(password)}'`);
    saved.password = seal(dek, password, aad(tenant));
    await save({ ...saved });
  };
  const exists = !!saved.role && (await sql`SELECT 1 FROM pg_roles WHERE rolname = ${saved.role}`).length > 0;
  const kept = exists && password !== null;
  if (!kept) await setPassword(exists);
  await grant(sql, schema, saved.role!);
  const own = () => restrictedConfig(cfg, schema, { user: saved.role!, password: password! });
  try {
    await tryLogin(own(), schema);
  } catch (e) {
    // Someone changed the role's password: set a new one, once.
    if (!kept || !refused(e)) throw e;
    await setPassword(true);
    await tryLogin(own(), schema);
  }
  return own();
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
        await sql.unsafe(`REVOKE ALL ON DATABASE ${quoteIdent(db!.name)} FROM ${role}`);
        await sql.unsafe(`DROP ROLE ${role}`);
      }
    } catch (e) {
      // The tenant's data is gone either way: a role with no grants left can wait for an admin.
      console.warn(`corev: couldn't drop the database role ${saved.role}: ${redact((e as Error).message)}`);
    } finally {
      await sql.close();
    }
  }
  if (saved) await control.setSetting(settingKey(tenant), undefined);
}
