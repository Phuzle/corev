import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { checkVerifier, deriveKey, makeVerifier, newKey, open, seal, unwrapKey, wrapKey } from "../src/crypto";
import { resolve, checkWrite, type Layer } from "../src/policy/resolve";
import { paths } from "../src/paths";
import { openDb } from "../src/store/sqlite";
import { ControlStore } from "../src/store/control";
import { TenantStore, tenantDbFile } from "../src/store/tenant";
import { createTenant, importLegacy } from "../src/store/tenants";
import { readWorkspace } from "../src/config";
import { Vault } from "../src/vault";
import { sandboxEnv } from "../src/worker/sandbox";
import { Semaphore } from "../src/capacity";
import { HOST, MAIN, tempHome, testInstance, W } from "./helpers";

describe("crypto", () => {
  const k = newKey();
  test("round trip, bound to its aad", () => {
    const s = seal(k, "sk-ant-secret", "secret:a:llm.key");
    expect(s).not.toContain("sk-ant");
    expect(open(k, s, "secret:a:llm.key").toString()).toBe("sk-ant-secret");
    expect(() => open(k, s, "secret:b:llm.key")).toThrow();
  });
  test("tampering is detected", () => {
    const s = seal(k, "hello");
    const [v, iv, body] = s.split(".");
    const flipped = Buffer.from(body, "base64url");
    flipped[0] ^= 1;
    expect(() => open(k, [v, iv, flipped.toString("base64url")].join("."))).toThrow();
    expect(() => open(newKey(), s)).toThrow();
  });
  test("a data key unwraps only for its tenant", () => {
    const dek = newKey();
    const w = wrapKey(k, dek, "a");
    expect(unwrapKey(k, w, "a").equals(dek)).toBe(true);
    expect(() => unwrapKey(k, w, "b")).toThrow();
  });
  test("passphrase verifier", () => {
    const salt = newKey().subarray(0, 16);
    const v = makeVerifier(deriveKey("correct horse battery", salt));
    expect(checkVerifier(deriveKey("correct horse battery", salt), v)).toBe(true);
    expect(checkVerifier(deriveKey("wrong horse battery", salt), v)).toBe(false);
  });
});

describe("migrations", () => {
  let home: ReturnType<typeof tempHome>;
  beforeAll(() => (home = tempHome()));
  afterAll(() => home.done());
  test("apply once, refuse a newer schema", () => {
    const f = join(home.dir, "m.db");
    const a = openDb(f, ["CREATE TABLE t (x INTEGER)"]);
    a.close();
    const b = openDb(f, ["CREATE TABLE t (x INTEGER)", "ALTER TABLE t ADD COLUMN y TEXT"]);
    b.query("INSERT INTO t (x, y) VALUES (1, 'a')").run();
    b.close();
    expect(() => openDb(f, ["CREATE TABLE t (x INTEGER)"])).toThrow(/newer corev/);
    if (process.platform !== "win32") expect(statSync(f).mode & 0o077).toBe(0);
  });
});

