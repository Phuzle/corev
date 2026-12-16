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
 * Refuses a store whose applied migrations don't start like this build's list: one made
 * by a development build from before the migrations were squashed (or before Drizzle), or
 * one a newer corev has migrated further. `where` names the file or schema.
 */
export function checkApplied(applied: string[], known: Migration[], where: string) {
  const names = known.map((m) => m.name);
  const last = names.at(-1) ?? "";
  // Names start with their timestamp, so they sort by age.
  applied.forEach((n, i) => {
    if (n === names[i]) return;
    if (n > last) throw new Error(`${where} was written by a newer corev (migration ${n}; this build knows up to ${last})`);
    throw new Error(`${where} was made by an older development build: use a new data folder or reseed`);
  });
}

/** Opens control.db or a tenant.db and applies pending drizzle-kit migrations (src/store/migrations/sqlite/<kind>). */
export function openStoreDb(file: string, kind: StoreKind): Database {
  const db = create(file);
  try {
    migrateSqlite(db, file, kind);
  } catch (e) {
    // An open handle keeps the file locked on Windows.
    db.close();
    throw e;
  }
  return db;
}

export function migrateSqlite(db: Database, file: string, kind: StoreKind) {
  const list = MIGRATIONS[`sqlite_${kind}`];
  // `_migrations` was the runner corev used before Drizzle.
  if (hasTable(db, "_migrations")) checkApplied(["(before Drizzle)"], list, file);
  checkApplied(appliedSqlite(db), list, file);
  migrate(drizzle({ client: db }), journal(list));
}

/** Names of the drizzle-kit migrations a SQLite database has applied. */
export function appliedSqlite(db: Database): string[] {
  if (!hasTable(db, "__drizzle_migrations")) return [];
  return (db.query("SELECT name FROM __drizzle_migrations ORDER BY id").all() as { name: string | null }[]).map((r) => r.name ?? "");
}
