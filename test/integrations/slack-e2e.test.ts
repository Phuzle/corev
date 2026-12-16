import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runEnterprise } from "../enterprise/orgs-helpers";
import { tenantDbFile } from "../../src/store/tenant";
import { HOST, tempHome, testInstance, W } from "../helpers";
import { APP_TOKEN, BOT_TOKEN, fakeSlack, type FakeSlack, until } from "./slack-fake";

// The Slack bot in a real tenant worker (Personal), through the shared integrations API,
// against a fake Slack: the worker opens the socket, keeps the status, answers commands
// and stops the socket when the integration is turned off.
// Enterprise (member mapping, link tokens, RBAC): slack.ent.ts, run below.

runEnterprise("../integrations/slack.ent.ts");

describe("Slack in a Personal worker", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let slack: FakeSlack;
  let ws = "";
  let id = "";

  const api = async (method: string, path: string, body?: unknown) => {
    const r = await inst.app.request(`/api/w/${ws}${path}`, { method, headers: method === "GET" ? HOST : W, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };
  const item = async () => ((await api("GET", "/integrations/items?kind=slack")).body as any[]).find((x) => x.id === id);

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance({ workers: 1 });
    slack = await fakeSlack({ users: { U1: { name: "Ada" } } });
    ws = ((await (await inst.app.request("/api/workspaces", { method: "POST", headers: W, body: JSON.stringify({ name: "Shop" }) })).json()) as any).id;
  });
  afterAll(async () => {
    await inst.close();
    slack.close();
    home.done();
  }, 60_000);

  test("the manifest link", async () => {
    const r = await api("GET", "/integrations/slack/manifest");
    expect(r.status).toBe(200);
    expect(r.body.url).toStartWith("https://api.slack.com/apps?new_app=1&manifest_json=");
    expect(r.body.manifest.settings.socket_mode_enabled).toBe(true);
    expect(r.body.scopes).toContain("chat:write");
  }, 60_000);

  test("bad tokens and settings are refused", async () => {
    expect((await api("POST", "/integrations/items", { kind: "slack", config: {}, secrets: { bot_token: APP_TOKEN } })).body.error).toContain("xoxb-");
    expect((await api("POST", "/integrations/items", { kind: "slack", config: { allow: "U1" }, secrets: {} })).status).toBe(400);
  }, 60_000);

  test("added, it connects from the worker; tokens are sealed and never returned", async () => {
    const r = await api("POST", "/integrations/items", { kind: "slack", name: "Acme Slack", config: { allow: ["U1"], api_base: slack.base }, secrets: { bot_token: BOT_TOKEN, app_token: APP_TOKEN } });
    expect(r.status).toBe(201);
    id = r.body.id;
    expect(r.body.secrets.sort()).toEqual(["app_token", "bot_token"]);
    await until(async () => (await item())?.status.state === "connected", 15_000, "connected");
    expect((await item()).status.detail).toBe("Connected as @corev in Acme (Socket Mode)");
    const all = JSON.stringify((await api("GET", "/integrations/items")).body);
    expect(all).not.toContain(BOT_TOKEN);
    expect(readFileSync(tenantDbFile(ws)).includes(BOT_TOKEN)).toBe(false);
    expect(slack.connected()).toBe(1);
  }, 60_000);

  test("test checks both tokens", async () => {
    const r = await api("POST", `/integrations/items/${id}/test`);
    expect(r.body).toEqual({ ok: true, detail: "Connected as @corev in Acme." });
  }, 60_000);

  test("commands are answered by the worker; strangers are told their ID", async () => {
    slack.mention("U9", "status");
    const no = await until(() => slack.sent("ephemeral").find((p) => p.user === "U9"), 10_000, "refusal");
    expect(no.text).toContain("`U9`");
    slack.mention("U1", "status");
    expect((await until(() => slack.sent("ephemeral").find((p) => p.user === "U1"), 10_000, "status")).text).toBe("Nothing is running right now.");
    // A real review starts as U1 in the thread and its message is edited until it ends:
    // here it fails, as no git host is logged in, and the card says why.
    slack.mention("U1", "review acme/web#1");
    const msg = await until(() => slack.sent("message")[0], 10_000, "started message");
    expect(msg.text).toContain("acme/web#1");
    expect(msg.text).toContain(`/w/${ws}/reviews/`);
    const failed = await until(() => msg.updates.find((u) => u.text.startsWith("Review failed")), 20_000, "final edit");
    expect(failed.text).toContain("not logged in");
    expect(JSON.stringify(failed.blocks)).toContain(":x:");
  }, 60_000);

  test("account linking is for organizations", async () => {
    expect((await api("GET", "/chat/links/abcdefghijklmnopqrstuvwxyz")).status).toBe(404);
    expect((await api("GET", "/chat/identities")).status).toBe(404);
  }, 60_000);

  test("turned off, the socket closes and the status says off; on again, it reconnects", async () => {
    expect((await api("PUT", `/integrations/items/${id}`, { enabled: false })).status).toBe(200);
    await until(() => slack.connected() === 0, 10_000, "socket closed");
    expect((await item()).status.state).toBe("off");
    const opens = slack.state.opens;
    await api("PUT", `/integrations/items/${id}`, { enabled: true });
    await until(async () => (await item())?.status.state === "connected" && slack.state.opens === opens + 1, 15_000, "reconnected");
  }, 60_000);

  test("removed, it disconnects", async () => {
    expect((await api("DELETE", `/integrations/items/${id}`)).status).toBe(200);
    await until(() => slack.connected() === 0, 10_000, "socket closed");
  });
});
