import { statSync } from "node:fs";
import { type SQL, sql } from "drizzle-orm";
import type { Orm } from "./orm";

// What the System page shows about a store's database, on either backend: schema
// version, last migration, size, a health check and compaction. On PostgreSQL each
// store is one schema, and a connection's search_path is that schema alone.

/** Rows of a raw query on either backend. */
export async function rawRows<T extends Record<string, unknown> = Record<string, unknown>>(o: Orm<unknown>, q: SQL): Promise<T[]> {
  if (o.dialect === "sqlite") return o.db.all<T>(q);
  return [...((await (o.db as unknown as { execute(q: SQL): Promise<T[]> }).execute(q)) as T[])];
}

const ms = (v: unknown): number | null => {
  const t = v == null ? NaN : v instanceof Date ? v.getTime() : typeof v === "number" ? v : Date.parse(String(v));
  return Number.isFinite(t) ? t : null;
};

/** How many drizzle-kit migrations the store has applied, and when the latest was. */
export async function migrationState(o: Orm<unknown>): Promise<{ schema: number; migrated_at: number | null }> {
  const [n] = await rawRows<{ n: number | string }>(o, sql`SELECT COUNT(*) AS n FROM __drizzle_migrations`);
  const [last] = await rawRows<{ applied_at: unknown }>(o, sql`SELECT applied_at FROM __drizzle_migrations ORDER BY id DESC LIMIT 1`);
  return { schema: Number(n?.n ?? 0), migrated_at: ms(last?.applied_at) };
}

/** A SQLite file with its -wal and -shm, in bytes. */
export function sqliteBytes(file: string): number {
  return ["", "-wal", "-shm"].reduce((n, x) => {
    try {
      return n + statSync(file + x).size;
    } catch {
      return n;
    }
  }, 0);
}

/** A store's size: its SQLite file, or a schema's tables with their indexes and TOAST (`schema`, else the connection's own). */
export async function storeBytes(o: Orm<unknown>, file: string, schema?: string): Promise<number> {
  if (o.dialect === "sqlite") return sqliteBytes(file);
  const ns = schema === undefined ? sql`current_schema()` : sql`${schema}`;
  const [r] = await rawRows<{ n: number | string | null }>(
    o,
    sql`SELECT COALESCE(SUM(pg_total_relation_size(c.oid)), 0) AS n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname = ${ns} AND c.relkind IN ('r', 'm')`,
  );
  return Number(r?.n ?? 0);
}

/** The PostgreSQL schema a store uses (null on SQLite). */
export async function storeSchema(o: Orm<unknown>): Promise<string | null> {
  if (o.dialect === "sqlite") return null;
  const [r] = await rawRows<{ s: string }>(o, sql`SELECT current_schema() AS s`);
  return r?.s ?? null;
}

/** "SQLite 3.x" or "PostgreSQL 17.x". */
export async function serverVersion(o: Orm<unknown>): Promise<string> {
  if (o.dialect === "sqlite") return `SQLite ${(await rawRows<{ v: string }>(o, sql`SELECT sqlite_version() AS v`))[0]?.v ?? "?"}`;
  return `PostgreSQL ${(await rawRows<{ server_version: string }>(o, sql`SHOW server_version`))[0]?.server_version ?? "?"}`;
}

/** SQLite's quick_check; on PostgreSQL, that every table of the schema can be read. ["ok"] when healthy. */
export async function checkStore(o: Orm<unknown>): Promise<string[]> {
  if (o.dialect === "sqlite") return (await rawRows<{ quick_check: string }>(o, sql`PRAGMA quick_check`)).map((r) => r.quick_check);
  const problems: string[] = [];
  for (const t of await schemaTables(o)) {
    try {
      await rawRows(o, sql`SELECT 1 FROM ${sql.identifier(t)} LIMIT 1`);
    } catch (e) {
      problems.push(`${t}: ${(e as Error).message}`);
    }
  }
  return problems.length ? problems : ["ok"];
}

/** Folds SQLite's write-ahead log back in and rebuilds the file; VACUUM ANALYZE of each table on PostgreSQL. */
export async function vacuumStore(o: Orm<unknown>): Promise<void> {
  if (o.dialect === "sqlite") {
    await rawRows(o, sql`PRAGMA wal_checkpoint(TRUNCATE)`);
    await o.db.run(sql`VACUUM`);
    return;
  }
  for (const t of await schemaTables(o)) await rawRows(o, sql`VACUUM (ANALYZE) ${sql.identifier(t)}`);
}

async function schemaTables(o: Orm<unknown>): Promise<string[]> {
  return (await rawRows<{ t: string }>(o, sql`SELECT tablename AS t FROM pg_tables WHERE schemaname = current_schema() ORDER BY tablename`)).map((r) => r.t);
}
