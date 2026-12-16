import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tenantDbFile } from "../../src/store/tenant";
import { HOST, tempHome, testInstance, W } from "../helpers";

// A whole review through the HTTP API and a real tenant worker, on a local git
// repo, with the mock model (dev builds use it when no model is set up).

describe("review engine through the API", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let ws = "";
  let repo = "";
  const SECRET = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance({ workers: 2 });
    repo = join(home.dir, "repos", "shop");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "src", "pay.ts"), "export function pay(cents: number) {\n  return cents;\n}\n");
    await Bun.$`git init -q ${repo} && git -C ${repo} add -A && git -C ${repo} -c user.email=t@t -c user.name=t commit -q -m init`.quiet();
    writeFileSync(join(repo, "src", "pay.ts"), `const TOKEN = "${SECRET}";\nexport function pay(cents: number, retries = 3) {\n  for (let i = 0; i <= retries; i++) charge(cents / 100);\n  return cents;\n}\n`);
    writeFileSync(join(repo, "src", "orders.py"), "def total(items):\n    return sum(i.price for i in items)\n");
    ws = ((await (await inst.app.request("/api/workspaces", { method: "POST", headers: W, body: JSON.stringify({ name: "Shop" }) })).json()) as any).id;
    await inst.app.request(`/api/w/${ws}/local`, { method: "POST", headers: W, body: JSON.stringify({ path: repo }) });
  });
  afterAll(async () => {
    await inst.close();
    home.done();
  });

  const ref = () => `local:${repo}::uncommitted`;

  async function waitDone(id: string) {
    for (let i = 0; i < 200; i++) {
      const j = (await (await inst.app.request(`/api/w/${ws}/reviews/${id}`, { headers: HOST })).json()) as any;
      if (!["queued", "fetching", "reviewing"].includes(j.state)) return j;
      await Bun.sleep(50);
    }
    throw new Error("review didn't finish");
  }

  test("agents and groups are listed", async () => {
    const r = (await (await inst.app.request(`/api/w/${ws}/agents`, { headers: HOST })).json()) as any;
    expect(r.groups.map((g: any) => g.id)).toEqual(["quick", "standard", "deep"]);
    expect(r.agents.some((a: any) => a.id === "lang-typescript")).toBe(true);
  });

  test("an estimate before running, from static guesses", async () => {
    const r = await inst.app.request(`/api/w/${ws}/reviews/estimate`, { method: "POST", headers: W, body: JSON.stringify({ refs: [ref()], options: { group: "standard" } }) });
    expect(r.status).toBe(200);
    const e = (await r.json()) as any;
    expect(e.basis).toBe("static");
    expect(e.tokens.high).toBeGreaterThan(e.tokens.low);
    expect(e.files).toBe(2);
    expect(e.agents).toBeGreaterThan(2);
  });

  test("a standard review runs to the end and keeps no secret", async () => {
    const r = await inst.app.request(`/api/w/${ws}/reviews`, { method: "POST", headers: W, body: JSON.stringify({ refs: [ref()], options: { group: "standard", notes: "focus on retries" } }) });
    expect(r.status).toBe(202);
    const { id } = (await r.json()) as any;
    const j = await waitDone(id);
    expect(j.error).toBe(null);
    expect(j.state).toBe("done");
    expect(j.group).toBe("standard");
    expect(j.model).toBe("mock/mock");
    expect(j.findings.length).toBeGreaterThan(0);
    expect(j.runs.some((x: any) => x.agent === "lang-typescript" && x.state === "done")).toBe(true);
    expect(j.runs.some((x: any) => x.agent === "lang-python" && x.state === "done")).toBe(true);
    expect(j.options.notes).toBe("focus on retries");
    expect(j.anchors).toBeUndefined();
    expect(JSON.stringify(j)).not.toContain(SECRET);
    expect(readFileSync(tenantDbFile(ws)).includes(SECRET)).toBe(false);
    // History was recorded, so the next estimate has something to go on.
    const h = (await (await inst.app.request(`/api/w/${ws}/agents/correctness/history`, { headers: HOST })).json()) as any[];
    expect(h.length).toBeGreaterThan(0);
    expect(h[0].model).toBe("mock/mock");
    const audit = (await (await inst.app.request(`/api/w/${ws}/audit`, { headers: HOST })).json()) as any[];
    expect(audit.map((a) => a.action)).toContain("guardrail.redacted");
  });

  test("a policy lock beats the run's choice", async () => {
    await inst.app.request(`/api/w/${ws}/policy`, { method: "PUT", headers: W, body: JSON.stringify({ layer: "tenant", key: "review.effort.max", value: "low", locked: true }) });
    const { id } = (await (await inst.app.request(`/api/w/${ws}/reviews`, { method: "POST", headers: W, body: JSON.stringify({ refs: [ref()], options: { group: "quick", effort: "max" } }) })).json()) as any;
    const j = await waitDone(id);
    expect(j.effort).toBe("low");
    await inst.app.request(`/api/w/${ws}/policy`, { method: "PUT", headers: W, body: JSON.stringify({ layer: "tenant", key: "review.effort.max", value: null }) });
  });

  test("usage is reported and the daily limits stop new runs", async () => {
    const u = (await (await inst.app.request(`/api/w/${ws}/usage`, { headers: HOST })).json()) as any;
    expect(u.reviews_today.used).toBeGreaterThan(0);
    expect(u.tokens_today.used).toBeGreaterThan(0);
    expect(u.by_model[0].model).toBe("mock/mock");
    expect(u.cost_month_usd.unpriced).toEqual([]);
    const set = (key: string, value: unknown) => inst.app.request(`/api/w/${ws}/policy`, { method: "PUT", headers: W, body: JSON.stringify({ layer: "tenant", key, value }) });
    await set("limits.reviews_per_day", u.reviews_today.used);
    let r = await inst.app.request(`/api/w/${ws}/reviews`, { method: "POST", headers: W, body: JSON.stringify({ refs: [ref()] }) });
    expect(r.status).toBe(429);
    expect(await r.text()).toContain("limits.reviews_per_day");
    await set("limits.reviews_per_day", null);
    await set("limits.daily_tokens", 1);
    r = await inst.app.request(`/api/w/${ws}/reviews`, { method: "POST", headers: W, body: JSON.stringify({ refs: [ref()] }) });
    expect(r.status).toBe(429);
    await set("limits.daily_tokens", null);
  });

  test("auto-post is refused unless policy allows it", async () => {
    const r = await inst.app.request(`/api/w/${ws}/reviews`, { method: "POST", headers: W, body: JSON.stringify({ refs: [ref()], options: { mode: "autopost" } }) });
    expect(r.status).toBe(403);
  });

  test("custom agents and groups are saved, validated and used", async () => {
    let r = await inst.app.request(`/api/w/${ws}/agents/sql-guard`, {
      method: "PUT",
      headers: W,
      body: JSON.stringify({ name: "SQL guard", description: "d", builtin: false, version: 1, instructions: "Find SQL injection.", model: "", effort: "", focus: ["security"], languages: [], paths: [], skills: [], tools: ["get_diff"], fanout: { mode: "single" }, enabled: true }),
    });
    expect(r.status).toBe(200);
    r = await inst.app.request(`/api/w/${ws}/groups/loop`, { method: "PUT", headers: W, body: JSON.stringify({ name: "Loop", description: "", builtin: false, version: 1, nodes: [{ id: "a", task: "review", agent: "sql-guard", after: ["b"] }, { id: "b", task: "review", agent: "sql-guard", after: ["a"] }] }) });
    expect(r.status).toBe(400);
    expect(await r.text()).toContain("cycle");
    r = await inst.app.request(`/api/w/${ws}/groups/guard`, { method: "PUT", headers: W, body: JSON.stringify({ name: "Guard", description: "", builtin: false, version: 1, nodes: [{ id: "a", task: "review", agent: "sql-guard", after: [] }] }) });
    expect(r.status).toBe(200);
    const { id } = (await (await inst.app.request(`/api/w/${ws}/reviews`, { method: "POST", headers: W, body: JSON.stringify({ refs: [ref()], options: { group: "guard" } }) })).json()) as any;
    const j = await waitDone(id);
    expect(j.state).toBe("done");
    expect(j.runs.map((x: any) => x.agent)).toEqual(["sql-guard"]);
  });

  test("connectors keep their key sealed and never return it", async () => {
    const KEY = "sk-test-connector-SEEKRIT";
    let r = await inst.app.request(`/api/w/${ws}/connectors/local-llm`, { method: "PUT", headers: W, body: JSON.stringify({ type: "ollama", name: "Ollama", base_url: "http://127.0.0.1:9/v1", api_key: KEY }) });
    expect(r.status).toBe(200);
    r = await inst.app.request(`/api/w/${ws}/connectors`, { headers: HOST });
    const text = await r.text();
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text).connectors[0]).toMatchObject({ id: "local-llm", has_key: true });
    expect(readFileSync(tenantDbFile(ws)).includes(KEY)).toBe(false);
    r = await inst.app.request(`/api/w/${ws}/connectors/workspace`, { method: "PUT", headers: W, body: JSON.stringify({ type: "ollama", name: "x" }) });
    expect(r.status).toBe(400);
    // A saved connector becomes the default; this one is unreachable, so the run's agents fail but the review finishes.
    const { id } = (await (await inst.app.request(`/api/w/${ws}/reviews`, { method: "POST", headers: W, body: JSON.stringify({ refs: [ref()], options: { group: "quick", model: "local-llm/qwen3" } }) })).json()) as any;
    const j = await waitDone(id);
    expect(j.runs.find((x: any) => x.task === "review").state).toBe("failed");
    await inst.app.request(`/api/w/${ws}/connectors/local-llm`, { method: "DELETE", headers: W });
  });

  test("a running review can be cancelled", async () => {
    const { id } = (await (await inst.app.request(`/api/w/${ws}/reviews`, { method: "POST", headers: W, body: JSON.stringify({ refs: [ref()], options: { group: "deep" } }) })).json()) as any;
    await inst.app.request(`/api/w/${ws}/reviews/${id}/cancel`, { method: "POST", headers: W });
    const j = await waitDone(id);
    expect(["cancelled", "done"]).toContain(j.state);
  });
});

