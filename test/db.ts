import { getTableColumns, type SQL, sql, type Table } from "drizzle-orm";
import { existsSync, readFileSync } from "node:fs";
import { dbConfig, schemaName } from "../src/store/config";
import { rawRows } from "../src/store/info";
import { connectPg, quoteIdent } from "../src/store/pg";
import { tenantDbFile } from "../src/store/tenant";
import type { Orm } from "../src/store/orm";

// Raw SQL against a store for tests that seed or inspect rows directly: the SQLite file, or the
// store's schema when the suite runs on PostgreSQL (COREV_DATABASE_URL). Statements use `?`
// placeholders. PostgreSQL returns BIGINT columns as strings; columns that are integers in
// every table of the store's schema come back as numbers, like on SQLite, and so does `n`.

type Store = { orm: Orm<unknown> };

function statement(text: string, params: unknown[]): SQL {
  const parts = text.split("?");
  if (parts.length !== params.length + 1) throw new Error(`${parts.length - 1} placeholders, ${params.length} values: ${text}`);
  const chunks: SQL[] = [];
  parts.forEach((p, i) => {
    chunks.push(sql.raw(p));
    if (i < params.length) chunks.push(sql`${params[i]}`);
  });
  return sql.join(chunks, sql.raw(""));
}

const intColumns = new WeakMap<object, Set<string>>();

function integersOf(o: Orm<unknown>): Set<string> {
  const known = intColumns.get(o.t as object);
  if (known) return known;
  const ints = new Set<string>(["n"]);
  const other = new Set<string>();
  for (const table of Object.values(o.t as Record<string, Table>)) {
    for (const c of Object.values(getTableColumns(table))) (/^(bigint|integer|int)/i.test(c.getSQLType()) ? ints : other).add(c.name);
  }
  for (const name of other) ints.delete(name);
  intColumns.set(o.t as object, ints);
  return ints;
}

export async function sqlAll<T = Record<string, any>>(s: Store, text: string, ...params: unknown[]): Promise<T[]> {
  const rows = await rawRows<Record<string, unknown>>(s.orm, statement(text, params));
  if (s.orm.dialect === "sqlite") return rows as T[];
  const ints = integersOf(s.orm);
  return rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, ints.has(k) && typeof v === "string" ? Number(v) : v])) as T);
}

export async function sqlGet<T = Record<string, any>>(s: Store, text: string, ...params: unknown[]): Promise<T | null> {
  return (await sqlAll<T>(s, text, ...params))[0] ?? null;
}

export async function sqlRun(s: Store, text: string, ...params: unknown[]): Promise<void> {
  await rawRows(s.orm, statement(text, params));
}

/**
 * Everything a workspace's store holds at rest, to check a secret isn't in it: the bytes of
 * tenant.db and its write-ahead log, or every row of the tenant's schema on PostgreSQL.
 */
export async function tenantAtRest(id: string): Promise<Buffer> {
  const cfg = dbConfig();
  if (!cfg) {
    const file = tenantDbFile(id);
    return Buffer.concat([file, `${file}-wal`].filter((f) => existsSync(f)).map((f) => readFileSync(f)));
  }
  const sql = await connectPg(cfg, schemaName(cfg, "tenant", id), 1);
  try {
    const tables = (await sql`SELECT tablename FROM pg_tables WHERE schemaname = current_schema()`) as { tablename: string }[];
    const rows = [];
    for (const t of tables) rows.push(...((await sql.unsafe(`SELECT * FROM ${quoteIdent(t.tablename)}`)) as unknown[]));
    return Buffer.from(JSON.stringify(rows));
  } finally {
    await sql.close();
  }
}
