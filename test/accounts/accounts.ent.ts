import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { forgetAccounts } from "../../src/accounts/github";
import { accounts } from "../../src/api/accounts";
import { prs } from "../../src/api/prs";
import { type Actor, ROLE_PERMS } from "../../src/auth/rbac";
import { withWho } from "../../src/auth/worker";
import { applyPatch, updateWorkspace } from "../../src/config";
import { seed } from "../../src/dev/seed";
import { forgetPrs } from "../../src/prs/source";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { Vault } from "../../src/vault";
import { clearTenant, setTenant } from "../../src/worker/context";
import { Endpoint } from "../../src/worker/rpc";
import { enterprise } from "../enterprise/orgs-helpers";
import { tempHome } from "../helpers";
import { FakeGitHub, sha } from "./fake";

// Each member's GitHub account is theirs alone: nobody finishes another's sign-in, uses it, or sees it.
// Run by accounts-ent.test.ts.

const ORIGIN = "https://corev.acme.test";
const REF = "github.com/acme/web#7";
const member = (id: string, role: keyof typeof ROLE_PERMS = "reviewer", repos?: string[]): Actor => ({ kind: "user", id, name: `${id}@acme.dev`, role, perms: [...ROLE_PERMS[role]], ...(repos ? { repos } : {}) });
const maya = member("u_maya");
const arjun = member("u_arjun");
const admin = member("u_admin", "admin");

describe("in the worker", () => {
  let home: ReturnType<typeof tempHome>;
  let control: ControlStore;
  let store: TenantStore;
  let gh: FakeGitHub;
  const realFetch = globalThis.fetch;
  const h = withWho({ ...accounts.handlers(), ...prs.handlers() }) as Record<string, (p: any) => any>;
  const as = (who: Actor, m: string, p: Record<string, unknown> = {}) => Promise.resolve().then(() => h[m]!({ ...p, who, actor: who.name }));
  const start = async (who: Actor, github: string) => gh.consent((await as(who, "accounts.github.connect", { origin: ORIGIN })).url, github);
  const connect = async (who: Actor, github: string) => as(who, "accounts.github.finish", { ...(await start(who, github)), error: "" });
  const state = async (who: Actor) => (await as(who, "accounts.list")).accounts[0];

  beforeAll(async () => {
    home = tempHome("corev-accounts-ent-");
    control = await ControlStore.open();
    const vault = await Vault.open(control);
    const id = await seed(control, vault);
    store = await TenantStore.open(id, await vault.tenantKey(id));
    const main: Endpoint = new Endpoint((m) => {
      if (m.t === "req") queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: m.method === "policy.upper" || m.method === "members.hosts" ? [] : null }));
    }, id);
    setTenant({ id, store, hostCredentials: false, main, emit() {}, setBusy() {} });
  });
  beforeEach(async () => {
    gh = new FakeGitHub();
    globalThis.fetch = gh.fetch;
    await forgetAccounts();
    forgetPrs();
    await updateWorkspace(store.id, (w) => {
      w.orgs = [];
      w.github.actor = "app";
      w.github.host = "github.com";
      w.github.app = { host: "github.com", id: 777, slug: "corev-acme", name: "corev acme", owner: "acme", client_id: "Iv1.abc", pem: "pem", webhook_secret: "w", html_url: "https://github.com/apps/corev-acme", client_secret: gh.secret, user_callback: `${ORIGIN}/api/github/user/callback` };
    });
  });
  afterAll(() => {
    globalThis.fetch = realFetch;
    clearTenant();
    store.close();
    control.close();
    home.done();
  });

  test("whoever changes the GitHub address doesn't get the app's secret sent there", async () => {
    const back = await start(maya, "maya");
    await updateWorkspace(store.id, (w) => applyPatch(w, { github: { host: "git.evil.test" } }));
    await expect(as(maya, "accounts.github.finish", { ...back, error: "" })).rejects.toThrow();
    await expect(as(maya, "accounts.github.connect", { origin: ORIGIN })).rejects.toThrow();
    expect(gh.seen).toEqual([]);
  });

  test("a sign-in someone else started is refused before the code is used, and still works for them", async () => {
    // Arjun agrees on GitHub to a link Maya started, or Maya is sent a link of Arjun's: either way, no token moves.
    const back = await start(maya, "arjun");
    for (const other of [arjun, admin]) await expect(as(other, "accounts.github.finish", { ...back, error: "" })).rejects.toMatchObject({ status: 403 });
    expect(gh.seen).toEqual([]);
    expect(await state(arjun)).toMatchObject({ state: "none" });
    await as(maya, "accounts.github.finish", { ...back, error: "" });
    expect(await state(maya)).toMatchObject({ state: "connected" });
  });

  test("each person acts with their own token; an admin without one can't use another's", async () => {
    await connect(maya, "maya");
    await expect(as(admin, "prs.act.review", { ref: REF, verdict: "approve", head_sha: sha("a") })).rejects.toThrow("connect your GitHub account first");
    await connect(arjun, "arjun");
    await as(maya, "prs.act.review", { ref: REF, verdict: "approve", head_sha: sha("a") });
    await as(arjun, "prs.act.review", { ref: REF, verdict: "comment", body: "Thanks", head_sha: sha("a") });
    expect(gh.reviews.map((r) => [r.event, r.by])).toEqual([["APPROVE", "maya-chen"], ["COMMENT", "arjun"]]);
    // Each sees what was done as them, and nobody else's.
    expect((await as(maya, "accounts.list")).recent.map((r: any) => r.what)).toEqual(["approved"]);
    expect((await as(admin, "accounts.list")).recent).toEqual([]);
    expect(await state(admin)).toMatchObject({ state: "none", login: null });
    await as(admin, "accounts.github.disconnect");
    expect(await state(maya)).toMatchObject({ state: "connected" });
  });

  test("the PR's repo has to be in the person's teams", async () => {
    const scoped = member("u_maya", "reviewer", ["github:acme/api"]);
    await connect(maya, "maya");
    for (const [m, p] of [["prs.act.review", { verdict: "approve", head_sha: sha("a") }], ["prs.act.reply", { thread: "9001", body: "x" }], ["prs.act.resolve", { thread: "9001", resolved: true }]] as const) {
      await expect(as(scoped, m, { ref: REF, ...p })).rejects.toMatchObject({ status: 404 });
    }
    expect(gh.writes()).toEqual([]);
  });

  test("someone who leaves the organization takes their account with them, and only theirs", async () => {
    await connect(maya, "maya");
    await connect(arjun, "arjun");
    const gone = [...gh.access].find(([, who]) => who === "maya")![0];
    await h["accounts.forget"]!({ user: "u_maya", by: "admin@acme.dev" });
    expect(gh.revoked).toEqual([{ what: "grant", token: gone }]);
    expect([(await state(maya)).state, (await state(arjun)).state]).toEqual(["none", "connected"]);
  });
});

