import { afterAll, beforeAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { connectedAccounts, forgetAccounts } from "../../src/accounts/github";
import { accounts } from "../../src/api/accounts";
import { prs } from "../../src/api/prs";
import { type Actor, PERSONAL_ACTOR } from "../../src/auth/rbac";
import { getWorkspace, publicWorkspace, updateWorkspace } from "../../src/config";
import { seed } from "../../src/dev/seed";
import { setOutboundResolver } from "../../src/policy/outbound";
import { forgetPrs } from "../../src/prs/source";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { Vault } from "../../src/vault";
import { clearTenant, setTenant } from "../../src/worker/context";
import { Endpoint } from "../../src/worker/rpc";
import { tempHome } from "../helpers";
import { FakeGitHub, sha } from "./fake";

// A person's own GitHub account (src/accounts/) and what corev does with it (src/prs/act.ts),
// against a GitHub in memory. Who may call what in an organization: accounts.ent.ts.

const ORIGIN = "http://corev.localhost:4985";
const REF = "github.com/acme/web#7";
const T0 = new Date("2027-01-01T10:00:00Z").getTime();
let home: ReturnType<typeof tempHome>;
let control: ControlStore;
let store: TenantStore;
let gh: FakeGitHub;
let upper: unknown[] = [];
const realFetch = globalThis.fetch;
const h: Record<string, (p: any) => any> = { ...accounts.handlers(), ...prs.handlers() };
const call = (m: string, p: Record<string, unknown> = {}) => Promise.resolve().then(() => h[m]!({ who: PERSONAL_ACTOR, actor: "user", ...p }));
const connect = async (who = "maya") => {
  const { url } = await call("accounts.github.connect", { origin: ORIGIN });
  return call("accounts.github.finish", { ...gh.consent(url, who), error: "" });
};
const mine = async () => (await call("accounts.list")).accounts[0];
const rows = async () => (await store.auditLog(50)).filter((r) => /^(git_account|pr)\./.test(r.action)).map((r) => r.action);

beforeAll(async () => {
  home = tempHome("corev-accounts-");
  control = await ControlStore.open();
  const vault = await Vault.open(control);
  const id = await seed(control, vault);
  store = await TenantStore.open(id, await vault.tenantKey(id));
  const main: Endpoint = new Endpoint((m) => {
    if (m.t === "req") queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: m.method === "policy.upper" ? upper : m.method === "members.hosts" ? [] : null }));
  }, id);
  setTenant({ id, store, hostCredentials: false, main, emit() {}, setBusy() {} });
  setOutboundResolver(async () => ["140.82.121.4"]);
});
beforeEach(async () => {
  setSystemTime(T0);
  gh = new FakeGitHub();
  globalThis.fetch = gh.fetch;
  upper = [];
  await forgetAccounts();
  forgetPrs();
  await updateWorkspace(store.id, (w) => {
    w.orgs = [];
    w.github.actor = "app";
    w.github.host = "github.com";
    w.github.app = { id: 777, slug: "corev-acme", name: "corev acme", owner: "acme", client_id: "Iv1.abc", pem: "pem", webhook_secret: "w", html_url: "https://github.com/apps/corev-acme", client_secret: gh.secret, user_callback: `${ORIGIN}/api/github/user/callback` };
  });
});
afterAll(() => {
  setSystemTime();
  globalThis.fetch = realFetch;
  setOutboundResolver(null);
  forgetPrs();
  clearTenant();
  store.close();
  control.close();
  home.done();
});

