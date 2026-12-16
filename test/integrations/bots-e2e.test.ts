import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { tenantDbFile } from "../../src/store/tenant";
import { runEnterprise } from "../enterprise/orgs-helpers";
import { HOST, tempHome, testInstance, W } from "../helpers";
import { until } from "./bots-helpers";
import { APP_ID, DISCORD_TOKEN, fakeDiscord, type FakeDiscord } from "./discord-fake";
import { fakeGoogle, type FakeGoogle, PROJECT_NUMBER } from "./googlechat-fake";
import { fakeMattermost, type FakeMattermost, MM_TOKEN, mmId } from "./mattermost-fake";
import { fakeTeams, type FakeTeams, TEAMS_APP_ID, TEAMS_SECRET } from "./teams-fake";

// Teams, Discord, Google Chat and Mattermost in a real tenant worker (Personal), through the
// shared integrations API and main's POST /hooks/chat/<ws>/<integration>, against fakes:
// connections start in the worker, inbound requests are checked there, and a real review
// started from chat ends with an edited card ("not logged in": no git host here).
// Enterprise (member mapping, linking, RBAC): bots.ent.ts, run below.

runEnterprise("../integrations/bots.ent.ts");

describe("chat apps in a Personal worker", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let dc: FakeDiscord;
  let teams: FakeTeams;
  let g: FakeGoogle;
  let mm: FakeMattermost;
  let ws = "";
  const ids: Record<string, string> = {};
  const ADA = mmId();

  const api = async (method: string, path: string, body?: unknown) => {
    const r = await inst.app.request(`/api/w/${ws}${path}`, { method, headers: method === "GET" ? HOST : W, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };
  /** As the chat app's servers call corev: no Host or X-Corev, just the body and a bearer token. */
  const hook = async (id: string, body: unknown, headers: Record<string, string> = {}) => {
    const r = await inst.app.request(`/hooks/chat/${ws}/${id}`, { method: "POST", headers: { host: "corev.example.net", "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const item = async (id: string) => ((await api("GET", "/integrations/items")).body as any[]).find((x) => x.id === id);

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance({ workers: 1 });
    [dc, teams, g, mm] = await Promise.all([fakeDiscord(), fakeTeams(), fakeGoogle(), fakeMattermost({ users: { [ADA]: { username: "ada" } } })]);
    ws = ((await (await inst.app.request("/api/workspaces", { method: "POST", headers: W, body: JSON.stringify({ name: "Shop" }) })).json()) as any).id;
  });
  afterAll(async () => {
    await inst.close();
    for (const f of [dc, teams, g, mm]) f.close();
    home.done();
  }, 60_000);

  test("Discord: added, it connects over the Gateway from the worker; the token is sealed", async () => {
    expect((await api("POST", "/integrations/items", { kind: "discord", config: {}, secrets: { bot_token: "nope" } })).status).toBe(400);
    const r = await api("POST", "/integrations/items", { kind: "discord", name: "Acme Discord", config: { allow: ["2001"], api_base: dc.base }, secrets: { bot_token: DISCORD_TOKEN } });
    expect(r.status).toBe(201);
    ids.discord = r.body.id;
    await until(async () => (await item(ids.discord!))?.status.state === "connected", 15_000, "connected");
    expect((await item(ids.discord!)).status.detail).toBe("Connected as @corev (Gateway)");
    expect(JSON.stringify((await api("GET", "/integrations/items")).body)).not.toContain(DISCORD_TOKEN);
    expect(readFileSync(tenantDbFile(ws)).includes(DISCORD_TOKEN)).toBe(false);
    expect((await api("POST", `/integrations/items/${ids.discord}/test`)).body).toEqual({ ok: true, detail: "Connected as @corev (corev), in 1 server." });
    const info = (await api("GET", `/integrations/chat/discord/info?id=${ids.discord}`)).body;
    expect(info.application_id).toBe(APP_ID);
    expect(info.invite).toContain(`client_id=${APP_ID}`);
  }, 60_000);

  test("Discord: a real review from a mention ends with the card edited", async () => {
    dc.mention("2001", "review acme/web#1");
    const msg = await until(() => dc.inChannel().find((m) => m.body.embeds?.length), 15_000, "card");
    expect(msg.body.embeds[0].url).toContain(`/w/${ws}/reviews/`);
    const failed = await until(() => msg.edits.find((e) => e.embeds[0].description.includes("Failed")), 20_000, "final edit");
    expect(JSON.stringify(failed)).toContain("not logged in");
  }, 60_000);

  test("Teams: ready at its endpoint; activities through main's hook route are checked in the worker", async () => {
    const r = await api("POST", "/integrations/items", { kind: "teams", config: { app_id: TEAMS_APP_ID, allow: ["aad-ada"], public_url: "https://corev.acme.dev", api_base: teams.base }, secrets: { app_password: TEAMS_SECRET } });
    expect(r.status).toBe(201);
    ids.teams = r.body.id;
    const endpoint = `https://corev.acme.dev/hooks/chat/${ws}/${ids.teams}`;
    await until(async () => (await item(ids.teams!))?.status.detail === `Ready: Teams sends messages to ${endpoint}`, 15_000, "ready");
    expect((await api("POST", `/integrations/items/${ids.teams}/test`)).body).toEqual({ ok: true, detail: `The app id and secret work. Messaging endpoint: ${endpoint}` });
    expect((await api("GET", `/integrations/chat/teams/info?id=${ids.teams}`)).body.endpoint).toBe(endpoint);

    const a = teams.activity({ from: "29:ada", aad: "aad-ada", text: "review acme/web#2" });
    expect((await hook(ids.teams!, a)).status).toBe(401);
    expect((await hook(ids.teams!, a, { authorization: `Bearer ${teams.token({ aud: "someone-else" })}` })).status).toBe(401);
    expect((await hook(ids.teams!, a, { authorization: `Bearer ${teams.token()}` })).status).toBe(200);
    const msg = await until(() => teams.sent.find((m) => m.body.attachments), 15_000, "card");
    expect(msg.replyTo).toBe(a.id);
    await until(() => msg.edits.some((e) => JSON.stringify(e).includes("not logged in")), 20_000, "final edit");
  }, 60_000);

  test("main's hook route: unknown integrations, oversized bodies, and off bots", async () => {
    expect((await hook("teams-00000000", {})).status).toBe(404);
    expect((await hook("discord-00000000", {})).status).toBe(404);
    expect((await hook(ids.teams!, "x".repeat(300 * 1024), { authorization: `Bearer ${teams.token()}` })).status).toBe(413);
    expect((await inst.app.request(`/hooks/chat/nope/${ids.teams}`, { method: "POST", body: "{}" })).status).toBe(404);
  }, 60_000);

  test("Google Chat: events through main's hook route, answered at once, replied through the Chat API", async () => {
    const r = await api("POST", "/integrations/items", { kind: "googlechat", config: { project_number: PROJECT_NUMBER, allow: ["111"], public_url: "https://corev.acme.dev", api_base: g.base }, secrets: { service_account: g.serviceAccount } });
    expect(r.status).toBe(201);
    ids.gchat = r.body.id;
    await until(async () => (await item(ids.gchat!))?.status.state === "connected", 15_000, "ready");
    expect((await api("POST", `/integrations/items/${ids.gchat}/test`)).body.ok).toBe(true);
    expect(JSON.stringify((await api("GET", "/integrations/items")).body)).not.toContain("PRIVATE KEY");
    const ev = g.event({ user: "111", text: "status" });
    expect((await hook(ids.gchat!, ev, { authorization: `Bearer ${g.projectToken({ aud: "1" })}` })).status).toBe(401);
    expect((await hook(ids.gchat!, ev, { authorization: `Bearer ${g.projectToken()}` })).status).toBe(200);
    const m = await until(() => g.sent[0], 15_000, "reply");
    expect(m.body.text).toBe("Nothing is running right now.");
  }, 60_000);

  test("Mattermost: connects over the WebSocket; its buttons call back through main and are checked", async () => {
    const r = await api("POST", "/integrations/items", { kind: "mattermost", config: { url: mm.url, allow: [ADA], public_url: "https://corev.acme.dev" }, secrets: { bot_token: MM_TOKEN } });
    expect(r.status).toBe(201);
    ids.mm = r.body.id;
    await until(async () => (await item(ids.mm!))?.status.state === "connected", 15_000, "connected");
    mm.mention(ADA, "review acme/web#3");
    const post = await until(() => mm.posts.find((p) => p.props.attachments), 15_000, "card");
    await until(() => post.edits.some((e) => JSON.stringify(e).includes("not logged in")), 20_000, "final edit");
    // A failed review has nothing to post, so no button: forge one and see it refused.
    const body = { user_id: ADA, channel_id: post.channel_id, post_id: post.id, trigger_id: "t", context: { action: "post", review_id: "x", exp: Date.now() + 60_000, sig: "AAAA" } };
    expect((await hook(ids.mm!, body)).status).toBe(401);
  }, 60_000);

  test("turned off, connections close and hooks are refused", async () => {
    await api("PUT", `/integrations/items/${ids.discord}`, { enabled: false });
    await api("PUT", `/integrations/items/${ids.teams}`, { enabled: false });
    await until(() => dc.connected() === 0, 10_000, "gateway closed");
    expect((await item(ids.discord!)).status.state).toBe("off");
    await until(async () => (await hook(ids.teams!, teams.activity({ from: "29:ada", aad: "aad-ada", text: "status" }), { authorization: `Bearer ${teams.token()}` })).status === 404, 10_000, "hook refused");
    await api("DELETE", `/integrations/items/${ids.mm}`);
    await until(() => mm.connected() === 0, 10_000, "socket closed");
  }, 60_000);
});
