import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkMetricsAccess, Counter, Histogram, Metrics, metricsAccess, Registry } from "../../src/metrics";
import { detectDeploy } from "../../src/api/system";
import { HOST, tempHome, testInstance, W } from "../helpers";
import { runEnterprise } from "../enterprise/orgs-helpers";

// System page (plan §1a) and /metrics: the Prometheus text, who may read it, drain,
// graceful worker restarts and the maintenance actions.

const LOCAL = { requestIP: () => ({ address: "127.0.0.1" }) };
const REMOTE = { requestIP: () => ({ address: "10.1.2.3" }) };
const allowed = (ip: string | null, list: string[]) => !!ip && list.some((c) => c === ip || (c.endsWith("/8") && ip.split(".")[0] === c.split(".")[0]));

describe("Prometheus text format", () => {
  test("counters, histograms and label escaping", () => {
    const r = new Registry();
    const c = r.add(new Counter("t_total", "A counter."));
    c.inc({ route: '/a"b\\c' });
    c.inc({ route: '/a"b\\c' }, 2);
    c.inc({}, -5); // ignored: counters only go up
    const h = r.add(new Histogram("t_seconds", "A histogram.", [1, 10]));
    h.observe(0.5);
    h.observe(5);
    h.observe(50);
    const out = r.render();
    expect(out).toContain("# HELP t_total A counter.\n# TYPE t_total counter\n");
    expect(out).toContain('t_total{route="/a\\"b\\\\c"} 3\n');
    expect(out).toContain('t_seconds_bucket{le="1"} 1\n');
    expect(out).toContain('t_seconds_bucket{le="10"} 2\n');
    expect(out).toContain('t_seconds_bucket{le="+Inf"} 3\n');
    expect(out).toContain("t_seconds_sum 55.5\n");
    expect(out).toContain("t_seconds_count 3\n");
    expect(out.endsWith("\n")).toBe(true);
  });

  test("reviews, tokens and cost; no tenant label unless asked", () => {
    const m = new Metrics({ tenantLabels: false });
    m.onEvent("acme", "review", { id: "r1", state: "queued" });
    m.onEvent("acme", "review", { id: "r2", state: "reviewing" });
    let out = m.render();
    expect(out).toContain("corev_queue_depth 1\n");
    expect(out).toContain('corev_reviews{state="reviewing"} 1\n');
    m.onEvent("acme", "review", { id: "r1", state: "done" });
    m.onReview("acme", { state: "done", seconds: 42, models: [{ model: "anthropic/claude-opus-5-5", input: 1000, output: 200, cache_read: 0, cache_write: 0, cost_usd: 0.03 }] });
    out = m.render();
    expect(out).toContain("corev_queue_depth 0\n");
    expect(out).toContain('corev_reviews_total{state="done"} 1\n');
    expect(out).toContain('corev_model_tokens_total{kind="input",model="anthropic/claude-opus-5-5"} 1000\n');
    expect(out).toContain('corev_model_cost_usd_total{model="anthropic/claude-opus-5-5"} 0.03\n');
    expect(out).toContain('corev_review_duration_seconds_bucket{state="done",le="60"} 1\n');
    expect(out).not.toContain("acme");
    // A worker that exits takes its reviews in flight with it.
    m.onEvent("acme", "worker.exited", {});
    expect(m.render()).toContain('corev_reviews{state="reviewing"} 0\n');

    const named = new Metrics({ tenantLabels: true });
    named.onReview("acme", { state: "error", seconds: 1, models: [] });
    named.onAlert("acme", { status: "sent", event: "review.finished" });
    expect(named.render()).toContain('corev_reviews_total{state="error",tenant="acme"} 1\n');
    expect(named.render()).toContain('corev_alert_deliveries_total{event="review.finished",status="sent",tenant="acme"} 1\n');
  });
});