describe("follow-up reviews, memory and findings", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let ws = "";
  let repo = "";

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance({ workers: 1 });
    repo = join(home.dir, "repos", "cart");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "src", "cart.ts"), "export const items: number[] = [];\n");
    writeFileSync(join(repo, "src", "tax.ts"), "export const RATE = 0.2;\n");
    await Bun.$`git init -q ${repo} && git -C ${repo} add -A && git -C ${repo} -c user.email=t@t -c user.name=t commit -q -m init`.quiet();
    writeFileSync(join(repo, "src", "cart.ts"), "export const items: number[] = [];\nexport function add(n: number) {\n  items.push(n * 100 / 3);\n}\n");
    writeFileSync(join(repo, "src", "tax.ts"), "export const RATE = 0.2;\nexport const tax = (n: number) => n * RATE * 1.0000001;\n");
    ws = ((await (await inst.app.request("/api/workspaces", { method: "POST", headers: W, body: JSON.stringify({ name: "Cart" }) })).json()) as any).id;
    await inst.app.request(`/api/w/${ws}/local`, { method: "POST", headers: W, body: JSON.stringify({ path: repo }) });
  });
  afterAll(async () => {
    await inst.close();
    home.done();
  });

  const ref = () => `local:${repo}::uncommitted`;
  async function run(options: Record<string, unknown> = {}) {
    const r = await inst.app.request(`/api/w/${ws}/reviews`, { method: "POST", headers: W, body: JSON.stringify({ refs: [ref()], options: { group: "quick", ...options } }) });
    const { id } = (await r.json()) as any;
    for (let i = 0; i < 200; i++) {
      const j = (await (await inst.app.request(`/api/w/${ws}/reviews/${id}`, { headers: HOST })).json()) as any;
      if (!["queued", "fetching", "reviewing"].includes(j.state)) return j;
      await Bun.sleep(50);
    }
    throw new Error("review didn't finish");
  }

  test("memory notes that match the changed files reach the run", async () => {
    const tab = (await (await inst.app.request(`/api/w/${ws}/memory/tabs`, { method: "POST", headers: W, body: JSON.stringify({ scope: "tenant", name: "Conventions" }) })).json()) as any;
    let r = await inst.app.request(`/api/w/${ws}/memory/entries`, { method: "POST", headers: W, body: JSON.stringify({ tab: tab.id, body: "Money is integer cents.", paths: ["src/**"] }) });
    expect(r.status).toBe(201);
    r = await inst.app.request(`/api/w/${ws}/memory/entries`, { method: "POST", headers: W, body: JSON.stringify({ tab: tab.id, body: "Docs use British spelling.", paths: ["docs/**"] }) });
    const j = await run();
    expect(j.state).toBe("done");
    expect(j.memory_used.map((m: any) => m.tab_name)).toEqual(["Conventions"]);
    const list = (await (await inst.app.request(`/api/w/${ws}/memory?scope=tenant`, { headers: HOST })).json()) as any;
    expect(list.entries.find((e: any) => e.body === "Money is integer cents.").use_count).toBe(1);
  });

  test("a rerun keeps earlier findings and doesn't raise rejected ones again", async () => {
    const first = await run({ fresh: true, group: "standard" });
    expect(first.findings.length).toBeGreaterThan(1);
    const rejected = first.findings[0];
    let r = await inst.app.request(`/api/w/${ws}/reviews/${first.id}/findings/${encodeURIComponent(rejected.id)}`, { method: "PUT", headers: W, body: JSON.stringify({ state: "rejected", reason: "we round elsewhere" }) });
    expect(r.status).toBe(200);
    const second = await run({ group: "standard", notes: "look at rounding" });
    expect(second.followup.from).toBe(first.id);
    expect(second.followup.mode).toBe("full");
    expect(second.findings.some((f: any) => f.path === rejected.path && f.line === rejected.line && f.title === rejected.title)).toBe(false);
    expect(second.rejected.map((f: any) => f.id)).toContain(rejected.id);
    expect(second.findings.some((f: any) => f.carried?.from === first.id)).toBe(true);
    // "Start fresh" ignores the thread.
    const fresh = await run({ fresh: true });
    expect(fresh.followup).toBeUndefined();
    r = await inst.app.request(`/api/w/${ws}/reviews/${first.id}/findings/nope`, { method: "PUT", headers: W, body: JSON.stringify({ state: "rejected" }) });
    expect(r.status).toBe(404);
  });

  test("local changes get no description suggestion and can't be applied", async () => {
    const j = await run({ group: "standard" });
    expect(j.changes[0].description).toBeUndefined();
    const r = await inst.app.request(`/api/w/${ws}/reviews/${j.id}/description/apply`, { method: "POST", headers: W, body: JSON.stringify({ change: 0 }) });
    expect(r.status).toBe(409);
  });
});

