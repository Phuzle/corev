import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { usageHistory } from "../../src/api/governance";
import { checkWrite } from "../../src/policy/resolve";
import { type DescriptionData, DescriptionStore } from "../../src/describe/store";
import { PrGroupStore } from "../../src/prs/store";
import { retentionPass, startRetention } from "../../src/retention";
import { type DbConfig, dbConfigFromEnv, useDbConfig } from "../../src/store/config";
import { ControlStore } from "../../src/store/control";
import { connectPg, quoteIdent } from "../../src/store/pg";
import { TenantStore } from "../../src/store/tenant";
import { setTenant } from "../../src/worker/context";
import { inUse, using } from "../../src/worker/in-use";
import { AUDIT_BATCH, cutoffOf, keepWhy, pruneAudit, pruneTenant, REVIEW_BATCH } from "../../src/worker/retention";
import { sqlAll, sqlRun } from "../db";
import { tempHome } from "../helpers";

// data.retention_days and data.audit_retention_days, on SQLite and (with
// COREV_TEST_DATABASE_URL) on PostgreSQL.

const DAY = 86_400_000;
const URL_ = process.env.COREV_TEST_DATABASE_URL;
const NOW = Date.now();
const prefix = `cvd${Math.random().toString(36).slice(2, 8)}`;

const change = (ref: string, o: object = {}) => ({ ref, provider: "github", repo: "acme/api", can_post: true, ...o });
const job = (id: string, created: number, o: object = {}) => ({ id, ws: "keep-0001", title: id, state: "done", created, changes: [change("github.com/acme/api#1")], findings: [], options: { mode: "review" }, ...o });
const run = (started: number, o: object = {}) =>
  ({ node: "n", agent: "security", task: "review", state: "done", model: "mock/m", effort: "medium", languages: ["ts"], files: 1, lines: 10, usage: { input_tokens: 100, output_tokens: 20, cache_read_tokens: 5, cache_write_tokens: 3 }, started, finished: started + 7, tool_calls: 0, findings: 2, ...o }) as never;

