import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createApp } from "../src/server";
import { installOf, isRelease, newer, readRelease, Updates } from "../src/update";
import { HOST, tempHome, testInstance, W } from "./helpers";

// The check for a newer corev, against a fake release server.

describe("versions", () => {
  test("newer", () => {
    for (const [a, b] of [["1.2.4", "1.2.3"], ["v1.10.0", "1.9.9"], ["2.0.0", "1.99.99"], ["1.2.3", "1.2.3-rc.1"]]) expect(newer(a!, b!)).toBe(true);
    for (const [a, b] of [["1.2.3", "1.2.3"], ["v1.2.3", "1.2.3"], ["1.2.2", "1.2.3"], ["1.2.3-rc.2", "1.2.3"], ["x", "1.0.0"], ["1.0.0", "x"]]) expect(newer(a!, b!)).toBe(false);
  });
  test("source checkouts and local builds aren't releases", () => {
    expect(["1.2.3", "0.1.0", "1.0.0-rc.1"].every(isRelease)).toBe(true);
    expect(["0.0.0-dev", "0.0.0-local+abc123", "0.0.0-ci", "dev", ""].some(isRelease)).toBe(false);
  });
  test("only what is safe to show is taken from the answer", () => {
    expect(readRelease({ tag_name: "v1.2.3", html_url: "javascript:alert(1)", name: "v1.2.3" })).toEqual({ version: "1.2.3", url: null, security: false });
    expect(() => readRelease({ tag_name: "v1.2.3; rm -rf /" })).toThrow();
    expect(() => readRelease([])).toThrow();
    expect(() => readRelease(null)).toThrow();
  });
});

describe("the command for each install", () => {
  const at = (o: Parameters<typeof installOf>[1]) => installOf("1.2.3", { deploy: "binary", platform: "linux", edition: "personal", home: "/home/ann", ...o });
  test("by where it runs", () => {
    expect(at({ exe: "/home/ann/.local/bin/corev" })).toMatchObject({ kind: "script", command: "corev down; curl -fsSL https://corev.phuzle.com/install.sh | sh && corev" });
    expect(at({ exe: "/opt/it's/corev", edition: "enterprise" }).command).toBe(`corev-enterprise down; curl -fsSL https://corev.phuzle.com/install.sh | COREV_EDITION=enterprise COREV_INSTALL_DIR='/opt/it'\\''s' sh && corev-enterprise`);
    expect(at({ exe: "/opt/homebrew/Cellar/corev/1.0.0/bin/corev", platform: "darwin" })).toMatchObject({ kind: "homebrew", command: "brew update && brew upgrade corev" });
    expect(at({ exe: "C:\\Users\\ann\\scoop\\apps\\corev\\current\\corev.exe", platform: "win32" })).toMatchObject({ kind: "scoop", command: "corev down; scoop update corev; corev" });
    expect(at({ exe: "/usr/local/bin/corev", deploy: "docker", edition: "enterprise" })).toMatchObject({ kind: "docker", command: "docker pull ghcr.io/phuzle/corev-enterprise:1.2.3" });
    expect(at({ exe: "/usr/local/bin/corev", deploy: "kubernetes" })).toMatchObject({ kind: "kubernetes", command: "ghcr.io/phuzle/corev:1.2.3" });
  });
});