describe("repo setup from the detected stack", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let ws = "";
  let repo = "";

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance({ workers: 1 });
    repo = join(home.dir, "repos", "shop-api");
    mkdirSync(join(repo, "src"), { recursive: true });
    mkdirSync(join(repo, "migrations"), { recursive: true });
    writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "shop-api", dependencies: { hono: "^4.0.0", xstate: "^5.0.0" }, devDependencies: { vitest: "^2.0.0" } }));
    writeFileSync(join(repo, "Dockerfile"), "FROM oven/bun:1\nCOPY . .\n");
    writeFileSync(join(repo, "migrations", "001_init.sql"), "CREATE TABLE orders (id INT);\n");
    writeFileSync(join(repo, "src", "app.ts"), "export const app = 1;\n");
    writeFileSync(join(repo, "AGENTS.md"), "Use integer cents.\n");
    await Bun.$`git init -q ${repo} && git -C ${repo} add -A && git -C ${repo} -c user.email=t@t -c user.name=t commit -q -m init`.quiet();
    writeFileSync(join(repo, "src", "app.ts"), "export const app = 2;\nexport const total = (n: number) => n * 1.1;\n");
    ws = ((await (await inst.app.request("/api/workspaces", { method: "POST", headers: W, body: JSON.stringify({ name: "Shop API" }) })).json()) as any).id;
    await inst.app.request(`/api/w/${ws}/local`, { method: "POST", headers: W, body: JSON.stringify({ path: repo }) });
  });
  afterAll(async () => {
    await inst.close();
    home.done();
  });

  const ref = () => `local:${repo}::uncommitted`;

  test("the first review detects the stack and applies the setup (Personal default)", async () => {
    const { id } = (await (await inst.app.request(`/api/w/${ws}/reviews`, { method: "POST", headers: W, body: JSON.stringify({ refs: [ref()] }) })).json()) as any;
    let j: any;
    for (let i = 0; i < 200; i++) {
      j = await (await inst.app.request(`/api/w/${ws}/reviews/${id}`, { headers: HOST })).json();
      if (!["queued", "fetching", "reviewing"].includes(j.state)) break;
      await Bun.sleep(50);
    }
    expect(j.state).toBe("done");
    const s = (await (await inst.app.request(`/api/w/${ws}/repos/setup?ref=${encodeURIComponent(ref())}`, { headers: HOST })).json()) as any;
    const tech = s.profile.tech.map((t: any) => t.id);
    expect(tech).toEqual(expect.arrayContaining(["hono", "xstate", "vitest", "docker"]));
    expect(s.profile.migrations).toContain("migrations");
    expect(s.profile.ruleFiles.map((r: any) => r.path)).toContain("AGENTS.md");
    expect(Object.keys(s.setup.agents).length + Object.keys(s.setup.skills).length).toBeGreaterThan(0);
    // Automatic setup only turns agents on; turning one off waits for a person.
    expect(Object.values(s.setup.agents).every((on) => on === true)).toBe(true);
    expect(s.pending.some((i: any) => i.kind === "agent" && i.enabled === false)).toBe(true);
    // The run used the setup's group when none was chosen.
    if (s.setup.group) expect(j.group).toBe(s.setup.group);
  });

  test("a person's edit sticks through re-detection", async () => {
    let s = (await (await inst.app.request(`/api/w/${ws}/repos/setup?ref=${encodeURIComponent(ref())}`, { headers: HOST })).json()) as any;
    const r = await inst.app.request(`/api/w/${ws}/repos/setup`, { method: "PUT", headers: W, body: JSON.stringify({ ref: ref(), setup: { ...s.setup, group: "quick" }, edited: ["group"] }) });
    expect(r.status).toBe(200);
    s = (await (await inst.app.request(`/api/w/${ws}/repos/setup/detect`, { method: "POST", headers: W, body: JSON.stringify({ ref: ref() }) })).json()) as any;
    expect(s.setup.group).toBe("quick");
    expect(s.pending.some((i: any) => i.key === "group")).toBe(false);
    const e = (await (await inst.app.request(`/api/w/${ws}/reviews/estimate`, { method: "POST", headers: W, body: JSON.stringify({ refs: [ref()] }) })).json()) as any;
    expect(e.group).toBe("quick");
  });
});