function suite(name: string, cfg: () => DbConfig | null) {
  describe(name, () => {
    let home: ReturnType<typeof tempHome>;
    let store: TenantStore;
    let n = 0;

    beforeAll(() => {
      home = tempHome("corev-retention-");
      useDbConfig(cfg());
    });
    beforeEach(async () => {
      store?.close();
      store = await TenantStore.open(`keep-000${++n}`, randomBytes(32));
    }, 20_000);
    afterAll(async () => {
      store.close();
      const c = cfg();
      useDbConfig(undefined);
      if (c) {
        const sql = await connectPg(c, "public", 1);
        for (const s of (await sql`SELECT nspname FROM pg_namespace WHERE nspname LIKE ${`${prefix}%`}`) as { nspname: string }[]) await sql.unsafe(`DROP SCHEMA ${quoteIdent(s.nspname)} CASCADE`);
        await sql.close();
      }
      home.done();
    }, 20_000);

    const ids = async () => (await sqlAll<{ id: string }>(store, "SELECT id FROM reviews ORDER BY id")).map((r) => r.id);
    const add = async (j: ReturnType<typeof job>, runs = 1) => {
      await store.saveReview(j);
      if (runs) await store.history.record(j.id, "acme/api", Array.from({ length: runs }, (_, i) => run(j.created + i)), new Map(), new Map([["security", 1]]));
    };

    test("an empty setting deletes nothing and writes nothing", async () => {
      await add(job("old", NOW - 4000 * DAY));
      await store.audit({ actor: "a", action: "x" });
      await sqlRun(store, "UPDATE audit SET at = ?", NOW - 4000 * DAY);
      expect(await pruneTenant(store, { reviews: null, audit: null }, { now: NOW })).toEqual({ reviews: 0, agent_runs: 0, audit: 0, kept: 0 });
      expect(await ids()).toEqual(["old"]);
      expect((await store.auditLog()).length).toBe(1);
    });

    test("the cutoff: exactly N days old stays, a millisecond more goes", async () => {
      await add(job("edge", NOW - 30 * DAY));
      await add(job("gone", NOW - 30 * DAY - 1));
      await add(job("new", NOW));
      expect(await pruneTenant(store, { reviews: 30, audit: null }, { now: NOW })).toMatchObject({ reviews: 1, agent_runs: 1, kept: 0 });
      expect(await ids()).toEqual(["edge", "new"]);
      const [entry] = await store.auditLog(1);
      expect(entry).toMatchObject({ actor: "system", action: "data.pruned", detail: { reviews: 1, agent_runs: 1, kept: 0, reviews_before: new Date(NOW - 30 * DAY).toISOString() } });
      // Nothing left to do: no second entry.
      await pruneTenant(store, { reviews: 30, audit: null }, { now: NOW });
      expect((await store.auditLog()).length).toBe(1);
    });

    test("PR descriptions: old ones go, but a person's no outlives its texts", async () => {
      const d = new DescriptionStore(store);
      const data = { ref: "x", title: "T", body: "secret plan", text: "secret plan", found: "their words", before: "b", after: "", on_pr: null, shortened: null, sig: "block:1" } as unknown as DescriptionData;
      for (const s of ["applied", "removed", "kept", "edited", "writing"] as const) await d.create(`github.com/acme/api#${s}`, "github:acme/api", s, data);
      await sqlRun(store, "UPDATE pr_descriptions SET updated_at = ?", NOW - 40 * DAY);
      await pruneTenant(store, { reviews: 30, audit: null }, { now: NOW });
      const left = await d.list();
      expect(left.map((r) => r.state).sort()).toEqual(["edited", "kept", "removed", "writing"]);
      const kept = left.find((r) => r.state === "removed")!;
      expect([kept.data.body, kept.data.text, kept.data.found, kept.data.before, kept.data.sig, kept.updated_at]).toEqual(["", "", "", "", "block:1", NOW - 40 * DAY]);
      await sqlRun(store, "UPDATE pr_descriptions SET updated_at = ?", NOW - 500 * DAY);
      await pruneTenant(store, { reviews: 30, audit: null }, { now: NOW });
      expect((await d.list()).map((r) => r.state)).toEqual(["writing"]);
    });

    test("what is kept: unfinished, running, waiting for approval, linked and grouped reviews", async () => {
      const at = NOW - 100 * DAY;
      for (const s of ["queued", "fetching", "waiting_ci", "reviewing"]) await add(job(`s-${s}`, at, { state: s }), 0);
      for (const s of ["error", "cancelled"]) await add(job(`s-${s}`, at, { state: s }), 0);
      await add(job("live", at));
      await add(job("approve", at, { options: { mode: "approve" } }));
      await add(job("approve-posted", at, { options: { mode: "approve" }, changes: [change("github.com/acme/api#1", { posted: { url: null, at, inline: 0, failed: 0, by: "a" } })] }));
      await add(job("approve-local", at, { options: { mode: "approve" }, changes: [change("local:/x::uncommitted", { can_post: false })] }));
      // The mode a policy gave it, one never recorded, and an auto-post that didn't happen.
      await add(job("policy-approve", at, { options: {}, mode: "approve" }));
      await add(job("mode-unknown", at, { options: undefined, mode: undefined }));
      await add(job("autopost-failed", at, { mode: "autopost", findings: [{ id: "f" }] }));
      await add(job("autopost-nothing", at, { mode: "autopost" }));
      // Failed before corev knew the PR: only what the person typed.
      await add(job("typed", at, { state: "error", changes: [change("https://github.com/acme/api/pull/9", { can_post: false, repo: "" })] }), 0);
      await add(job("unreadable", at, { state: "error", changes: [change("what?", { can_post: false, repo: "" })] }), 0);
      await add(job("linked", at));
      await sqlRun(store, "INSERT INTO issue_links (review_id, finding_id, integration, key, url, created_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)", "linked", "f1", "jira-1", "SEC-1", "https://x.test/SEC-1", at, "{}");
      await add(job("grouped", at, { changes: [change("github.com/Acme/API#9")] }));
      await add(job("bundle", at, { changes: [change("github.com/acme/other#1")] }));
      const groups = new PrGroupStore(store);
      const g = await groups.create({ name: "Billing", members: [{ ref: "github.com/acme/api#9", repo_key: "github:acme/api" }] });
      await groups.update(g.id, { archived: true });
      await groups.setLastReview(g.id, { id: "bundle", at });
      const r = await pruneTenant(store, { reviews: 30, audit: null }, { now: NOW, isRunning: (id) => id === "live", canon: (ref) => (ref.endsWith("/api/pull/9") ? "github.com/acme/api#9" : null) });
      expect(await ids()).toEqual(["approve", "autopost-failed", "bundle", "grouped", "linked", "live", "mode-unknown", "policy-approve", "s-fetching", "s-queued", "s-reviewing", "s-waiting_ci", "typed", "unreadable"]);
      expect(r).toMatchObject({ reviews: 5, kept: 14 });
    });

    test("what changed after a review was listed counts: a link, a group, a new state, being posted", async () => {
      const at = NOW - 100 * DAY;
      for (const id of ["link", "state", "post", "go"]) await add(job(id, at));
      const busy = new Set<string>();
      const r = await pruneTenant(store, { reviews: 30, audit: null }, { now: NOW, isRunning: (id) => busy.has(id), beforeDelete: async () => {
        await sqlRun(store, "INSERT INTO issue_links (review_id, finding_id, integration, key, url, created_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)", "link", "f1", "jira-1", "SEC-1", "https://x.test/SEC-1", at, "{}");
        await store.updateReview(job("state", at, { state: "reviewing" }));
        busy.add("post");
      } });
      expect(await ids()).toEqual(["link", "post", "state"]);
      expect(r).toMatchObject({ reviews: 1, agent_runs: 1, kept: 3 });
      expect((await store.history.forReview("link")).length).toBe(1);
    });

    test("an edit never brings a deleted review back, and a restart leaves finished ones alone", async () => {
      await add(job("gone", NOW - 60 * DAY));
      await add(job("stopped", NOW, { state: "cancelled" }));
      await add(job("cut", NOW, { state: "reviewing" }));
      await pruneTenant(store, { reviews: 30, audit: null }, { now: NOW });
      expect(await store.updateReview(job("gone", NOW - 60 * DAY))).toBe(false);
      expect(await store.failUnfinished("restart")).toBe(1);
      expect(await ids()).toEqual(["cut", "stopped"]);
      expect(await store.review("stopped")).toMatchObject({ state: "cancelled" });
      expect(await store.review("cut")).toMatchObject({ state: "error", error: "restart" });
    });

    test("while a review is being deleted nothing starts on it, and PR groups wait on PostgreSQL", async () => {
      await add(job("old", NOW - 60 * DAY));
      const groups = new PrGroupStore(store);
      let posted = false;
      let made: Promise<unknown> | undefined;
      let early = false;
      const r = await pruneTenant(store, { reviews: 30, audit: null }, { now: NOW, isRunning: inUse, whileDeleting: async () => {
        await expect(using("old", async () => void (posted = true))).rejects.toThrow("deleting it now");
        if (store.orm.dialect === "postgres") {
          made = groups.create({ name: "Late", members: [{ ref: "github.com/acme/api#1", repo_key: "github:acme/api" }] }).then(() => (early = true));
          await Bun.sleep(50);
          expect(early).toBe(false);
        }
      } });
      await made;
      expect({ posted, reviews: r.reviews }).toEqual({ posted: false, reviews: 1 });
      expect(await using("old", async () => 1)).toBe(1);
      // In use: it waits for the next pass.
      await add(job("busy", NOW - 60 * DAY));
      await using("busy", async () => expect((await pruneTenant(store, { reviews: 30, audit: null }, { now: NOW, isRunning: inUse })).reviews).toBe(0));
    });

    test("two passes at once don't deadlock", async () => {
      for (let i = 0; i < 120; i++) await store.saveReview(job(`t${String((i * 37) % 120).padStart(3, "0")}`, NOW - 60 * DAY));
      const [a, b] = await Promise.all([1, 2].map(() => pruneTenant(store, { reviews: 30, audit: null }, { now: NOW })));
      expect(a!.reviews + b!.reviews).toBe(120);
    });

    test("a review that can't be read is kept and stops nothing else", async () => {
      const at = NOW - 100 * DAY;
      await add(job("a-bad", at, { changes: undefined }));
      await add(job("b-good", at + 1));
      await store.audit({ actor: "a", action: "old" });
      await sqlRun(store, "UPDATE audit SET at = ?", at);
      expect(await pruneTenant(store, { reviews: 30, audit: 90 }, { now: NOW })).toMatchObject({ reviews: 1, kept: 1, audit: 1 });
      expect(await ids()).toEqual(["a-bad"]);
    });

    test("a pass that fails halfway still says what it deleted, and prunes the audit log", async () => {
      const at = NOW - 100 * DAY;
      for (let i = 0; i < REVIEW_BATCH + 1; i++) await store.saveReview(job(`h${String(i).padStart(3, "0")}`, at + i));
      await store.audit({ actor: "a", action: "old" });
      await sqlRun(store, "UPDATE audit SET at = ?", at);
      let batch = 0;
      await expect(pruneTenant(store, { reviews: 30, audit: 90 }, { now: NOW, beforeDelete: async () => {
        if (++batch === 2) throw new Error("disk full");
      } })).rejects.toThrow("disk full");
      expect(await store.auditLog()).toMatchObject([{ action: "data.pruned", detail: { reviews: REVIEW_BATCH, audit: 1, error: expect.any(String) } }]);
    });

    test("a member's month counts reviews by when they were created", async () => {
      const month = new Date(new Date(NOW).getFullYear(), new Date(NOW).getMonth(), 1).getTime();
      // Created just before the month, ran into it.
      const j = job("over", month - 1000, { by: { id: "ann", name: "Ann", kind: "user" } });
      await store.saveReview(j);
      await store.history.record("over", "acme/api", [run(month + 1000)], new Map(), new Map());
      const usage = await store.history.usageSince(month);
      await store.orm.tx((tx) => store.history.retire(["over"], new Map([["over", { member: "ann", created: j.created }]]), tx));
      expect(await store.history.keptByMember(month)).toEqual([]);
      expect(await store.history.usageSince(month)).toEqual(usage);
    });

    test("large reviews go in smaller batches", async () => {
      const big = "x".repeat(1_500_000);
      for (let i = 0; i < 6; i++) await store.saveReview(job(`big${i}`, NOW - 90 * DAY + i, { summary: big }));
      let batches = 0;
      expect((await pruneTenant(store, { reviews: 30, audit: null }, { now: NOW, beforeDelete: async () => void batches++ })).reviews).toBe(6);
      expect(batches).toBe(3);
    }, 20_000);

    test("more than one batch, with kept reviews in between, and runs left by reviews deleted by hand", async () => {
      const total = REVIEW_BATCH * 2 + 7;
      // Many share one time, so paging has to go by id too.
      await store.orm.db.insert(store.orm.t.reviews).values(Array.from({ length: total }, (_, i) => {
        const j = job(`r${String(i).padStart(4, "0")}`, NOW - 90 * DAY + Math.floor(i / 40), i % 10 === 0 ? { state: "queued" } : {});
        return { id: j.id, created_at: j.created, state: j.state, title: j.title, data: JSON.stringify(j), thread: null };
      }));
      for (let i = 0; i < REVIEW_BATCH + 3; i++) await store.history.record(`hand-${i}`, "acme/api", [run(NOW - 50 * DAY)], new Map(), new Map());
      await store.history.record("hand-new", "acme/api", [run(NOW - DAY)], new Map(), new Map());
      const kept = Math.ceil(total / 10);
      expect(await pruneTenant(store, { reviews: 30, audit: null }, { now: NOW, canon: () => null })).toMatchObject({ reviews: total - kept, kept, agent_runs: REVIEW_BATCH + 3 });
      expect((await ids()).length).toBe(kept);
      expect((await store.history.forReview("hand-new")).length).toBe(1);
    });

    test("usage, agent cards and budgets read the same after a pass", async () => {
      const month = new Date(new Date(NOW).getFullYear(), new Date(NOW).getMonth(), 1).getTime();
      setTenant({ id: "keep", store, hostCredentials: false, main: { call: async () => ({}) } as never, emit() {}, setBusy() {}, metric() {} });
      await store.set("prices", { "mock/m": { input: 3, output: 15, cache_read: 1, cache_write: 2 }, "b/x": { input: 1, output: 2, cache_read: 0, cache_write: 0 } });
      for (let i = 0; i < 12; i++) {
        const at = NOW - (i * 5 + 1) * DAY;
        const j = job(`u${i}`, at, { by: { id: i % 2 ? "ann" : "bo", name: "x", kind: "user" } });
        await store.saveReview(j);
        // Over midnight, on two models and agents, with a failure and a run that never reached a model.
        await store.history.record(j.id, i % 3 ? "acme/api" : "acme/web", [run(at), run(at + 1), run(at + DAY / 2, { agent: "style", model: "b/x" }), run(at + 2, { state: "failed", model: "", agent: "style" })], new Map(), new Map([["security", 1]]));
      }
      const read = async () => ({
        page: await usageHistory(45),
        month: await store.history.usageSince(month),
        agents: await store.history.statsSince(0),
        repos: await store.history.repos(),
      });
      const before = await read();
      const r = await pruneTenant(store, { reviews: 2, audit: null }, { now: NOW });
      expect(r).toMatchObject({ reviews: 11, agent_runs: 44 });
      expect(await read()).toEqual(before);
      // Nothing kept leads back to a review, and who started it is known only for the current month.
      const rows = await sqlAll<{ review: string; member: string | null; at: number }>(store, "SELECT review, member, created AS at FROM usage_kept");
      expect(rows.every((x) => !/^u\d+$/.test(x.review))).toBe(true);
      expect(rows.filter((x) => x.at < month).every((x) => x.member === null)).toBe(true);
      expect((await store.history.keptByMember(month)).length).toBe(rows.filter((x) => x.at >= month).length);
      // A second pass changes nothing.
      await pruneTenant(store, { reviews: 2, audit: null }, { now: NOW });
      expect(await read()).toEqual(before);
    });

    test("a crash between adding up and deleting counts nothing twice", async () => {
      await add(job("crash", NOW - 60 * DAY), 3);
      const before = await store.history.usageSince(0);
      await expect(
        store.orm.tx(async (tx) => {
          await store.history.retire(["crash"], new Map([["crash", { member: "ann", created: NOW }]]), tx);
          throw new Error("power cut");
        }),
      ).rejects.toThrow("power cut");
      expect(await store.history.usageSince(0)).toEqual(before);
      expect((await sqlAll(store, "SELECT id FROM usage_kept")).length).toBe(0);
      await pruneTenant(store, { reviews: 30, audit: null }, { now: NOW });
      expect(await store.history.usageSince(0)).toEqual(before);
      expect(await ids()).toEqual([]);
    });

    test("the audit log: older rows go, in batches, and the pass says so", async () => {
      const { db, t } = store.orm;
      const rows = (count: number, at: number) => Array.from({ length: count }, () => ({ at, actor: "a", action: "x", target: null, detail: null, ip: null }));
      await db.insert(t.audit).values(rows(AUDIT_BATCH, NOW - 91 * DAY));
      await db.insert(t.audit).values(rows(20, NOW - 91 * DAY));
      await db.insert(t.audit).values(rows(3, NOW - 90 * DAY));
      expect((await pruneTenant(store, { reviews: null, audit: 90 }, { now: NOW })).audit).toBe(AUDIT_BATCH + 20);
      const left = await store.auditLog();
      expect(left.length).toBe(4);
      expect(left[0]).toMatchObject({ action: "data.pruned", detail: { audit: AUDIT_BATCH + 20, audit_before: new Date(NOW - 90 * DAY).toISOString() } });
      expect(await pruneAudit(store.orm, t.audit, NOW - 90 * DAY)).toBe(0);
    });

    test("other work gets a turn during a long pass", async () => {
      await store.orm.db.insert(store.orm.t.reviews).values(Array.from({ length: REVIEW_BATCH * 4 }, (_, i) => {
        const j = job(`w${i}`, NOW - 90 * DAY);
        return { id: j.id, created_at: j.created, state: j.state, title: j.title, data: JSON.stringify(j), thread: null };
      }));
      let done = false;
      let saves = 0;
      const pass = pruneTenant(store, { reviews: 30, audit: null }, { now: NOW }).then((r) => ((done = true), r));
      while (!done) {
        await store.saveReview(job("running", NOW, { state: "reviewing" }));
        saves++;
        await Bun.sleep(0);
      }
      expect((await pass).reviews).toBe(REVIEW_BATCH * 4);
      expect(saves).toBeGreaterThan(3);
      expect(await ids()).toEqual(["running"]);
    });
  });
}

