import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import type { TriggerEventsResponse, TriggersResponse } from "../../src/shared/triggers";
import { HOST, tempHome, testInstance, W } from "../helpers";

// The triggers API and POST /hooks/:ws/github end to end: settings, the secret shown
// once, the allowlist, and GitHub-signed deliveries checked in the tenant worker.
// Nothing here starts a review, so no host is called.

describe("triggers through the API", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let ws = "";
  let secret = "";

  const get = async <T>(path: string) => (await (await inst.app.request(`/api/w/${ws}${path}`, { headers: HOST })).json()) as T;
  const send = (method: string, path: string, body?: unknown) => inst.app.request(`/api/w/${ws}${path}`, { method, headers: W, body: body === undefined ? undefined : JSON.stringify(body) });
  const hook = (event: string, payload: unknown, opts: { secret?: string; id?: string } = {}) => {
    const body = JSON.stringify(payload);
    const sig = `sha256=${createHmac("sha256", opts.secret ?? secret).update(body).digest("hex")}`;
    // No X-Corev and no corev host: hosts call from outside.
    return inst.app.request(`/hooks/${ws}/github`, { method: "POST", headers: { host: "hooks.example.com", "content-type": "application/json", "x-github-event": event, "x-github-delivery": opts.id ?? crypto.randomUUID(), "x-hub-signature-256": sig }, body });
  };
  const opened = (n: number) => ({ action: "opened", number: n, pull_request: { number: n }, repository: { full_name: "acme/app", html_url: "https://github.com/acme/app" } });

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance({ workers: 1 });
    ws = ((await (await inst.app.request("/api/workspaces", { method: "POST", headers: W, body: JSON.stringify({ name: "Hooks" }) })).json()) as any).id;
  });
  afterAll(async () => {
    await inst.close();
    home.done();
  });

  test("saving triggers with webhooks on makes a secret, shown once", async () => {
    const r = await send("PUT", "/triggers", { provider: "github", repo: "acme/app", config: { on_open: false, comment: true, webhook: true, poll: false, interval_min: 9999 } });
    expect(r.status).toBe(200);
    const saved = (await r.json()) as any;
    expect(saved.secret).toMatch(/^[\w-]{32}$/);
    secret = saved.secret;
    expect(saved).toMatchObject({ key: "github:acme/app", has_secret: true, webhook_path: `/hooks/${ws}/github`, config: { interval_min: 1440, comment: true, webhook: true } });

    const list = await get<TriggersResponse>("/triggers");
    expect(list.repos).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(secret);
    expect(list.allow).toEqual([]);
  });

  test("bad requests are refused", async () => {
    expect((await send("PUT", "/triggers", { provider: "local", repo: "a/b", config: {} })).status).toBe(400);
    expect((await send("PUT", "/triggers/allow", { allow: ["nobody"] })).status).toBe(400);
    expect((await send("POST", "/triggers/secret", { provider: "github", repo: "acme/none" })).status).toBe(404);
  });

  test("a delivery signed with the secret is accepted; others are not", async () => {
    let r = await hook("pull_request", opened(1));
    expect(r.status).toBe(202);
    // "When a PR opens" is off: the decision is logged as skipped.
    expect(((await r.json()) as any).outcome).toBe("skipped: PR opened, but this trigger is off for the repo");

    r = await hook("pull_request", opened(1), { secret: "wrong" });
    expect(r.status).toBe(401);

    const id = crypto.randomUUID();
    expect((await hook("pull_request", opened(2), { id })).status).toBe(202);
    r = await hook("pull_request", opened(2), { id });
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).outcome).toBe("duplicate delivery");

    const { events } = await get<TriggerEventsResponse>("/triggers/events?provider=github&repo=acme/app");
    expect(events.map((e) => [e.source, e.kind, e.outcome])).toEqual([
      ["webhook", "pr.opened", "skipped"],
      ["webhook", "webhook", "denied"],
      ["webhook", "pr.opened", "skipped"],
    ]);
  });

  test("rotating the secret retires the old one", async () => {
    const r = await send("POST", "/triggers/secret", { provider: "github", repo: "acme/app" });
    const fresh = ((await r.json()) as any).secret as string;
    expect(fresh).not.toBe(secret);
    expect((await hook("pull_request", opened(3))).status).toBe(401);
    expect((await hook("pull_request", opened(3), { secret: fresh })).status).toBe(202);
    secret = fresh;
  });

  test("the allowlist is saved; removing a repo drops its secret and webhook", async () => {
    const r = await send("PUT", "/triggers/allow", { allow: ["github:@Dana", "gitlab:ops"] });
    expect(((await r.json()) as any).allow).toEqual(["github:dana", "gitlab:ops"]);
    expect((await send("DELETE", "/triggers?provider=github&repo=acme/app")).status).toBe(200);
    expect((await get<TriggersResponse>("/triggers")).repos).toEqual([]);
    const h = await hook("pull_request", opened(4));
    expect(h.status).toBe(404);
  });
});