describe("the check", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let server: ReturnType<typeof Bun.serve>;
  let url: string;
  let answer: () => Response | Promise<Response>;
  let asked: { method: string; path: string; headers: Record<string, string>; body: string }[] = [];
  const release = (tag: string, more = {}) => () => Response.json({ tag_name: tag, name: tag, html_url: `https://github.com/phuzle/corev/releases/tag/${tag}`, body: "notes", draft: false, prerelease: false, ...more });
  const make = (o: Partial<ConstructorParameters<typeof Updates>[0]> = {}) => new Updates({ control: inst.control, version: "1.2.3", url, timeoutMs: 500, ...o });

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance();
    // Enterprise refuses private addresses until the instance admin allows them; the fake server is on one.
    await inst.control.setPolicy("instance", "", "guardrails.outbound_allow_private", { value: true });
    await inst.control.setPolicy("instance", "", "guardrails.outbound_allow_http", { value: true });
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (r) => {
      asked.push({ method: r.method, path: new URL(r.url).pathname + new URL(r.url).search, headers: r.headers.toJSON(), body: await r.text() });
      return answer();
    } });
    url = `http://127.0.0.1:${server.port}/latest`;
  });
  afterAll(async () => {
    await server.stop(true);
    await inst.close();
    home.done();
  });
  beforeEach(async () => {
    asked = [];
    for (const k of ["update.seen", "update.enabled", "update.dismissed"]) await inst.control.setSetting(k, undefined);
  });

  test("newer, same and older", async () => {
    const u = make();
    answer = release("v1.3.0");
    await u.check();
    expect(await u.info("")).toMatchObject({ current: "1.2.3", enabled: true, locked: null, error: null, available: { version: "1.3.0", url: "https://github.com/phuzle/corev/releases/tag/v1.3.0", security: false, dismissed: false } });
    for (const v of ["v1.2.3", "v1.2.2"]) {
      answer = release(v);
      await u.check();
      expect(await u.info("")).toMatchObject({ available: null, error: null });
    }
  });

  test("the notice goes once this corev is the new version, without another check", async () => {
    answer = release("v1.3.0");
    await make().check();
    expect((await make({ version: "1.3.0" }).info("")).available).toBeNull();
  });

  test("a pre-release or draft isn't offered", async () => {
    for (const more of [{ prerelease: true }, { draft: true }]) {
      answer = release("v2.0.0", more);
      await make().check();
      expect(await make().info("")).toMatchObject({ available: null, error: null });
    }
    answer = release("v2.0.0-rc.1");
    await make().check();
    expect(await make().info("")).toMatchObject({ available: null, error: null });
  });

  test("a security release says so", async () => {
    answer = release("v1.2.4", { name: "v1.2.4 (security)" });
    await make().check();
    expect((await make().info("")).available).toMatchObject({ version: "1.2.4", security: true });
  });

  test("no release yet is normal", async () => {
    answer = () => new Response("Not Found", { status: 404 });
    await make().check();
    const i = await make().info("");
    expect(i).toMatchObject({ available: null, error: null });
    expect(i.checked_at).toBeNumber();
  });

  test("bad answers and being offline are quiet, and keep what was found before", async () => {
    const u = make();
    answer = release("v1.3.0");
    await u.check();
    const said: unknown[] = [];
    const log = console.error;
    console.error = (...a) => void said.push(a);
    try {
      for (const [a, error] of [
        [() => new Response("<html>sign in</html>"), "the answer isn't a release"],
        [() => Response.json({ hello: 1 }), "the answer isn't a release"],
        [() => Response.json(null), "the answer isn't a release"],
        [() => new Response("slow down", { status: 403 }), "it answered 403"],
        [release("v9.9.9", { body: "x".repeat(2_000_000) }), "the answer is too large"],
        [() => new Promise<Response>((r) => setTimeout(() => r(new Response("late")), 900)), "no answer"],
      ] as const) {
        answer = a;
        await u.check();
        expect(await u.info("")).toMatchObject({ error, available: { version: "1.3.0" } });
      }
      const offline = make({ url: "http://127.0.0.1:1/latest" });
      await offline.check();
      expect(await offline.info("")).toMatchObject({ error: "no answer", available: { version: "1.3.0" } });
    } finally {
      console.error = log;
    }
    expect(said).toEqual([]);
  });

  test("the request says nothing about this install", async () => {
    answer = release("v1.3.0");
    await make().check();
    expect(asked.length).toBe(1);
    const { method, path, body, headers } = asked[0]!;
    expect({ method, path, body }).toEqual({ method: "GET", path: "/latest", body: "" });
    const { host: _, connection: _c, "accept-encoding": _e, ...rest } = headers;
    expect(rest).toEqual({ accept: "application/vnd.github+json", "user-agent": "corev" });
  });

  test("turned off, by a setting, the environment or a source build: nothing is asked or shown", async () => {
    answer = release("v1.3.0");
    const u = make();
    await u.check();
    await u.setEnabled(false);
    asked = [];
    await u.check();
    expect(await u.info("")).toMatchObject({ enabled: false, locked: null, available: null, checked_at: null });
    const env = make({ url: "off" });
    await env.check();
    expect(await env.info("")).toMatchObject({ enabled: false, locked: "env" });
    await expect(env.setEnabled(true)).rejects.toThrow("COREV_UPDATE_URL");
    const source = make({ version: "0.0.0-dev" });
    await source.check();
    expect(await source.info("")).toMatchObject({ enabled: false, locked: "source" });
    expect(asked).toEqual([]);
    // Turning it on again asks at once.
    await u.setEnabled(true);
    expect((await u.info("")).available?.version).toBe("1.3.0");
  });

  test("turned off while it was asking: the answer is dropped", async () => {
    const u = make();
    answer = async () => (await inst.control.setSetting("update.enabled", false), release("v1.3.0")());
    await u.check();
    await inst.control.setSetting("update.enabled", true);
    expect(await u.info("")).toMatchObject({ checked_at: null, available: null });
  });

  test("dismissed for one person and one version", async () => {
    const u = make();
    answer = release("v1.3.0");
    await u.check();
    await u.dismiss("ann", "1.3.0");
    expect((await u.info("ann")).available?.dismissed).toBe(true);
    expect((await u.info("bob")).available?.dismissed).toBe(false);
    answer = release("v1.3.1");
    await u.check();
    expect((await u.info("ann")).available).toMatchObject({ version: "1.3.1", dismissed: false });
  });

  test("on start and once a day", async () => {
    answer = release("v1.2.3");
    const run = async (o = {}) => {
      asked = [];
      const stop = make(o).start(20);
      await Bun.sleep(150);
      stop();
      return asked.length;
    };
    const tried = (t: number) => inst.control.setSetting("update.seen", { tried: t, at: t, release: null, error: null });
    expect(await run()).toBe(1);
    // Restarted at once: no new request, and none for the rest of the day.
    expect(await run()).toBe(0);
    await tried(Date.now() - 2 * 3_600_000);
    expect(await run()).toBe(1);
    await tried(Date.now() + 86_400_000);
    expect(await run()).toBe(1);
  });

  test("the routes", async () => {
    answer = release("v1.3.0");
    const app = createApp({ port: 4985, publicPort: 4985, extraHosts: [] }, { control: inst.control, vault: inst.vault, sup: inst.sup, capacity: inst.capacity, updates: make() });
    const call = async (method: string, path = "", body?: unknown) => {
      const r = await app.request(`/api/instance/update${path}`, { method, headers: method === "GET" ? HOST : W, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, body: (await r.json()) as any };
    };
    expect((await call("GET")).body).toMatchObject({ enabled: true, available: null, checked_at: null });
    expect((await call("POST", "/check")).body.available.version).toBe("1.3.0");
    expect((await call("POST", "/dismiss", { version: "9.9.9" })).status).toBe(409);
    expect((await call("POST", "/dismiss", { version: "1.3.0" })).body.available.dismissed).toBe(true);
    expect((await call("PUT", "", { enabled: "no" })).status).toBe(400);
    expect((await call("PUT", "", { enabled: false })).body).toMatchObject({ enabled: false, available: null });
    expect((await inst.control.auditLog(5))[0]).toMatchObject({ action: "update.checks", detail: { on: false } });
  });
});
