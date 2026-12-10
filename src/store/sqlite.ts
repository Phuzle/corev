import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Opens (creating if needed) a SQLite file and applies pending migrations.
 * `migrations[i]` is version i+1; never edit one that has shipped, add a new one.
 * Plain SQL only, so the same statements can move to Postgres later.
 */
export function openDb(file: string, migrations: string[]): Database {
  const fresh = file !== ":memory:" && !existsSync(file);
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new Database(file, { create: true, strict: true });
  try {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");
    if (fresh && process.platform !== "win32") chmodSync(file, 0o600);
    db.exec("CREATE TABLE IF NOT EXISTS _migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)");
    const done = (db.query("SELECT MAX(version) AS v FROM _migrations").get() as { v: number | null }).v ?? 0;
    if (done > migrations.length) throw new Error(`${file} was written by a newer corev (schema ${done}, this build knows ${migrations.length})`);
    for (let v = done + 1; v <= migrations.length; v++) {
      db.transaction(() => {
        db.exec(migrations[v - 1]);
        db.query("INSERT INTO _migrations (version, applied_at) VALUES (?, ?)").run(v, Date.now());
      })();
    }
  } catch (e) {
    // An open handle keeps the file locked on Windows.
    db.close();
    throw e;
  }
  return db;
}

export function schemaVersion(db: Database): number {
  return (db.query("SELECT MAX(version) AS v FROM _migrations").get() as { v: number | null }).v ?? 0;
}
