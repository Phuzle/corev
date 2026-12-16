import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOST, tempHome, testInstance, W } from "../helpers";

describe("agents area", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let ws = "";
  let repo = "";
  const req = (path: string, init?: { method?: string; body?: unknown }) =>
    inst.app.request(`/api/w/${ws}${path}`, { method: init?.method ?? "GET", headers: init?.method && init.method !== "GET" ? W : HOST, body: init?.body === undefined ? undefined : JSON.stringify(init.body) });

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance({ workers: 1 });
    repo = join(home.dir, "repos", "app");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "src", "a.ts"), "export const a = 1;\n");
    await Bun.$`git init -q ${repo} && git -C ${repo} add -A && git -C ${repo} -c user.email=t@t -c user.name=t commit -q -m init`.quiet();
    writeFileSync(join(repo, "src", "a.ts"), "export const a = (n: number) => n / 0;\n");
    ws = ((await (await inst.app.request("/api/workspaces", { method: "POST", headers: W, body: JSON.stringify({ name: "Agents" }) })).json()) as any).id;
    await inst.app.request(`/api/w/${ws}/local`, { method: "POST", headers: W, body: JSON.stringify({ path: repo }) });
  });
  afterAll(async () => {
    await inst.close();
    home.done();
  });

  test("stats are empty before any run", async () => {
    const s = (await (await req("/agents/stats")).json()) as any;
    expect(s).toEqual({ days: 30, agents: {}, prices: {}, edited: { agents: [], groups: [] } });
  });

  test("an edited built-in is listed as edited and DELETE resets it", async () => {
    const { agents } = (await (await req("/agents")).json()) as any;
    const security = agents.find((a: any) => a.id === "security");
    expect((await req("/agents/security", { method: "PUT", body: { ...security, effort: "high", instructions: "Ours." } })).status).toBe(200);
    // A custom agent is not "edited".
    expect((await req("/agents/payments", { method: "PUT", body: { ...security, id: "payments", name: "Payments", builtin: false } })).status).toBe(200);
    let s = (await (await req("/agents/stats")).json()) as any;
    expect(s.edited.agents).toEqual(["security"]);
    let list = (await (await req("/agents")).json()) as any;
    expect(list.agents.find((a: any) => a.id === "security")).toMatchObject({ builtin: true, effort: "high", instructions: "Ours." });
    expect(list.agents.find((a: any) => a.id === "payments").builtin).toBe(false);

    expect((await req("/agents/security", { method: "DELETE" })).status).toBe(200);
    s = (await (await req("/agents/stats")).json()) as any;
    expect(s.edited.agents).toEqual([]);
    list = (await (await req("/agents")).json()) as any;
    expect(list.agents.find((a: any) => a.id === "security").instructions).not.toBe("Ours.");
  });

  test("a group with a cycle is refused with the reason, an edited built-in group resets", async () => {
    const bad = { name: "Loop", description: "", builtin: false, version: 1, nodes: [{ id: "a", task: "review", agent: "correctness", after: ["b"] }, { id: "b", task: "review", agent: "security", after: ["a"] }] };
    const r = await req("/groups/loop", { method: "PUT", body: bad });
    expect(r.status).toBe(400);
    expect(((await r.json()) as any).error).toContain("cycle");
    const { groups } = (await (await req("/agents")).json()) as any;
    const quick = groups.find((g: any) => g.id === "quick");
    expect((await req("/groups/quick", { method: "PUT", body: { ...quick, effort: "low" } })).status).toBe(200);
    expect(((await (await req("/agents/stats")).json()) as any).edited.groups).toEqual(["quick"]);
    await req("/groups/quick", { method: "DELETE" });
    expect(((await (await req("/agents/stats")).json()) as any).edited.groups).toEqual([]);
  });

  test("after a review, stats count runs, findings and cost per agent", async () => {
    const { id } = (await (await req("/reviews", { method: "POST", body: { refs: [`local:${repo}::uncommitted`], options: { group: "quick" } } })).json()) as any;
    let j: any;
    for (let i = 0; i < 200; i++) {
      j = await (await req(`/reviews/${id}`)).json();
      if (!["queued", "fetching", "reviewing"].includes(j.state)) break;
      await Bun.sleep(50);
    }
    expect(j.state).toBe("done");
    const s = (await (await req("/agents/stats?days=7")).json()) as any;
    expect(s.days).toBe(7);
    expect(s.agents.general.runs).toBeGreaterThan(0);
    expect(s.agents.general.tokens).toBeGreaterThan(0);
    expect(s.agents.general.cost_usd).toBe(0); // the mock model is free
    expect(s.prices["mock/mock"]).toEqual({ input: 0, output: 0, cache_read: 0, cache_write: 0 });
    const h = (await (await req("/agents/general/history")).json()) as any[];
    expect(h.length).toBe(s.agents.general.runs);
  });
});
