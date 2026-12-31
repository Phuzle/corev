import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export type StoreKind = "control" | "tenant";

// Which database corev uses. Without COREV_DATABASE_URL: SQLite files in the data
// folder (control.db and tenants/<id>/tenant.db). With it: PostgreSQL, one schema
// for control and one per tenant.

export type SslMode = "disable" | "prefer" | "require" | "verify-ca" | "verify-full";
const SSL_MODES: SslMode[] = ["disable", "prefer", "require", "verify-ca", "verify-full"];

export type TenantRoles = "auto" | "require" | "off";

export interface DbConfig {
  /** postgres:// URL without sslmode/sslrootcert (those are read into the fields below). */
  url: string;
  /** Schema names start with this: <prefix>_control, <prefix>_t_<tenant>. */
  prefix: string;
  sslmode: SslMode;
  /** CA bundle file to verify the server with (RDS, Cloud SQL and Azure ship their own). */
  caFile?: string;
  /** Read the password from this file (a Docker or Kubernetes secret) instead of the URL. */
  passwordFile?: string;
  /** Use named prepared statements (turn off behind PgBouncer < 1.21 in transaction mode). */
  prepare: boolean;
  /** Seconds to wait for a connection. */
  connectTimeout: number;
  /** Connections each corev process keeps open at most. */
  pool: number;
  /**
   * A database role per workspace (src/store/roles.ts): "auto" uses corev's login for a workspace
   * whose role the server refuses from the start, "require" never does, "off" always does.
   */
  tenantRoles: TenantRoles;
  /** Set only in a tenant worker: the one schema it may open. */
  schema?: string;
  /** Set only in a tenant worker: its tenant's own role (src/store/roles.ts), used instead of the URL's user. */
  login?: { user: string; password: string };
  /** Set only in a tenant worker: main has applied the migrations, and the worker's role couldn't. */
  migrated?: boolean;
}

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]", ""]);

let override: DbConfig | null | undefined;
let schemaHook: ((kind: StoreKind, id: string, file: string, cfg: DbConfig) => string) | undefined;

/** The worker gets its config from main over IPC, never from its environment. Tests set it too. */
export function useDbConfig(cfg: DbConfig | null | undefined) {
  override = cfg;
}

/** Tests only: pick schema names per test home instead of per prefix. */
export function setSchemaHook(fn: typeof schemaHook) {
  schemaHook = fn;
}

export function dbConfig(): DbConfig | null {
  if (override !== undefined) return override;
  return dbConfigFromEnv(process.env);
}

export function dbConfigFromEnv(env: NodeJS.ProcessEnv): DbConfig | null {
  const raw = env.COREV_DATABASE_URL?.trim();
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("COREV_DATABASE_URL isn't a URL (postgres://user:password@host:5432/database)");
  }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") throw new Error(`COREV_DATABASE_URL must start with postgres://, not ${u.protocol}//`);
  const q = u.searchParams;
  const mode = (env.COREV_DATABASE_SSLMODE || q.get("sslmode") || "").toLowerCase();
  if (mode && !SSL_MODES.includes(mode as SslMode)) throw new Error(`sslmode "${mode}" isn't one of ${SSL_MODES.join(", ")}`);
  const caFile = env.COREV_DATABASE_CA_FILE || q.get("sslrootcert") || undefined;
  for (const k of ["sslmode", "sslrootcert"]) q.delete(k);
  const prefix = (env.COREV_DATABASE_PREFIX || "corev").toLowerCase();
  if (!/^[a-z][a-z0-9_]{0,19}$/.test(prefix)) throw new Error("COREV_DATABASE_PREFIX is 1-20 lowercase letters, digits or _, starting with a letter");
  const roles = (env.COREV_DATABASE_TENANT_ROLES || "auto").toLowerCase();
  if (!["auto", "require", "off"].includes(roles)) throw new Error("COREV_DATABASE_TENANT_ROLES is auto, require or off");
  const local = LOCAL.has(u.hostname) || q.has("host") || q.has("path") || q.has("socket");
  return {
    url: u.toString(),
    prefix,
    // Plan §2: verify the server's certificate by default unless it's on this machine.
    sslmode: (mode as SslMode) || (caFile ? "verify-full" : local ? "prefer" : "verify-full"),
    caFile,
    passwordFile: env.COREV_DATABASE_PASSWORD_FILE || undefined,
    prepare: !/^(0|false|off|no)$/i.test(env.COREV_DATABASE_PREPARE ?? ""),
    connectTimeout: Number(env.COREV_DATABASE_CONNECT_TIMEOUT) > 0 ? Number(env.COREV_DATABASE_CONNECT_TIMEOUT) : 10,
    pool: Number(env.COREV_DATABASE_POOL) >= 1 ? Math.floor(Number(env.COREV_DATABASE_POOL)) : 10,
    tenantRoles: roles as TenantRoles,
  };
}

/** The password file's first line, if one is configured. */
export function readPassword(cfg: DbConfig): string | undefined {
  if (!cfg.passwordFile) return undefined;
  try {
    return readFileSync(cfg.passwordFile, "utf8").split(/\r?\n/)[0];
  } catch (e) {
    throw new Error(`can't read COREV_DATABASE_PASSWORD_FILE (${cfg.passwordFile}): ${(e as Error).message}`);
  }
}

/** host:port/database, for messages. Never the user or password. */
export function describeTarget(cfg: Pick<DbConfig, "url">): string {
  try {
    const u = new URL(cfg.url);
    return `${u.hostname || "localhost"}:${u.port || 5432}${u.pathname.length > 1 ? u.pathname : ""}`;
  } catch {
    return "the database";
  }
}

/** Removes anything that looks like a postgres URL's credentials from a message. */
export function redact(s: string): string {
  return s.replace(/(postgres(?:ql)?:\/\/)[^@/\s]*@/gi, "$1***@");
}

/** <prefix>_control, or <prefix>_t_<tenant id with - as _> (ids never contain _, so names don't collide). */
export function schemaName(cfg: DbConfig, kind: StoreKind, id: string, file = ""): string {
  if (schemaHook) return schemaHook(kind, id, file, cfg);
  return defaultSchema(cfg.prefix, kind, id);
}

export function defaultSchema(prefix: string, kind: StoreKind, id: string): string {
  if (kind === "control") return `${prefix}_control`;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`bad tenant id "${id}"`);
  const name = `${prefix}_t_${id.replace(/-/g, "_")}`;
  // Postgres cuts identifiers at 63 bytes; a long id gets a hash so two never share a schema.
  return name.length <= 63 ? name : `${name.slice(0, 50)}_${createHash("sha256").update(id).digest("hex").slice(0, 12)}`;
}
