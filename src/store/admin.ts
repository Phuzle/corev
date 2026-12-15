import { Database } from "bun:sqlite";
import type { SQL } from "bun";
import { count, getTableName, is } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VERSION } from "../edition";
import { safeId } from "../paths";
import { type DbConfig, describeTarget, schemaName, type StoreKind } from "./config";
import { LEGACY_MIGRATIONS as CONTROL_LEGACY } from "./control";
import { diffStructure, pgStructure, sqliteStructure, type Structure } from "./introspect";
import { MIGRATIONS } from "./migrations";
import { type Orm, type OrmDb, SCHEMAS, controlOrm, tenantOrm } from "./orm";
import { appliedPg, connectPg, migratePg, quoteIdent, schemaExists } from "./pg";
import { appliedSqlite, openStoreDb } from "./sqlite";
import { LEGACY_MIGRATIONS as TENANT_LEGACY } from "./tenant";

// `corev db migrate`, `corev db check` and `corev backup`, for both backends. A
// backup is always SQLite files in the data folder's layout (control.db and
// tenants/<id>/tenant.db), whichever backend it came from: you can run corev on it
// directly, or load it into Postgres with `corev db migrate --from=<backup folder>`.
// Secrets in it stay sealed with each tenant's key; the master key isn't in it.

export interface StoreRef {
  kind: StoreKind;
  id: string;
}

export const storeLabel = (r: StoreRef) => (r.kind === "control" ? "control" : `tenant ${r.id}`);
const legacyFor = (k: StoreKind) => (k === "control" ? CONTROL_LEGACY : TENANT_LEGACY);

export function sqliteFile(dir: string, r: StoreRef): string {
  return r.kind === "control" ? join(dir, "control.db") : join(dir, "tenants", safeId(r.id), "tenant.db");
}