suite("retention on SQLite", () => null);
if (URL_) suite("retention on PostgreSQL", () => dbConfigFromEnv({ COREV_DATABASE_URL: URL_, COREV_DATABASE_PREFIX: prefix, COREV_DATABASE_SSLMODE: process.env.COREV_TEST_DATABASE_SSLMODE }));

describe("retention settings", () => {
  test("audit logs are kept for at least 90 days, reviews for at least one", () => {
    expect(() => checkWrite([], "tenant", "data.audit_retention_days", 89)).toThrow(/at least 90/);
    expect(() => checkWrite([], "tenant", "data.audit_retention_days", 90)).not.toThrow();
    expect(() => checkWrite([], "tenant", "data.retention_days", 0)).toThrow(/at least 1/);
    expect(cutoffOf(null, NOW)).toBeNull();
    expect(cutoffOf(0, NOW)).toBeNull();
  });
  test("a state corev doesn't know is kept", () => {
    expect(keepWhy(job("x", 0, { state: "someday" }) as never, { linked: new Set(), grouped: new Set(), bundles: new Set() })).toBe("unfinished");
  });
});

describe("the daily run from main", () => {
  let home: ReturnType<typeof tempHome>;
  let control: ControlStore;
  beforeAll(async () => {
    home = tempHome();
    control = await ControlStore.open();
    for (const id of ["one", "two"]) await control.addTenant({ id, name: id, wrapped_key: "", host_credentials: false });
  });
  afterAll(() => {
    control.close();
    home.done();
  });

  test("every workspace gets a pass even when one fails, and the instance log follows the instance setting", async () => {
    const calls: string[] = [];
    const sup = { visit: async (t: string, m: string) => {
      calls.push(`${t} ${m}`);
      if (t === "one") throw new Error("no worker");
      return { reviews: 0, agent_runs: 0, audit: 0, kept: 0 };
    } } as never;
    await control.audit({ actor: "a", action: "old" });
    await sqlRun(control, "UPDATE audit SET at = ? WHERE action = ?", NOW - 200 * DAY, "old");
    await retentionPass({ control, vault: { locked: false }, sup }, NOW);
    expect(calls).toEqual(["one system.retention", "two system.retention"]);
    // An hour later only the one that failed is due; a day later both are.
    await retentionPass({ control, vault: { locked: false }, sup }, NOW + 3_600_000);
    expect(calls.splice(0)).toEqual(["one system.retention", "two system.retention", "one system.retention"]);
    await retentionPass({ control, vault: { locked: false }, sup }, NOW + DAY);
    expect(calls.splice(0).length).toBe(2);
    // A clock that was ahead doesn't stop it until then.
    await control.setSetting("retention.last", { "": NOW + 400 * DAY, one: NOW + 400 * DAY, two: NOW + 400 * DAY });
    await retentionPass({ control, vault: { locked: false }, sup }, NOW);
    expect(calls.splice(0).length).toBe(2);
    await control.setSetting("retention.last", undefined);
    expect((await control.auditLog(10)).map((e) => e.action)).toContain("old");
    await control.setPolicy("instance", "", "data.audit_retention_days", { value: 90, locked: false });
    await retentionPass({ control, vault: { locked: false }, sup }, NOW);
    expect((await control.auditLog(10)).map((e) => e.action)).toEqual(["data.pruned"]);
  });

  test("a workspace that never answers doesn't hold up the next", async () => {
    await control.setSetting("retention.last", undefined);
    const calls: string[] = [];
    const sup = { visit: (t: string) => (calls.push(t), t === "one" ? new Promise(() => {}) : Promise.resolve({ reviews: 0, agent_runs: 0, audit: 0, kept: 0 })) } as never;
    await retentionPass({ control, vault: { locked: false }, sup }, NOW, 30);
    expect(calls).toEqual(["one", "two"]);
    await control.setSetting("retention.last", undefined);
  });

  test("once a day, and not while locked", async () => {
    let passes = 0;
    const vault = { locked: true };
    const sup = { visit: async (t: string) => {
      if (t === "one") passes++;
      return { reviews: 0, agent_runs: 0, audit: 0, kept: 0 };
    } } as never;
    const stop = startRetention({ control, vault, sup }, 5);
    await Bun.sleep(40);
    expect(passes).toBe(0);
    vault.locked = false;
    await Bun.sleep(80);
    expect(passes).toBe(1);
    await control.setSetting("retention.last", { "": Date.now() - DAY, one: Date.now() - DAY, two: Date.now() - DAY });
    await Bun.sleep(80);
    stop();
    expect(passes).toBe(2);
  });
});
