// The GitHub App's installations, the repo picker, and installation tokens cached per
// tenant with expiry, against recorded responses. Runs inside a real tenant context
// (tenant.db) so the picker's saved repos and the app's sealed key are the real thing.

import { afterAll, beforeAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { type GitHubApp, getWorkspace, updateWorkspace } from "../../src/config";
import { seed } from "../../src/dev/seed";
import { gates } from "../../src/gates";
import { appJwt, forgetAppTokens, github, installationToken } from "../../src/providers/github";
import { githubHandlers, listInstallations, setPicked } from "../../src/providers/github-app";
import type { Fetch } from "../../src/providers/host";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { Vault } from "../../src/vault";
import { clearTenant, setTenant } from "../../src/worker/context";
import { Endpoint } from "../../src/worker/rpc";
import { tempHome } from "../helpers";
import { fixtureJson, rejection, replay } from "./replay";

const fx = (name: string) => fixtureJson("github", name);
const GH = "https://api.github.com";
const INST = "Bearer ghs_installation_token_4501";
const NOW = new Date("2026-12-11T10:00:00Z");

let home: ReturnType<typeof tempHome>;
let control: ControlStore;
let store: TenantStore;
let id: string;
let app: GitHubApp;
const savedGates = { ...gates };
const realFetch = globalThis.fetch;

beforeAll(async () => {
  home = tempHome();
  control = await ControlStore.open();
  const vault = await Vault.open(control);
  id = await seed(control, vault);
  store = await TenantStore.open(id, await vault.tenantKey(id));
  const main: Endpoint = new Endpoint((m) => {
    if (m.t !== "req") return;
    const ok = m.method === "policy.upper" ? [] : m.method.startsWith("slot.") ? null : undefined;
    queueMicrotask(() => main.receive(ok === undefined ? { t: "res", id: m.id, ok: false, error: { status: 503, message: "no main in this test" } } : { t: "res", id: m.id, ok: true, result: ok }));
  }, id);
  setTenant({ id, store, hostCredentials: false, main, emit() {}, setBusy() {} });
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  app = { id: 777, slug: "corev-acme", name: "corev acme", owner: "acme", client_id: "Iv1.abc", pem: privateKey, webhook_secret: "s3cret", html_url: "https://github.com/apps/corev-acme" };
  await updateWorkspace(id, (w) => {
    w.github.app = app;
    w.github.actor = "app";
    w.orgs = [];
  });
});

afterAll(() => {
  clearTenant();
  setSystemTime();
  globalThis.fetch = realFetch;
  Object.assign(gates, savedGates);
  store.close();
  control.close();
  home.done();
});

beforeEach(async () => {
  forgetAppTokens();
  await store.set("github.app.repos", []);
  setSystemTime(NOW);
  globalThis.fetch = realFetch;
});

/** The app's JWT and its installation token go to different recorded routes. */
function twoAuths(jwt: ReturnType<typeof replay>, inst: ReturnType<typeof replay>): Fetch {
  return (url, init) => {
    const auth = new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]).get("authorization") ?? "";
    return (auth.startsWith("Bearer ey") ? jwt : inst).fetch(url, init);
  };
}

const JWT = () => `Bearer ${appJwt(app)}`;

describe("installations and the repo picker", () => {
  const installRoutes = () => [
    { url: `${GH}/app/installations?per_page=100`, json: fx("installations.json") },
    { method: "POST", url: `${GH}/app/installations/4501/access_tokens`, json: fx("access-token.json") },
  ];

  test("lists installations with their repos; a suspended one gets none", async () => {
    const jwt = replay(installRoutes(), JWT());
    const inst = replay([{ url: `${GH}/installation/repositories?per_page=100`, json: fx("installation-repos.json") }], INST);
    globalThis.fetch = twoAuths(jwt, inst) as typeof fetch;
    const out = await listInstallations();
    expect(out.install_url).toBe("https://github.com/apps/corev-acme/installations/new");
    expect(out.picked).toEqual([]);
    expect(out.installations).toEqual([
      {
        id: 4501,
        account: "acme",
        account_type: "Organization",
        avatar_url: "https://avatars.githubusercontent.com/u/9001?v=4",
        repository_selection: "selected",
        manage_url: "https://github.com/organizations/acme/settings/installations/4501",
        suspended: false,
        repos: [
          { full_name: "acme/api", private: false, url: "https://github.com/acme/api", pushed_at: "2026-12-08T09:30:00Z", default_branch: "trunk" },
          { full_name: "acme/widgets", private: true, url: "https://github.com/acme/widgets", pushed_at: "2026-12-10T09:30:00Z", default_branch: "main" },
        ],
        total_repos: 2,
      },
      { id: 4502, account: "alice", account_type: "User", avatar_url: "https://avatars.githubusercontent.com/u/101?v=4", repository_selection: "all", manage_url: "https://github.com/settings/installations/4502", suspended: true, repos: [], total_repos: 0 },
    ]);
    jwt.done();
    inst.done();
  });

  test("the picker keeps only repos the app can see, lower-cased; list() then reads only those", async () => {
    const jwt = replay([...installRoutes(), { url: `${GH}/app/installations?per_page=100`, json: fx("installations.json") }], JWT());
    const inst = replay(
      [
        { url: `${GH}/installation/repositories?per_page=100`, json: fx("installation-repos.json"), repeat: true },
        { url: `${GH}/repos/acme/widgets/pulls?state=open&sort=updated&direction=desc&per_page=20`, json: [fx("pull.json")] },
      ],
      INST,
    );
    globalThis.fetch = twoAuths(jwt, inst) as typeof fetch;
    expect((await rejection(setPicked(["acme/widgets", "../etc"]))).status).toBe(400);
    expect(await setPicked(["Acme/Widgets", "acme/widgets"])).toEqual({ picked: ["acme/widgets"] });
    expect(await store.get("github.app.repos")).toEqual(["acme/widgets"]);
    // The token from the first call is reused: one access_tokens POST in all.
    const items = await github.list(await getWorkspace(id), "open");
    expect(items.map((i) => i.ref)).toEqual(["github.com/acme/widgets#12"]);
    jwt.done();
    inst.done();
  });

  test("a repo the app can't see is refused, and nothing is saved", async () => {
    const jwt = replay(installRoutes(), JWT());
    const inst = replay([{ url: `${GH}/installation/repositories?per_page=100`, json: fx("installation-repos.json") }], INST);
    globalThis.fetch = twoAuths(jwt, inst) as typeof fetch;
    const e = await rejection(setPicked(["acme/secret"]));
    expect(e.status).toBe(400);
    expect(e.message).toContain("acme/secret");
    expect(await store.get("github.app.repos")).toEqual([]);
    expect((await rejection(setPicked("acme/widgets"))).status).toBe(400);
  });

  test("an empty pick (every repo) needs no request", async () => {
    globalThis.fetch = (() => {
      throw new Error("no request expected");
    }) as unknown as typeof fetch;
    expect(await setPicked([])).toEqual({ picked: [] });
  });
});