/** Tenant ids in a SQLite data folder's control.db, without changing it. */
export function sqliteTenantIds(dir: string): string[] {
  const file = sqliteFile(dir, { kind: "control", id: "" });
  if (!existsSync(file)) return [];
  const db = new Database(file, { readonly: true });
  try {
    if (!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tenants'").get()) return [];
    return (db.query("SELECT id FROM tenants ORDER BY position, created_at").all() as { id: string }[]).map((r) => r.id);
  } finally {
    db.close();
  }
}

export async function pgTenantIds(cfg: DbConfig): Promise<string[]> {
  const schema = schemaName(cfg, "control", "");
  const sql = await connectPg(cfg, schema, 1);
  try {
    if (!(await sql`SELECT 1 FROM information_schema.tables WHERE table_schema = ${schema} AND table_name = 'tenants'`).length) return [];
    return ((await sql`SELECT id FROM tenants ORDER BY position, created_at`) as { id: string }[]).map((r) => r.id);
  } finally {
    await sql.close();
  }
}

const refs = (ids: string[]): StoreRef[] => [{ kind: "control", id: "" }, ...ids.map((id) => ({ kind: "tenant" as const, id }))];

// ---------------------------------------------------------------- migrate

export interface MigrateReport {
  backend: "sqlite" | "postgres";
  where: string;
  stores: { store: string; applied: string[] }[];
}

/** Applies pending migrations to control and every tenant (what starting corev does, one store at a time). */
export async function migrateAll(cfg: DbConfig | null, dir: string): Promise<MigrateReport> {
  if (!cfg) {
    const stores = [];
    for (const r of refs(sqliteTenantIds(dir))) {
      const file = sqliteFile(dir, r);
      const before = existsSync(file) ? applied(file) : [];
      openStoreDb(file, r.kind, legacyFor(r.kind)).close();
      stores.push({ store: storeLabel(r), applied: applied(file).filter((n) => !before.includes(n)) });
    }
    return { backend: "sqlite", where: dir, stores };
  }
  const stores = [{ store: "control", applied: (await migratePg(cfg, schemaName(cfg, "control", ""), "control")).applied }];
  for (const id of await pgTenantIds(cfg)) stores.push({ store: `tenant ${id}`, applied: (await migratePg(cfg, schemaName(cfg, "tenant", id), "tenant")).applied });
  return { backend: "postgres", where: describeTarget(cfg), stores };
}

function applied(file: string): string[] {
  const db = new Database(file, { readonly: true });
  try {
    return appliedSqlite(db);
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------- check

export interface StoreCheck {
  store: string;
  /** File or schema. */
  where: string;
  exists: boolean;
  applied: number;
  pending: string[];
  drift: string[];
}

export interface CheckReport {
  ok: boolean;
  backend: "sqlite" | "postgres";
  where: string;
  server?: { version: string; tls: string; latencyMs: number };
  stores: StoreCheck[];
  error?: string;
}

/** Connection, server version, TLS, latency, and for each store its pending migrations and any drift from corev's schema. */
export async function checkDatabase(cfg: DbConfig | null, dir: string): Promise<CheckReport> {
  if (!cfg) {
    const want: Partial<Record<StoreKind, Structure>> = {};
    const expected = (k: StoreKind) => {
      if (!want[k]) {
        const mem = openStoreDb(":memory:", k, legacyFor(k));
        want[k] = sqliteStructure(mem);
        mem.close();
      }
      return want[k]!;
    };
    const stores: StoreCheck[] = [];
    for (const r of refs(sqliteTenantIds(dir))) {
      const file = sqliteFile(dir, r);
      if (!existsSync(file)) {
        stores.push({ store: storeLabel(r), where: file, exists: false, applied: 0, pending: MIGRATIONS[`sqlite_${r.kind}`].map((m) => m.name), drift: [] });
        continue;
      }
      const db = new Database(file, { readonly: true });
      try {
        const done = appliedSqlite(db);
        const pending = MIGRATIONS[`sqlite_${r.kind}`].map((m) => m.name).filter((n) => !done.includes(n));
        stores.push({ store: storeLabel(r), where: file, exists: true, applied: done.length, pending, drift: pending.length ? [] : diffStructure(sqliteStructure(db), expected(r.kind)) });
      } finally {
        db.close();
      }
    }
    return { ok: stores.every((s) => s.exists && !s.pending.length && !s.drift.length), backend: "sqlite", where: dir, stores };
  }

  const where = describeTarget(cfg);
  let sql: SQL;
  try {
    sql = await connectPg(cfg, schemaName(cfg, "control", ""), 1);
  } catch (e) {
    return { ok: false, backend: "postgres", where, stores: [], error: (e as Error).message };
  }
  try {
    const t0 = performance.now();
    for (let i = 0; i < 3; i++) await sql`SELECT 1`;
    const latencyMs = Math.round(((performance.now() - t0) / 3) * 100) / 100;
    const version = String(((await sql`SHOW server_version`) as { server_version: string }[])[0]?.server_version ?? "?");
    const ssl = ((await sql`SELECT ssl, version FROM pg_stat_ssl WHERE pid = pg_backend_pid()`) as { ssl: boolean; version: string | null }[])[0];
    const tls = ssl?.ssl ? `${ssl.version ?? "TLS"} (sslmode=${cfg.sslmode})` : `off (sslmode=${cfg.sslmode})`;

    // What the migrations build, in a scratch schema dropped afterwards.
    const want: Partial<Record<StoreKind, Structure>> = {};
    const expected = async (k: StoreKind) => {
      if (want[k]) return want[k]!;
      const scratch = `${cfg.prefix}_check_${Math.random().toString(36).slice(2, 10)}`;
      try {
        await migratePg(cfg, scratch, k);
        want[k] = await pgStructure(sql, scratch);
      } finally {
        await sql.unsafe(`DROP SCHEMA IF EXISTS ${quoteIdent(scratch)} CASCADE`);
      }
      return want[k]!;
    };

    const ids = (await schemaExists(sql, schemaName(cfg, "control", ""))) ? await pgTenantIds(cfg) : [];
    const stores: StoreCheck[] = [];
    for (const r of refs(ids)) {
      const schema = schemaName(cfg, r.kind, r.id);
      const exists = await schemaExists(sql, schema);
      const done = exists ? await appliedPg(sql, schema) : [];
      const pending = MIGRATIONS[`pg_${r.kind}`].map((m) => m.name).filter((n) => !done.includes(n));
      const drift = exists && !pending.length ? diffStructure(await pgStructure(sql, schema), await expected(r.kind)) : [];
      stores.push({ store: storeLabel(r), where: `schema ${schema}`, exists, applied: done.length, pending, drift });
    }
    return { ok: stores.every((s) => s.exists && !s.pending.length && !s.drift.length), backend: "postgres", where, server: { version, tls, latencyMs }, stores };
  } catch (e) {
    return { ok: false, backend: "postgres", where, stores: [], error: (e as Error).message };
  } finally {
    await sql.close();
  }
}

// ---------------------------------------------------------------- copy

/** Table names in an order that puts every table after the ones it references. */
export function tableOrder(kind: StoreKind): string[] {
  const tables = Object.values(SCHEMAS.sqlite[kind]).filter((t) => is(t, SQLiteTable)) as SQLiteTable[];
  const deps = new Map(tables.map((t) => [getTableName(t), getTableConfig(t).foreignKeys.map((f) => getTableName(f.reference().foreignTable))]));
  const out: string[] = [];
  const visit = (n: string) => {
    if (out.includes(n)) return;
    for (const d of deps.get(n) ?? []) if (d !== n) visit(d);
    out.push(n);
  };
  for (const n of [...deps.keys()].sort()) visit(n);
  return out;
}

const BATCH_PARAMS = 30_000;

/** Copies every row of every table from one store to another (an empty one) and returns the row counts. */
async function copyRows(kind: StoreKind, read: OrmDb, src: Orm<any>, dst: Orm<any>): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  await dst.tx(async (w) => {
    for (const name of tableOrder(kind)) {
      const s = src.t[name];
      const d = dst.t[name];
      const cols = Object.keys(getTableConfig(SCHEMAS.sqlite[kind][name as never] as SQLiteTable).columns).length || 1;
      const size = Math.max(1, Math.min(500, Math.floor(BATCH_PARAMS / cols)));
      const pk = getTableConfig(SCHEMAS.sqlite[kind][name as never] as SQLiteTable);
      const order = [...pk.columns.filter((c) => c.primary).map((c) => s[c.name]), ...pk.primaryKeys.flatMap((p) => p.columns.map((c) => s[c.name]))];
      let n = 0;
      for (;;) {
        const rows = await read.select().from(s).orderBy(...(order.length ? order : [s[pk.columns[0].name]])).limit(size).offset(n);
        if (!rows.length) break;
        await w.insert(d).values(rows);
        n += rows.length;
        if (rows.length < size) break;
      }
      counts[name] = n;
    }
  });
  return counts;
}

async function rowCounts(kind: StoreKind, o: Orm<any>): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const name of tableOrder(kind)) out[name] = Number((await o.db.select({ n: count() }).from(o.t[name]))[0]?.n ?? 0);
  return out;
}

