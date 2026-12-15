import { resolve } from "node:path";
import { paths } from "../paths";
import { backup, checkDatabase, copySqliteToPg, migrateAll } from "../store/admin";
import { dbConfig, describeTarget, redact } from "../store/config";

const HELP = `corev db and corev backup: the database corev keeps its data in.

Usage:
  corev db migrate                  apply pending migrations to control and every workspace
  corev db migrate --from=sqlite    copy the SQLite data folder into PostgreSQL ($COREV_DATABASE_URL)
  corev db migrate --from=<folder>  the same from another folder, such as a backup
  corev db check [--json]           connection, TLS, server version, latency, pending migrations, drift
  corev backup [--out=<folder>]     a consistent copy of everything, as SQLite files
                                    (default ${paths.dir}/backups/<time>)

Without COREV_DATABASE_URL corev uses SQLite files in ${paths.dir}.
With it (postgres://user:password@host:5432/database) it uses PostgreSQL, one schema per
workspace. Also: COREV_DATABASE_SSLMODE, COREV_DATABASE_CA_FILE, COREV_DATABASE_PASSWORD_FILE,
COREV_DATABASE_PREFIX, COREV_DATABASE_POOL, COREV_DATABASE_CONNECT_TIMEOUT.
Backups have no keys in them: keep master.key (or COREV_MASTER_KEY) safe separately.`;

function flag(args: string[], name: string): string | undefined {
  const a = args.find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  return a === undefined ? undefined : a.includes("=") ? a.slice(a.indexOf("=") + 1) : "";
}

/** `corev db …` and `corev backup …`; returns the exit code. */
export async function runDbCli(cmd: "db" | "backup", args: string[]): Promise<number> {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(HELP);
    return 0;
  }
  try {
    const cfg = dbConfig();
    if (cmd === "backup") {
      const out = flag(args, "out");
      const r = await backup(cfg, paths.dir, out ? resolve(out) : undefined);
      for (const s of r.stores) console.log(`${s.store}: ${Object.values(s.rows).reduce((a, b) => a + b, 0)} rows`);
      console.log(`backup written to ${r.dir} (keep master.key separately: it isn't in the backup)`);
      return 0;
    }
    const sub = args[0];
    if (sub === "migrate") {
      const from = flag(args, "from");
      if (from !== undefined) {
        if (!cfg) throw new Error("set COREV_DATABASE_URL to the PostgreSQL database to copy into");
        const r = await copySqliteToPg(cfg, !from || from === "sqlite" ? paths.dir : resolve(from));
        for (const s of r.stores) console.log(`${s.store} → schema ${s.schema}: ${Object.values(s.rows).reduce((a, b) => a + b, 0)} rows, counts match`);
        console.log(`copied ${r.from} into ${r.to}. The SQLite files are still there; delete them once corev runs on PostgreSQL.`);
        return 0;
      }
      const r = await migrateAll(cfg, paths.dir);
      for (const s of r.stores) console.log(`${s.store}: ${s.applied.length ? `applied ${s.applied.join(", ")}` : "up to date"}`);
      return 0;
    }
    if (sub === "check") {
      const r = await checkDatabase(cfg, paths.dir);
      if (args.includes("--json")) console.log(JSON.stringify(r, null, 2));
      else {
        console.log(`backend   ${r.backend} (${r.where})`);
        if (r.server) console.log(`server    PostgreSQL ${r.server.version}, TLS ${r.server.tls}, ${r.server.latencyMs} ms a round trip`);
        if (r.error) console.log(`error     ${r.error}`);
        for (const s of r.stores) {
          const state = !s.exists ? "missing (created on first start)" : s.pending.length ? `${s.pending.length} pending: ${s.pending.join(", ")}` : s.drift.length ? `drift: ${s.drift.join("; ")}` : `up to date (${s.applied} migrations)`;
          console.log(`${s.store.padEnd(9)} ${state}  [${s.where}]`);
        }
        console.log(r.ok ? "ok" : "needs attention");
      }
      return r.ok ? 0 : 1;
    }
    console.error(sub ? `unknown: corev db ${sub} (corev db --help)` : HELP);
    return 2;
  } catch (e) {
    const cfg = (() => {
      try {
        return dbConfig();
      } catch {
        return null;
      }
    })();
    console.error(`corev: ${redact((e as Error).message)}${cfg && !(e as Error).message.includes(describeTarget(cfg)) ? ` (${describeTarget(cfg)})` : ""}`);
    return 1;
  }
}
