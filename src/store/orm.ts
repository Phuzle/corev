import { AsyncLocalStorage } from "node:async_hooks";
import { Database } from "bun:sqlite";
import type { SQL } from "bun";
import { drizzle as pgDrizzle } from "drizzle-orm/bun-sql";
import { drizzle as sqliteDrizzle, type SQLiteBunDatabase } from "drizzle-orm/bun-sqlite";
import { type SQL as SQLExpr, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import * as pgControl from "./schema/pg/control";
import * as pgTenant from "./schema/pg/tenant";
import * as sqliteControl from "./schema/sqlite/control";
import * as sqliteTenant from "./schema/sqlite/tenant";

// The handle store modules use, the same for SQLite and Postgres. Store code is
// written once, against the SQLite table types (the Postgres schema has the same
// tables, columns and TS types; test/store/schema.test.ts keeps them in step), and
// only uses what both drivers run: `await` on a query builder, .returning(),
// onConflictDoUpdate/DoNothing, and tx(). Never the SQLite-only sync .get()/.all()/.run().

export type ControlTables = typeof sqliteControl;
export type TenantTables = typeof sqliteTenant;
export type OrmDb = SQLiteBunDatabase;
export type Dialect = "sqlite" | "postgres";

export interface Orm<T> {
  readonly dialect: Dialect;
  readonly db: OrmDb;
  readonly t: T;
  /** Runs fn in one transaction. */
  tx<R>(fn: (db: OrmDb) => Promise<R>): Promise<R>;
}

/**
 * bun:sqlite transactions are synchronous, so an async one is BEGIN … COMMIT on the
 * connection, one at a time per database. A call from inside a transaction joins it; every
 * other one waits its turn. Joining whatever is open would let two read before either writes
 * (two admins could remove each other), and undo one with the other's ROLLBACK.
 */
function sqliteOrm<T>(raw: Database, t: T): Orm<T> {
  const db = sqliteDrizzle({ client: raw });
  const inside = new AsyncLocalStorage<{ open: boolean }>();
  let chain: Promise<unknown> = Promise.resolve();
  return {
    dialect: "sqlite",
    db,
    t,
    tx(fn) {
      if (inside.getStore()?.open) return fn(db);
      const run = chain.then(async () => {
        const me = { open: true };
        raw.exec("BEGIN IMMEDIATE");
        try {
          const out = await inside.run(me, () => fn(db));
          // From here, work fn left running starts its own.
          me.open = false;
          raw.exec("COMMIT");
          return out;
        } catch (e) {
          me.open = false;
          if (raw.inTransaction) raw.exec("ROLLBACK");
          throw e;
        }
      });
      chain = run.catch(() => {});
      return run;
    },
  };
}

function pgOrm<T>(sql: SQL, t: unknown): Orm<T> {
  const db = pgDrizzle({ client: sql }) as unknown as OrmDb;
  return {
    dialect: "postgres",
    db,
    t: t as T,
    tx: (fn) => (db as unknown as { transaction<R>(f: (tx: OrmDb) => Promise<R>): Promise<R> }).transaction((tx) => fn(tx)),
  };
}

const sqliteCache = new WeakMap<Database, Orm<unknown>>();

/** A tenant database's handle: from an open tenant.db, or a Postgres client on the tenant's schema. */
export function tenantOrm(src: Database | SQL | Orm<TenantTables>): Orm<TenantTables> {
  if ("tx" in src && "t" in src) return src;
  if (isSqlite(src)) {
    let o = sqliteCache.get(src);
    if (!o) sqliteCache.set(src, (o = sqliteOrm(src, sqliteTenant)));
    return o as Orm<TenantTables>;
  }
  return pgOrm(src as SQL, pgTenant);
}

/** The control database's handle. */
export function controlOrm(src: Database | SQL | Orm<ControlTables>): Orm<ControlTables> {
  if ("tx" in src && "t" in src) return src;
  if (isSqlite(src)) {
    let o = sqliteCache.get(src);
    if (!o) sqliteCache.set(src, (o = sqliteOrm(src, sqliteControl)));
    return o as Orm<ControlTables>;
  }
  return pgOrm(src as SQL, pgControl);
}

const isSqlite = (x: unknown): x is Database => x instanceof Database;

type KeyedTable = TenantTables["agents"];

/** Inserts or replaces a row of an { id, data, updated_at } table (agents, connectors, host accounts…). */
export async function upsertKeyed(o: Orm<unknown>, table: KeyedTable, id: string, data: unknown, db: OrmDb = o.db): Promise<void> {
  const row = { id, data: JSON.stringify(data), updated_at: Date.now() };
  await db.insert(table).values(row).onConflictDoUpdate({ target: table.id, set: { data: row.data, updated_at: row.updated_at } });
}

/** A top-level string field of a JSON text column, as SQL text (null when missing). `key` is a constant, never input. */
export function jsonText(o: Orm<unknown>, column: SQLiteColumn, key: string): SQLExpr<string | null> {
  if (!/^\w+$/.test(key)) throw new Error(`bad JSON key "${key}"`);
  return o.dialect === "postgres" ? sql<string | null>`(${column}::jsonb ->> ${sql.raw(`'${key}'`)})` : sql<string | null>`json_extract(${column}, ${sql.raw(`'$.${key}'`)})`;
}

/** Tables of a schema module, for code that walks all of them (backup, copy, check). */
export const SCHEMAS = {
  sqlite: { control: sqliteControl, tenant: sqliteTenant },
  pg: { control: pgControl, tenant: pgTenant },
} as const;