/** Postgres identity columns don't move when ids are inserted: start them after the copied rows. */
async function resetIdentities(sql: SQL, schema: string) {
  const rows = (await sql`SELECT table_name FROM information_schema.columns WHERE table_schema = ${schema} AND column_name = 'id' AND is_identity = 'YES'`) as { table_name: string }[];
  for (const { table_name } of rows) {
    const t = `${quoteIdent(schema)}.${quoteIdent(table_name)}`;
    await sql.unsafe(`SELECT setval(pg_get_serial_sequence('${t.replace(/'/g, "''")}', 'id'), COALESCE((SELECT MAX(id) FROM ${t}), 0) + 1, false)`);
  }
}

const ormFor = (kind: StoreKind, src: Database | SQL) => (kind === "control" ? controlOrm(src) : tenantOrm(src)) as Orm<any>;

/** Reads a Postgres schema inside one REPEATABLE READ, read-only transaction, so a backup sees one moment. */
async function snapshot<R>(o: Orm<any>, fn: (db: OrmDb) => Promise<R>): Promise<R> {
  if (o.dialect !== "postgres") return fn(o.db);
  return (o.db as unknown as { transaction<T>(f: (tx: OrmDb) => Promise<T>, c: object): Promise<T> }).transaction(fn, { isolationLevel: "repeatable read", accessMode: "read only" });
}

// ---------------------------------------------------------------- backup

export interface BackupReport {
  dir: string;
  backend: "sqlite" | "postgres";
  stores: { store: string; file: string; rows: Record<string, number> }[];
}

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