describe("connecting an account", () => {
  test("GitHub's page gets a one-time state and a PKCE challenge; the token is sealed and never shown", async () => {
    expect(await mine()).toMatchObject({ state: "none", login: null });
    const { url } = await call("accounts.github.connect", { origin: ORIGIN });
    const q = new URL(url);
    expect(q.origin + q.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(Object.fromEntries(q.searchParams)).toMatchObject({ client_id: "Iv1.abc", redirect_uri: `${ORIGIN}/api/github/user/callback`, code_challenge_method: "S256" });
    expect(url).not.toContain(gh.secret);
    const back = gh.consent(url, "maya");
    await call("accounts.github.finish", { ...back, error: "" });
    const shown = await call("accounts.list");
    expect(shown.accounts[0]).toEqual({ host: "github", host_name: "github.com", state: "connected", login: "maya-chen" });
    const everything = JSON.stringify([shown, await store.auditLog(50), publicWorkspace(await getWorkspace(store.id)), await store.entries("")]);
    for (const secret of [...gh.access.keys(), ...gh.refresh.keys(), gh.secret]) expect(everything).not.toContain(secret);
    // The link works once.
    await expect(call("accounts.github.finish", { ...back, error: "" })).rejects.toMatchObject({ status: 400 });
    expect(await rows()).toContain("git_account.connected");
  });

  test("a made-up, old or refused answer connects nothing", async () => {
    await expect(call("accounts.github.finish", { state: `${store.id}.made-up`, code: "x", error: "" })).rejects.toThrow("expired");
    const late = gh.consent((await call("accounts.github.connect", { origin: ORIGIN })).url, "maya");
    setSystemTime(T0 + 11 * 60_000);
    await expect(call("accounts.github.finish", { ...late, error: "" })).rejects.toThrow("expired");
    const no = gh.consent((await call("accounts.github.connect", { origin: ORIGIN })).url, "maya");
    await expect(call("accounts.github.finish", { state: no.state, code: "", error: "access_denied" })).rejects.toThrow("you said no");
    // A code that belongs to another sign-in: the PKCE verifier doesn't fit.
    const a = gh.consent((await call("accounts.github.connect", { origin: ORIGIN })).url, "maya");
    const b = gh.consent((await call("accounts.github.connect", { origin: ORIGIN })).url, "arjun");
    await expect(call("accounts.github.finish", { state: a.state, code: b.code, error: "" })).rejects.toThrow("didn't accept");
    expect((await mine()).state).toBe("none");
  });

  test("only from the address the app knows, and only with an app that can", async () => {
    await expect(call("accounts.github.connect", { origin: "http://127.0.0.1:4985" })).rejects.toThrow(`open corev at ${ORIGIN}`);
    await updateWorkspace(store.id, (w) => void delete w.github.app!.client_secret);
    expect((await mine()).state).toBe("old_app");
    await expect(call("accounts.github.connect", { origin: ORIGIN })).rejects.toThrow("create a new one");
    await updateWorkspace(store.id, (w) => void (w.github.actor = "off"));
    expect((await mine()).state).toBe("no_app");
  });

  test("an account of another app is worth nothing", async () => {
    await connect();
    await updateWorkspace(store.id, (w) => void (w.github.app!.id = 778));
    expect((await mine()).state).toBe("none");
  });

  test("disconnecting forgets the token and cancels it on GitHub, also when GitHub doesn't answer", async () => {
    await connect();
    const token = [...gh.access.keys()][0]!;
    expect(await call("accounts.github.disconnect")).toEqual({ ok: true });
    expect(gh.revoked).toEqual([{ what: "grant", token }]);
    expect((await mine()).state).toBe("none");
    await connect();
    gh.fail.set("DELETE /applications/Iv1.abc/grant", () => new Response("", { status: 500 }));
    expect(await call("accounts.github.disconnect")).toEqual({ ok: true });
    expect(await store.secretNames()).not.toContain("account.github:personal");
  });
});

describe("the token's life", () => {
  const review = () => call("prs.act.review", { ref: REF, verdict: "comment", body: "Hm", head_sha: sha("a") });
  const refreshes = () => gh.seen.filter((s) => s.body?.grant_type === "refresh_token").length;

  test("it is renewed before it ends, once, however many actions wait for it", async () => {
    await connect();
    setSystemTime(T0 + 8 * 3_600_000 - 60_000);
    const w = await getWorkspace(store.id);
    const { myGitHub } = await import("../../src/accounts/github");
    const me = { id: "personal", name: "user" };
    const got = await Promise.all([myGitHub(w, me), myGitHub(w, me), myGitHub(w, me)]);
    expect(new Set(got.map((g) => g.token)).size).toBe(1);
    expect(refreshes()).toBe(1);
    await review();
    expect(gh.reviews).toHaveLength(1);
  });

  test("GitHub ended it: the person has to connect again, and the login stays shown", async () => {
    await connect();
    gh.refresh.clear();
    setSystemTime(T0 + 9 * 3_600_000);
    await expect(review()).rejects.toThrow("connect your account again");
    expect(await mine()).toMatchObject({ state: "expired", login: "maya-chen" });
    await connect();
    expect((await mine()).state).toBe("connected");
    // Taken back on GitHub while it was still good: the first refusal ends it.
    gh.access.clear();
    await expect(review()).rejects.toThrow("connect your account again");
    expect((await mine()).state).toBe("expired");
  });

  test("a wrong app secret, or GitHub down, doesn't end the person's sign-in", async () => {
    await connect();
    setSystemTime(T0 + 9 * 3_600_000);
    await updateWorkspace(store.id, (w) => void (w.github.app!.client_secret = "other"));
    await expect(review()).rejects.toThrow("an admin should check");
    await updateWorkspace(store.id, (w) => void (w.github.app!.client_secret = gh.secret));
    gh.fail.set("POST /login/oauth/access_token", () => new Response("", { status: 503 }));
    await expect(review()).rejects.toMatchObject({ status: 502 });
    gh.fail.clear();
    await review();
    expect(gh.reviews).toHaveLength(1);
  });
});

describe("acting as yourself", () => {
  const act = (over: Record<string, unknown> = {}) => call("prs.act.review", { ref: REF, verdict: "approve", body: "", head_sha: sha("a"), ...over });

  test("a review goes out with the person's own token, on the commit they read, without corev's AI line", async () => {
    await expect(act()).rejects.toThrow("connect your GitHub account first");
    await connect();
    expect(await act()).toEqual({ url: "https://github.com/acme/web/pull/7#pullrequestreview-1" });
    await act({ verdict: "changes", body: " Use the helper. " });
    expect(gh.reviews).toEqual([
      { commit_id: sha("a"), event: "APPROVE", by: "maya-chen" },
      { commit_id: sha("a"), event: "REQUEST_CHANGES", body: "Use the helper.", by: "maya-chen" },
    ]);
    expect((await call("accounts.list")).recent.slice(0, 2).map((r: any) => [r.what, r.ref])).toEqual([["changes", REF], ["approved", REF]]);
  });

  test("new commits, a closed PR and a missing comment stop it before anything is posted", async () => {
    await connect();
    gh.pr.head = sha("b");
    await expect(act()).rejects.toMatchObject({ status: 412 });
    await expect(act({ head_sha: "main" })).rejects.toMatchObject({ status: 400 });
    gh.pr = { ...gh.pr, head: sha("a"), state: "closed" };
    await expect(act()).rejects.toThrow("isn't open");
    await expect(act({ verdict: "changes" })).rejects.toThrow("needs a comment");
    await expect(act({ verdict: "merge" })).rejects.toMatchObject({ status: 400 });
    expect(gh.reviews).toEqual([]);
  });

  test("your own pull request takes a comment only", async () => {
    await connect("arjun");
    for (const v of ["approve", "changes"]) await expect(act({ verdict: v, body: "x" })).rejects.toThrow("your own pull request");
    await act({ verdict: "comment", body: "Ready" });
    expect(gh.reviews).toHaveLength(1);
  });

  test("replies and resolving: only threads of this pull request", async () => {
    await connect();
    await call("prs.act.reply", { ref: REF, thread: "9002", body: "Done" });
    expect(gh.replies).toEqual([{ to: 9002, body: "Done", by: "maya-chen" }]);
    await call("prs.act.resolve", { ref: REF, thread: "9001", resolved: true });
    await call("prs.act.resolve", { ref: REF, thread: "9002", resolved: false });
    expect(gh.threads.map((t) => t.resolved)).toEqual([true, false]);
    for (const m of ["prs.act.reply", "prs.act.resolve"]) await expect(call(m, { ref: REF, thread: "777", body: "x", resolved: true })).rejects.toMatchObject({ status: 410 });
    expect((await call("accounts.list")).recent.slice(0, 3).map((r: any) => r.what)).toEqual(["reopened", "resolved", "replied"]);
  });

  test("a double click reviews once; no access says whose access is missing", async () => {
    await connect();
    const two = await Promise.allSettled([act(), act()]);
    expect(two.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(gh.reviews).toHaveLength(1);
    gh.people.maya!.access = false;
    await expect(act()).rejects.toThrow("doesn't show this pull request to @maya-chen");
  });

  test("another host, another GitHub and a policy that says no are refused without using the token", async () => {
    await connect();
    const before = gh.seen.length;
    await expect(call("prs.act.review", { ref: "https://github.evil.test/acme/web/pull/7", verdict: "approve", head_sha: sha("a") })).rejects.toBeTruthy();
    await expect(call("prs.act.review", { ref: "https://gitlab.com/acme/docs/-/merge_requests/77", verdict: "approve", head_sha: sha("a") })).rejects.toBeTruthy();
    upper = [{ name: "instance", entries: { "review.act_as_self": { value: false, locked: true } } }];
    await expect(act()).rejects.toThrow("turned off by policy");
    expect(gh.seen.slice(before).filter((s) => s.auth.includes("ghu"))).toEqual([]);
  });

  test("an API token, a chat user and corev itself can't act, or see an account", async () => {
    await connect();
    for (const kind of ["token", "system", "chat"]) {
      const who = { ...PERSONAL_ACTOR, kind } as unknown as Actor;
      for (const m of ["prs.act.review", "accounts.list", "accounts.github.connect", "accounts.github.disconnect"]) await expect(call(m, { who, ref: REF, verdict: "approve", head_sha: sha("a"), origin: ORIGIN })).rejects.toMatchObject({ status: 403 });
    }
    expect(gh.reviews).toEqual([]);
    expect(await connectedAccounts(await getWorkspace(store.id))).toEqual([{ person: "personal", id: 101, login: "maya-chen" }]);
  });
});