describe("installation tokens", () => {
  test("cached until two minutes before expiry, then refreshed", async () => {
    const w = await getWorkspace(id);
    const second = { ...fx("access-token.json"), token: "ghs_second", expires_at: "2026-12-11T12:00:00Z" };
    const jwt = replay([{ method: "POST", url: `${GH}/app/installations/4501/access_tokens`, json: fx("access-token.json") }], JWT());
    globalThis.fetch = jwt.fetch as typeof fetch;
    expect(await installationToken(w, 4501)).toBe("ghs_installation_token_4501");
    setSystemTime(new Date("2026-12-11T10:57:00Z"));
    expect(await installationToken(w, 4501)).toBe("ghs_installation_token_4501");
    jwt.done();
    // Inside the last two minutes before 11:00: a new token, with a fresh JWT.
    setSystemTime(new Date("2026-12-11T10:58:30Z"));
    const r2 = replay([{ method: "POST", url: `${GH}/app/installations/4501/access_tokens`, json: second }], JWT());
    globalThis.fetch = r2.fetch as typeof fetch;
    expect(await installationToken(w, 4501)).toBe("ghs_second");
    r2.done();
  });

  test("the cache is per tenant: another workspace never gets this one's token", async () => {
    const w = await getWorkspace(id);
    const jwt = replay([{ method: "POST", url: `${GH}/app/installations/4501/access_tokens`, json: fx("access-token.json"), repeat: true }], JWT());
    globalThis.fetch = jwt.fetch as typeof fetch;
    await installationToken(w, 4501);
    await installationToken({ ...w, id: "other-tenant" }, 4501);
    expect(jwt.calls.filter((c) => c.method === "POST")).toHaveLength(2);
    jwt.done();
  });

  test("acting on a repo looks the installation up once, then reuses it", async () => {
    const jwt = replay(
      [
        { url: `${GH}/repos/acme/widgets/installation`, json: { id: 4501, account: { login: "acme" } } },
        { method: "POST", url: `${GH}/app/installations/4501/access_tokens`, json: fx("access-token.json") },
      ],
      JWT(),
    );
    const reply = { method: "POST", url: `${GH}/repos/acme/widgets/pulls/12/comments/5001/replies`, json: fx("reply.json"), repeat: true };
    const inst = replay([reply], INST);
    globalThis.fetch = twoAuths(jwt, inst) as typeof fetch;
    const w = await getWorkspace(id);
    await github.reply!(w, "acme/widgets#12", "5001", "one");
    await github.reply!(w, "acme/widgets#12", "5001", "two");
    jwt.done();
    inst.done();
  });

  test("not installed on the repo: a 403 that says where to install it", async () => {
    const jwt = replay([{ url: `${GH}/repos/acme/private/installation`, status: 404, json: { message: "Not Found" } }], JWT());
    globalThis.fetch = jwt.fetch as typeof fetch;
    const e = await rejection(github.reply!(await getWorkspace(id), "acme/private#1", "1", "x"));
    expect(e.status).toBe(403);
    expect(e.message).toContain("https://github.com/apps/corev-acme/installations/new");
    jwt.done();
  });
});

describe("handlers", () => {
  test("github.remove forgets the app and the picked repos", async () => {
    await store.set("github.app.repos", ["acme/widgets"]);
    const h = githubHandlers();
    const out = (await h["github.remove"]({})) as { github: { actor: string; app: unknown } };
    expect(out.github).toMatchObject({ actor: "gh", app: null });
    expect(await store.get("github.app.repos")).toEqual([]);
    // Put the app back for any later test in this file.
    await updateWorkspace(id, (w) => {
      w.github.app = app;
      w.github.actor = "app";
    });
  });
});