/** Writes a consistent copy of control and every tenant as SQLite files under `out` (default <data>/backups/<time>). */
export async function backup(cfg: DbConfig | null, dir: string, out = join(dir, "backups", stamp())): Promise<BackupReport> {
  if (existsSync(join(out, "control.db"))) throw new Error(`${out} already has a backup in it`);
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const stores: BackupReport["stores"] = [];

  if (!cfg) {
    for (const r of refs(sqliteTenantIds(dir))) {
      const from = sqliteFile(dir, r);
      if (!existsSync(from)) continue;
      const to = sqliteFile(out, r);
      mkdirSync(join(to, ".."), { recursive: true, mode: 0o700 });
      const db = new Database(from);
      try {
        // VACUUM INTO writes a consistent copy while corev keeps running.
        db.exec(`VACUUM INTO '${to.replace(/'/g, "''")}'`);
      } finally {
        db.close();
      }
      if (process.platform !== "win32") chmodSync(to, 0o600);
      const copy = new Database(to, { readonly: true });
      try {
        stores.push({ store: storeLabel(r), file: to, rows: await rowCounts(r.kind, ormFor(r.kind, copy)) });
      } finally {
        copy.close();
      }
    }
  } else {
    const check = await checkDatabase(cfg, dir);
    if (check.error) throw new Error(check.error);
    const behind = check.stores.filter((s) => s.exists && s.pending.length);
    if (behind.length) throw new Error(`${behind.map((s) => s.store).join(", ")} ${behind.length === 1 ? "has" : "have"} pending migrations: run corev db migrate first`);
    for (const r of refs(await pgTenantIds(cfg))) {
      const schema = schemaName(cfg, r.kind, r.id);
      const sql = await connectPg(cfg, schema, 1);
      const to = sqliteFile(out, r);
      const file = openStoreDb(to, r.kind, legacyFor(r.kind));
      try {
        const src = ormFor(r.kind, sql);
        const rows = await snapshot(src, (read) => copyRows(r.kind, read, src, ormFor(r.kind, file)));
        stores.push({ store: storeLabel(r), file: to, rows });
      } finally {
        file.close();
        await sql.close();
      }
    }
  }

  const manifest = {
    corev: VERSION,
    created_at: new Date().toISOString(),
    backend: cfg ? "postgres" : "sqlite",
    source: cfg ? describeTarget(cfg) : dir,
    note: "SQLite files in corev's data folder layout. Secrets stay sealed with each tenant's key; keep master.key (or COREV_MASTER_KEY) separately, it isn't in here.",
    stores: stores.map((s) => ({ store: s.store, file: s.file.slice(out.length + 1), rows: s.rows })),
  };
  writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  return { dir: out, backend: cfg ? "postgres" : "sqlite", stores };
}

// ---------------------------------------------------------------- SQLite → Postgres

export interface CopyReport {
  from: string;
  to: string;
  stores: { store: string; schema: string; rows: Record<string, number> }[];
}

/**
 * Copies a SQLite data folder (or a backup) into Postgres: control and every tenant,
 * each into its own empty schema, and checks the row counts. Keeps the SQLite files.
 */
export async function copySqliteToPg(cfg: DbConfig, from: string): Promise<CopyReport> {
  if (!existsSync(sqliteFile(from, { kind: "control", id: "" }))) throw new Error(`no control.db in ${from}`);
  const stores: CopyReport["stores"] = [];
  const all = refs(sqliteTenantIds(from));
  // Check every target first, so a copy doesn't stop halfway on data that's already there.
  for (const r of all) {
    const schema = schemaName(cfg, r.kind, r.id);
    await migratePg(cfg, schema, r.kind);
    const sql = await connectPg(cfg, schema, 1);
    try {
      const counts = await rowCounts(r.kind, ormFor(r.kind, sql));
      const full = Object.entries(counts).find(([, n]) => n > 0);
      if (full) throw new Error(`schema ${schema} already has data (${full[0]}: ${full[1]} rows); corev copies into empty schemas only`);
    } finally {
      await sql.close();
    }
  }
  for (const r of all) {
    const file = sqliteFile(from, r);
    if (!existsSync(file)) continue;
    const schema = schemaName(cfg, r.kind, r.id);
    const src = openStoreDb(file, r.kind, legacyFor(r.kind));
    const sql = await connectPg(cfg, schema, 1);
    try {
      const s = ormFor(r.kind, src);
      const d = ormFor(r.kind, sql);
      const rows = await copyRows(r.kind, s.db, s, d);
      await resetIdentities(sql, schema);
      const there = await rowCounts(r.kind, d);
      const off = Object.keys(rows).filter((t) => rows[t] !== there[t]);
      if (off.length) throw new Error(`row counts differ after copying ${storeLabel(r)}: ${off.join(", ")}`);
      stores.push({ store: storeLabel(r), schema, rows });
    } finally {
      src.close();
      await sql.close();
    }
  }
  return { from, to: describeTarget(cfg), stores };
}
