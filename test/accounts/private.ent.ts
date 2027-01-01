import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { forgetAccounts } from "../../src/accounts/github";
import { accounts } from "../../src/api/accounts";
import { system } from "../../src/api/system";
import { type Actor, ROLE_PERMS } from "../../src/auth/rbac";
import { SYSTEM_ACTOR, withWho } from "../../src/auth/worker";
import { updateWorkspace } from "../../src/config";
import { seed } from "../../src/dev/seed";
import { runRules } from "../../src/integrations/issues/rules";
import { providers } from "../../src/providers";
import type { Change } from "../../src/providers/types";
import type { Job } from "../../src/review";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { Vault } from "../../src/vault";
import { clearTenant, setTenant } from "../../src/worker/context";
import { handlers } from "../../src/worker/handlers";
import { Endpoint } from "../../src/worker/rpc";
import { tempHome } from "../helpers";
import { FakeGitHub, sha } from "./fake";

// A review someone runs only for themselves (T-21): nobody else sees it or hears of it, corev's own
// account never posts from it, and its owner can post it with their own. Run by private-ent.test.ts.

const ORIGIN = "https://corev.acme.test";
const REF = "github.com/acme/web#7";
const member = (id: string, role: keyof typeof ROLE_PERMS = "reviewer"): Actor => ({ kind: "user", id, name: `${id}@acme.dev`, role, perms: [...ROLE_PERMS[role]] });
const maya = member("u_maya");
const owner = member("u_owner", "owner");
const mayasToken: Actor = { ...maya, kind: "token" };
const DIFF = `diff --git a/src/cart.ts b/src/cart.ts
--- a/src/cart.ts
+++ b/src/cart.ts
@@ -1,3 +1,4 @@
 export function total(items: { price: number }[], discount = 0) {
-  return items.reduce((n, i) => n + i.price, 0) * (1 - discount);
+  if (!items.length) return 0;
+  return items.reduce((n, i) => n + i.price, 0);
 }
`;

let home: ReturnType<typeof tempHome>;
let control: ControlStore;
let store: TenantStore;
let hub: FakeGitHub;
/** Who main says is in the org. */
let members: string[] = [];
let events: { name: string; data: any }[] = [];
const realFetch = globalThis.fetch;
const gh = providers.github;
const real = { fetch: gh.fetch, whoami: gh.whoami, checks: gh.checks, branchChecks: gh.branchChecks };
const h = withWho({ ...handlers(), ...accounts.handlers(), ...system.handlers() }) as Record<string, (p: any) => any>;
const as = (who: Actor, m: string, p: Record<string, unknown> = {}) => Promise.resolve().then(() => h[m]!({ ...p, who, actor: who.name }));

beforeAll(async () => {
  home = tempHome("corev-private-");
  control = await ControlStore.open();
  const vault = await Vault.open(control);
  const id = await seed(control, vault);
  store = await TenantStore.open(id, await vault.tenantKey(id));
  const main: Endpoint = new Endpoint((m) => {
    if (m.t === "req") queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: m.method === "members.ids" ? members : m.method === "policy.upper" || m.method === "members.hosts" ? [] : null }));
  }, id);
  setTenant({ id, store, hostCredentials: false, main, emit: (name, data) => void events.push({ name, data }), setBusy() {} });
  await store.setPolicy("tenant", "", "ci.wait", { value: "off", locked: false });
  Object.assign(gh, {
    fetch: async (): Promise<Change> => ({
      ref: REF, provider: "github", owner: "acme", repo: "acme/web", number: 7, title: "Skip the discount", body: "Returns early.", author: "arjun", url: "https://github.com/acme/web/pull/7",
      base_label: "main", head_label: "x", head_sha: sha("a"), base_sha: sha("b"), diff: DIFF, can_post: true, readHead: async () => null, readBase: async () => null,
    }),
    whoami: async () => ({ login: "corev-acme[bot]", via: "test" }),
    checks: async () => [],
    branchChecks: async () => [],
  });
});
beforeEach(async () => {
  hub = new FakeGitHub();
  globalThis.fetch = hub.fetch;
  await forgetAccounts();
  for (const j of await store.reviews<Job>(1000)) await store.deleteReview(j.id);
  events = [];
  await updateWorkspace(store.id, (w) => {
    w.orgs = [];
    w.github.actor = "app";
    w.github.host = "github.com";
    w.github.app = { host: "github.com", id: 777, slug: "corev-acme", name: "corev acme", owner: "acme", client_id: "Iv1.abc", pem: "pem", webhook_secret: "w", html_url: "https://github.com/apps/corev-acme", client_secret: hub.secret, user_callback: `${ORIGIN}/api/github/user/callback` };
  });
});
afterAll(() => {
  globalThis.fetch = realFetch;
  Object.assign(gh, real);
  clearTenant();
  store.close();
  control.close();
  home.done();
});