test("over HTTP: GitHub's way back needs a signed-in member who may review, and ends on their own page", async () => {
  const e = await enterprise();
  try {
    const boss = await e.user("admin@acme.test", { admin: true });
    const owner = await e.user("owner@acme.test");
    const ws = await e.org(boss, "Acme", owner);
    const viewer = await e.user("viewer@acme.test");
    await e.join(ws, viewer, "viewer");
    const outsider = await e.user("else@other.test");
    const back = `/api/github/user/callback?state=${ws}.made-up&code=abc`;
    expect((await e.req("GET", back)).status).toBe(401);
    expect((await e.req("GET", back, { as: viewer })).status).toBe(403);
    expect((await e.req("GET", back, { as: outsider })).status).toBeGreaterThanOrEqual(403);
    const r = await e.req("GET", back, { as: owner });
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toStartWith(`/w/${ws}/git-accounts?github=failed&why=again`);
    expect((await e.req("GET", "/api/github/user/callback?state=https://evil.test&code=abc", { as: owner })).status).toBe(400);
    expect((await e.req("POST", `/api/w/${ws}/me/git-accounts/github/connect`, { as: viewer, body: {} })).status).toBe(403);
    expect((await e.req("GET", `/api/w/${ws}/me/git-accounts`, { as: viewer })).body.accounts[0].state).toBe("no_app");
    expect((await e.req("POST", `/api/w/${ws}/prs/pr/review`, { as: viewer, body: { ref: REF } })).status).toBe(403);
  } finally {
    await e.close();
  }
});
