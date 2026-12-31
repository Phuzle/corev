import { afterAll, setDefaultTimeout } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEdition } from "../src/edition-ext";
import { paths } from "../src/paths";
import { setOutboundResolver } from "../src/policy/outbound";
import { dbConfig, defaultSchema, setSchemaHook } from "../src/store/config";
import { connectPg, quoteIdent } from "../src/store/pg";

// Preloaded before every test file (bunfig.toml): tests never touch the real
// ~/.config/corev, even before a test makes its own temp home.
process.env.COREV_HOME = mkdtempSync(join(tmpdir(), "corev-test-"));
// No test asks openrouter.ai for its prices, nor do the servers tests start.
process.env.COREV_PRICES_URL = "off";
// The outbound guard resolves every host name before a request. Host tests replace fetch and use
// names that don't exist (git.acme.dev): call them all public, so no test needs DNS. Tests of the
// guard pass their own resolver; private addresses are tested as IP literals.
setOutboundResolver(async () => ["93.184.215.14"]);
// Enterprise suites run with COREV_BUILD_EDITION=enterprise: load its code as src/main.ts does.
await loadEdition();
for (const k of ["COREV_MASTER_KEY", "COREV_MASTER_KEY_FILE", "COREV_WORKERS", "COREV_CONCURRENCY", "COREV_SANDBOXES"]) delete process.env[k];

// Many suites start real worker processes in their hooks, and a Bun process takes about a
// second to start on a Windows runner (more when it's busy), against ~0.2s elsewhere. Give
// tests and hooks there the headroom the 5s default leaves on macOS and Linux. This holds for
// the first file of a run (an Enterprise suite's own run has one); ci.yml sets it for all.
if (process.platform === "win32") setDefaultTimeout(60_000);

// With COREV_DATABASE_URL the suite runs on PostgreSQL. Each test home gets its own schemas,
// named from its folder, so suites don't see each other's data; the run's schemas are dropped
// at the end. Stores opened with their own config (test/store/postgres.test.ts) keep theirs.
if (process.env.COREV_DATABASE_URL) {
  const prefix = `cvs${Math.random().toString(36).slice(2, 8)}`;
  process.env.COREV_DATABASE_PREFIX = prefix;
  const home = () => createHash("sha256").update(paths.dir).digest("hex").slice(0, 10);
  setSchemaHook((kind, id, _file, cfg) => defaultSchema(cfg.prefix === prefix ? `${prefix}_${home()}` : cfg.prefix, kind, id));
  afterAll(async () => {
    const cfg = dbConfig();
    if (!cfg) return;
    const sql = await connectPg(cfg, "public", 1);
    try {
      const rows = (await sql`SELECT nspname FROM pg_namespace WHERE nspname LIKE ${`${prefix}\\_%`}`) as { nspname: string }[];
      for (const r of rows) await sql.unsafe(`DROP SCHEMA IF EXISTS ${quoteIdent(r.nspname)} CASCADE`);
      // The roles the tests' workers signed in with (src/store/roles.ts); their grants went with the schemas.
      const roles = (await sql`SELECT rolname FROM pg_roles WHERE rolname LIKE ${`${prefix}\\_%`}`) as { rolname: string }[];
      for (const r of roles) await sql.unsafe(`DROP ROLE IF EXISTS ${quoteIdent(r.rolname)}`);
    } finally {
      await sql.close();
    }
  });
}
