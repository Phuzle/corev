import type { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { getTableName, is } from "drizzle-orm";
import { getTableConfig as pgConfig, PgTable } from "drizzle-orm/pg-core";
import { getTableConfig as sqliteConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LEGACY_MIGRATIONS as CONTROL_LEGACY } from "../../src/store/control";
import * as pgControl from "../../src/store/schema/pg/control";
import * as pgTenant from "../../src/store/schema/pg/tenant";
import * as sqliteControl from "../../src/store/schema/sqlite/control";
import * as sqliteTenant from "../../src/store/schema/sqlite/tenant";
import { appliedSqlite, openDb, openStoreDb } from "../../src/store/sqlite";
import { LEGACY_MIGRATIONS as TENANT_LEGACY } from "../../src/store/tenant";

// The SQLite and Postgres schemas must describe the same tables, and the Drizzle
// baseline must equal what the hand-written migrations built before it.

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

/** A SQLite database's structure from its pragmas, without names SQLite makes up. */
function introspect(db: Database) {
  const tables = (db.query("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('_migrations', '__drizzle_migrations') ORDER BY name").all() as { name: string; sql: string }[]);
  const out: Record<string, unknown> = {};
  for (const t of tables) {
    const q = (s: string) => db.query(s).all() as any[];
    const columns = q(`PRAGMA table_xinfo("${t.name}")`).map((c) => ({
      name: c.name,
      type: String(c.type).toUpperCase(),
      notNull: !!c.notnull,
      default: c.dflt_value === null ? null : String(c.dflt_value).replace(/^'(.*)'$/, "$1"),
      pk: c.pk,
      nocase: new RegExp(`[\`"]?${c.name}[\`"]?\\s+text[^,]*COLLATE NOCASE`, "i").test(t.sql),
    }));
    const indexes = q(`PRAGMA index_list("${t.name}")`).map((i) => {
      const cols = q(`PRAGMA index_xinfo("${i.name}")`).filter((x) => x.key).map((x) => `${x.name}${x.desc ? " desc" : ""}${x.coll !== "BINARY" ? ` ${x.coll}` : ""}`);
      // Unique constraints and primary keys get made-up names (sqlite_autoindex_…); compare them by columns.
      return { name: i.origin === "c" ? i.name : `(${i.origin})`, unique: !!i.unique, cols };
    });
    indexes.sort((a, b) => `${a.name}${a.cols}`.localeCompare(`${b.name}${b.cols}`));
    const fks = q(`PRAGMA foreign_key_list("${t.name}")`).map((f) => ({ table: f.table, from: f.from, to: f.to, onDelete: f.on_delete }));
    out[t.name] = { columns, indexes, fks, autoincrement: /AUTOINCREMENT/i.test(t.sql), checks: (t.sql.match(/CHECK\s*\(/gi) ?? []).length };
  }
  return out;
}

describe("the Drizzle baseline", () => {
  const dir = mkdtempSync(join(tmpdir(), "corev-baseline-"));
  for (const [kind, legacy] of [["control", CONTROL_LEGACY], ["tenant", TENANT_LEGACY]] as const) {
    test(`${kind}: builds the same database as the hand-written migrations`, () => {
      const old = openDb(join(dir, `${kind}-legacy.db`), legacy);
      const fresh = openStoreDb(join(dir, `${kind}-fresh.db`), kind, legacy);
      try {
        expect(introspect(fresh)).toEqual(introspect(old));
      } finally {
        old.close();
        fresh.close();
      }
    });

    test(`${kind}: a database made before Drizzle keeps its rows and records the baseline`, () => {
      const file = join(dir, `${kind}-upgrade.db`);
      const old = openDb(file, legacy);
      if (kind === "tenant") old.query("INSERT INTO kv (key, value, updated_at) VALUES ('k', '\"v\"', 1)").run();
      else old.query("INSERT INTO settings (key, value, updated_at) VALUES ('k', '\"v\"', 1)").run();
      old.query("INSERT INTO audit (at, actor, action) VALUES (1, 'a', 'b')").run();
      old.close();
      for (let i = 0; i < 2; i++) {
        const db = openStoreDb(file, kind, legacy);
        try {
          expect(appliedSqlite(db)).toHaveLength(1);
          expect(db.query(`SELECT value FROM ${kind === "tenant" ? "kv" : "settings"} WHERE key = 'k'`).get()).toEqual({ value: '"v"' });
          // AUTOINCREMENT carries on from the old rows.
          db.query("INSERT INTO audit (at, actor, action) VALUES (2, 'a', 'b')").run();
          expect((db.query("SELECT MAX(id) AS n FROM audit").get() as { n: number }).n).toBe(2 + i);
        } finally {
          db.close();
        }
      }
    });

    test(`${kind}: an older database is brought up to the baseline first`, () => {
      const file = join(dir, `${kind}-older.db`);
      openDb(file, legacy.slice(0, 1)).close();
      const db = openStoreDb(file, kind, legacy);
      const ref = openDb(join(dir, `${kind}-ref.db`), legacy);
      try {
        expect(introspect(db)).toEqual(introspect(ref));
      } finally {
        db.close();
        ref.close();
      }
    });
  }
});
