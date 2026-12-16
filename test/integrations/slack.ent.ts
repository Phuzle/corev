import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { enterprise, type TestUser } from "../enterprise/orgs-helpers";
import { APP_TOKEN, BOT_TOKEN, fakeSlack, type FakeSlack, TEAM, until } from "./slack-fake";
import { sqlAll, sqlRun } from "../db";

// Enterprise: Slack users are members through a linked identity (Sign in with Slack, or a
// one-time link the bot sends) or a verified email when the org turns that on, and every
// command runs with that member's role. Run by slack-e2e.test.ts with COREV_BUILD_EDITION=enterprise.

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

describe("Slack in an organization", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let slack: FakeSlack;
  let ws = "";
  let id = "";
  let owner: TestUser, ada: TestUser, val: TestUser, max: TestUser, sam: TestUser, outsider: TestUser;

  const identity = async (u: TestUser, slackId: string, data = "{}") =>
    await sqlRun(e.inst.control, "INSERT INTO identities (provider, subject, user_id, created_at, data) VALUES ('slack', ?, ?, ?, ?)", `${TEAM}:${slackId}`, u.id, Date.now(), data);
  const item = async () => ((await e.req("GET", `/api/w/${ws}/integrations/items?kind=slack`, { as: owner })).body as any[]).find((x) => x.id === id);
  /** The newest private reply to a Slack user, after `n` earlier ones. */
  const reply = (user: string, n = 0) => until(() => slack.sent("ephemeral").filter((p) => p.user === user)[n], 10_000, `reply ${n} to ${user}`);
  const tokenIn = (text: string) => text.match(/\/link\/chat\/([\w-]+)/)![1]!;

  beforeAll(async () => {
    e = await enterprise();
    slack = await fakeSlack({
      users: {
        UADA: { name: "Ada" },
        UVAL: { name: "Val" },
        UMAX: { name: "Max", email: "MAX@acme.dev", confirmed: true },
        UFAKE: { name: "Not Ada", email: "ada@acme.dev", confirmed: false },
        UNEW: { name: "Newbie" },
      },
    });
    const root = await e.user("root@corp.dev", { admin: true });
    owner = await e.user("olivia@acme.dev");
    ada = await e.user("ada@acme.dev");
    val = await e.user("val@acme.dev");
    max = await e.user("max@acme.dev");
    sam = await e.user("sam@acme.dev");
    outsider = await e.user("eve@evil.dev");
    ws = await e.org(root, "Acme", owner);
    await e.join(ws, ada, "reviewer");
    await e.join(ws, val, "viewer");
    await e.join(ws, max, "maintainer");
    await e.join(ws, sam, "reviewer");
    await identity(ada, "UADA");
    await identity(val, "UVAL");
  });
  afterAll(async () => {
    await e.close();
    slack.close();
  }, 60_000);

  test("only integrations.manage may add it; it connects from the org's worker", async () => {
    const body = { kind: "slack", config: { api_base: slack.base }, secrets: { bot_token: BOT_TOKEN, app_token: APP_TOKEN } };
    expect((await e.req("POST", `/api/w/${ws}/integrations/items`, { as: ada, body })).status).toBe(403);
    expect((await e.req("GET", `/api/w/${ws}/integrations/slack/manifest`, { as: ada })).status).toBe(403);
    const r = await e.req("POST", `/api/w/${ws}/integrations/items`, { as: owner, body });
    expect(r.status).toBe(201);
    id = r.body.id;
    await until(async () => (await item())?.status.state === "connected", 20_000, "connected");
  }, 60_000);

  test("a member known by their Slack identity runs commands with their role", async () => {
    slack.mention("UADA", "status");
    expect((await reply("UADA")).text).toBe("Nothing is running right now.");
    slack.mention("UVAL", "review acme/web#1");
    expect((await reply("UVAL")).text).toBe("I can't start that review: you need the review.run permission");
    const log = (await e.req("GET", `/api/w/${ws}/audit?limit=100`, { as: owner })).body;
    expect(JSON.stringify(log)).toContain("chat.command_refused");
  }, 60_000);

  test("unknown people are told how to link; email matching is off until the org turns it on", async () => {
    slack.mention("UMAX", "status");
    expect((await reply("UMAX")).text).toContain("Say `@corev link`");
    const cur = await item();
    expect((await e.req("PUT", `/api/w/${ws}/integrations/items/${id}`, { as: owner, body: { config: { ...cur.config, match_email: true } } })).status).toBe(200);
    await until(async () => (await item())?.status.state === "connected" && slack.connected() === 1, 20_000, "reconnected");
    slack.mention("UMAX", "status");
    expect((await reply("UMAX", 1)).text).toBe("Nothing is running right now.");
    // An address Slack hasn't confirmed doesn't count.
    slack.mention("UFAKE", "status");
    expect((await reply("UFAKE")).text).toContain("Say `@corev link`");
  }, 60_000);

  test("link: a one-time, hashed, expiring link the member confirms", async () => {
    slack.mention("UNEW", "link");
    const msg = await reply("UNEW");
    expect(msg.text).toContain(`/w/${ws}/link/chat/`);
    const token = tokenIn(msg.text);
    // Only the hash is stored.
    const rows = await sqlAll(e.inst.control, "SELECT * FROM chat_links") as any[];
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(rows.find((r) => r.hash === sha256(token))).toMatchObject({ tenant: ws, provider: "slack", subject: `${TEAM}:UNEW`, used_at: null });

    // Someone outside the org can't see or use it.
    expect((await e.req("GET", `/api/w/${ws}/chat/links/${token}`, { as: outsider })).status).toBe(404);
    const look = await e.req("GET", `/api/w/${ws}/chat/links/${token}`, { as: sam });
    expect(look.body).toMatchObject({ app: "Slack", account: "Newbie", user_id: "UNEW", state: "ready", linked: null });
    expect((await e.req("POST", `/api/w/${ws}/chat/links/${token}`, { as: sam })).status).toBe(200);
    expect((await e.audit(ws)).some((a) => a.action === "chat.linked")).toBe(true);
    // Single use.
    expect((await e.req("POST", `/api/w/${ws}/chat/links/${token}`, { as: sam })).status).toBe(409);
    expect((await e.req("GET", `/api/w/${ws}/chat/links/${token}`, { as: sam })).body.state).toBe("used");

    // Now the bot knows them (after its short member cache).
    slack.mention("UNEW", "unlink");
    expect((await reply("UNEW", 1)).text).toContain("no longer linked");
    slack.mention("UNEW", "link");
    const again = tokenIn((await reply("UNEW", 2)).text);
    expect((await e.req("POST", `/api/w/${ws}/chat/links/${again}`, { as: sam })).status).toBe(200);
    slack.mention("UNEW", "status");
    expect((await reply("UNEW", 3)).text).toBe("Nothing is running right now.");
    const mine = (await e.req("GET", `/api/w/${ws}/chat/identities`, { as: sam })).body;
    expect(mine).toEqual([expect.objectContaining({ provider: "slack", app: "Slack", account: "Newbie", via: "chat" })]);
  }, 60_000);

  test("an expired link, a newer link, and someone else's account", async () => {
    slack.mention("UFAKE", "link");
    const first = tokenIn((await reply("UFAKE", 1)).text);
    slack.mention("UFAKE", "link");
    const second = tokenIn((await reply("UFAKE", 2)).text);
    // A newer link replaces the older one.
    expect((await e.req("GET", `/api/w/${ws}/chat/links/${first}`, { as: max })).status).toBe(404);
    await sqlRun(e.inst.control, "UPDATE chat_links SET expires_at = ? WHERE hash = ?", Date.now() - 1, sha256(second));
    expect((await e.req("POST", `/api/w/${ws}/chat/links/${second}`, { as: max })).status).toBe(410);

    // UADA is Ada's through Sign in with Slack: nobody else can link it, and unlink leaves it.
    slack.mention("UADA", "link");
    const ada1 = tokenIn((await reply("UADA", 1)).text);
    expect((await e.req("GET", `/api/w/${ws}/chat/links/${ada1}`, { as: max })).body.linked).toBe("someone_else");
    expect((await e.req("POST", `/api/w/${ws}/chat/links/${ada1}`, { as: max })).body.error).toContain("already linked to another corev account");
    slack.mention("UADA", "unlink");
    expect((await reply("UADA", 2)).text).toContain("that sign-in still identifies you");
    expect((await e.req("DELETE", `/api/w/${ws}/chat/identities`, { as: ada, body: { provider: "slack", subject: `${TEAM}:UADA` } })).status).toBe(404);
  });
});
