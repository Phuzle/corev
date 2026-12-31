import { Database } from "bun:sqlite";
import type { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { CiHistory } from "../../src/ci/history";
import { AgentStore } from "../../src/engine/agents";
import { changeUser } from "../../src/enterprise/instance/users";
import { HistoryStore } from "../../src/engine/history";
import { ConnectorStore } from "../../src/engine/models";
import { ChatThreadStore } from "../../src/integrations/chat/threads";
import { MemoryStore } from "../../src/memory";
import { PrGroupStore } from "../../src/prs/store";
import { librarySkills, SkillStore } from "../../src/skills/store";
import { backup, checkDatabase, copySqliteToPg, migrateAll, pgTenantIds } from "../../src/store/admin";
import { type DbConfig, dbConfigFromEnv, schemaName, useDbConfig } from "../../src/store/config";
import { checkStore, migrationState, serverVersion, storeBytes, vacuumStore } from "../../src/store/info";
import { ControlStore } from "../../src/store/control";
import { MIGRATIONS } from "../../src/store/migrations";
import { tenantOrm } from "../../src/store/orm";
import { appliedPg, connectPg, migratePg, quoteIdent } from "../../src/store/pg";
import { createTenant } from "../../src/store/tenants";
import { TenantStore } from "../../src/store/tenant";
import { SqlAlertStore } from "../../src/alerts/store";
import { IntegrationStore } from "../../src/integrations/store";
import { cleanConfig, TriggerStore } from "../../src/triggers/store";
import { Vault } from "../../src/vault";
import { tempHome } from "../helpers";

// The PostgreSQL backend against a real server. Runs only with COREV_TEST_DATABASE_URL
// (postgres://user:password@host:port/db); every run uses its own schema prefix and
// drops its schemas afterwards. Locally: docker run -d -p 55432:5432 -e POSTGRES_PASSWORD=corev postgres:17

const URL = process.env.COREV_TEST_DATABASE_URL;
const token = ["ghp", "fake", "pg"].join("_");

describe.skipIf(!URL)("PostgreSQL", () => {
  const prefix = `cvt${Math.random().toString(36).slice(2, 8)}`;
  let cfg: DbConfig;
  let home: string;
  let done: () => void;
  let ids: string[];
  let keys: Record<string, Buffer>;
  const clients: SQL[] = [];
  const client = async (schema: string) => {
    const c = await connectPg(cfg, schema, 2);
    clients.push(c);
    return c;
  };

  beforeAll(async () => {
    cfg = dbConfigFromEnv({ COREV_DATABASE_URL: URL, COREV_DATABASE_PREFIX: prefix, COREV_DATABASE_SSLMODE: process.env.COREV_TEST_DATABASE_SSLMODE })!;
    // A SQLite install with two workspaces, data and a secret, to copy in. Built on SQLite
    // even when the whole suite runs with COREV_DATABASE_URL.
    useDbConfig(null);
    ({ dir: home, done } = tempHome("corev-pg-"));
    const control = new ControlStore();
    const vault = await Vault.open(control);
    ids = [await createTenant(control, vault, "Acme"), await createTenant(control, vault, "Globex")];
    keys = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await vault.tenantKey(id)] as const)));
    for (const id of ids) {
      const t = new TenantStore(id, keys[id]);
      await t.setSecret("token", `${token}_${id}`);
      await t.set("who", id);
      for (let i = 0; i < 3; i++) await t.audit({ actor: id, action: `a${i}` });
      t.close();
    }
    control.close();
    useDbConfig(undefined);
  });

  afterAll(async () => {
    for (const c of clients) await c.close().catch(() => {});
    const sql = await connectPg(cfg, "public", 1);
    try {
      const schemas = (await sql`SELECT nspname FROM pg_namespace WHERE nspname LIKE ${`${prefix}%`}`) as { nspname: string }[];
      for (const s of schemas) await sql.unsafe(`DROP SCHEMA ${quoteIdent(s.nspname)} CASCADE`);
    } finally {
      await sql.close();
    }
    done?.();
  });

  test("migrations create a schema per store and run once", async () => {
    const schema = schemaName(cfg, "tenant", "scratch-0001");
    expect(schema).toBe(`${prefix}_t_scratch_0001`);
    expect((await migratePg(cfg, schema, "tenant")).applied).toEqual(MIGRATIONS.pg_tenant.map((m) => m.name));
    expect((await migratePg(cfg, schema, "tenant")).applied).toEqual([]);
    const sql = await client(schema);
    expect(await appliedPg(sql, schema)).toEqual(MIGRATIONS.pg_tenant.map((m) => m.name));
    // The migrations table is in the tenant's own schema, not a shared one.
    expect((await sql`SELECT table_schema FROM information_schema.tables WHERE table_name = '__drizzle_migrations' AND table_schema = ${schema}`).length).toBe(1);
    // COLLATE NOCASE columns compare without case, as in SQLite.
    const c = schemaName(cfg, "control", "");
    await migratePg(cfg, c, "control");
    const ctl = await client(c);
    await ctl`INSERT INTO users (id, email, created_at) VALUES ('u1', 'Ann@Example.com', 1)`;
    expect((await ctl`SELECT id FROM users WHERE email = 'ann@example.com'`).length).toBe(1);
    await expect(ctl`INSERT INTO users (id, email, created_at) VALUES ('u2', 'ANN@example.com', 1)`).rejects.toThrow();
    await ctl`DELETE FROM users`;
  });

  test("a schema from a development build before the squash is refused and left alone", async () => {
    const schema = schemaName(cfg, "tenant", "old-0001");
    await migratePg(cfg, schema, "tenant");
    const sql = await client(schema);
    await sql`UPDATE __drizzle_migrations SET name = '20260101000000_baseline' WHERE id = 1`;
    await expect(migratePg(cfg, schema, "tenant")).rejects.toThrow(`schema ${schema} was made by an older development build: use a new data folder or reseed`);
    expect((await sql`SELECT COUNT(*)::int AS n FROM kv`)[0].n).toBe(0);
  });

  test("two replicas migrating one schema at once don't collide", async () => {
    const schema = schemaName(cfg, "tenant", "race-0001");
    const r = await Promise.all([migratePg(cfg, schema, "tenant"), migratePg(cfg, schema, "tenant"), migratePg(cfg, schema, "tenant")]);
    expect(r.flatMap((x) => x.applied)).toEqual(MIGRATIONS.pg_tenant.map((m) => m.name));
  });

  test("db migrate --from copies a SQLite folder into Postgres with matching counts", async () => {
    const r = await copySqliteToPg(cfg, home);
    expect(r.stores.map((s) => s.store)).toEqual(["control", ...ids.map((id) => `tenant ${id}`)]);
    for (const s of r.stores.slice(1)) {
      expect(s.rows.secrets).toBe(1);
      expect(s.rows.audit).toBe(4); // tenant.created + 3
    }
    expect(await pgTenantIds(cfg)).toEqual(ids);
    // Into schemas that already have data: refused, nothing half-copied.
    await expect(copySqliteToPg(cfg, home)).rejects.toThrow(/already has data/);
  });

  test("a tenant's connection sees only its own schema", async () => {
    const [a, b] = ids;
    const sa = await client(schemaName(cfg, "tenant", a));
    const sb = await client(schemaName(cfg, "tenant", b));
    expect(((await sa`SELECT value FROM kv WHERE key = 'who'`) as { value: string }[])[0].value).toBe(JSON.stringify(a));
    expect(((await sb`SELECT value FROM kv WHERE key = 'who'`) as { value: string }[])[0].value).toBe(JSON.stringify(b));
    expect(((await sa`SHOW search_path`) as { search_path: string }[])[0].search_path).toBe(`"${prefix}_t_${a.replace(/-/g, "_")}"`);
    // Writes through one tenant's handle never show up in the other's.
    await new CiHistory(sa).record("github:acme/web", "abc", [{ name: "test", state: "failed" }], { branch: "main" });
    expect([...(await new CiHistory(sa).commit("github:acme/web", "abc"))]).toEqual([["test", "failed"]]);
    expect([...(await new CiHistory(sb).commit("github:acme/web", "abc"))]).toEqual([]);
  });

  test("secrets stay sealed with the tenant's key", async () => {
    const id = ids[0];
    const sql = await client(schemaName(cfg, "tenant", id));
    const rows = (await sql`SELECT name, sealed FROM secrets`) as { name: string; sealed: string }[];
    expect(rows.map((r) => r.name)).toEqual(["token"]);
    expect(rows[0].sealed).not.toContain(token);
  });

  test("CiHistory behaves as on SQLite", async () => {
    const h = new CiHistory(await client(schemaName(cfg, "tenant", ids[1])));
    const r = (name: string, state: string) => ({ name, state }) as never;
    await h.record("r", "abc", [r("test", "failed"), r("lint", "running")], { branch: "feature" });
    await h.record("r", "abc", [r("test", "passed")]);
    expect((await h.commit("r", "abc")).get("test")).toBe("flaky");
    await h.record("r", "abc", [r("lint", "passed")]);
    await h.record("r", "abc", [r("lint", "cancelled")]);
    expect((await h.commit("r", "abc")).get("lint")).toBe("passed");
    await h.record("r", "old", [r("t", "passed")], { branch: "main", at: 1 });
    await h.record("r", "new", [r("t", "failed")], { branch: "main", at: 3 });
    const b = await h.branch("r", "main", 10);
    expect(b.map((x) => x.sha)).toEqual(["new", "old"]);
    expect(typeof b[0].at).toBe("number");
    await h.prune(0);
    expect((await h.commit("r", "abc")).size).toBe(0);
  });

  test("agents, run history and memory behave as on SQLite", async () => {
    const schema = schemaName(cfg, "tenant", "stores-0001");
    await migratePg(cfg, schema, "tenant");
    const o = tenantOrm(await client(schema));

    const agents = new AgentStore(o);
    const base = (await agents.agents()).find((a) => a.builtin)!;
    await agents.saveAgent({ ...base, id: "custom-one", name: "Custom" });
    await agents.saveAgent({ ...base, id: "custom-one", name: "Custom 2" });
    expect((await agents.agentMap()).get("custom-one")).toMatchObject({ name: "Custom 2", builtin: false });
    await agents.deleteAgent("custom-one");
    expect((await agents.agentMap()).has("custom-one")).toBe(false);

    const history = new HistoryStore(o);
    const run = (agent: string, state: string, started: number) =>
      ({ node: agent, agent, task: "review", state, model: "mock/m", effort: "medium", languages: ["ts"], files: 1, lines: 10, usage: { input_tokens: 100, output_tokens: 20, cache_read_tokens: 0, cache_write_tokens: 0 }, started, finished: started + 5, tool_calls: 0, findings: 2 }) as never;
    await history.record("rev1", "acme/app", [run("a", "done", 10), run("a", "done", 20), run("b", "failed", 30)], new Map(), new Map([["a", 1]]));
    expect((await history.forReview("rev1")).map((r) => [r.agent, r.kept, r.lines])).toEqual([["a", 1, 10], ["a", 0, 10], ["b", 0, 10]]);
    expect((await history.forAgent("a", { language: "ts" })).map((r) => r.at)).toEqual([20, 10]);
    expect((await history.recent(["a", "b"])).length).toBe(2);
    expect(await history.usageSince(0)).toEqual([{ model: "mock/m", input: 300, output: 60, cache_read: 0, cache_write: 0, cost_usd: 0, open_input: 300, open_output: 60, open_cache_read: 0, open_cache_write: 0, runs: 3, reviews: 1 }]);
    expect((await history.statsSince(0)).map((s) => [s.agent, s.runs, s.failed, s.kept, s.last])).toEqual([["a", 2, 0, 1, 20], ["b", 1, 1, 0, 30]]);
    expect((await history.runsSince(15)).map((r) => [r.agent, r.at])).toEqual([["a", 20], ["b", 30]]);
    expect(await history.repos()).toEqual(["acme/app"]);

    const events: string[] = [];
    const memory = new MemoryStore(o, { onAudit: (e) => void events.push(e.action) });
    const tab = await memory.createTab("ana", { scope: "tenant", name: "Notes" });
    const { entry } = await memory.createEntry("ana", { tab: tab.id, body: "Use UTC." });
    expect(await memory.markUsed([entry.id, "nope"], 7)).toBe(1);
    const { proposal } = await memory.propose("corev", { scope: "tenant", tab_name: "Ideas", body: "Prefer CTEs.", source: "proposed:cori", evidence: { text: "", links: [] } });
    expect((await memory.approveProposal("ana", proposal.id)).entry.tab_name).toBe("Ideas");
    expect(await memory.sizes()).toEqual([{ scope: "tenant", tabs: 2, entries: 2, bytes: 20, limit: 256 * 1024, pending: 0 }]);
    // A throwing audit hook rolls the change back inside the Postgres transaction.
    const failing = new MemoryStore(o, { onAudit: () => { throw new Error("audit down"); } });
    await expect(failing.createTab("a", { scope: "tenant", name: "Lost" })).rejects.toThrow("audit down");
    expect((await memory.tabs("tenant")).map((t) => t.name)).toEqual(["Notes", "Ideas"]);
    // Export, then import into a fresh schema.
    const data = await memory.exportJson();
    const other = schemaName(cfg, "tenant", "stores-0002");
    await migratePg(cfg, other, "tenant");
    const into = new MemoryStore(tenantOrm(await client(other)));
    expect((await into.importJson("bo", data)).map((i) => i.action)).toEqual(["create", "create", "create", "create"]);
    expect(await into.entry(entry.id)).toMatchObject({ body: "Use UTC.", use_count: 1, last_used: 7 });
    expect(events).toEqual(["memory.tab.create", "memory.entry.create", "memory.proposal.create", "memory.proposal.approve"]);
  });

  test("the skill library behaves as on SQLite", async () => {
    const schema = schemaName(cfg, "tenant", "skills-0001");
    await migratePg(cfg, schema, "tenant");
    const kv = new Map<string, unknown>();
    const host = { orm: tenantOrm(await client(schema)), get: <T>(k: string) => kv.get(k) as T | undefined, set: (k: string, v: unknown) => void kv.set(k, v) };
    const skills = new SkillStore(host);
    const text = "---\nname: money-rules\ndescription: Money is integer cents.\n---\nFlag floats.\n";
    await skills.save("money-rules", text, { by: "me" });
    await skills.save("money-rules", text, { origin: "skill" });
    await expect(skills.save("money-rules", text, { create: true })).rejects.toThrow(/already exists/);
    expect(await skills.list()).toMatchObject([{ name: "money-rules", origin: "skill", updated_by: null }]);
    await skills.setEnabled("security", false);
    expect((await librarySkills(host)).some((s) => s.name === "security")).toBe(false);
    expect((await skills.states()).get("security")).toMatchObject({ source: "builtin", installed: true, enabled: false, forked: false, allow_revoked: false, pinned_version: null });
    await skills.save("security", "---\nname: security\ndescription: Ours.\n---\nCheck.\n", { fork: true });
    expect((await skills.states()).get("security")).toMatchObject({ source: "tenant", forked: true, enabled: false });
    expect(await skills.delete("security")).toBe(true);
    expect((await skills.states()).get("security")).toMatchObject({ source: "builtin", forked: false });
    expect(await skills.delete("money-rules")).toBe(true);
    expect(await skills.delete("money-rules")).toBe(false);
  });

  test("PR groups behave as on SQLite", async () => {
    const schema = schemaName(cfg, "tenant", "prs-0001");
    await migratePg(cfg, schema, "tenant");
    const groups = new PrGroupStore({ orm: tenantOrm(await client(schema)) });
    const a = { ref: "github.com/acme/api#1", repo_key: "github:acme/api" };
    const b = { ref: "github.com/acme/web#2", repo_key: "github:acme/web" };
    const g = await groups.create({ name: "Checkout v2", members: [a, a, b], by: "ana" });
    expect(g).toMatchObject({ id: "checkout-v2", archived: false, members: [a, b].map((m) => expect.objectContaining(m)) });
    expect((await groups.find("CHECKOUT v2")).id).toBe(g.id);
    const next = await groups.update(g.id, { archived: true, remove: ["GITHUB.COM/acme/api#1"] });
    expect([next.archived, next.members.map((m) => m.ref)]).toEqual([true, [b.ref]]);
    expect([...(await groups.groupsByRef())]).toEqual([[b.ref, [g.id]]]);
    await groups.setLastReview(g.id, { id: "r1", at: 5 });
    expect((await groups.get(g.id))!.last_review).toEqual({ id: "r1", at: 5 });
    await groups.dismiss("b:feature", null);
    await groups.dismiss("b:feature", "ana");
    expect([...(await groups.dismissed())]).toEqual(["b:feature"]);
    await groups.track("github:acme/docs", "ana");
    expect(await groups.untrack("GITHUB:acme/docs")).toBe(true);
    // Deleting a group takes its members with it (ON DELETE CASCADE).
    expect(await groups.delete(g.id)).toBe(true);
    expect((await groups.groupsByRef()).size).toBe(0);
  });

  test("chat threads behave as on SQLite", async () => {
    const schema = schemaName(cfg, "tenant", "chat-0001");
    await migratePg(cfg, schema, "tenant");
    const threads = new ChatThreadStore({ orm: tenantOrm(await client(schema)) });
    const user = { provider: "slack" as const, id: "U1", name: "ana" };
    const t = await threads.add({ integration: "slack-1", place: { conversation: "C1", thread: "T1" }, message: "M1", review_id: "r1", user, post: true });
    await threads.add({ integration: "slack-1", place: { conversation: "C1", thread: "T1" }, message: "M2", review_id: "r2", user });
    // The same bot message again replaces its row.
    await threads.add({ integration: "slack-1", place: { conversation: "C1", thread: "T1" }, message: "M2", review_id: "r2", user, note: "again" });
    expect((await threads.open()).sort()).toEqual(["r1", "r2"]);
    await threads.update(t, { finished: true });
    expect(await threads.open()).toEqual(["r2"]);
    expect(await threads.byReview("r1")).toMatchObject([{ message: "M1", post: true, finished: true, user }]);
    expect((await threads.byReview("r2"))[0].note).toBe("again");
    await threads.prune(Date.now() + 1);
    expect(await threads.open()).toEqual([]);
  });

  test("model connectors behave as on SQLite", async () => {
    const schema = schemaName(cfg, "tenant", "conn-0001");
    await migratePg(cfg, schema, "tenant");
    const sealed = new Map<string, string>();
    const box = { secret: (n: string) => sealed.get(n), setSecret: (n: string, v: string | null | undefined) => void (v ? sealed.set(n, v) : sealed.delete(n)) };
    const store = new ConnectorStore(tenantOrm(await client(schema)), box);
    const key = ["sk", "fake", "1"].join("-");
    await store.save({ id: "zeta", type: "mock", name: "Z" });
    await store.save({ id: "alpha", type: "mock", name: "A", api_key: key });
    expect((await store.list()).map((c) => [c.id, c.has_key])).toEqual([["alpha", true], ["zeta", false]]);
    expect((await store.get("alpha"))?.api_key).toBe(key);
    await store.saveCapabilities("alpha", "m1", { tools: false });
    const view = await store.view();
    expect(view.get("alpha")?.api_key).toBe(key);
    expect(view.capabilities(view.get("alpha")!, "m1").tools).toBe(false);
    expect((await store.capabilities(view.get("alpha")!, "m1")).tools).toBe(false);
    await store.delete("alpha");
    expect(await store.get("alpha")).toBeUndefined();
    expect(sealed.size).toBe(0);
  });

  test("triggers and integrations behave as on SQLite", async () => {
    const schema = schemaName(cfg, "tenant", "trig-0001");
    await migratePg(cfg, schema, "tenant");
    const sealed = new Map<string, string>();
    const host = {
      orm: tenantOrm(await client(schema)),
      secret: (n: string) => sealed.get(n),
      hasSecret: (n: string) => sealed.has(n),
      setSecret: (n: string, v: string | null) => void (v ? sealed.set(n, v) : sealed.delete(n)),
      secretNames: () => [...sealed.keys()].sort(),
    } as unknown as TenantStore;

    const tr = new TriggerStore(host);
    const config = cleanConfig({ on_open: true, webhook: true });
    await tr.save("github:acme/b", config);
    await tr.save("github:acme/a", config);
    expect((await tr.list()).map((r) => r.key)).toEqual(["github:acme/a", "github:acme/b"]);
    const secret = await tr.rotateSecret("github:acme/a");
    expect(await tr.secret("github:acme/a")).toBe(secret);
    expect(await tr.firstDelivery("d1", 1000)).toBe(true);
    expect(await tr.firstDelivery("d1", 1001)).toBe(false);
    await tr.markStarted("github:acme/a", "acme/a#1", 5000);
    expect((await tr.poll("github:acme/a")).prs["acme/a#1"]?.started_at).toBe(5000);
    const e1 = await tr.log({ repo: "github:acme/a", source: "poll", kind: "poll", outcome: "skipped" });
    const e2 = await tr.log({ repo: "github:acme/b", source: "webhook", kind: "pr.opened", outcome: "started" });
    expect(e2.id).toBeGreaterThan(e1.id);
    expect((await tr.events()).map((e) => e.id)).toEqual([e2.id, e1.id]);
    expect((await tr.events({ repo: "github:acme/a" })).map((e) => e.id)).toEqual([e1.id]);
    expect(await tr.remove("github:acme/a")).toBe(true);
    expect(await tr.remove("github:acme/a")).toBe(false);
    expect((await tr.poll("github:acme/a")).polled_at).toBeNull();
    expect(sealed.size).toBe(0);

    const ints = new IntegrationStore(host);
    const r = await ints.create("slack", { name: "S" });
    await ints.setSecret(r.id, "bot_token", ["xoxb", "1", "fake"].join("-"));
    expect((await ints.list("slack")).map((x) => [x.id, x.secrets])).toEqual([[r.id, ["bot_token"]]]);
    await ints.setStatus(r.id, { state: "connected" });
    expect((await ints.get(r.id))?.status.state).toBe("connected");
    await ints.remove(r.id);
    expect(await ints.get(r.id)).toBeUndefined();
    expect(sealed.size).toBe(0);
  });

  test("alert channels, deliveries and the log behave as on SQLite", async () => {
    const schema = schemaName(cfg, "tenant", "alrt-0001");
    await migratePg(cfg, schema, "tenant");
    const sealed = new Map<string, string>();
    const box = { secret: (n: string) => sealed.get(n), hasSecret: (n: string) => sealed.has(n), setSecret: (n: string, v: string | null | undefined) => void (v ? sealed.set(n, v) : sealed.delete(n)) };
    const store = new SqlAlertStore(tenantOrm(await client(schema)), "alrt-0001", box);
    const url = `https://hooks.example.test/${["t", "fake"].join("-")}`;
    const ch = await store.saveChannel({ type: "webhook", name: "W", enabled: true, config: { url } });
    expect(ch).toMatchObject({ target: "hooks.example.test", secrets: { url: true }, subscriptions: 0 });
    expect((await store.channel(ch.id))?.config).toMatchObject({ url });
    const sub = await store.saveSubscription({ channel_id: ch.id, events: ["review.failed"], filters: {}, enabled: true });
    expect((await store.active()).map((s) => s.id)).toEqual([sub.id]);
    const job = { id: "dl_1", tenant: "alrt-0001", event_id: "ev_1", event_type: "review.failed", severity: "warning", channel_id: ch.id, channel_type: "webhook", rendered: { text: "x" }, status: "pending", attempts: 0, next_at: 10, last_error: null, created_at: 1, updated_at: 1 } as any;
    await store.insertJob(job);
    expect((await store.dueJobs(10, 5)).map((j) => j.id)).toEqual(["dl_1"]);
    await store.updateJob({ ...job, status: "failed", attempts: 1, updated_at: 2 });
    expect((await store.requeue("dl_1")).status).toBe("pending");
    const at = new Date(5000).toISOString();
    await store.appendLog({ id: "la", delivery_id: "dl_1", event_type: "review.failed", channel_id: ch.id, status: "retrying", attempts: 1, last_error: "503", at });
    await store.appendLog({ id: "lb", delivery_id: "dl_1", event_type: "review.failed", channel_id: ch.id, status: "sent", attempts: 2, last_error: null, at });
    expect((await store.listLog({ channel_ids: [ch.id] })).map((r) => r.id)).toEqual(["lb", "la"]);
    expect(await store.listLog({ channel_ids: [] })).toEqual([]);
    expect((await store.channelItem(ch.id)).last?.status).toBe("sent");
    expect(await store.deleteChannel(ch.id)).toBe(true);
    expect(await store.subscriptions()).toEqual([]);
    expect(sealed.size).toBe(0);
    // Deleting the channel failed its pending job, so pruning removes it with the log.
    expect((await store.getJob("dl_1"))?.last_error).toBe("the channel was deleted");
    expect(await store.prune(Date.now() + 1)).toEqual({ jobs: 1, log: 2 });
  });

  test("the stores open on Postgres, and the System page reads their schema version, size and health", async () => {
    useDbConfig(cfg);
    try {
      const control = await ControlStore.open();
      const t = await TenantStore.open(ids[0], keys[ids[0]]);
      try {
        expect(control.dialect).toBe("postgres");
        expect(() => control.db).toThrow("PostgreSQL");
        expect(await t.get("who")).toBe(ids[0]);
        expect(await t.secret("token")).toBe(`${token}_${ids[0]}`);
        expect(await serverVersion(control.orm)).toMatch(/^PostgreSQL \d/);
        for (const [o, kind] of [[control.orm, "control"], [t.orm, "tenant"]] as const) {
          const m = await migrationState(o);
          expect(m.schema).toBe(MIGRATIONS[`pg_${kind}`].length);
          expect(m.migrated_at).toBeGreaterThan(Date.now() - 3_600_000);
          expect(await storeBytes(o, "")).toBeGreaterThan(0);
          expect(await checkStore(o)).toEqual(["ok"]);
          await vacuumStore(o);
        }
        // Another schema's size, as the instance database view reads each tenant's.
        const other = schemaName(cfg, "tenant", ids[1]);
        expect(await storeBytes(control.orm, "", other)).toBeGreaterThan(0);
      } finally {
        t.close();
        control.close();
      }
    } finally {
      useDbConfig(undefined);
    }
  });

  test("db check: ok, then pending and drift", async () => {
    const ok = await checkDatabase(cfg, home);
    expect(ok.error).toBeUndefined();
    expect(ok.server?.version).toMatch(/^\d+/);
    expect(ok.stores.map((s) => [s.store, s.pending.length, s.drift.length])).toEqual([["control", 0, 0], ...ids.map((id) => [`tenant ${id}`, 0, 0])]);
    expect(ok.ok).toBe(true);

    const schema = schemaName(cfg, "tenant", ids[0]);
    const sql = await client(schema);
    await sql`ALTER TABLE kv ADD COLUMN extra text`;
    const drifted = await checkDatabase(cfg, home);
    expect(drifted.ok).toBe(false);
    expect(drifted.stores.find((s) => s.store === `tenant ${ids[0]}`)!.drift).toEqual(["table kv: columns differ"]);
    await sql`ALTER TABLE kv DROP COLUMN extra`;

    const saved = (await sql.unsafe(`SELECT * FROM ${quoteIdent(schema)}.__drizzle_migrations`)) as Record<string, unknown>[];
    await sql.unsafe(`DELETE FROM ${quoteIdent(schema)}.__drizzle_migrations`);
    const pending = await checkDatabase(cfg, home);
    expect(pending.stores.find((s) => s.store === `tenant ${ids[0]}`)!.pending).toEqual(MIGRATIONS.pg_tenant.map((m) => m.name));
    await expect(backup(cfg, home, join(home, "refused"))).rejects.toThrow(/pending migrations/);
    for (const r of saved) await sql.unsafe(`INSERT INTO ${quoteIdent(schema)}.__drizzle_migrations (id, hash, created_at, name, applied_at) VALUES ($1, $2, $3, $4, $5)`, [r.id, r.hash, r.created_at, r.name, r.applied_at]);
    expect((await checkDatabase(cfg, home)).ok).toBe(true);
    expect((await migrateAll(cfg, home)).stores.every((s) => !s.applied.length)).toBe(true);
  });

  test("backup from Postgres, then restore into fresh schemas", async () => {
    const out = join(home, "pg-backup");
    const r = await backup(cfg, home, out);
    expect(r.backend).toBe("postgres");
    const tenantRows = r.stores.find((s) => s.store === `tenant ${ids[0]}`)!.rows;
    expect(tenantRows.secrets).toBe(1);
    expect(tenantRows.ci_history).toBe(1);
    // The backup is a working SQLite data folder: the secret opens with the tenant's key.
    const t = new TenantStore(ids[0], keys[ids[0]], join(out, "tenants", ids[0], "tenant.db"));
    try {
      expect(await t.secret("token")).toBe(`${token}_${ids[0]}`);
    } finally {
      t.close();
    }
    // Restore into another prefix; identity columns carry on after the copied ids.
    const other = { ...cfg, prefix: `${prefix}r` };
    const restored = await copySqliteToPg(other, out);
    expect(restored.stores.find((s) => s.store === `tenant ${ids[0]}`)!.rows).toEqual(tenantRows);
    const sql = await client(schemaName(other, "tenant", ids[0]));
    const [{ id }] = (await sql`INSERT INTO audit (at, actor, action) VALUES (1, 'x', 'y') RETURNING id`) as { id: number }[];
    expect(Number(id)).toBe(5);
    // A backup file made from Postgres is also a plain SQLite database.
    const raw = new Database(join(out, "control.db"), { readonly: true });
    expect((raw.query("SELECT COUNT(*) AS n FROM tenants").get() as { n: number }).n).toBe(2);
    raw.close();
  });

  test("instance admins on two servers removing each other at once: one stays", async () => {
    useDbConfig(cfg);
    const servers = await Promise.all([ControlStore.open(), ControlStore.open()]);
    try {
      const { db, t } = servers[0]!.orm;
      const as = (id: string) => ({ kind: "user" as const, id, name: id, email: `${id}@acme.test`, perms: [] });
      for (let i = 0; i < 20; i++) {
        const pair = [`u_a${i}`, `u_b${i}`] as const;
        await db.insert(t.users).values(pair.map((id) => ({ id, email: `${id}@acme.test`, instance_admin: 1, created_at: 0 })));
        // Off on odd rounds, no longer an admin on even ones.
        const change = i % 2 ? { disabled: true } : { instance_admin: false };
        const got = await Promise.all([changeUser(servers[0]!, as(pair[0]), pair[1], change, null), changeUser(servers[1]!, as(pair[1]), pair[0], change, null)]);
        expect(got.filter((r) => r.ok)).toHaveLength(1);
        const left = await db.select({ id: t.users.id }).from(t.users).where(and(eq(t.users.instance_admin, 1), eq(t.users.disabled, 0)));
        expect(left).toHaveLength(1);
        await db.update(t.users).set({ instance_admin: 0 });
      }
    } finally {
      for (const c of servers) c.close();
      useDbConfig(undefined);
    }
  });

  test("an unreachable server gets an error that says what to check", async () => {
    const bad = dbConfigFromEnv({ COREV_DATABASE_URL: "postgres://corev:secret-pw@127.0.0.1:1/corev", COREV_DATABASE_CONNECT_TIMEOUT: "3" })!;
    const err = await connectPg(bad, "x").catch((e: Error) => e);
    expect((err as Error).message).toMatch(/can't use PostgreSQL at 127\.0\.0\.1:1\/corev: the connection was refused/);
    expect((err as Error).message).not.toContain("secret-pw");
    const c = await checkDatabase(bad, home);
    expect(c.ok).toBe(false);
    expect(c.error).toMatch(/refused/);
  });
});

