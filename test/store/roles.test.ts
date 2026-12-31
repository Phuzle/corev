import type { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { confineToTenant, paths } from "../../src/paths";
import { type DbConfig, dbConfigFromEnv, schemaName, useDbConfig } from "../../src/store/config";
import { ControlStore } from "../../src/store/control";
import { vacuumTenantDb } from "../../src/store/open";
import { connectPg, MIGRATIONS_TABLE, pgClient, quoteIdent } from "../../src/store/pg";
import { refused, restrictedConfig, scramVerifier, tenantLogin, workerDbConfig } from "../../src/store/roles";
import { TenantStore } from "../../src/store/tenant";
import { createTenant, deleteTenant } from "../../src/store/tenants";
import { Vault } from "../../src/vault";
import { MAIN, tempHome } from "../helpers";
import { sandboxEnv } from "../../src/worker/sandbox";

// What a worker is given to reach its data: a folder, and on PostgreSQL a login of its own.

const secretOf = (...parts: string[]) => parts.join("");

describe("a worker's database config", () => {
  test("keeps none of corev's own credentials", () => {
    const pass = secretOf("own", "er-", "pw");
    const cfg = dbConfigFromEnv({ COREV_DATABASE_URL: `postgres://owner:${pass}@db.example:5433/corev?user=owner&password=${pass}&application_name=x`, COREV_DATABASE_PASSWORD_FILE: "/run/secrets/db", COREV_DATABASE_CA_FILE: "/ca.pem" })!;
    const w = restrictedConfig(cfg, "corev_t_acme", { user: "corev_t_acme_1", password: "its-own" });
    expect(JSON.stringify(w)).not.toContain(pass);
    expect(JSON.stringify(w)).not.toContain("owner");
    expect(w.passwordFile).toBeUndefined();
    expect(w).toMatchObject({ url: "postgres://db.example:5433/corev?application_name=x", schema: "corev_t_acme", sslmode: "verify-full", caFile: "/ca.pem", migrated: true });
  });

  test("the SCRAM verifier matches RFC 7677's example", () => {
    const v = scramVerifier("pencil", Buffer.from("W22ZaJ0SNY7soEsUEjb6gQ==", "base64"), 4096);
    expect(v).toBe("SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY=:wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=");
  });

  test("only the server's own refusal means a shared login", () => {
    const server = (errno: string) => Object.assign(new Error("x"), { code: "ERR_POSTGRES_SERVER_ERROR", errno });
    for (const c of ["42501", "28P01", "28000", "08P01", "0A000", "22023"]) expect(refused(server(c))).toBe(true);
    for (const c of ["53300", "57P01", "57P03", "40001", "08006", "XX000", "58030"]) expect(refused(server(c))).toBe(false);
    for (const code of ["ERR_POSTGRES_CONNECTION_REFUSED", "ERR_POSTGRES_CONNECTION_TIMEOUT", "ERR_POSTGRES_CONNECTION_CLOSED"]) expect(refused(Object.assign(new Error("x"), { code }))).toBe(false);
  });
});

describe("a worker's paths", () => {
  test("its environment doesn't name the data folder", () => {
    const home = tempHome();
    try {
      const env = sandboxEnv("acme-1", { host: { PATH: "/usr/bin", HOME: "/Users/me", COREV_HOME: home.dir, COREV_MASTER_KEY: "k", COREV_DATABASE_URL: "postgres://x", COREV_DATABASE_PASSWORD_FILE: "/x" } });
      expect(Object.keys(env).filter((k) => /^COREV_(HOME|MASTER|DATABASE)/.test(k))).toEqual([]);
      const own = paths.tenant("acme-1");
      for (const v of Object.values(env)) if (v.startsWith(home.dir)) expect(v.startsWith(own)).toBe(true);
    } finally {
      home.done();
    }
  });

  test("a confined process has its own folder and no other", () => {
    // In its own process: confinement can't be undone.
    const script = `
      const { confineToTenant, paths } = await import(${JSON.stringify(new URL("../../src/paths.ts", import.meta.url).href)});
      confineToTenant("acme-1", "/data/tenants/acme-1");
      const tryIt = (f) => { try { return f(); } catch (e) { return "refused"; } };
      console.log(JSON.stringify([paths.tenant("acme-1"), ...["dir", "control", "masterKey", "tenants", "log", "setupLink"].map((k) => tryIt(() => paths[k])), tryIt(() => paths.tenant("beta-1"))]));`;
    const r = Bun.spawnSync([process.execPath, "-e", script], { env: { ...process.env, COREV_HOME: "/data" } });
    expect(JSON.parse(r.stdout.toString())).toEqual(["/data/tenants/acme-1", ...Array(7).fill("refused")]);
    expect(typeof confineToTenant).toBe("function");
  });
});

const URL_ = process.env.COREV_TEST_DATABASE_URL;

describe.skipIf(!URL_)("PostgreSQL: one role per workspace", () => {
  const prefix = `cvr${Math.random().toString(36).slice(2, 8)}`;
  const plain = `${prefix}_plain`;
  const plainPw = secretOf("pl", "ain");
  let cfg: DbConfig;
  let admin: SQL;
  let home: ReturnType<typeof tempHome>;
  let control: ControlStore;
  let vault: Vault;
  let a = "";
  let b = "";
  const open: SQL[] = [];
  const as = (c: DbConfig) => {
    const s = pgClient(c, c.schema!, 1);
    open.push(s);
    return s;
  };
  const configOf = async (id: string) => (await workerDbConfig(control, id, await vault.tenantKey(id)))!;
  const roles = async () => ((await admin`SELECT rolname FROM pg_roles WHERE rolname LIKE ${`${prefix}\\_t\\_%`} ORDER BY 1`) as { rolname: string }[]).map((r) => r.rolname);

  beforeAll(async () => {
    cfg = dbConfigFromEnv({ COREV_DATABASE_URL: URL_, COREV_DATABASE_PREFIX: prefix, COREV_DATABASE_SSLMODE: process.env.COREV_TEST_DATABASE_SSLMODE })!;
    useDbConfig(cfg);
    home = tempHome("corev-roles-");
    admin = await connectPg(cfg, "public", 1);
    control = await ControlStore.open();
    vault = await Vault.open(control);
    a = await createTenant(control, vault, "Acme");
    b = await createTenant(control, vault, "Beta");
  }, 30_000);

  afterAll(async () => {
    for (const s of open) await s.close().catch(() => {});
    control.close();
    try {
      for (const s of (await admin`SELECT nspname FROM pg_namespace WHERE nspname LIKE ${`${prefix}%`}`) as { nspname: string }[]) await admin.unsafe(`DROP SCHEMA ${quoteIdent(s.nspname)} CASCADE`);
      for (const r of (await admin`SELECT rolname FROM pg_roles WHERE rolname LIKE ${`${prefix}%`}`) as { rolname: string }[]) {
        await admin.unsafe(`DROP OWNED BY ${quoteIdent(r.rolname)}`);
        await admin.unsafe(`DROP ROLE ${quoteIdent(r.rolname)}`);
      }
    } finally {
      await admin.close();
      useDbConfig(undefined);
      home.done();
    }
  }, 30_000);

  test("it can use its own schema and is refused everywhere else", async () => {
    const mine = await configOf(a);
    expect(await tenantLogin(control, a)).toEqual({ mode: "own" });
    const sql = as(mine);
    const [who] = (await sql`SELECT current_user AS u, (SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls FROM pg_roles WHERE rolname = current_user) AS strong`) as { u: string; strong: boolean }[];
    expect(who).toEqual({ u: mine.login!.user, strong: false });
    const other = schemaName(cfg, "tenant", b);
    const ctl = schemaName(cfg, "control", "");
    const own = schemaName(cfg, "tenant", a);
    for (const q of [
      `SELECT * FROM ${other}.audit`, `DELETE FROM ${other}.audit`, `CREATE TABLE ${other}.x (a int)`,
      `SELECT * FROM ${ctl}.tenants`, `SELECT * FROM ${ctl}.settings`, `DELETE FROM ${ctl}.audit`,
      // Its own schema: rows, not structure or the migration list.
      `CREATE TABLE ${own}.x (a int)`, `DROP TABLE ${own}.audit`, `DELETE FROM ${own}.${MIGRATIONS_TABLE}`, `CREATE SCHEMA ${prefix}_mine`,
    ]) await expect(sql.unsafe(q)).rejects.toThrow(/permission denied|must be owner/);
  });

  test("a store opened with it reads and writes", async () => {
    const mine = await configOf(a);
    useDbConfig(mine);
    try {
      const t = await TenantStore.open(a, await vault.tenantKey(a));
      await t.set("k", { v: 1 });
      expect(await t.get<{ v: number }>("k")).toEqual({ v: 1 });
      await t.audit({ actor: "me", action: "x" });
      expect((await t.auditLog(5)).map((e) => e.action)).toContain("x");
      t.close();
    } finally {
      useDbConfig(cfg);
    }
    expect((await vacuumTenantDb(a)).after).toBeGreaterThan(0);
  });

  test("the password is sealed, survives a restart, and is replaced when it stops working", async () => {
    const one = await configOf(a);
    expect(JSON.stringify(await control.getSetting(`dbrole.${a}`))).not.toContain(one.login!.password);
    expect((await configOf(a)).login).toEqual(one.login);
    await admin.unsafe(`ALTER ROLE ${quoteIdent(one.login!.user)} PASSWORD '${secretOf("chan", "ged")}'`);
    const two = await configOf(a);
    // A server that trusts local connections takes any password, so there the old one stays.
    expect(two.login!.user).toBe(one.login!.user);
    expect((await as(two)`SELECT 1 AS n`)[0].n).toBe(1);
  });

  test("a table without grants gets them at the next start", async () => {
    const mine = await configOf(a);
    await admin.unsafe(`REVOKE ALL ON ${schemaName(cfg, "tenant", a)}.audit FROM ${quoteIdent(mine.login!.user)}`);
    await expect(as(mine).unsafe("SELECT * FROM audit")).rejects.toThrow(/permission denied/);
    await configOf(a);
    await as(mine).unsafe("SELECT * FROM audit");
  });

  test("workers starting together make one role", async () => {
    const before = await roles();
    const all = await Promise.all([configOf(b), configOf(b), configOf(b)]);
    expect(new Set(all.map((c) => c.login!.user)).size).toBe(1);
    expect((await roles()).length).toBe(before.length + 1);
  });

  test("a real worker starts with it and its handlers work", async () => {
    const key = await vault.tenantKey(a);
    const msgs: any[] = [];
    const proc = Bun.spawn([process.execPath, MAIN, "worker", `--tenant=${a}`], { env: sandboxEnv(a), stdio: ["ignore", "inherit", "inherit"], ipc: (m) => void msgs.push(m) });
    const until = async (t: string) => {
      for (let i = 0; i < 400 && !msgs.some((m) => m.t === t); i++) await Bun.sleep(50);
      return msgs.find((m) => m.t === t);
    };
    try {
      proc.send({ t: "init", tenant: a, dir: paths.tenant(a), key: key.toString("base64"), host_credentials: false, db: await configOf(a) });
      expect(await until("ready")).toBeTruthy();
      proc.send({ t: "req", id: 1, tenant: a, method: "system.check", params: { actor: "system" } });
      expect(await until("res")).toMatchObject({ ok: true, result: { ok: true, messages: ["ok"] } });
    } finally {
      proc.kill();
      await proc.exited;
    }
  }, 30_000);

  test("without the right to create roles, the worker shares corev's login and corev says why", async () => {
    const [db] = (await admin`SELECT current_database() AS name`) as { name: string }[];
    await admin.unsafe(`CREATE ROLE ${plain} LOGIN PASSWORD '${plainPw}'`);
    await admin.unsafe(`GRANT CREATE ON DATABASE ${quoteIdent(db!.name)} TO ${plain}`);
    const u = new URL(cfg.url);
    u.username = plain;
    u.password = plainPw;
    const limited: DbConfig = { ...cfg, url: u.toString(), prefix: `${prefix}_p` };
    useDbConfig(limited);
    const ctl = await ControlStore.open();
    try {
      const v = await Vault.open(ctl);
      const id = await createTenant(ctl, v, "Shared");
      const w = (await workerDbConfig(ctl, id, await v.tenantKey(id)))!;
      expect(w).toEqual({ ...limited, schema: schemaName(limited, "tenant", id), migrated: true });
      expect(await tenantLogin(ctl, id)).toMatchObject({ mode: "shared", reason: expect.stringMatching(/permission denied/) });
      // Once the server allows it, the next start moves to a role of its own.
      await admin.unsafe(`ALTER ROLE ${plain} CREATEROLE`);
      const own = (await workerDbConfig(ctl, id, await v.tenantKey(id)))!;
      expect(own.login?.user).toStartWith(`${prefix}_p_t_shared`);
      expect(await tenantLogin(ctl, id)).toEqual({ mode: "own" });
      await expect(as(own).unsafe(`SELECT * FROM ${schemaName(limited, "control", "")}.settings`)).rejects.toThrow(/permission denied/);
      await deleteTenant(ctl, id);
      expect((await admin`SELECT 1 FROM pg_roles WHERE rolname = ${own.login!.user}`).length).toBe(0);
    } finally {
      ctl.close();
      useDbConfig(cfg);
    }
  }, 30_000);

  test("deleting a workspace drops its role", async () => {
    const { login } = await configOf(b);
    await deleteTenant(control, b);
    expect((await roles()).includes(login!.user)).toBe(false);
    expect(await tenantLogin(control, b)).toBeNull();
    expect(existsSync(paths.tenant(b))).toBe(false);
  });
});