async function ended(id: string) {
  for (let i = 0; i < 500; i++) {
    const j = await store.review<Job>(id);
    if (j && ["done", "error", "cancelled"].includes(j.state)) return j;
    await Bun.sleep(20);
  }
  throw new Error("the review never ended");
}
async function run(who: Actor, options: Record<string, unknown>) {
  const { id } = await as(who, "reviews.start", { refs: [REF], options: { group: "quick", ...options } });
  const j = await ended(id);
  expect(j.error).toBe(null);
  return j;
}
const connect = async () => as(maya, "accounts.github.finish", { ...hub.consent((await as(maya, "accounts.github.connect", { origin: ORIGIN })).url, "maya"), error: "" });
const wanted = (j: Job) => ({ id: j.id, change: 0, summary: "Looks risky.", findings: j.findings.map((f) => ({ id: f.id, body: f.body })) });

test("only its owner sees it, and only signed in themselves", async () => {
  const j = await run(maya, { private: true, notes: "my own worry" });
  expect(j.private_to).toBe("u_maya");
  for (const other of [owner, mayasToken, SYSTEM_ACTOR]) {
    for (const m of ["reviews.get", "reviews.markdown", "reviews.delete", "reviews.diff", "reviews.cost", "reviews.post"]) await expect(as(other, m, wanted(j))).rejects.toMatchObject({ status: 404 });
    await expect(as(other, "reviews.finding", { id: j.id, finding: "x", state: "accepted" })).rejects.toMatchObject({ status: 404 });
    expect(await as(other, "reviews.list")).toEqual([]);
  }
  expect((await as(maya, "reviews.list")).map((r: any) => [r.id, r.private])).toEqual([[j.id, true]]);
  expect((await as(maya, "reviews.get", { id: j.id })).id).toBe(j.id);
});

test("no event of it goes out under the names alerts, rules and triggers listen for", async () => {
  await run(maya, { private: true });
  expect([...new Set(events.filter((e) => ["review", "review.run", "private"].includes(e.name)).map((e) => e.name))]).toEqual(["private"]);
  expect(events.filter((e) => e.name === "private").every((e) => e.data.to === "u_maya")).toBe(true);
  const row = (await store.auditLog(5)).find((a) => a.action === "review.start")!;
  // That she ran one is on record; what she asked for isn't.
  expect(row.detail).toEqual({ refs: [REF], private: true });
});

test("a run for everyone is its own run, and doesn't build on a private one", async () => {
  const first = await as(maya, "reviews.start", { refs: [REF], options: { group: "quick", private: true } });
  const second = await as(owner, "reviews.start", { refs: [REF], options: { group: "quick" } });
  expect(second.id).not.toBe(first.id);
  await expect(as(owner, "reviews.cancel", { id: first.id })).rejects.toMatchObject({ status: 409 });
  const mine = await ended(first.id);
  await ended(second.id);
  expect((await run(owner, {})).followup?.from).toBe(second.id);
  await as(owner, "reviews.delete", { id: second.id });
  for (const r of await as(owner, "reviews.list")) await as(owner, "reviews.delete", { id: r.id });
  expect((await run(owner, {})).followup).toBeUndefined();
  expect((await as(maya, "reviews.get", { id: mine.id })).private_to).toBe("u_maya");
});

test("corev's own account never posts, suggests or files from it", async () => {
  const j = await run(maya, { private: true });
  const who = { ...maya, perms: [...ROLE_PERMS.owner] };
  for (const [m, p] of [["reviews.post", wanted(j)], ["reviews.description.post", { id: j.id, change: 0 }], ["reviews.description.apply", { id: j.id, change: 0 }]] as const) {
    await expect(as(who, m, p)).rejects.toThrow("only you can see this review");
  }
  await runRules(j.id);
  expect(hub.writes()).toEqual([]);
  expect((await store.review<Job>(j.id))!.notes).toEqual(j.notes);
});

test("it can't be asked for by a token, or post by itself", async () => {
  await expect(as(mayasToken, "reviews.start", { refs: [REF], options: { private: true } })).rejects.toMatchObject({ status: 403 });
  await expect(as(SYSTEM_ACTOR, "reviews.start", { refs: [REF], options: { private: true } })).rejects.toMatchObject({ status: 403 });
  await store.setPolicy("tenant", "", "posting.autopost_allowed", { value: true, locked: false });
  await expect(as({ ...maya, perms: [...ROLE_PERMS.owner] }, "reviews.start", { refs: [REF], options: { private: true, mode: "autopost" } })).rejects.toThrow("posted by you");
  await store.setPolicy("tenant", "", "posting.autopost_allowed", null);
});

