import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { verify as verifyWebhook } from "../../src/alerts/channels/webhook";
import { HOST, tempHome, testInstance, W } from "../helpers";
import { tenantAtRest } from "../db";

// Policies, usage history and alerts through the HTTP API and a real tenant
// worker. Alerts go to a webhook receiver in this process.

interface Hit {
  body: string;
  headers: Headers;
}

describe("governance API", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let ws = "";
  let repo = "";
  const hits: Hit[] = [];
  let failNext = 0;
  let receiver: ReturnType<typeof Bun.serve>;
  const SECRET = "whsec_" + "0123456789abcdef0123";
  const TOKEN_PATH = "/hooks/T0K3N-in-the-path";

  const get = async (path: string) => {
    const r = await inst.app.request(`/api/w/${ws}${path}`, { headers: HOST });
    return { status: r.status, body: (await r.json()) as any };
  };
  const send = async (method: string, path: string, body?: unknown) => {
    const r = await inst.app.request(`/api/w/${ws}${path}`, { method, headers: W, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance({ workers: 2 });
    receiver = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        hits.push({ body: await req.text(), headers: req.headers });
        if (failNext > 0) {
          failNext--;
          return new Response("down", { status: 503 });
        }
        return new Response("ok");
      },
    });
    repo = join(home.dir, "repos", "shop");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "src", "pay.ts"), "export function pay(cents: number) {\n  return cents;\n}\n");
    await Bun.$`git init -q ${repo} && git -C ${repo} add -A && git -C ${repo} -c user.email=t@t -c user.name=t commit -q -m init`.quiet();
    writeFileSync(join(repo, "src", "pay.ts"), "export function pay(cents: number, retries = 3) {\n  for (let i = 0; i <= retries; i++) charge(cents / 100);\n  return cents;\n}\n");
    ws = ((await (await inst.app.request("/api/workspaces", { method: "POST", headers: W, body: JSON.stringify({ name: "Gov" }) })).json()) as any).id;
    await inst.app.request(`/api/w/${ws}/local`, { method: "POST", headers: W, body: JSON.stringify({ path: repo }) });
  });
  afterAll(async () => {
    receiver.stop(true);
    await inst.close();
    home.done();
  });

  async function review() {
    const r = await send("POST", "/reviews", { refs: [`local:${repo}::uncommitted`], options: { group: "quick" } });
    expect(r.status).toBe(202);
    for (let i = 0; i < 200; i++) {
      const j = (await get(`/reviews/${r.body.id}`)).body;
      if (!["queued", "fetching", "reviewing"].includes(j.state)) return j;
      await Bun.sleep(50);
    }
    throw new Error("review didn't finish");
  }

  async function waitFor<T>(fn: () => T | undefined | Promise<T | undefined>, ms = 5000): Promise<T> {
    for (let t = 0; t < ms; t += 50) {
      const v = await fn();
      if (v) return v;
      await Bun.sleep(50);
    }
    throw new Error("timed out");
  }

  test("the registry lists every setting with its group", async () => {
    const r = await get("/policies/registry");
    expect(r.status).toBe(200);
    const keys = r.body.settings.map((s: any) => s.key);
    expect(keys).toContain("posting.max_comments");
    expect(keys).toContain("guardrails.redact_patterns");
    expect(r.body.groups.map((g: any) => g.id)).toContain("guardrails");
    expect(r.body.settings.find((s: any) => s.key === "review.mode").options).toEqual(["review", "approve", "autopost"]);
  });

  test("a workspace lock stops a repo from changing the setting", async () => {
    expect((await send("PUT", "/policy", { layer: "tenant", key: "posting.max_comments", value: 10, locked: true })).status).toBe(200);
    const refused = await send("PUT", "/policy", { layer: "repo", scope: "acme/api", key: "posting.max_comments", value: 40 });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toContain("locked at the tenant level");
    const resolved = (await get("/policy?repo=acme/api")).body["posting.max_comments"];
    expect(resolved.value).toBe(10);
    expect(resolved.locked_by.layer).toBe("tenant");
    // Unlocked, the repo may set its own value.
    await send("PUT", "/policy", { layer: "tenant", key: "posting.max_comments", value: 10, locked: false });
    expect((await send("PUT", "/policy", { layer: "repo", scope: "acme/api", key: "posting.max_comments", value: 40 })).status).toBe(200);
    expect((await get("/policies/scopes")).body.with_entries).toEqual(["acme/api"]);
  });

  test("a redaction pattern can be tried before it's saved", async () => {
    // Built at runtime so secret scanners don't flag the fixture.
    const live = ["sk", "live", ""].join("_");
    const r = await send("POST", "/guardrails/try", { pattern: `${live}[0-9a-zA-Z]{8,}`, sample: `const k = "${live}abcdefgh123";\nok\nSTRIPE=${live}ZZZZZZZZZZ` });
    expect(r.status).toBe(200);
    expect(r.body.hits).toBe(2);
    expect(r.body.lines).toBe(2);
    expect(r.body.text).not.toContain(`${live}abcdefgh123`);
    expect((await send("POST", "/guardrails/try", { pattern: "([", sample: "x" })).status).toBe(400);
  });

  let channel = "";

  test("a webhook channel keeps its URL and secret out of responses and the database", async () => {
    const url = `http://127.0.0.1:${receiver.port}${TOKEN_PATH}`;
    expect((await send("POST", "/alerts/channels", { type: "webhook", name: "Ops hook", config: { url, secret: "short" } })).status).toBe(400);
    expect((await send("POST", "/alerts/channels", { type: "pager", config: {} })).status).toBe(400);
    const r = await send("POST", "/alerts/channels", { type: "webhook", name: "Ops hook", config: { url, secret: SECRET } });
    expect(r.status).toBe(201);
    channel = r.body.id;
    expect(r.body.secrets).toEqual({ url: true, secret: true, headers: false });
    expect(r.body.target).toBe(`127.0.0.1:${receiver.port}`);
    const list = JSON.stringify((await get("/alerts/channels")).body);
    expect(list).not.toContain(SECRET);
    expect(list).not.toContain(TOKEN_PATH);
    const db = (await tenantAtRest(ws));
    expect(db.includes(SECRET)).toBe(false);
    expect(db.includes(TOKEN_PATH)).toBe(false);
  });

  test("renaming a channel keeps its secrets", async () => {
    const r = await send("PUT", `/alerts/channels/${channel}`, { name: "Ops" });
    expect(r.status).toBe(200);
    expect(r.body.name).toBe("Ops");
    expect(r.body.secrets.url).toBe(true);
    expect(r.body.target).toBe(`127.0.0.1:${receiver.port}`);
  });

  test("send test posts a signed request and logs it", async () => {
    const r = await send("POST", `/alerts/channels/${channel}/test`);
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    const hit = hits.at(-1)!;
    expect(verifyWebhook({ secret: SECRET, body: hit.body, signature: hit.headers.get("x-corev-signature"), timestamp: hit.headers.get("x-corev-timestamp") })).toEqual({ ok: true });
    const log = (await get(`/alerts/log?channel=${channel}`)).body;
    expect(log[0].event_type).toBe("test");
    expect(log[0].status).toBe("sent");
  });

  test("subscriptions are validated", async () => {
    expect((await send("POST", "/alerts/subscriptions", { channel_id: channel, events: ["nope.event"] })).status).toBe(400);
    expect((await send("POST", "/alerts/subscriptions", { channel_id: "ch_missing", events: ["review.*"] })).status).toBe(400);
    expect((await send("POST", "/alerts/subscriptions", { channel_id: channel, events: ["review.*"], filters: { min_severity: "loud" } })).status).toBe(400);
  });

  test("a finished review reaches a subscribed channel; usage history has the run", async () => {
    const sub = await send("POST", "/alerts/subscriptions", { channel_id: channel, events: ["review.finished", "review.failed"] });
    expect(sub.status).toBe(201);
    const before = hits.length;
    const j = await review();
    expect(j.state).toBe("done");
    const hit = await waitFor(() => hits.slice(before).find((h) => h.headers.get("x-corev-event") === "review.finished"));
    const payload = JSON.parse(hit.body);
    expect(payload.data.review_id).toBe(j.id);
    expect(payload.url).toContain(`/w/${ws}/reviews/${j.id}`);
    const log = await waitFor(async () => {
      const l = (await get(`/alerts/log?channel=${channel}`)).body as any[];
      return l.find((x) => x.event_type === "review.finished");
    });
    expect(log.status).toBe("sent");

    const h = (await get("/usage/history?days=7")).body;
    expect(h.days).toBe(7);
    expect(h.daily).toHaveLength(7);
    expect(h.totals.runs).toBeGreaterThan(0);
    expect(h.totals.reviews).toBe(1);
    expect(h.daily.at(-1).runs).toBe(h.totals.runs);
    expect(h.by_agent.length).toBeGreaterThan(0);
    expect(h.by_model[0].model).toBe("mock/mock");
    expect(h.connectors).toEqual(["mock"]);
    expect((await get("/usage/history?days=9999")).body.days).toBe(365);
  });

  test("a turned-off subscription sends nothing", async () => {
    const subs = (await get("/alerts/subscriptions")).body;
    expect((await send("PUT", `/alerts/subscriptions/${subs[0].id}`, { enabled: false })).body.enabled).toBe(false);
    const before = hits.length;
    await review();
    await Bun.sleep(300);
    expect(hits.slice(before).filter((h) => h.headers.get("x-corev-event") === "review.finished")).toHaveLength(0);
    await send("PUT", `/alerts/subscriptions/${subs[0].id}`, { enabled: true });
  });

  test("a failed delivery is retried, and Retry sends it again", async () => {
    failNext = 1;
    const before = hits.length;
    await review();
    await waitFor(() => hits.slice(before).find((h) => h.headers.get("x-corev-event") === "review.finished"));
    const retrying = await waitFor(async () => ((await get(`/alerts/log?channel=${channel}&status=retrying`)).body as any[])[0]);
    expect(retrying.last_error).toContain("503");
    expect(retrying.last_error).not.toContain(TOKEN_PATH);
    // A pending delivery isn't "failed" yet: Retry runs its next try now.
    const r = await send("POST", `/alerts/log/${retrying.delivery_id}/retry`);
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("sent");
    expect((await send("POST", `/alerts/log/${retrying.delivery_id}/retry`)).status).toBe(409);

    // The detail view: the stored message and every attempt, with no secret in it.
    const d = await get(`/alerts/deliveries/${retrying.delivery_id}`);
    expect(d.status).toBe(200);
    expect(d.body.job.event_type).toBe("review.finished");
    expect(d.body.job.status).toBe("sent");
    expect(d.body.job.rendered.body.type).toBe("review.finished");
    expect(d.body.attempts.map((a: any) => a.status)).toEqual(["sent", "retrying"]);
    expect(JSON.stringify(d.body)).not.toContain(TOKEN_PATH);
    expect((await get("/alerts/deliveries/nope")).status).toBe(404);
  });

  test("deleting a channel deletes its subscriptions", async () => {
    expect((await send("DELETE", `/alerts/channels/${channel}`)).status).toBe(200);
    expect((await get("/alerts/subscriptions")).body).toEqual([]);
    expect((await send("DELETE", `/alerts/channels/${channel}`)).status).toBe(404);
  });

  test("the catalogue marks which events corev raises", async () => {
    const c = (await get("/alerts/catalog")).body;
    expect(c.events.find((e: any) => e.type === "review.failed").raised).toBe(true);
    expect(c.events.find((e: any) => e.type === "auth.signin.failed").raised).toBe(false);
    // Personal has nobody to approve a skill.
    expect(c.events.find((e: any) => e.type === "agents.skill.needs_approval").raised).toBe(false);
    expect(c.channel_types.find((t: any) => t.type === "email").secret_fields).toEqual([]);
  });
});