describe("policy layers", () => {
  const L = (name: Layer["name"], entries: Layer["entries"]): Layer => ({ name, entries });
  test("a lock beats lower layers", () => {
    const layers = [L("instance", {}), L("tenant", { "review.mode": { value: "review", locked: true, by: "admin" } }), L("repo", { "review.mode": { value: "autopost" } }), L("run", { "review.mode": { value: "autopost" } })];
    const r = resolve(layers, "review.mode");
    expect(r.value).toBe("review");
    expect(r.locked_by).toEqual({ layer: "tenant", scope: undefined, by: "admin" });
    expect(() => checkWrite(layers.slice(0, 2), "repo", "review.mode", "autopost")).toThrow(/locked at the tenant level/);
  });
  test("a default can be changed below", () => {
    expect(resolve([L("tenant", { "review.effort": { value: "high" } }), L("run", { "review.effort": { value: "low" } })], "review.effort").value).toBe("low");
  });
  test("lists add up, text appends", () => {
    const r = resolve([L("instance", { "guardrails.never_send_paths": { value: ["**/prod/**"] } }), L("repo", { "guardrails.never_send_paths": { value: ["fixtures/**"] } })], "guardrails.never_send_paths");
    expect(r.value).toContain("**/*.pem"); // default
    expect(r.value).toContain("**/prod/**");
    expect(r.value).toContain("fixtures/**");
    expect(resolve([L("tenant", { "review.instructions": { value: "Org rule." } }), L("repo", { "review.instructions": { value: "Repo rule." } })], "review.instructions").value).toBe("Org rule.\n\nRepo rule.");
  });
  test("caps only go down, floors only go up", () => {
    expect(resolve([L("instance", { "limits.concurrent_reviews": { value: 10 } })], "limits.concurrent_reviews").value).toBe(10);
    expect(resolve([L("instance", { "limits.concurrent_reviews": { value: 10 } }), L("tenant", { "limits.concurrent_reviews": { value: 50 } })], "limits.concurrent_reviews").value).toBe(10);
    expect(resolve([L("tenant", { "review.effort.min": { value: "high" } }), L("repo", { "review.effort.min": { value: "low" } })], "review.effort.min").value).toBe("high");
  });
  test("values are validated", () => {
    expect(() => checkWrite([], "tenant", "limits.max_bundle", 0)).toThrow(/at least 1/);
    expect(() => checkWrite([], "run", "posting.enabled", false)).toThrow(/can't be set per run/);
    expect(() => checkWrite([], "tenant", "review.mode", "yolo")).toThrow(/one of/);
  });
});

describe("vault", () => {
  let home: ReturnType<typeof tempHome>;
  beforeAll(() => (home = tempHome()));
  afterAll(() => home.done());
  test("key file, passphrase, and back", () => {
    const control = new ControlStore();
    const v = new Vault(control);
    expect(v.mode).toBe("file");
    if (process.platform !== "win32") expect(statSync(paths.masterKey).mode & 0o077).toBe(0);
    const id = createTenant(control, v, "Acme");
    const dek = v.tenantKey(id);
    v.setPassphrase("a long passphrase");
    expect(existsSync(paths.masterKey)).toBe(false);
    const again = new Vault(control);
    expect(again.locked).toBe(true);
    expect(() => again.tenantKey(id)).toThrow(/locked/);
    expect(again.unlock("wrong passphrase!")).toBe(false);
    expect(again.unlock("a long passphrase")).toBe(true);
    expect(again.tenantKey(id).equals(dek)).toBe(true);
    again.removePassphrase("a long passphrase");
    expect(new Vault(control).tenantKey(id).equals(dek)).toBe(true);
    control.close();
  });
});

describe("importing corev 0.x", () => {
  let home: ReturnType<typeof tempHome>;
  beforeAll(() => (home = tempHome()));
  afterAll(() => home.done());
  test("workspaces, keys and reviews move into encrypted storage", () => {
    writeFileSync(paths.legacyConfig, JSON.stringify({
      workspaces: [
        { id: "personal", name: "Personal", orgs: [], llm: { anthropic_key: "sk-ant-legacy-123", provider: "anthropic" }, github: { actor: "gh", host: "github.com", gh_user: "me" }, gitlab: { actor: "glab", host: "gitlab.com" }, local_repos: [] },
        { id: "lyzr-ab12", name: "Lyzr", orgs: ["LyzrCore"], llm: {}, github: { actor: "token", host: "github.com", gh_user: "", token: "ghp_legacytoken" }, gitlab: { actor: "off", host: "gitlab.com" }, local_repos: [] },
      ],
    }));
    mkdirSync(join(paths.legacyReviews, "lyzr-ab12"), { recursive: true });
    writeFileSync(join(paths.legacyReviews, "lyzr-ab12", "r1.json"), JSON.stringify({ id: "r1", ws: "lyzr-ab12", title: "PR", state: "reviewing", created: 1, changes: [], findings: [], notes: [] }));
    const control = new ControlStore();
    const vault = new Vault(control);
    const res = importLegacy(control, vault)!;
    expect(res.imported).toEqual(["personal", "lyzr-ab12"]);
    expect(control.tenant("lyzr-ab12")!.host_credentials).toBe(true);
    expect(existsSync(paths.legacyConfig)).toBe(false);
    expect(readdirSync(res.backup)).toContain("config.json");
    // Secrets are sealed on disk...
    const raw = readFileSync(tenantDbFile("lyzr-ab12"));
    expect(raw.includes("ghp_legacytoken")).toBe(false);
    // ...and come back with the tenant's key.
    const store = new TenantStore("lyzr-ab12", vault.tenantKey("lyzr-ab12"));
    const w = readWorkspace(store);
    expect(w.github.token).toBe("ghp_legacytoken");
    expect(w.orgs).toEqual(["LyzrCore"]);
    expect(store.review<any>("r1").state).toBe("error");
    store.close();
    // Another tenant's key can't open it.
    expect(() => new TenantStore("lyzr-ab12", vault.tenantKey("personal")).secret("github.token")).toThrow();
    control.close();
  });
});

describe("sandbox environment", () => {
  let home: ReturnType<typeof tempHome>;
  beforeAll(() => (home = tempHome()));
  afterAll(() => home.done());
  const host = { PATH: "/usr/bin", HOME: "/Users/me", ANTHROPIC_API_KEY: "sk-host", GITHUB_TOKEN: "ghp_host", AWS_SECRET_ACCESS_KEY: "aws", LC_ALL: "C" };
  test("host secrets don't get in", () => {
    const env = sandboxEnv("acme-1", { host });
    expect(env.PATH).toBe("/usr/bin");
    expect(env.LC_ALL).toBe("C");
    for (const k of ["ANTHROPIC_API_KEY", "GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY"]) expect(env[k]).toBeUndefined();
    expect(env.HOME).toBe(join(paths.tenant("acme-1"), "home"));
    expect(env.GH_CONFIG_DIR.startsWith(env.HOME)).toBe(true);
    expect(env.GIT_CONFIG_GLOBAL.startsWith(env.HOME)).toBe(true);
  });
  test("opting in to this computer's logins", () => {
    const env = sandboxEnv("acme-1", { host, hostCredentials: true });
    expect(env.ANTHROPIC_API_KEY).toBe("sk-host");
    expect(env.HOME).toBe("/Users/me"); // gh/glab find the OS keychain through it
    expect(env.GH_CONFIG_DIR).toBeUndefined();
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
  });
});

describe("semaphore", () => {
  test("resizes while in use", async () => {
    const s = new Semaphore(1);
    await s.acquire();
    let got = false;
    const p = s.acquire().then(() => (got = true));
    await Bun.sleep(5);
    expect(got).toBe(false);
    s.resize(2);
    await p;
    expect(s.stats).toEqual({ size: 2, used: 2, waiting: 0 });
  });
});

describe("isolation (real worker processes)", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: ReturnType<typeof testInstance>;
  let a = "";
  let b = "";
  let repoA = "";
  let repoB = "";

  beforeAll(async () => {
    home = tempHome();
    inst = testInstance({ workers: 1 });
    repoA = join(home.dir, "repos", "a");
    repoB = join(home.dir, "repos", "b");
    for (const r of [repoA, repoB]) {
      mkdirSync(r, { recursive: true });
      await Bun.$`git init -q ${r} && git -C ${r} -c user.email=t@t -c user.name=t commit -q --allow-empty -m init`.quiet();
      writeFileSync(join(r, "x.txt"), "changed\n");
    }
    a = (await (await inst.app.request("/api/workspaces", { method: "POST", headers: W, body: JSON.stringify({ name: "Acme" }) })).json() as any).id;
    b = (await (await inst.app.request("/api/workspaces", { method: "POST", headers: W, body: JSON.stringify({ name: "Beta" }) })).json() as any).id;
  });
  afterAll(async () => {
    await inst.close();
    home.done();
  });

  test("secrets go in but never come out", async () => {
    const r = await inst.app.request(`/api/w/${a}`, { method: "PATCH", headers: W, body: JSON.stringify({ llm: { anthropic_key: "sk-ant-api03-SEEKRIT" }, github: { actor: "token", token: "ghp_SEEKRIT" } }) });
    const text = await r.text();
    expect(r.status).toBe(200);
    expect(text).not.toContain("SEEKRIT");
    expect(JSON.parse(text).llm.has_anthropic_key).toBe(true);
    expect(readFileSync(tenantDbFile(a)).includes("SEEKRIT")).toBe(false);
    const other = await (await inst.app.request(`/api/w/${b}`, { headers: HOST })).json() as any;
    expect(other.llm.has_anthropic_key).toBe(false);
  });

  test("unknown tenants are 404", async () => {
    expect((await inst.app.request("/api/w/nope-1234", { headers: HOST })).status).toBe(404);
    expect((await inst.app.request("/api/w/..%2F..%2Fetc", { headers: HOST })).status).toBe(404);
  });

  test("the worker cap stops an idle worker to make room", async () => {
    await inst.app.request(`/api/w/${a}/reviews`, { headers: HOST });
    expect(inst.sup.status().map((s) => s.tenant)).toEqual([a]);
    await inst.app.request(`/api/w/${b}/reviews`, { headers: HOST });
    expect(inst.sup.status().map((s) => s.tenant)).toEqual([b]);
  });

  test("a worker refuses requests for another tenant", async () => {
    const control = inst.control;
    const key = inst.vault.tenantKey(a);
    const msgs: any[] = [];
    const proc = Bun.spawn([process.execPath, MAIN, "worker", `--tenant=${a}`], {
      env: { ...sandboxEnv(a), COREV_HOME: home.dir },
      stdio: ["ignore", "inherit", "inherit"],
      ipc: (m) => msgs.push(m),
    });
    proc.send({ t: "init", tenant: a, key: key.toString("base64"), host_credentials: false });
    for (let i = 0; i < 100 && !msgs.some((m) => m.t === "ready"); i++) await Bun.sleep(50);
    proc.send({ t: "req", id: 1, tenant: b, method: "settings.get", params: {} });
    for (let i = 0; i < 100 && !msgs.some((m) => m.t === "res"); i++) await Bun.sleep(50);
    proc.kill();
    const res = msgs.find((m) => m.t === "res");
    expect(res.ok).toBe(false);
    expect(res.error.status).toBe(403);
    void control;
  });

  test("local repos: only the ones added, no symlink escapes", async () => {
    let r = await inst.app.request(`/api/w/${a}/local`, { method: "POST", headers: W, body: JSON.stringify({ path: repoA }) });
    expect(r.status).toBe(200);
    r = await inst.app.request(`/api/w/${a}/preview`, { method: "POST", headers: W, body: JSON.stringify({ ref: `local:${repoA}::uncommitted` }) });
    expect(r.status).toBe(200);
    r = await inst.app.request(`/api/w/${a}/preview`, { method: "POST", headers: W, body: JSON.stringify({ ref: `local:${repoB}::uncommitted` }) });
    expect(r.status).toBe(403);
    const link = join(home.dir, "repos", "sneaky");
    symlinkSync(repoB, link);
    r = await inst.app.request(`/api/w/${a}/preview`, { method: "POST", headers: W, body: JSON.stringify({ ref: `local:${link}::uncommitted` }) });
    expect(r.status).toBe(403);
    r = await inst.app.request(`/api/w/${a}/preview`, { method: "POST", headers: W, body: JSON.stringify({ ref: `local:${repoA}/../b::uncommitted` }) });
    expect(r.status).toBe(403);
  });

  test("policies: a tenant lock blocks the repo layer", async () => {
    let r = await inst.app.request(`/api/w/${a}/policy`, { method: "PUT", headers: W, body: JSON.stringify({ layer: "tenant", key: "review.mode", value: "review", locked: true }) });
    expect(r.status).toBe(200);
    r = await inst.app.request(`/api/w/${a}/policy`, { method: "PUT", headers: W, body: JSON.stringify({ layer: "repo", scope: "github.com/acme/api", key: "review.mode", value: "autopost" }) });
    expect(r.status).toBe(403);
    const resolved = await (await inst.app.request(`/api/w/${a}/policy?repo=github.com/acme/api`, { headers: HOST })).json() as any;
    expect(resolved["review.mode"]).toMatchObject({ value: "review", source: "tenant", locked_by: { layer: "tenant" } });
    // Tenant B doesn't see A's policies.
    const other = await (await inst.app.request(`/api/w/${b}/policy`, { headers: HOST })).json() as any;
    expect(other["review.mode"].source).toBe("default");
  });

  test("capacity from the dashboard; flags lock it", async () => {
    let r = await inst.app.request("/api/instance/capacity", { method: "PATCH", headers: W, body: JSON.stringify({ concurrency: 3, sandboxes: 2 }) });
    expect(r.status).toBe(200);
    const cap = (await r.json()) as any;
    expect(cap.concurrency).toMatchObject({ value: 3, source: "dashboard" });
    expect(inst.capacity.model.stats.size).toBe(3);
    r = await inst.app.request("/api/instance/capacity", { method: "PATCH", headers: W, body: JSON.stringify({ workers: 5 }) });
    expect(r.status).toBe(403); // set by --workers in testInstance
  });

  test("the audit log records it", async () => {
    const log = await (await inst.app.request(`/api/w/${a}/audit`, { headers: HOST })).json() as any;
    expect(log.map((e: any) => e.action)).toContain("policy.set");
    expect(log.map((e: any) => e.action)).toContain("local_repo.add");
  });
});
