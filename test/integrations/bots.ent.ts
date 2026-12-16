import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { enterprise, type TestUser } from "../enterprise/orgs-helpers";
import { until } from "./bots-helpers";
import { DISCORD_TOKEN, fakeDiscord, type FakeDiscord, GUILD } from "./discord-fake";
import { fakeTeams, type FakeTeams, TEAMS_APP_ID, TEAMS_SECRET } from "./teams-fake";
import { sqlRun } from "../db";

// Enterprise: Discord and Teams users are org members through a linked identity (provider
// "discord", subject "<guild>:<user>"), a link the bot sends, or, for Teams, the Entra UPN
// when the org turns email matching on; every command runs with that member's role.
// Run by bots-e2e.test.ts with COREV_BUILD_EDITION=enterprise.

describe("Discord and Teams in an organization", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let dc: FakeDiscord;
  let teams: FakeTeams;
  let ws = "";
  let discordId = "";
  let teamsId = "";
  let owner: TestUser, ada: TestUser, val: TestUser, max: TestUser, sam: TestUser;
  const MAX_AAD = "0b6f1c1e-1111-4a4a-9b9b-000000000001";

  const identity = async (u: TestUser, provider: string, subject: string) =>
    await sqlRun(e.inst.control, "INSERT INTO identities (provider, subject, user_id, created_at, data) VALUES (?, ?, ?, ?, '{}')", provider, subject, u.id, Date.now());
  /** The private answers a Discord user got (by DM: mentions can't be ephemeral). */
  const dms = (user: string) => dc.messages.filter((m) => m.channel === dc.dms.get(user)).map((m) => String(m.body.content));
  const reply = (user: string, n = 0) => until(() => dms(user)[n], 15_000, `reply ${n} to ${user}`);
  const item = async (id: string) => ((await e.req("GET", `/api/w/${ws}/integrations/items`, { as: owner })).body as any[]).find((x) => x.id === id);

  beforeAll(async () => {
    e = await enterprise();
    dc = await fakeDiscord();
    teams = await fakeTeams({ members: { "29:max": { aad: MAX_AAD, upn: "MAX@acme.dev" } } });
    const root = await e.user("root@corp.dev", { admin: true });
    owner = await e.user("olivia@acme.dev");
    ada = await e.user("ada@acme.dev");
    val = await e.user("val@acme.dev");
    max = await e.user("max@acme.dev");
    sam = await e.user("sam@acme.dev");
    ws = await e.org(root, "Acme", owner);
    await e.join(ws, ada, "reviewer");
    await e.join(ws, val, "viewer");
    await e.join(ws, max, "maintainer");
    await e.join(ws, sam, "reviewer");
    await identity(ada, "discord", `${GUILD}:2001`);
    await identity(val, "discord", `${GUILD}:2002`);
  });
  afterAll(async () => {
    await e.close();
    dc.close();
    teams.close();
  }, 60_000);

  test("only integrations.manage may add a bot; the Discord bot connects from the org's worker", async () => {
    const body = { kind: "discord", config: { api_base: dc.base }, secrets: { bot_token: DISCORD_TOKEN } };
    expect((await e.req("POST", `/api/w/${ws}/integrations/items`, { as: ada, body })).status).toBe(403);
    expect((await e.req("GET", `/api/w/${ws}/integrations/chat/discord/info`, { as: ada })).status).toBe(403);
    const r = await e.req("POST", `/api/w/${ws}/integrations/items`, { as: owner, body });
    expect(r.status).toBe(201);
    discordId = r.body.id;
    await until(async () => (await item(discordId))?.status.state === "connected", 20_000, "connected");
  }, 60_000);

  test("a member known by a Discord identity runs commands with their role", async () => {
    dc.mention("2001", "status");
    expect(await reply("2001")).toBe("Nothing is running right now.");
    dc.mention("2002", "review acme/web#1");
    expect(await reply("2002")).toBe("I can't start that review: you need the review.run permission");
    dc.mention("2999", "status");
    expect(await reply("2999")).toContain("Say `@corev link`");
  }, 60_000);

  test("@corev link sends a one-time link that makes the Discord account the member's", async () => {
    dc.mention("2777", "link");
    const msg = await reply("2777");
    const token = msg.match(/\/link\/chat\/([\w-]+)/)![1]!;
    const look = await e.req("GET", `/api/w/${ws}/chat/links/${token}`, { as: sam });
    expect(look.body).toMatchObject({ app: "Discord", provider: "discord", user_id: "2777", team: GUILD, state: "ready" });
    expect((await e.req("POST", `/api/w/${ws}/chat/links/${token}`, { as: sam })).status).toBe(200);
    dc.mention("2777", "status");
    expect(await reply("2777", 1)).toBe("Nothing is running right now.");
  }, 60_000);

  test("Teams: with email matching on, the member's Entra UPN finds them", async () => {
    const r = await e.req("POST", `/api/w/${ws}/integrations/items`, { as: owner, body: { kind: "teams", config: { app_id: TEAMS_APP_ID, match_email: true, public_url: "https://corev.acme.dev", api_base: teams.base }, secrets: { app_password: TEAMS_SECRET } } });
    expect(r.status).toBe(201);
    teamsId = r.body.id;
    await until(async () => (await item(teamsId))?.status.state === "connected", 20_000, "ready");
    const a = teams.activity({ from: "29:max", aad: MAX_AAD, name: "Max", text: "status" });
    const res = await e.inst.app.request(`/hooks/chat/${ws}/${teamsId}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${teams.token()}` }, body: JSON.stringify(a) });
    expect(res.status).toBe(200);
    const dm = await until(() => teams.sent.find((m) => m.conversation.startsWith("a:1on1")), 15_000, "private answer");
    expect(dm.body.text).toBe("Nothing is running right now.");
    // Someone Teams doesn't vouch for is told to link.
    const b = teams.activity({ from: "29:eve", aad: "0b6f1c1e-1111-4a4a-9b9b-000000000009", name: "Eve", text: "status" });
    await e.inst.app.request(`/hooks/chat/${ws}/${teamsId}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${teams.token()}` }, body: JSON.stringify(b) });
    const no = await until(() => teams.sent.filter((m) => m.conversation.startsWith("a:1on1"))[1], 15_000, "refusal");
    expect(no.body.text).toContain("Say `@corev link`");
  }, 60_000);
});
