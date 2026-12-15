import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { StoreKind } from "./config";
import { type Migration, MIGRATIONS } from "./migrations";

/** drizzle-kit names a migration folder <YYYYMMDDHHMMSS>_<name>. */
export function migrationMillis(name: string): number {
  const d = name.slice(0, 14);
  return Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +d.slice(8, 10), +d.slice(10, 12), +d.slice(12, 14));
}

const journal = (list: Migration[]) => list.map((m) => ({ name: m.name, timestamp: migrationMillis(m.name), sql: m.sql }));

function create(file: string): Database {
  const fresh = file !== ":memory:" && !existsSync(file);
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new Database(file, { create: true, strict: true });
  try {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");
    if (fresh && process.platform !== "win32") chmodSync(file, 0o600);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

const hasTable = (db: Database, name: string) => !!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

/**
 * The numbered migration runner corev used before Drizzle (`_migrations`). It now
 * only brings a database made before Drizzle up to the baseline; tests still use it
 * for throwaway databases.
 */
function applyLegacy(db: Database, file: string, migrations: string[]) {
  db.exec("CREATE TABLE IF NOT EXISTS _migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)");
  const done = (db.query("SELECT MAX(version) AS v FROM _migrations").get() as { v: number | null }).v ?? 0;
  if (done > migrations.length) throw new Error(`${file} was written by a newer corev (schema ${done}, this build knows ${migrations.length})`);
  for (let v = done + 1; v <= migrations.length; v++) {
    db.transaction(() => {
      db.exec(migrations[v - 1]);
      db.query("INSERT INTO _migrations (version, applied_at) VALUES (?, ?)").run(v, Date.now());
    })();
  }
}

/** Opens a SQLite file and applies a plain list of migrations (`migrations[i]` is version i+1). */
export function openDb(file: string, migrations: string[]): Database {
  const db = create(file);
  try {
    applyLegacy(db, file, migrations);
  } catch (e) {
    // An open handle keeps the file locked on Windows.
    db.close();
    throw e;
  }
  return db;
}

/** How many migrations a store has applied: drizzle-kit ones, or the hand-written ones on a file not yet moved to Drizzle. */
export function schemaVersion(db: Database): number {
  if (hasTable(db, "__drizzle_migrations")) return (db.query("SELECT COUNT(*) AS n FROM __drizzle_migrations").get() as { n: number }).n;
  if (hasTable(db, "_migrations")) return (db.query("SELECT MAX(version) AS v FROM _migrations").get() as { v: number | null }).v ?? 0;
  return 0;
}

/** When the store's latest migration was applied (epoch ms), or null when none was. */
export function lastMigratedAt(db: Database): number | null {
  if (hasTable(db, "__drizzle_migrations")) {
    const r = db.query("SELECT applied_at FROM __drizzle_migrations ORDER BY id DESC LIMIT 1").get() as { applied_at: string | number | null } | null;
    const t = r?.applied_at == null ? NaN : typeof r.applied_at === "number" ? r.applied_at : Date.parse(r.applied_at);
    return Number.isFinite(t) ? t : null;
  }
  if (hasTable(db, "_migrations")) return (db.query("SELECT MAX(applied_at) AS t FROM _migrations").get() as { t: number | null }).t;
  return null;
}

/**
 * Opens control.db or a tenant.db and applies pending drizzle-kit migrations
 * (src/store/migrations/sqlite/<kind>). A file made before Drizzle is first brought
 * up to the last hand-written migration (`legacy`), whose schema is the Drizzle
 * baseline, and the baseline is recorded as applied instead of run.
 */
export function openStoreDb(file: string, kind: StoreKind, legacy: string[]): Database {
  const db = create(file);
  try {
    migrateSqlite(db, file, kind, legacy);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

export function migrateSqlite(db: Database, file: string, kind: StoreKind, legacy: string[]) {
  const list = MIGRATIONS[`sqlite_${kind}`];
  const d = drizzle({ client: db });
  if (hasTable(db, "_migrations") && !hasTable(db, "__drizzle_migrations")) {
    applyLegacy(db, file, legacy);
    // Records the baseline without running it: its tables are already there.
    migrate(d, journal(list.slice(0, 1)).map((m) => ({ ...m, sql: "SELECT 1" })));
  }
  migrate(d, journal(list));
}

/** Names of the drizzle-kit migrations a SQLite database has applied. */
export function appliedSqlite(db: Database): string[] {
  if (!hasTable(db, "__drizzle_migrations")) return [];
  return (db.query("SELECT name FROM __drizzle_migrations ORDER BY id").all() as { name: string | null }[]).map((r) => r.name ?? "");
}
