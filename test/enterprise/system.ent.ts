import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { HOST } from "../helpers";
import { enterprise, type TestUser } from "./orgs-helpers";
import { sqlAll } from "../db";

// System page and /metrics in Enterprise: instance admins only, and /metrics needs a token or
// an allowlist. Run by test/api/system.test.ts with COREV_BUILD_EDITION=enterprise.

describe("System (Enterprise)", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let root: TestUser, owner: TestUser;
  let ws = "";

  beforeAll(async () => {
    e = await enterprise();
    root = await e.user("root@corp.dev", { admin: true });
    owner = await e.user("olivia@acme.dev");
    ws = await e.org(root, "Acme Secret Org", owner);
  });
  afterAll(async () => {
    delete process.env.COREV_METRICS;
    delete process.env.COREV_METRICS_TOKEN;
    await e.close();
  });

  test("only instance admins see the System page's data and actions", async () => {
    for (const [method, path] of [
      ["GET", "/api/instance/info"],
      ["GET", "/api/instance/database"],
      ["GET", "/api/instance/users"],
      ["PUT", `/api/instance/users/${root.id}`],
      ["POST", "/api/instance/system/drain"],
      ["POST", "/api/instance/system/vacuum"],
      ["POST", "/api/instance/system/prune"],
      ["POST", "/api/instance/system/check"],
      ["POST", "/api/instance/system/restart-workers"],
    ] as const) {
      const r = await e.req(method, path, { as: owner, body: method === "POST" ? { on: true } : undefined });
      expect([path, r.status]).toEqual([path, 403]);
      expect((await e.req(method, path, { body: method === "POST" ? { on: true } : undefined })).status).toBe(401);
    }
    expect((await e.req("GET", "/api/instance/info", { as: root })).status).toBe(200);
    expect((await e.req("GET", "/api/instance/database", { as: root })).body.tenants.map((t: any) => t.id)).toContain(ws);
  });

  // The router matches the decoded path, so a guard that read the raw one let "/api/%69nstance/…" through.
  test("no spelling of an instance route gets past the admin check", async () => {
    const t = await e.req("POST", `/api/w/${ws}/tokens`, { as: owner, body: { name: "ci", scopes: ["review.view"] } });
    expect(t.status).toBe(201);
    const routes = e.inst.app.routes.filter((r) => r.method !== "ALL" && /^\/api\/(instance|vault)\//.test(r.path) && r.path !== "/api/vault/unlock");
    expect(routes.length).toBeGreaterThan(20);
    for (const r of routes) {
      const plain = r.path.replace(/:\w+(\{[^}]*\})?\??/g, "x");
      for (const path of [plain, plain.replace("/instance/", "/%69nstance/").replace("/vault/", "/%76ault/"), plain.replace("/api/", "/%61pi/"), plain.replace(/.$/, (x) => `%${x.charCodeAt(0).toString(16)}`)]) {
        for (const who of [{ as: owner }, { bearer: t.body.token }]) {
          const { status } = await e.req(r.method, path, { ...who, body: r.method === "GET" ? undefined : {} });
          expect([r.method, path, status]).toEqual([r.method, path, 403]);
        }
        expect([path, (await e.req(r.method, path, { body: r.method === "GET" ? undefined : {} })).status]).toEqual([path, 401]);
      }
    }
  });

  test("drain stops new reviews in every org until an admin turns it off", async () => {
    expect((await e.req("POST", "/api/instance/system/drain", { as: root, body: { on: true } })).status).toBe(200);
    const r = await e.req("POST", `/api/w/${ws}/reviews`, { as: owner, body: { refs: ["github:acme/web#1"] } });
    expect(r.status).toBe(503);
    expect((await e.req("GET", "/api/instance/info", { as: root })).body.drain.by).toBe("root@corp.dev");
    expect((await e.req("POST", "/api/instance/system/drain", { as: root, body: { on: false } })).status).toBe(200);
    const after = await e.req("POST", `/api/w/${ws}/reviews`, { as: owner, body: { refs: ["github:acme/web#1"] } });
    expect(after.status).not.toBe(503);
    const log = await sqlAll(e.inst.control, "SELECT actor FROM audit WHERE action = 'system.drain'") as { actor: string }[];
    expect(log.map((x) => x.actor)).toEqual(["root", "root"]);
  });

  test("/metrics needs a token or an allowlist, and never names an org", async () => {
    const local = { requestIP: () => ({ address: "127.0.0.1" }) };
    process.env.COREV_METRICS = "1";
    const open = await e.inst.app.request("/metrics", { headers: HOST }, local);
    expect(open.status).toBe(403);
    expect(((await open.json()) as any).error).toContain("COREV_METRICS_TOKEN");
    const token = ["ent", "metrics", "tok"].join("-");
    process.env.COREV_METRICS_TOKEN = token;
    expect((await e.inst.app.request("/metrics", { headers: HOST }, local)).status).toBe(401);
    const ok = await e.inst.app.request("/metrics", { headers: { ...HOST, authorization: `Bearer ${token}` } }, local);
    expect(ok.status).toBe(200);
    const out = await ok.text();
    expect(out).toContain('corev_build_info{edition="enterprise"');
    expect(out).toContain('route="/api/w/:ws/reviews"');
    expect(out).not.toContain(ws);
    expect(out).not.toContain("Acme");
  });
});