describe("database settings", () => {
  test("TLS defaults: verify-full off this machine, prefer on it, verify-full with a CA file", () => {
    const url = (host: string) => `postgres://u:p@${host}:5432/db`;
    expect(dbConfigFromEnv({ COREV_DATABASE_URL: url("db.example.com") })!.sslmode).toBe("verify-full");
    expect(dbConfigFromEnv({ COREV_DATABASE_URL: url("localhost") })!.sslmode).toBe("prefer");
    expect(dbConfigFromEnv({ COREV_DATABASE_URL: `${url("localhost")}?sslmode=require` })!.sslmode).toBe("require");
    const ca = dbConfigFromEnv({ COREV_DATABASE_URL: `${url("10.0.0.5")}?sslrootcert=/etc/rds.pem` })!;
    expect([ca.sslmode, ca.caFile, ca.url]).toEqual(["verify-full", "/etc/rds.pem", url("10.0.0.5")]);
    expect(() => dbConfigFromEnv({ COREV_DATABASE_URL: `${url("x")}?sslmode=sometimes` })).toThrow(/sslmode/);
    expect(() => dbConfigFromEnv({ COREV_DATABASE_URL: "mysql://x/y" })).toThrow(/postgres:\/\//);
    expect(dbConfigFromEnv({})).toBeNull();
  });

  test("schema names: one per tenant, never shared, within Postgres's 63 bytes", () => {
    const cfg = dbConfigFromEnv({ COREV_DATABASE_URL: "postgres://u:p@localhost/db" })!;
    expect(schemaName(cfg, "control", "")).toBe("corev_control");
    expect(schemaName(cfg, "tenant", "acme-ab12")).toBe("corev_t_acme_ab12");
    const long = schemaName(cfg, "tenant", `a${"b".repeat(63)}`);
    expect(long.length).toBeLessThanOrEqual(63);
    expect(long).not.toBe(schemaName(cfg, "tenant", `a${"b".repeat(62)}c`));
    expect(() => schemaName(cfg, "tenant", "Bad_Id")).toThrow();
  });
});