describe("who may read /metrics", () => {
  const on = (env: Record<string, string>) => metricsAccess({ COREV_METRICS: "1", ...env });
  const personal = { enterprise: false, ipAllowed: allowed };
  const enterprise = { enterprise: true, ipAllowed: allowed };

  test("off by default", () => {
    expect(checkMetricsAccess(metricsAccess({}), { ip: "127.0.0.1" }, personal)?.status).toBe(404);
  });
  test("Personal with no guard: this machine only", () => {
    expect(checkMetricsAccess(on({}), { ip: "127.0.0.1" }, personal)).toBeNull();
    expect(checkMetricsAccess(on({}), { ip: "::1" }, personal)).toBeNull();
    expect(checkMetricsAccess(on({}), { ip: "10.1.2.3" }, personal)?.status).toBe(403);
  });
  test("Enterprise refuses until a token or an allowlist is set", () => {
    expect(checkMetricsAccess(on({}), { ip: "127.0.0.1" }, enterprise)?.status).toBe(403);
    expect(checkMetricsAccess(on({ COREV_METRICS_ALLOW: "10.0.0.0/8" }), { ip: "10.1.2.3" }, enterprise)).toBeNull();
    expect(checkMetricsAccess(on({ COREV_METRICS_ALLOW: "10.0.0.0/8" }), { ip: "192.168.1.1" }, enterprise)?.status).toBe(403);
  });
  test("a bearer token", () => {
    const token = ["m", "tok", "1"].join("-");
    expect(checkMetricsAccess(on({ COREV_METRICS_TOKEN: token }), { ip: "10.1.2.3", authorization: `Bearer ${token}` }, enterprise)).toBeNull();
    expect(checkMetricsAccess(on({ COREV_METRICS_TOKEN: token }), { ip: "10.1.2.3", authorization: "Bearer nope" }, enterprise)?.status).toBe(401);
    expect(checkMetricsAccess(on({ COREV_METRICS_TOKEN: token }), { ip: "10.1.2.3" }, enterprise)?.status).toBe(401);
    // Both: the address must match and the token too.
    expect(checkMetricsAccess(on({ COREV_METRICS_TOKEN: token, COREV_METRICS_ALLOW: "10.0.0.0/8" }), { ip: "192.168.1.1", authorization: `Bearer ${token}` }, enterprise)?.status).toBe(403);
  });
});

test("where corev runs", () => {
  expect(detectDeploy({ KUBERNETES_SERVICE_HOST: "10.0.0.1" }).kind).toBe("kubernetes");
  expect(detectDeploy({ COREV_IN_CONTAINER: "1" }).kind).toBe("docker");
});

