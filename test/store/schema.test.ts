import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { getTableName, is } from "drizzle-orm";
import { getTableConfig as pgConfig, PgTable } from "drizzle-orm/pg-core";
import { getTableConfig as sqliteConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MIGRATIONS } from "../../src/store/migrations";
import * as pgControl from "../../src/store/schema/pg/control";
import * as pgTenant from "../../src/store/schema/pg/tenant";
import * as sqliteControl from "../../src/store/schema/sqlite/control";
import * as sqliteTenant from "../../src/store/schema/sqlite/tenant";
import { appliedSqlite, openStoreDb } from "../../src/store/sqlite";

// The SQLite and Postgres schemas must describe the same tables, and starting corev applies
// the drizzle-kit migrations once, refusing a database this build can't migrate.

const sqlText = (s: unknown): string => {
  const q = s as { queryChunks?: unknown[] } | undefined;
  if (!q?.queryChunks) return String(s);
  return q.queryChunks
    .map((c: any): string => (c?.queryChunks ? sqlText(c) : c && typeof c === "object" && "value" in c ? (Array.isArray(c.value) ? c.value.join("") : String(c.value)) : c && typeof c === "object" && "name" in c ? c.name : String(c)))
    .join("");
};

/** One schema module described without dialect: integer/bigint are "int", custom types by their SQL. */
function describeSchema(mod: Record<string, unknown>, dialect: "sqlite" | "pg") {
  const out: Record<string, unknown> = {};
  for (const v of Object.values(mod)) {
    if (!(dialect === "sqlite" ? is(v, SQLiteTable) : is(v, PgTable))) continue;
    const c = (dialect === "sqlite" ? sqliteConfig(v as never) : pgConfig(v as never)) as any;
    const type = (col: any) => {
      const sqlType = String(col.getSQLType()).toLowerCase();
      if (/^(integer|bigint)/.test(sqlType)) return "int";
      // SQLite's REAL is 64-bit; PostgreSQL's is 32.
      if (sqlType === (dialect === "sqlite" ? "real" : "double precision")) return "float";
      if (/collate nocase/.test(sqlType)) return "text nocase";
      return sqlType;
    };
    out[getTableName(v as never)] = {
      columns: c.columns.map((col: any) => ({ name: col.name, type: type(col), notNull: col.notNull, default: col.default ?? null, primary: col.primary, identity: !!(col.autoIncrement || col.generatedIdentity) })),
      primaryKeys: c.primaryKeys.map((p: any) => p.columns.map((x: any) => x.name)),
      indexes: c.indexes.map((i: any) => ({ name: i.config.name, unique: !!i.config.unique, on: i.config.columns.map((x: any) => (x.name ? `${x.name}${x.indexConfig?.order === "desc" ? " desc" : ""}` : sqlText(x).replace(/"/g, "").toLowerCase())) })).sort((a: any, b: any) => a.name.localeCompare(b.name)),
      uniques: c.uniqueConstraints.map((u: any) => ({ name: u.name, on: u.columns.map((x: any) => x.name) })),
      foreignKeys: c.foreignKeys.map((f: any) => {
        const r = f.reference();
        return { from: r.columns.map((x: any) => x.name), table: getTableName(r.foreignTable), to: r.foreignColumns.map((x: any) => x.name), onDelete: f.onDelete ?? "no action" };
      }),
      checks: c.checks.map((k: any) => k.name).sort(),
    };
  }
  return out;
}

describe("the SQLite and Postgres schemas", () => {
  test("control: same tables, columns, nullability, defaults, keys and indexes", () => {
    expect(describeSchema(pgControl, "pg")).toEqual(describeSchema(sqliteControl, "sqlite"));
  });
  test("tenant: same tables, columns, nullability, defaults, keys and indexes", () => {
    expect(describeSchema(pgTenant, "pg")).toEqual(describeSchema(sqliteTenant, "sqlite"));
  });
});

describe("migrations on start", () => {
  const dir = mkdtempSync(join(tmpdir(), "corev-migrations-"));
  for (const kind of ["control", "tenant"] as const) {
    const list = MIGRATIONS[`sqlite_${kind}`];

    test(`${kind}: a new file gets every migration once, and keeps its rows when opened again`, () => {
      const file = join(dir, `${kind}-new.db`);
      const db = openStoreDb(file, kind);
      expect(appliedSqlite(db)).toEqual(list.map((m) => m.name));
      db.query("INSERT INTO audit (at, actor, action) VALUES (1, 'a', 'b')").run();
      db.close();
      const again = openStoreDb(file, kind);
      try {
        expect(appliedSqlite(again)).toHaveLength(list.length);
        expect(again.query("SELECT COUNT(*) AS n FROM audit").get()).toEqual({ n: 1 });
      } finally {
        again.close();
      }
    });

    test(`${kind}: a file from a development build before the squash is refused, and left alone`, () => {
      const file = join(dir, `${kind}-old.db`);
      const db = openStoreDb(file, kind);
      db.query("UPDATE __drizzle_migrations SET name = '20260101000000_baseline' WHERE id = 1").run();
      db.close();
      expect(() => openStoreDb(file, kind)).toThrow(`${file} was made by an older development build: use a new data folder or reseed`);
      expect(existsSync(file)).toBe(true);
    });

    test(`${kind}: a file from before Drizzle is refused the same way`, () => {
      const file = join(dir, `${kind}-pre.db`);
      const db = new Database(file);
      db.exec("CREATE TABLE _migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL); CREATE TABLE audit (id INTEGER PRIMARY KEY)");
      db.close();
      expect(() => openStoreDb(file, kind)).toThrow("made by an older development build");
    });

    test(`${kind}: a file a newer corev migrated further is refused`, () => {
      const file = join(dir, `${kind}-newer.db`);
      const db = openStoreDb(file, kind);
      db.query("INSERT INTO __drizzle_migrations (hash, created_at, name) VALUES ('', 0, '99991231000000_next')").run();
      db.close();
      expect(() => openStoreDb(file, kind)).toThrow(/newer corev \(migration 99991231000000_next/);
    });
  }
});
