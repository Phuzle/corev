import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOST, tempHome, testInstance, W } from "../helpers";

// GET /api/w/:ws/reviews/:id/diff: the stored diff of one change, as the agents saw it.

describe("review diff through the API", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let ws = "";
  let repo = "";
  let id = "";
  const SECRET = "ghp_" + "Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2";

  const get = (path: string) => inst.app.request(`/api/w/${ws}${path}`, { headers: HOST });
  const setPolicy = (key: string, value: unknown) => inst.app.request(`/api/w/${ws}/policy`, { method: "PUT", headers: W, body: JSON.stringify({ layer: "tenant", key, value }) });

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance({ workers: 1 });
    repo = join(home.dir, "repos", "shop");
    mkdirSync(join(repo, "src"), { recursive: true });
    mkdirSync(join(repo, "deploy"), { recursive: true });
    writeFileSync(join(repo, "src", "pay.ts"), "export function pay(cents: number) {\n  return cents;\n}\n");
    await Bun.$`git init -q ${repo} && git -C ${repo} add -A && git -C ${repo} -c user.email=t@t -c user.name=t commit -q -m init`.quiet();
    writeFileSync(join(repo, "src", "pay.ts"), `const TOKEN = "${SECRET}";\nexport function pay(cents: number) {\n  return cents * 2;\n}\n`);
    writeFileSync(join(repo, "src", "cart.ts"), "export const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);\n");
    writeFileSync(join(repo, "deploy", "prod.env"), "DB_PASSWORD=hunter2-never-send\n");
    ws = ((await (await inst.app.request("/api/workspaces", { method: "POST", headers: W, body: JSON.stringify({ name: "Shop" }) })).json()) as any).id;
    await inst.app.request(`/api/w/${ws}/local`, { method: "POST", headers: W, body: JSON.stringify({ path: repo }) });
    expect((await setPolicy("guardrails.never_send_paths", ["deploy/**"])).status).toBe(200);

    const r = await inst.app.request(`/api/w/${ws}/reviews`, { method: "POST", headers: W, body: JSON.stringify({ refs: [`local:${repo}::uncommitted`], options: { group: "quick" } }) });
    expect(r.status).toBe(202);
    id = ((await r.json()) as any).id;
    for (let i = 0; i < 300; i++) {
      const j = (await (await get(`/reviews/${id}`)).json()) as any;
      if (!["queued", "fetching", "reviewing"].includes(j.state)) {
        expect(j.state).toBe("done");
        return;
      }
      await Bun.sleep(50);
    }
    throw new Error("review didn't finish");
  });
  afterAll(async () => {
    await inst.close();
    home.done();
  });

  test("returns the change's diff without never-send content or secrets", async () => {
    const r = await get(`/reviews/${id}/diff?change=0`);
    expect(r.status).toBe(200);
    const d = (await r.json()) as { change: number; diff: string };
    expect(d.change).toBe(0);
    expect(d.diff).toContain("src/pay.ts");
    expect(d.diff).toContain("src/cart.ts");
    expect(d.diff).toContain("cents * 2");
    expect(d.diff).not.toContain(SECRET);
    // The stripper keeps a header naming the file, never its content.
    expect(d.diff).toContain("left out by never-send rule deploy/**");
    expect(d.diff).not.toContain("hunter2");
  });

  test("the review payload itself carries no diff", async () => {
    const j = (await (await get(`/reviews/${id}`)).json()) as any;
    expect(j.diffs).toBeUndefined();
    expect(j.anchors).toBeUndefined();
  });

  test("a never-send path added after the run still hides that file", async () => {
    expect((await setPolicy("guardrails.never_send_paths", ["deploy/**", "src/cart.ts"])).status).toBe(200);
    const d = (await (await get(`/reviews/${id}/diff`)).json()) as { diff: string };
    expect(d.diff).toContain("src/pay.ts");
    expect(d.diff).toContain("left out by never-send rule src/cart.ts");
    expect(d.diff).not.toContain("xs.reduce");
    await setPolicy("guardrails.never_send_paths", ["deploy/**"]);
  });

  test("data.store_code off: no code comes back", async () => {
    expect((await setPolicy("data.store_code", false)).status).toBe(200);
    const r = await get(`/reviews/${id}/diff`);
    expect(r.status).toBe(404);
    await setPolicy("data.store_code", null);
  });

  test("cost of the runs: the mock model is free", async () => {
    const r = await get(`/reviews/${id}/cost`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ usd: 0, unpriced: [] });
    expect((await get(`/reviews/nope/cost`)).status).toBe(404);
  });

  test("bad change index, unknown review, foreign host", async () => {
    expect((await get(`/reviews/${id}/diff?change=1`)).status).toBe(400);
    expect((await get(`/reviews/${id}/diff?change=-1`)).status).toBe(400);
    expect((await get(`/reviews/${id}/diff?change=x`)).status).toBe(400);
    expect((await get(`/reviews/nope/diff`)).status).toBe(404);
    expect((await inst.app.request(`/api/w/${ws}/reviews/${id}/diff`, { headers: { host: "evil.example:4985" } })).status).toBe(403);
  });

  test("a saved connector with the workspace default model starts a review", async () => {
    // A connector with no test model, so only models.default names the model.
    expect((await inst.app.request(`/api/w/${ws}/connectors/m2`, { method: "PUT", headers: W, body: JSON.stringify({ type: "mock", name: "M2" }) })).status).toBe(200);
    expect((await setPolicy("models.default", "mock/mock-serial")).status).toBe(200);
    try {
      const r = await inst.app.request(`/api/w/${ws}/reviews`, { method: "POST", headers: W, body: JSON.stringify({ refs: [`local:${repo}::uncommitted`], options: { group: "quick", fresh: true } }) });
      expect(r.status).toBe(202);
    } finally {
      await setPolicy("models.default", null);
      await inst.app.request(`/api/w/${ws}/connectors/m2`, { method: "DELETE", headers: W });
    }
  });
});
