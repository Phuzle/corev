import type { Database } from "bun:sqlite";
import type { SQL } from "bun";

// A database's structure, read back from the database itself, for `corev db check`
// (drift against what the migrations build) and the schema tests. Names SQLite and
// Postgres make up (sqlite_autoindex_…, sequences) are left out.

export type Structure = Record<string, unknown>;

const BOOKKEEPING = new Set(["_migrations", "__drizzle_migrations"]);

export function sqliteStructure(db: Database): Structure {
  const tables = db.query("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string; sql: string }[];
  const out: Structure = {};
  for (const t of tables) {
    if (BOOKKEEPING.has(t.name)) continue;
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
      const cols = q(`PRAGMA index_xinfo("${i.name}")`)
        .filter((x) => x.key)
        .map((x) => `${x.name}${x.desc ? " desc" : ""}${x.coll !== "BINARY" ? ` ${x.coll}` : ""}`);
      // Unique constraints and primary keys get made-up names (sqlite_autoindex_…): compare them by columns.
      return { name: i.origin === "c" ? i.name : `(${i.origin})`, unique: !!i.unique, cols };
    });
    indexes.sort((a, b) => `${a.name}${a.cols}`.localeCompare(`${b.name}${b.cols}`));
    const fks = q(`PRAGMA foreign_key_list("${t.name}")`).map((f) => ({ table: f.table, from: f.from, to: f.to, onDelete: f.on_delete }));
    out[t.name] = { columns, indexes, fks, autoincrement: /AUTOINCREMENT/i.test(t.sql), checks: (t.sql.match(/CHECK\s*\(/gi) ?? []).length };
  }
  return out;
}

export async function pgStructure(sql: SQL, schema: string): Promise<Structure> {
  const cols = (await sql`
    SELECT table_name, column_name, data_type, is_nullable, column_default, is_identity, collation_name
    FROM information_schema.columns WHERE table_schema = ${schema} ORDER BY table_name, ordinal_position`) as any[];
  const idx = (await sql`SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = ${schema} ORDER BY tablename, indexname`) as any[];
  const cons = (await sql`
    SELECT c.relname AS table_name, k.conname, k.contype, pg_get_constraintdef(k.oid) AS def
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ${schema} ORDER BY c.relname, k.conname`) as any[];
  const out: Record<string, { columns: unknown[]; indexes: unknown[]; constraints: unknown[] }> = {};
  const table = (name: string) => (out[name] ??= { columns: [], indexes: [], constraints: [] });
  const strip = (s: string) => s.replaceAll(`"${schema}".`, "").replaceAll(`${schema}.`, "");
  for (const c of cols) {
    if (BOOKKEEPING.has(c.table_name)) continue;
    table(c.table_name).columns.push({ name: c.column_name, type: c.data_type, notNull: c.is_nullable === "NO", default: c.is_identity === "YES" ? "identity" : (c.column_default ?? null), collation: c.collation_name ?? null });
  }
  for (const i of idx) if (!BOOKKEEPING.has(i.tablename)) table(i.tablename).indexes.push({ name: i.indexname, def: strip(i.indexdef) });
  for (const k of cons) if (!BOOKKEEPING.has(k.table_name)) table(k.table_name).constraints.push({ name: k.conname, type: k.contype, def: strip(k.def) });
  return out;
}

/** What differs between `have` and `want`, as short lines ("table x: missing", "table y: columns differ"). */
export function diffStructure(have: Structure, want: Structure): string[] {
  const out: string[] = [];
  for (const t of Object.keys(want)) if (!(t in have)) out.push(`table ${t} is missing`);
  for (const t of Object.keys(have)) if (!(t in want)) out.push(`table ${t} isn't in corev's schema`);
  for (const t of Object.keys(want)) {
    if (!(t in have)) continue;
    const a = have[t] as Record<string, unknown>;
    const b = want[t] as Record<string, unknown>;
    for (const part of Object.keys(b)) if (JSON.stringify(a[part]) !== JSON.stringify(b[part])) out.push(`table ${t}: ${part} differ`);
  }
  return out;
}
