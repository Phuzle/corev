// `bun run db:generate [name]`: after changing src/store/schema/{sqlite,pg}/*.ts, writes
// the next migration for each database (SQLite and Postgres, control and tenant) with
// drizzle-kit, then src/store/migrations/index.ts, which embeds the SQL in the binary.
// `--check` only checks that index.ts lists every migration folder (CI).
import { $ } from "bun";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dir = join(root, "src/store/migrations");
const TARGETS = [
  ["sqlite", "control"],
  ["sqlite", "tenant"],
  ["pg", "control"],
  ["pg", "tenant"],
] as const;

const args = process.argv.slice(2);
const check = args.includes("--check");
const name = args.find((a) => !a.startsWith("--"));

if (!check) {
  for (const [dialect, db] of TARGETS) {
    await $`bunx drizzle-kit generate --dialect=${dialect === "pg" ? "postgresql" : "sqlite"} --schema=${`src/store/schema/${dialect}/${db}.ts`} --out=${`src/store/migrations/${dialect}/${db}`} ${name ? [`--name=${name}`] : []}`.cwd(root);
  }
}

const lines = [
  "// Written by scripts/db-generate.ts: every drizzle-kit migration, embedded so the",
  "// compiled binary needs no files next to it. Don't edit by hand.",
  "",
];
const lists: string[] = [];
let n = 0;
for (const [dialect, db] of TARGETS) {
  const base = join(dir, dialect, db);
  const folders = existsSync(base) ? readdirSync(base).filter((f) => existsSync(join(base, f, "migration.sql"))).sort() : [];
  const items = folders.map((f) => {
    const v = `m${n++}`;
    lines.push(`import ${v} from "./${dialect}/${db}/${f}/migration.sql" with { type: "text" };`);
    return `  { name: ${JSON.stringify(f)}, sql: ${v} },`;
  });
  lists.push(`  ${dialect}_${db}: [\n${items.map((i) => `  ${i}`).join("\n")}\n  ],`);
}
lines.push("", "export interface Migration {", "  name: string;", "  sql: string;", "}", "", "export const MIGRATIONS: Record<\"sqlite_control\" | \"sqlite_tenant\" | \"pg_control\" | \"pg_tenant\", Migration[]> = {", ...lists, "};", "");
const out = lines.join("\n");
const file = join(dir, "index.ts");
if (check) {
  const now = existsSync(file) ? await Bun.file(file).text() : "";
  if (now !== out) {
    console.error("src/store/migrations/index.ts is out of date: run bun run db:generate");
    process.exit(1);
  }
} else writeFileSync(file, out);
