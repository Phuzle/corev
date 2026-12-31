import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOST, tempHome, testInstance, W } from "../helpers";

// The endpoints behind the Models, Git hosts, Repositories, Settings and System pages,
// through the HTTP API and a real tenant worker.

describe("connections, settings and system API", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let ws = "";
  let repo = "";
  const KEY = "sk-" + "test0Secret0Key0Abcdefghijklmnop";
  const TOKEN = "ghp_" + "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2";

  const get = async (path: string) => {
    const r = await inst.app.request(path, { headers: HOST });
    return { status: r.status, body: (await r.json()) as any };
  };
  const send = async (method: string, path: string, body?: unknown) => {
    const r = await inst.app.request(path, { method, headers: W, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance({ workers: 2 });
    repo = join(home.dir, "repos", "shop");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "shop", devDependencies: { typescript: "5" } }));
    writeFileSync(join(repo, "src", "pay.ts"), "export const pay = (c: number) => c;\n");
    await Bun.$`git init -q ${repo} && git -C ${repo} add -A && git -C ${repo} -c user.email=t@t -c user.name=t commit -q -m init`.quiet();
    ws = (await send("POST", "/api/workspaces", { name: "Shop" })).body.id;
  });
  afterAll(async () => {
    await inst.close();
    home.done();
  });

  // ---- models

  test("connectors list carries presets (with the dev mock) and no connectors yet", async () => {
    const { status, body } = await get(`/api/w/${ws}/connectors`);
    expect(status).toBe(200);
    expect(body.connectors).toEqual([]);
    expect(body.presets.some((p: any) => p.id === "anthropic" && p.key === "required")).toBe(true);
    expect(body.presets.some((p: any) => p.id === "mock")).toBe(true);
    expect(body.prices).toEqual({});
  });

  test("a connector's key is write-only: saved, never returned, replaceable and removable", async () => {
    expect((await send("PUT", `/api/w/${ws}/connectors/local-llm`, { type: "openai-compatible", name: "Local LLM", base_url: "http://localhost:8000/v1", api_key: KEY, extra: { test_model: "qwen" } })).status).toBe(200);
    let list = (await get(`/api/w/${ws}/connectors`)).body;
    const c = list.connectors.find((x: any) => x.id === "local-llm");
    expect(c.has_key).toBe(true);
    expect(c.extra.test_model).toBe("qwen");
    expect(JSON.stringify(list)).not.toContain(KEY);
    // Saving without api_key keeps it.
    await send("PUT", `/api/w/${ws}/connectors/local-llm`, { type: "openai-compatible", name: "Local LLM (renamed)", base_url: "http://localhost:8000/v1" });
    list = (await get(`/api/w/${ws}/connectors`)).body;
    expect(list.connectors.find((x: any) => x.id === "local-llm")).toMatchObject({ name: "Local LLM (renamed)", has_key: true });
    // null removes it.
    await send("PUT", `/api/w/${ws}/connectors/local-llm`, { type: "openai-compatible", name: "Local LLM", base_url: "http://localhost:8000/v1", api_key: null });
    list = (await get(`/api/w/${ws}/connectors`)).body;
    expect(list.connectors.find((x: any) => x.id === "local-llm").has_key).toBe(false);
    expect((await send("DELETE", `/api/w/${ws}/connectors/local-llm`)).status).toBe(200);
    expect((await get(`/api/w/${ws}/connectors`)).body.connectors).toEqual([]);
  });

  test("bad connector ids and types are refused", async () => {
    expect((await send("PUT", `/api/w/${ws}/connectors/workspace`, { type: "mock", name: "x" })).status).toBe(400);
    expect((await send("PUT", `/api/w/${ws}/connectors/ok-id`, { type: "nope", name: "x" })).status).toBe(400);
  });

  test("the mock connector tests, lists models and probes", async () => {
    await send("PUT", `/api/w/${ws}/connectors/mock`, { type: "mock", name: "Mock" });
    const t = (await send("POST", `/api/w/${ws}/connectors/mock/test`, {})).body;
    expect(t.ok).toBe(true);
    expect(typeof t.latency_ms).toBe("number");
    const models = (await get(`/api/w/${ws}/connectors/mock/models`)).body;
    expect(models.map((m: any) => m.id)).toContain("mock-serial");
    const p = (await send("POST", `/api/w/${ws}/connectors/mock/probe`, { model: "mock" })).body;
    expect(p.model).toBe("mock");
    expect(p.capabilities.tools).toBe(true);
    expect(p.capabilities.local).toBe(true);
    expect((await send("POST", `/api/w/${ws}/connectors/missing/test`, {})).status).toBe(404);
  });

  test("prices are set per model of a connector, and cleared with null", async () => {
    const put = (rows: unknown, id = "mock") => send("PUT", `/api/w/${ws}/connectors/${id}/prices`, { rows });
    const typed = async () => (await get(`/api/w/${ws}/connectors`)).body.prices["mock/mock"];
    expect((await put([{ model: "mock", match: null, price: { input: 3, output: 15 } }])).status).toBe(200);
    expect(await typed()).toEqual({ input: 3, output: 15 });
    // Saving without a price leaves it alone.
    await put([{ model: "mock", match: null }]);
    expect(await typed()).toEqual({ input: 3, output: 15 });
    await put([{ model: "mock", match: null, price: null }]);
    expect(await typed()).toBeUndefined();
    expect((await put([], "nope")).status).toBe(404);
    // Half a price, or not a number: refused, not saved as 0.
    for (const price of [{ input: 1 }, { input: 1, output: -1 }, { input: "1", output: 2 }]) expect((await put([{ model: "mock", match: null, price }])).status).toBe(400);
    for (const rows of [undefined, "x", [{}], [{ model: "" }], [null]]) expect((await put(rows)).status).toBe(400);
  });

  test("the workspace default model and effort are tenant policy", async () => {
    expect((await send("PUT", `/api/w/${ws}/policy`, { layer: "tenant", key: "models.default", value: "mock/mock-serial" })).status).toBe(200);
    expect((await send("PUT", `/api/w/${ws}/policy`, { layer: "tenant", key: "review.effort", value: "low" })).status).toBe(200);
    const p = (await get(`/api/w/${ws}/policy`)).body;
    expect(p["models.default"]).toMatchObject({ value: "mock/mock-serial", source: "tenant" });
    expect(p["review.effort"]).toMatchObject({ value: "low", source: "tenant" });
    await send("PUT", `/api/w/${ws}/policy`, { layer: "tenant", key: "models.default", value: null });
    expect((await get(`/api/w/${ws}/policy`)).body["models.default"].source).toBe("default");
  });

  // ---- git hosts and workspace settings

  test("git host tokens are write-only, and actors switch", async () => {
    let w = (await send("PATCH", `/api/w/${ws}`, { github: { token: TOKEN, actor: "token", host: "github.example.com" }, gitlab: { actor: "off" } })).body;
    expect(w.github).toMatchObject({ actor: "token", host: "github.example.com", has_token: true, app: null });
    expect(w.gitlab.actor).toBe("off");
    expect(JSON.stringify(w)).not.toContain(TOKEN);
    expect(JSON.stringify((await get(`/api/w/${ws}`)).body)).not.toContain(TOKEN);
    w = (await send("PATCH", `/api/w/${ws}`, { github: { clear_token: true, actor: "off", host: "github.com" } })).body;
    expect(w.github).toMatchObject({ actor: "off", has_token: false });
    // The app actor needs an app first.
    expect((await send("PATCH", `/api/w/${ws}`, { github: { actor: "app" } })).status).toBe(400);
    expect((await get(`/api/w/${ws}/identity`)).body).toEqual({ github: null, gitlab: null, gitea: null, bitbucket: null, azure: null });
  });

  test("the GitHub App manifest goes back to this corev", async () => {
    await send("PATCH", `/api/w/${ws}`, { github: { actor: "gh" } });
    const r = (await send("POST", `/api/w/${ws}/github/app/manifest`, { org: "acme" })).body;
    expect(r.action).toContain("/organizations/acme/settings/apps/new?state=");
    const m = JSON.parse(r.manifest);
    expect(m.redirect_url).toBe(`http://${HOST.host}/api/github/app/callback`);
    expect(m.public).toBe(false);
    expect(m.default_permissions).toEqual({ pull_requests: "write", issues: "write", contents: "read", metadata: "read", checks: "read", statuses: "read", actions: "read" });
  });

  test("rename, allowed orgs and this computer's logins", async () => {
    const w = (await send("PATCH", `/api/w/${ws}`, { name: "  Shop Two  ", orgs: ["acme", " globex "], host_credentials: true })).body;
    expect(w).toMatchObject({ name: "Shop Two", orgs: ["acme", "globex"], host_credentials: true });
    const meta = (await get("/api/meta")).body;
    expect(meta.workspaces.find((x: any) => x.id === ws)).toMatchObject({ name: "Shop Two", host_credentials: true });
    await send("PATCH", `/api/w/${ws}`, { host_credentials: false, orgs: [] });
  });

  // ---- repositories

  test("the repo list starts empty, then shows a local repo with its setup", async () => {
    expect((await get(`/api/w/${ws}/repos`)).body).toEqual({ repos: [] });
    expect((await send("POST", `/api/w/${ws}/local`, { path: repo })).status).toBe(200);
    let list = (await get(`/api/w/${ws}/repos`)).body.repos;
    expect(list).toHaveLength(1);
    const path = String(list[0].path);
    expect(path.endsWith("/repos/shop")).toBe(true);
    expect(list[0]).toMatchObject({ provider: "local", listed: true, key: `local:${path}`, ref: `local:${path}::uncommitted` });
    // Detecting stores the setup, which the list then carries.
    expect((await send("POST", `/api/w/${ws}/repos/setup/detect`, { ref: list[0].ref })).status).toBe(200);
    list = (await get(`/api/w/${ws}/repos`)).body.repos;
    expect(list[0].state).not.toBe(null);
    // Removed from the workspace: still listed (its setup is kept), but not "listed".
    await send("PATCH", `/api/w/${ws}`, { local_repos: [] });
    list = (await get(`/api/w/${ws}/repos`)).body.repos;
    expect(list.every((r: any) => r.listed === false)).toBe(true);
  });

  // ---- instance

  test("instance info: facts about the process, no secrets", async () => {
    const { status, body } = await get("/api/instance/info");
    expect(status).toBe(200);
    for (const k of ["version", "edition", "started_at", "uptime_s", "pid", "platform", "arch", "runtime", "rss_bytes", "total_memory_bytes", "data"]) expect(body).toHaveProperty(k);
    expect(body.uptime_s).toBeGreaterThanOrEqual(0);
    expect(body.data.parts.map((p: any) => p.label)).toContain("Workspaces");
    expect(JSON.stringify(body)).not.toContain(KEY);
    expect(JSON.stringify(body)).not.toContain(TOKEN);
  });

  test("capacity can be changed and is audited", async () => {
    const before = (await get("/api/instance/capacity")).body;
    expect(before.workers).toHaveProperty("value");
    expect(Array.isArray(before.workers_alive)).toBe(true);
    const r = await send("PATCH", "/api/instance/capacity", { concurrency: 3 });
    expect(r.body.concurrency).toMatchObject({ value: 3, source: "dashboard" });
    const audit = (await get("/api/instance/audit?limit=20")).body;
    expect(audit.some((a: any) => a.action === "capacity.set")).toBe(true);
  });

  test("the passphrase can be set, used to lock and unlock, and removed", async () => {
    expect((await send("POST", "/api/vault/passphrase", { next: "short" })).status).toBe(400);
    const set = await inst.app.request("/api/vault/passphrase", { method: "POST", headers: W, body: JSON.stringify({ next: "correct horse battery" }) });
    expect(set.status).toBe(200);
    const cookie = set.headers.get("set-cookie")!.split(";")[0]!;
    const WC = { ...W, cookie };
    expect((await get("/api/meta")).body.vault).toMatchObject({ passphrase: true, signed_in: false });
    // Without the session cookie the API is closed.
    expect((await get(`/api/w/${ws}`)).status).toBe(401);
    expect((await inst.app.request(`/api/w/${ws}`, { headers: { ...HOST, cookie } })).status).toBe(200);
    await inst.app.request("/api/vault/lock", { method: "POST", headers: WC, body: "{}" });
    expect((await get("/api/meta")).body.vault.locked).toBe(true);
    expect((await send("POST", "/api/vault/unlock", { passphrase: "wrong one here" })).status).toBe(403);
    const un = await inst.app.request("/api/vault/unlock", { method: "POST", headers: W, body: JSON.stringify({ passphrase: "correct horse battery" }) });
    expect(un.status).toBe(200);
    const c2 = un.headers.get("set-cookie")!.split(";")[0]!;
    const rm = await inst.app.request("/api/vault/passphrase", { method: "DELETE", headers: { ...W, cookie: c2 }, body: JSON.stringify({ current: "correct horse battery" }) });
    expect(rm.status).toBe(200);
    expect((await get("/api/meta")).body.vault).toMatchObject({ passphrase: false, signed_in: true });
  });

  test("a workspace can't be deleted while it's the only one; another can", async () => {
    const all = (await get("/api/meta")).body.workspaces;
    if (all.length < 2) expect((await send("DELETE", `/api/w/${ws}`)).status).toBe(400);
    const other = (await send("POST", "/api/workspaces", { name: "Scratch" })).body.id;
    expect((await send("DELETE", `/api/w/${other}`)).status).toBe(200);
    expect((await get("/api/meta")).body.workspaces.some((w: any) => w.id === other)).toBe(false);
  });
});
