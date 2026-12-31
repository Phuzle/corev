import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";
import { migrate } from "drizzle-orm/pg-core";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { type DbConfig, describeTarget, readPassword, type StoreKind } from "./config";
import { MIGRATIONS } from "./migrations";
import { checkApplied, migrationMillis } from "./sqlite";

// PostgreSQL through Bun's built-in client. Each store (control, each tenant) is a
// schema; a connection's search_path is that schema alone, so unqualified names
// never reach another tenant's tables. Drizzle's migrations table lives in the same
// schema, so each schema migrates on its own.

export const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;

export const MIGRATIONS_TABLE = "__drizzle_migrations";

/** Bun.sql's TLS option for an sslmode and an optional CA bundle. */
export function tlsOption(cfg: DbConfig): ConstructorParameters<typeof SQL>[0] extends infer O ? (O extends { tls?: infer T } ? T : never) : never {
  if (cfg.sslmode === "disable") return false as never;
  if (cfg.caFile) {
    let ca: string;
    try {
      ca = readFileSync(cfg.caFile, "utf8");
    } catch (e) {
      throw new Error(`can't read the database CA file (${cfg.caFile}): ${(e as Error).message}`);
    }
    // libpq: with a root certificate, require means verify-ca (the chain, not the host name).
    return (cfg.sslmode === "verify-ca" || cfg.sslmode === "require" ? { ca, rejectUnauthorized: true, checkServerIdentity: () => undefined } : { ca, rejectUnauthorized: true }) as never;
  }
  return cfg.sslmode as never;
}

/** A Bun.sql client whose connections see only `schema`. */
export function pgClient(cfg: DbConfig, schema: string, max = cfg.pool): SQL {
  const password = cfg.login?.password ?? readPassword(cfg);
  return new SQL({
    url: cfg.url,
    ...(cfg.login ? { username: cfg.login.user } : {}),
    ...(password !== undefined ? { password } : {}),
    max,
    prepare: cfg.prepare,
    tls: tlsOption(cfg),
    connectionTimeout: cfg.connectTimeout,
    connection: { search_path: quoteIdent(schema), application_name: "corev" },
  });
}

/** A connection failure in words a person can act on. Never includes the password. */
export function explainConnectError(e: unknown, cfg: DbConfig): Error {
  const err = e as { code?: string; errno?: string | number; message?: string };
  const where = describeTarget(cfg);
  // Bun puts the SQLSTATE in errno for server errors and its own code in code.
  const code = err?.code === "ERR_POSTGRES_SERVER_ERROR" && err.errno ? String(err.errno) : (err?.code ?? "");
  const msg = err?.message ?? String(e);
  let why: string;
  if (code === "ERR_POSTGRES_CONNECTION_REFUSED" || /ECONNREFUSED|refused/i.test(msg)) why = "the connection was refused. Is PostgreSQL running there, and are the host and port in COREV_DATABASE_URL right?";
  else if (code === "ERR_POSTGRES_CONNECTION_TIMEOUT" || /timed? ?out/i.test(msg)) why = `no answer within ${cfg.connectTimeout}s. Check the host, a firewall or security group, and COREV_DATABASE_CONNECT_TIMEOUT.`;
  else if (/ENOTFOUND|getaddrinfo|resolve/i.test(msg)) why = "the host name doesn't resolve.";
  else if (code === "28P01" || code === "28000") why = `the server refused the login (${msg}). Check the user and password, or COREV_DATABASE_PASSWORD_FILE.`;
  else if (code === "3D000") why = `${msg}. Create the database first (createdb, or your provider's console).`;
  else if (code === "ERR_POSTGRES_TLS_NOT_AVAILABLE") why = `the server doesn't offer TLS and sslmode is ${cfg.sslmode}. Turn TLS on at the server, or for a server on a private network set sslmode=disable.`;
  else if (/TLS|SSL|certificate|self.signed|CERT_|UNABLE_TO_VERIFY|hostname/i.test(`${code} ${msg}`)) why = `TLS failed with sslmode=${cfg.sslmode}: ${msg}. Point COREV_DATABASE_CA_FILE at your provider's CA bundle (RDS, Cloud SQL and Azure publish one), or use sslmode=require to encrypt without checking the certificate.`;
  else why = msg;
  return Object.assign(new Error(`can't use PostgreSQL at ${where}: ${why}`), { code: code || undefined });
}

/** Connects (one round trip) or throws an explained error. */
export async function connectPg(cfg: DbConfig, schema: string, max?: number): Promise<SQL> {
  const sql = pgClient(cfg, schema, max);
  try {
    await sql`SELECT 1`;
  } catch (e) {
    await sql.close().catch(() => {});
    throw explainConnectError(e, cfg);
  }
  return sql;
}

