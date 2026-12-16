import type { Database } from "bun:sqlite";
import { dbConfig, schemaName, type StoreKind } from "./config";
import { type ControlTables, controlOrm, type Orm, type TenantTables, tenantOrm } from "./orm";
import { connectPg, migratePg, pgClient, quoteIdent } from "./pg";
import { openStoreDb } from "./sqlite";

// Opens a store's database on the backend COREV_DATABASE_URL picks: the SQLite file, or
// the store's schema on PostgreSQL, migrated first either way.

export interface OpenedDb<T> {
  orm: Orm<T>;
  /** The SQLite file's handle; null on Postgres. */
  sqlite: Database | null;
  close(): Promise<void>;
}

async function open<T>(kind: StoreKind, id: string, file: string, legacy: string[], wrap: (src: never) => Orm<T>): Promise<OpenedDb<T>> {
  const cfg = dbConfig();
  if (!cfg) {
    const db = openStoreDb(file, kind, legacy);
    return { orm: wrap(db as never), sqlite: db, close: async () => db.close() };
  }
  // A worker is told its schema in the init message; everyone else derives it.
  const schema = kind === "tenant" && cfg.schema ? cfg.schema : schemaName(cfg, kind, id, file);
  await migratePg(cfg, schema, kind);
  const sql = pgClient(cfg, schema);
  return { orm: wrap(sql as never), sqlite: null, close: () => sql.close() };
}

/** Drops a deleted tenant's schema on PostgreSQL (its SQLite folder is removed by the caller). */
export async function dropTenantDb(id: string): Promise<void> {
  const cfg = dbConfig();
  if (!cfg) return;
  const schema = schemaName(cfg, "tenant", id);
  const sql = await connectPg(cfg, schema, 1);
  try {
    await sql.unsafe(`DROP SCHEMA IF EXISTS ${quoteIdent(schema)} CASCADE`);
  } finally {
    await sql.close();
  }
}

export const openTenantDb = (id: string, file: string, legacy: string[]): Promise<OpenedDb<TenantTables>> => open("tenant", id, file, legacy, tenantOrm);
export const openControlDb = (file: string, legacy: string[]): Promise<OpenedDb<ControlTables>> => open("control", "", file, legacy, controlOrm);