describe("System API", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let ws = "";
  let repo = "";
  const post = (path: string, body: unknown = {}) => inst.app.request(path, { method: "POST", headers: W, body: JSON.stringify(body) });
  const getJson = async (path: string) => (await inst.app.request(path, { headers: HOST })).json() as Promise<any>;
  const start = () => post(`/api/w/${ws}/reviews`, { refs: [`local:${repo}::uncommitted`], options: { group: "quick" } });
  const finish = async (id: string) => {
    for (let i = 0; i < 400; i++) {
      const j = await getJson(`/api/w/${ws}/reviews/${id}`);
      if (!["queued", "fetching", "waiting_ci", "reviewing"].includes(j.state)) return j.state as string;
      await Bun.sleep(50);
    }
    throw new Error("review didn't finish");
  };

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance({ workers: 2 });
    repo = join(home.dir, "repos", "shop");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "src", "pay.ts"), "export function pay(cents: number) {\n  return cents;\n}\n");
    await Bun.$`git init -q ${repo} && git -C ${repo} add -A && git -C ${repo} -c user.email=t@t -c user.name=t commit -q -m init`.quiet();
    writeFileSync(join(repo, "src", "pay.ts"), "export function pay(cents: number) {\n  return cents * 2;\n}\n");
    ws = ((await (await post("/api/workspaces", { name: "Shop" })).json()) as any).id;
    await post(`/api/w/${ws}/local`, { path: repo });
  });
  afterAll(async () => {
    delete process.env.COREV_METRICS;
    delete process.env.COREV_METRICS_TOKEN;
    await inst.close();
    home.done();
  });

  test("info says where corev runs, and the database tab lists every file", async () => {
    const i = await getJson("/api/instance/info");
    expect(["binary", "docker", "kubernetes"]).toContain(i.deploy.kind);
    expect(i.drain).toBeNull();
    expect(i.metrics.enabled).toBe(false);
    const d = await getJson("/api/instance/database");
    // The suite also runs with COREV_DATABASE_URL set (docs/postgresql.md).
    const pg = !!process.env.COREV_DATABASE_URL;
    expect(d.backend).toBe(pg ? "postgres" : "sqlite");
    expect(d.version).toMatch(pg ? /^PostgreSQL \d/ : /^SQLite \d/);
    expect(d.control.schema).toBeGreaterThan(0);
    expect(d.control.migrated_at).toBeGreaterThan(0);
    expect(d.tenants.map((t: any) => t.id)).toContain(ws);
  });

  test("drain refuses new reviews, lets running ones finish, and turns off again", async () => {
    const r = await start();
    expect(r.status).toBe(202);
    const running = ((await r.json()) as any).id;
    const on = await post("/api/instance/system/drain", { on: true });
    expect(on.status).toBe(200);
    expect(((await on.json()) as any).drain.since).toBeGreaterThan(0);
    const refused = await start();
    expect(refused.status).toBe(503);
    expect(((await refused.json()) as any).error).toContain("draining");
    expect(await finish(running)).toBe("done");
    expect((await getJson("/api/instance/info")).drain).not.toBeNull();
    expect((await post("/api/instance/system/drain", { on: false })).status).toBe(200);
    expect((await getJson("/api/instance/info")).drain).toBeNull();
    const again = await start();
    expect(again.status).toBe(202);
    expect(await finish(((await again.json()) as any).id)).toBe("done");
    expect((await post("/api/instance/system/drain", {})).status).toBe(400);
    const log = (await getJson("/api/instance/audit")) as { action: string }[];
    expect(log.filter((x) => x.action === "system.drain").length).toBe(2);
  });

  test("/metrics: off by default, then reviews, workers and HTTP routes without ids", async () => {
    expect((await inst.app.request("/metrics", { headers: HOST }, LOCAL)).status).toBe(404);
    process.env.COREV_METRICS = "1";
    expect((await inst.app.request("/metrics", { headers: HOST }, REMOTE)).status).toBe(403);
    const r = await inst.app.request("/metrics", { headers: HOST }, LOCAL);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/plain; version=0.0.4");
    const out = await r.text();
    expect(out).toMatch(/corev_reviews_total\{state="done"\} [2-9]/);
    expect(out).toMatch(/corev_review_duration_seconds_count\{state="done"\} [2-9]/);
    expect(out).toContain('corev_model_tokens_total{kind="input",model="mock/');
    expect(out).toMatch(/corev_workers [1-9]/);
    expect(out).toMatch(/corev_worker_starts_total [1-9]/);
    expect(out).toContain("corev_queue_depth 0");
    expect(out).toContain('corev_http_requests_total{method="POST",route="/api/w/:ws/reviews",status="202"}');
    expect(out).toContain('corev_http_requests_total{method="POST",route="/api/w/:ws/reviews",status="503"}');
    expect(out).toContain("corev_draining 0");
    // No workspace ids or names anywhere.
    expect(out).not.toContain(ws);
    expect(out).not.toContain("Shop");
  });

  test("/metrics with a token skips the Host check and needs the token", async () => {
    process.env.COREV_METRICS = "1";
    const token = ["m", "tok", "2"].join("-");
    process.env.COREV_METRICS_TOKEN = token;
    try {
      const pod = { host: "corev.corev.svc:4985" };
      expect((await inst.app.request("/metrics", { headers: pod }, REMOTE)).status).toBe(401);
      expect((await inst.app.request("/metrics", { headers: { ...pod, authorization: `Bearer ${token}` } }, REMOTE)).status).toBe(200);
    } finally {
      delete process.env.COREV_METRICS_TOKEN;
    }
    // Without a token, an unknown name is refused but an IP literal (Prometheus scraping a pod) passes the Host check.
    expect((await inst.app.request("/metrics", { headers: { host: "evil.example:4985" } }, LOCAL)).status).toBe(403);
    expect((await inst.app.request("/metrics", { headers: { host: "127.0.0.1:9999" } }, LOCAL)).status).toBe(200);
  });

  test("check, vacuum and prune run in every workspace", async () => {
    const check = (await (await post("/api/instance/system/check")).json()) as any;
    expect(check.ok).toBe(true);
    expect(check.tenants.find((t: any) => t.tenant === ws).result.schema).toBeGreaterThan(0);
    const vac = (await (await post("/api/instance/system/vacuum")).json()) as any;
    expect(vac.freed_bytes).toBeGreaterThanOrEqual(0);
    expect(vac.tenants.every((t: any) => !t.error)).toBe(true);
    expect((await post("/api/instance/system/prune", { days: 0 })).status).toBe(400);
    const pr = (await (await post("/api/instance/system/prune", { days: 30 })).json()) as any;
    expect(pr.days).toBe(30);
    expect(pr.tenants.every((t: any) => !t.error)).toBe(true);
  });

  test("maintenance can name the workspaces it runs in", async () => {
    const one = (await (await post("/api/instance/system/check", { tenants: [ws] })).json()) as any;
    expect(one.tenants.map((t: any) => t.tenant)).toEqual([ws]);
    const none = (await (await post("/api/instance/system/prune", { days: 30, tenants: [] })).json()) as any;
    expect(none.tenants).toEqual([]);
  });

  test("restarting workers stops idle ones now; they start again on the next call", async () => {
    await getJson(`/api/w/${ws}/usage`); // make sure the worker runs
    const before = inst.sup.status().find((w) => w.tenant === ws)!.pid;
    const r = (await (await post("/api/instance/system/restart-workers", { tenants: [ws] })).json()) as any;
    expect(r.stopped).toEqual([ws]);
    expect(r.waiting).toEqual([]);
    expect(inst.sup.status().find((w) => w.tenant === ws)).toBeUndefined();
    await getJson(`/api/w/${ws}/usage`);
    expect(inst.sup.status().find((w) => w.tenant === ws)!.pid).not.toBe(before);
  });
});

// Instance admins only, and /metrics guarded by a token or allowlist: test/enterprise/system.ent.ts.
runEnterprise("system.ent.ts");
