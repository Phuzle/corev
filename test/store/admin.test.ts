import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { paths } from "../../src/paths";
import { backup, checkDatabase, migrateAll, tableOrder } from "../../src/store/admin";
import { ControlStore } from "../../src/store/control";
import { createTenant } from "../../src/store/tenants";
import { TenantStore } from "../../src/store/tenant";
import { Vault } from "../../src/vault";
import { tempHome } from "../helpers";

// corev db migrate / check and corev backup on SQLite (test/store/postgres.test.ts has Postgres).

describe("database admin on SQLite", () => {
  let home: string;
  let done: () => void;
  let control: ControlStore;
  let id: string;
  let key: Buffer;
  beforeAll(async () => {
    ({ dir: home, done } = tempHome("corev-admin-"));
    control = new ControlStore();
    const vault = await Vault.open(control);
    id = await createTenant(control, vault, "Acme");
    key = await vault.tenantKey(id);
    const t = new TenantStore(id, key);
    await t.setSecret("token", ["ghp", "fake", "1"].join("_"));
    await t.set("x", { a: 1 });
    await t.audit({ actor: "me", action: "test" });
    t.close();
  });
  afterAll(() => {
    control.close();
    done();
  });

  test("tables come in an order where every table follows the ones it references", () => {
    const order = tableOrder("tenant");
    expect(order.indexOf("memory_tabs")).toBeLessThan(order.indexOf("memory_entries"));
    expect(order.indexOf("alert_channels")).toBeLessThan(order.indexOf("alert_subscriptions"));
    const c = tableOrder("control");
    expect(c.indexOf("users")).toBeLessThan(c.indexOf("team_members"));
    expect(c.indexOf("teams")).toBeLessThan(c.indexOf("team_members"));
  });

  test("migrate is a no-op on an up-to-date folder; check says ok", async () => {
    const r = await migrateAll(null, home);
    expect(r.stores.map((s) => s.store)).toEqual(["control", `tenant ${id}`]);
    expect(r.stores.every((s) => !s.applied.length)).toBe(true);
    const c = await checkDatabase(null, home);
    expect(c.ok).toBe(true);
    expect(c.stores.every((s) => s.exists && !s.pending.length && !s.drift.length)).toBe(true);
  });

  test("check reports a table changed by hand", async () => {
    const file = join(paths.tenant(id), "tenant.db");
    const db = new Database(file);
    db.exec("ALTER TABLE kv ADD COLUMN extra TEXT");
    db.close();
    try {
      const c = await checkDatabase(null, home);
      expect(c.ok).toBe(false);
      expect(c.stores.find((s) => s.store === `tenant ${id}`)!.drift).toEqual(["table kv: columns differ"]);
    } finally {
      const fix = new Database(file);
      fix.exec("ALTER TABLE kv DROP COLUMN extra");
      fix.close();
    }
  });

  test("backup writes a consistent copy whose secrets open with the tenant's key", async () => {
    const r = await backup(null, home, join(home, "bk"));
    expect(r.stores.map((s) => s.store)).toEqual(["control", `tenant ${id}`]);
    expect(r.stores[1].rows.secrets).toBe(1);
    const manifest = JSON.parse(readFileSync(join(home, "bk", "manifest.json"), "utf8"));
    expect(manifest.stores[1].file).toBe(join("tenants", id, "tenant.db"));
    expect(JSON.stringify(manifest)).not.toContain("ghp_fake_1");
    expect(existsSync(join(home, "bk", "master.key"))).toBe(false);
    // The copy is sealed, not plain: the raw row doesn't hold the token.
    const raw = new Database(join(home, "bk", "tenants", id, "tenant.db"), { readonly: true });
    expect(JSON.stringify(raw.query("SELECT sealed FROM secrets").all())).not.toContain("ghp_fake_1");
    raw.close();
    const copy = new TenantStore(id, key, join(home, "bk", "tenants", id, "tenant.db"));
    try {
      expect(await copy.secret("token")).toBe(["ghp", "fake", "1"].join("_"));
      expect(await copy.get("x")).toEqual({ a: 1 });
    } finally {
      copy.close();
    }
    await expect(backup(null, home, join(home, "bk"))).rejects.toThrow(/already has a backup/);
  });
});