test("its owner posts it as themselves, once; then everyone sees it", async () => {
  const j = await run(maya, { private: true });
  await expect(as(maya, "reviews.post_as_me", wanted(j))).rejects.toThrow("connect your GitHub account first");
  await expect(as(owner, "reviews.post_as_me", wanted(j))).rejects.toMatchObject({ status: 404 });
  await connect();
  hub.fail.set("POST /repos/acme/web/pulls/7/reviews", () => Response.json({ message: "Server Error" }, { status: 500 }));
  await expect(as(maya, "reviews.post_as_me", wanted(j))).rejects.toMatchObject({ status: 502 });
  await expect(as(owner, "reviews.get", { id: j.id })).rejects.toMatchObject({ status: 404 });
  hub.fail.clear();
  await as(maya, "reviews.post_as_me", wanted(j));
  expect(hub.reviews.map((r) => [r.event, r.by, r.commit_id])).toEqual([["COMMENT", "maya-chen", sha("a")]]);
  expect(hub.reviews[0].body).toContain("AI agent review");
  expect(hub.reviews[0].body).toContain("posted by maya-chen");
  const seen = await as(owner, "reviews.get", { id: j.id });
  expect(seen.private_to).toBeUndefined();
  expect(seen.changes[0].posted.by).toBe("maya-chen");
  await expect(as(maya, "reviews.post_as_me", wanted(j))).rejects.toMatchObject({ status: 409 });
  expect(hub.reviews.length).toBe(1);
  expect((await as(maya, "accounts.list")).recent[0]).toMatchObject({ what: "posted", ref: REF });
});

test("when its owner leaves, it is deleted, and nobody else's is", async () => {
  const mine = await run(maya, { private: true });
  const theirs = await run(owner, { private: true });
  const all = await run(owner, {});
  const going = await as(maya, "reviews.start", { refs: [REF], options: { private: true } });
  await h["accounts.forget"]!({ user: "u_maya", by: "owner" });
  for (let i = 0; i < 300 && (await store.review(going.id)); i++) await Bun.sleep(20);
  expect([await store.review(mine.id), await store.review(going.id)]).toEqual([undefined, undefined]);
  expect([(await store.review<Job>(theirs.id))?.id, (await store.review<Job>(all.id))?.id]).toEqual([theirs.id, all.id]);
});

test("agent history names it to its owner only", async () => {
  const j = await run(maya, { private: true });
  const agent = (await store.history.forReview(j.id))[0]!.agent;
  const ids = async (who: Actor) => (await as(who, "agents.history", { id: agent })).map((r: any) => r.review_id);
  expect(await ids(maya)).toContain(j.id);
  for (const other of [owner, member("u_viewer", "viewer"), mayasToken]) expect(await ids(other)).not.toContain(j.id);
});

test("her next private run doesn't build on it, so posting that one shows nothing of this one", async () => {
  const first = await run(maya, { private: true });
  await as(maya, "reviews.finding", { id: first.id, finding: first.findings[0]!.id, state: "rejected", reason: "only I think so" });
  const second = await run(maya, { private: true });
  expect([second.followup, second.rejected ?? []]).toEqual([undefined, []]);
  await connect();
  await as(maya, "reviews.post_as_me", { id: second.id, change: 0, summary: "Looks fine.", findings: [] });
  expect(JSON.stringify(await as(owner, "reviews.get", { id: second.id }))).not.toContain("only I think so");
  // Of a private review, the audit log says only that someone ran it and posted it.
  const said = (await store.auditLog(200)).filter((e) => e.target?.startsWith(first.id) || e.target?.startsWith(second.id)).map((e) => e.action);
  expect(said.sort()).toEqual(["review.posted", "review.start", "review.start"]);
});

test("once posted, issue rules still leave it alone", async () => {
  const j = await run(maya, { private: true });
  await connect();
  await as(maya, "reviews.post_as_me", wanted(j));
  const seen = (await store.review<Job>(j.id))!;
  expect([seen.private_to, seen.was_private]).toEqual([undefined, true]);
  await runRules(j.id);
  expect((await store.review<Job>(j.id))!.notes).toEqual(j.notes);
});

test("it covers one pull request", async () => {
  await expect(as(maya, "reviews.start", { refs: [REF, "github.com/acme/web#8"], options: { private: true } })).rejects.toMatchObject({ status: 400 });
});

test("a mark made while it is being posted isn't lost, and doesn't undo the post", async () => {
  const j = await run(maya, { private: true });
  await connect();
  const marks = j.findings.map((f) => as(maya, "reviews.finding", { id: j.id, finding: f.id, state: "accepted" }));
  await Promise.all([as(maya, "reviews.post_as_me", wanted(j)), ...marks]);
  const now = (await store.review<Job>(j.id))!;
  expect([now.private_to, now.changes[0]!.posted?.by, now.findings.map((f) => f.state)]).toEqual([undefined, "maya-chen", j.findings.map(() => "accepted")]);
});

test("the daily pass forgets someone who left while corev was down", async () => {
  const mine = await run(maya, { private: true });
  const theirs = await run(owner, { private: true });
  await connect();
  members = ["u_maya", "u_owner"];
  await h["system.retention"]!({ actor: "system" });
  expect(await store.review(mine.id)).toBeDefined();
  members = ["u_owner"];
  await h["system.retention"]!({ actor: "system" });
  expect([await store.review(mine.id), (await store.review<Job>(theirs.id))?.id]).toEqual([undefined, theirs.id]);
  expect((await as(maya, "accounts.list")).accounts[0].state).toBe("none");
});