/** A stable advisory-lock key per schema, so two processes don't migrate one schema at once. */
function lockKey(schema: string): string {
  return BigInt.asIntN(64, BigInt(`0x${createHash("sha256").update(`corev:${schema}`).digest("hex").slice(0, 16)}`)).toString();
}

/** How long to wait for another corev that is migrating the same schema. */
const LOCK_WAIT_MS = 30_000;

/**
 * Runs `fn` while `sql` (a single connection) holds the schema's advisory lock. Any login can
 * take an advisory lock, so the wait has an end, and a workspace's role that holds one (they
 * never need to) loses its session.
 */
export async function withSchemaLock<T>(sql: SQL, schema: string, fn: () => Promise<T>, waitMs = LOCK_WAIT_MS): Promise<T> {
  const key = lockKey(schema);
  const end = Date.now() + waitMs;
  while (!(await sql`SELECT pg_try_advisory_lock(${key}::bigint) AS ok`)[0].ok) {
    if (Date.now() >= end) throw new Error(`another session has held the lock on schema ${schema} for ${Math.round(waitMs / 1000)} seconds: another corev may still be migrating it`);
    await sql`
      SELECT pg_terminate_backend(a.pid) FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE l.locktype = 'advisory' AND l.granted AND l.objsubid = 1 AND ((l.classid::bigint << 32) | l.objid::bigint) = ${key}::bigint
        AND a.usename <> current_user AND a.usename ~ '_[0-9a-f]{8}$'`.catch(() => {});
    await Bun.sleep(100);
  }
  try {
    return await fn();
  } finally {
    await sql`SELECT pg_advisory_unlock(${lockKey(schema)}::bigint)`.catch(() => {});
  }
}

export async function schemaExists(sql: SQL, schema: string): Promise<boolean> {
  return (await sql`SELECT 1 FROM pg_namespace WHERE nspname = ${schema}`).length > 0;
}

/** Names of the drizzle-kit migrations a schema has applied. */
export async function appliedPg(sql: SQL, schema: string): Promise<string[]> {
  const t = await sql`SELECT 1 FROM information_schema.tables WHERE table_schema = ${schema} AND table_name = ${MIGRATIONS_TABLE}`;
  if (!t.length) return [];
  return (await sql.unsafe(`SELECT name FROM ${quoteIdent(schema)}.${MIGRATIONS_TABLE} ORDER BY id`)).map((r: { name: string | null }) => r.name ?? "");
}

/**
 * Creates the schema if needed, with the `nocase` collation the baseline uses (SQLite's
 * NOCASE: case-insensitive compare and sort), and applies pending migrations, holding
 * an advisory lock so replicas starting together don't race.
 */
export async function migratePg(cfg: DbConfig, schema: string, kind: StoreKind): Promise<{ applied: string[] }> {
  const sql = await connectPg(cfg, schema, 1);
  const s = quoteIdent(schema);
  try {
    return await withSchemaLock(sql, schema, async () => {
      const before = new Set(await appliedPg(sql, schema));
      await sql.unsafe(`CREATE SCHEMA IF NOT EXISTS ${s}`);
      const coll = await sql`SELECT 1 FROM pg_collation c JOIN pg_namespace n ON n.oid = c.collnamespace WHERE n.nspname = ${schema} AND c.collname = 'nocase'`;
      if (!coll.length) {
        try {
          await sql.unsafe(`CREATE COLLATION ${s}.nocase (provider = icu, locale = 'und-u-ks-level2', deterministic = false)`);
        } catch {
          // A server built without ICU: keep the name, lose case-insensitivity (emails are stored lower-case anyway).
          await sql.unsafe(`CREATE COLLATION ${s}.nocase FROM "C"`);
        }
      }
      const list = MIGRATIONS[`pg_${kind}`];
      checkApplied([...before], list, `schema ${schema}`);
      const db = drizzle({ client: sql });
      const metas = list.map((m) => ({ sql: m.sql.split("--> statement-breakpoint"), folderMillis: migrationMillis(m.name), hash: "", bps: true, name: m.name }));
      await migrate(metas, db, { migrationsFolder: "", migrationsSchema: schema, migrationsTable: MIGRATIONS_TABLE }).catch(async (e: unknown) => {
        throw new Error(`migrating schema ${schema} failed: ${(e as Error).message}`);
      });
      return { applied: (await appliedPg(sql, schema)).filter((n) => !before.has(n)) };
    });
  } finally {
    await sql.close();
  }
}
