import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import type { Actor } from "../../src/auth/rbac";
import { ChatRuntime } from "../../src/integrations/chat/run";
import { ChatThreadStore } from "../../src/integrations/chat/threads";
import { DISCORD_INTENTS } from "../../src/integrations/chat/discord-gateway";
import { DiscordBot, DISCORD_POST, discordDriver, escDiscord, renderDiscord } from "../../src/integrations/chat/discord";
import { discordAppId } from "../../src/integrations/chat/info";
import type { IntegrationRecord, IntegrationStatus } from "../../src/integrations/types";
import { TenantStore } from "../../src/store/tenant";
import { tempHome } from "../helpers";
import { fakeCorev, member, record, until } from "./bots-helpers";
import { APP_ID, CHANNEL, DISCORD_TOKEN, fakeDiscord, type FakeDiscord } from "./discord-fake";

// The Discord bot against a fake Discord (REST + Gateway on loopback), with the chat
// runtime over a fake corev, in this process. The worker path is in bots-e2e.test.ts.

let home: ReturnType<typeof tempHome>;
let store: TenantStore;
beforeAll(() => {
  home = tempHome("corev-discord-");
  store = new TenantStore("acme", randomBytes(32));
});
afterAll(() => {
  store.close();
  home.done();
});

interface Rig {
  dc: FakeDiscord;
  bot: DiscordBot;
  rt: ChatRuntime;
  corev: ReturnType<typeof fakeCorev>;
  statuses: Omit<IntegrationStatus, "at">[];
  rec: IntegrationRecord;
}
const rigs: Rig[] = [];

async function rig(o: { edition?: "personal" | "enterprise"; members?: Record<string, Actor>; config?: Record<string, unknown>; connect?: boolean; heartbeatMs?: number } = {}): Promise<Rig> {
  const dc = await fakeDiscord({ heartbeatMs: o.heartbeatMs });
  const corev = fakeCorev(o.edition ?? "personal", o.members);
  const rt = new ChatRuntime(corev.deps, () => new ChatThreadStore(store), { editEveryMs: 0 });
  const statuses: Omit<IntegrationStatus, "at">[] = [];
  const rec = record("discord", o.config ?? { allow: ["2001"] });
  const bot = new DiscordBot({ record: rec, token: DISCORD_TOKEN, base: dc.base, runtime: rt, setStatus: (s) => statuses.push(s), gateway: { minBackoffMs: 20, maxBackoffMs: 80, helloTimeoutMs: 1000 } });
  const r = { dc, bot, rt, corev, statuses, rec };
  rigs.push(r);
  if (o.connect !== false) {
    await bot.start();
    await until(() => statuses.at(-1)?.state === "connected", 3000, "connected");
  }
  return r;
}
afterEach(async () => {
  for (const r of rigs.splice(0)) {
    await r.bot.stop();
    r.dc.close();
  }
});

const view = (m: { body: any; edits: any[] }) => m.edits.at(-1) ?? m.body;
const buttonsOf = (b: any) => (b.components?.[0]?.components ?? []) as any[];

describe("the Gateway", () => {
  test("identifies with the right intents, says who it is, registers /corev", async () => {
    const { dc, statuses } = await rig();
    expect(dc.state.identifies[0].intents).toBe(DISCORD_INTENTS);
    expect(DISCORD_INTENTS & (1 << 15)).toBe(0); // no privileged message content
    expect(statuses.at(-1)).toEqual({ state: "connected", detail: "Connected as @corev (Gateway)" });
    await until(() => dc.state.commands.length === 1, 2000, "command registered");
    expect(dc.state.commands[0][0].name).toBe("corev");
  });

  test("heartbeats, and resumes the session after a drop or a Reconnect", async () => {
    const { dc, bot, statuses } = await rig({ heartbeatMs: 60 });
    await until(() => dc.state.heartbeats >= 2, 2000, "heartbeats");
    dc.closeAll(4000, "unknown error");
    await until(() => dc.state.resumes.length === 1 && dc.connected() === 1, 3000, "resumed");
    expect(dc.state.identifies.length).toBe(1);
    dc.reconnectOp();
    await until(() => dc.state.resumes.length === 2 && dc.connected() === 1, 3000, "resumed after op 7");
    expect(bot.gateway.resumes).toBe(2);
    expect(statuses.at(-1)!.state).toBe("connected");
    // Still answers.
    dc.mention("2001", "help");
    await until(() => dc.messages.some((m) => m.via === "rest" && String(m.body.content).includes("Here's what I can do")), 2000, "reply after resume");
  });

  test("a zombie connection (no heartbeat ACKs) is closed and resumed", async () => {
    const { dc } = await rig({ heartbeatMs: 50 });
    dc.state.ackHeartbeats = false;
    await until(() => dc.state.resumes.length >= 1, 3000, "resume after zombie");
    dc.state.ackHeartbeats = true;
    await until(() => dc.connected() === 1, 2000, "connected");
  });

  test("a session that can't be resumed identifies again", async () => {
    const { dc } = await rig();
    dc.closeAll(4009, "Session timed out");
    await until(() => dc.state.identifies.length === 2 && dc.connected() === 1, 3000, "new session");
  });

  test("a refused token stops with an error and no more attempts", async () => {
    const { dc, statuses } = await rig();
    dc.closeAll(4004, "Authentication failed.");
    await until(() => statuses.at(-1)?.state === "error", 2000, "error");
    expect(statuses.at(-1)!.detail).toBe("Discord refused the bot token");
    const gets = dc.state.gets;
    await Bun.sleep(150);
    expect(dc.state.gets).toBe(gets);
  });
});

describe("a review from Discord", () => {
  test("mention → a reply with an embed → edited live → done with counts and a Post button → posted", async () => {
    const { dc, corev, rt } = await rig();
    const asked = dc.mention("2001", "review acme/web#7 deep");
    const msg = await until(() => dc.inChannel()[0], 2000, "started message");
    expect(corev.started[0]!.refs).toEqual(["acme/web#7"]);
    expect(corev.started[0]!.options).toEqual({ group: "deep" });
    expect(msg.body.message_reference.message_id).toBe(asked);
    expect(msg.body.allowed_mentions).toEqual({ parse: [] });
    expect(msg.body.embeds[0].description).toContain("Queued");
    expect(buttonsOf(msg.body).map((b) => b.label)).toEqual(["Open in corev"]);

    corev.set(rt, "rev-1", { state: "reviewing", runs: [{ node: "s", agent: "Security", state: "running" }] as never });
    await until(() => msg.edits.some((e) => e.embeds[0].description.includes("Reviewing")), 2000, "progress edit");
    expect(JSON.stringify(view(msg))).toContain("Security");
    corev.finish(rt, "rev-1");
    await until(() => view(msg).embeds[0].fields?.some((f: any) => f.name === "Findings"), 2000, "final edit");
    const done = view(msg);
    expect(done.embeds[0].fields.find((f: any) => f.name === "Findings").value).toBe("🔴 1 critical  🟡 1 minor");
    expect(done.embeds[0].description).toContain("@​everyone");
    expect(done.embeds[0].footer.text).toBe("12.4k tokens · corev");
    const post = buttonsOf(done).find((b) => b.custom_id?.startsWith(DISCORD_POST));
    expect(post.label).toBe("Post to PR");

    dc.press("2001", msg, post.custom_id);
    await until(() => corev.posted.length === 1, 2000, "posted");
    expect(dc.state.callbacks.at(-1)!.body).toEqual({ type: 6 });
    await until(() => dc.inChannel().some((m) => String(m.body.content).startsWith("Posted to the PR by 2001")), 2000, "posted note");
    await until(() => view(msg).embeds[0].description.includes("posted to the PR"), 2000, "card says posted");
  });

  test("Enterprise: Post to PR without review.post is refused privately (ephemeral); the button only shows for those who may", async () => {
    const members = { "3001": member("val", "viewer"), "3002": { ...member("ada", "reviewer"), perms: ["review.view", "review.run"] } as Actor, "3003": member("max", "maintainer") };
    const { dc, corev, rt } = await rig({ edition: "enterprise", members });
    dc.mention("3003", "review acme/web#1");
    const msg = await until(() => dc.inChannel()[0], 2000, "started");
    corev.finish(rt, "rev-1");
    const post = await until(() => buttonsOf(view(msg)).find((b) => b.custom_id?.startsWith(DISCORD_POST)), 2000, "post button");
    dc.press("3001", msg, post.custom_id);
    const refusal = await until(() => dc.messages.find((m) => m.via === "followup"), 2000, "ephemeral refusal");
    expect(refusal.body.flags).toBe(64);
    expect(refusal.body.content).toContain("I can't post that review: you need the review.post permission");
    expect(corev.posted.length).toBe(0);
    dc.press("3003", msg, post.custom_id);
    await until(() => corev.posted.length === 1, 2000, "posted by the maintainer");
    expect(corev.posted[0]!.who).toBe("max");

    // Someone who may run reviews but not post them gets no Post button.
    dc.mention("3002", "review acme/web#2");
    const m2 = await until(() => dc.inChannel().find((m) => m.id !== msg.id && m.body.embeds?.length), 2000, "second card");
    corev.finish(rt, "rev-2");
    await until(() => view(m2).embeds[0].fields, 2000, "done");
    expect(buttonsOf(view(m2)).map((b) => b.label)).toEqual(["Open in corev"]);
  });

  test("Enterprise: someone who just lost access can't press a button or start a review a moment later", async () => {
    const members: Record<string, Actor> = { "3003": member("max", "maintainer") };
    const { dc, corev, rt } = await rig({ edition: "enterprise", members });
    dc.mention("3003", "review acme/web#1");
    const msg = await until(() => dc.inChannel()[0], 2000, "started");
    corev.finish(rt, "rev-1");
    const post = await until(() => buttonsOf(view(msg)).find((b) => b.custom_id?.startsWith(DISCORD_POST)), 2000, "post button");
    delete members["3003"]; // their account was turned off
    dc.press("3003", msg, post.custom_id);
    const refusals = () => dc.messages.filter((m) => String(m.body.content).includes("I don't know who you are in corev")).length;
    await until(() => refusals() === 1, 2000, "button refused");
    dc.mention("3003", "review acme/web#2");
    await until(() => refusals() === 2, 2000, "command refused");
    expect(corev.posted.length).toBe(0);
    expect(corev.started.length).toBe(1);
  });

  test("strangers get a private answer by DM; chatter without a mention is ignored", async () => {
    const { dc, corev } = await rig();
    dc.chatter("2001", "review acme/web#1");
    dc.mention("2999", "review acme/web#1");
    const dm = await until(() => dc.messages.find((m) => m.channel === dc.dms.get("2999")), 2000, "DM");
    expect(dm.body.content).toContain("`2999`");
    await Bun.sleep(50);
    expect(corev.started.length).toBe(0);
    expect(dc.inChannel().length).toBe(0);
  });

  test("a DM works without a mention, and the reply stays in the DM", async () => {
    const { dc } = await rig();
    const ch = dc.dm("2001", "status");
    const r = await until(() => dc.messages.find((m) => m.channel === ch), 2000, "DM reply");
    expect(r.body.content).toBe("Nothing is running right now.");
  });

  test("/corev is deferred privately, and private answers fill it in", async () => {
    const { dc } = await rig();
    const i = dc.slash("2001", "status");
    await until(() => dc.state.callbacks.some((c) => c.id === i.id), 2000, "deferred");
    expect(dc.state.callbacks.find((c) => c.id === i.id)!.body).toEqual({ type: 5, data: { flags: 64 } });
    const orig = await until(() => dc.messages.find((m) => m.via === "original" && m.id === `orig-${i.token}`), 2000, "original filled");
    expect(orig.body.content).toBe("Nothing is running right now.");
    // A review from /corev goes in the channel; the private "thinking" says so.
    const j = dc.slash("2001", "review acme/web#3");
    await until(() => dc.inChannel().length === 1, 2000, "card in channel");
    await until(() => dc.messages.find((m) => m.id === `orig-${j.token}`)?.body.content === "Started: see the message in the channel.", 2000, "pointer");
  });

  test("a rate-limited call waits and retries", async () => {
    const { dc } = await rig();
    dc.state.rateLimitNext = 2;
    dc.mention("2001", "review acme/web#1");
    await until(() => dc.inChannel().length === 1, 3000, "reply after 429");
  });

  test("an event delivered twice is handled once", async () => {
    const { dc, corev } = await rig();
    dc.mention("2001", "review acme/web#1", { id: "1499999999999999999" });
    dc.mention("2001", "review acme/web#1", { id: "1499999999999999999" });
    await until(() => corev.started.length === 1, 2000, "started");
    await Bun.sleep(80);
    expect(corev.started.length).toBe(1);
  });
});

describe("rendering and the driver", () => {
  test("PR text can't ping, format or link", () => {
    const m = renderDiscord({ text: "hi @everyone", review: { id: "r", url: "https://c/r", title: "x", state: "failed", error: "**bold** @here [x](http://evil)" } });
    expect(m.allowed_mentions).toEqual({ parse: [] });
    expect(JSON.stringify(m)).not.toContain("@here");
    expect(escDiscord("*a* [b](c)")).toBe("\\*a\\* \\[b\\]\\(c\\)");
    expect(renderDiscord({ text: "hey @everyone, say `@corev link`" })).toMatchObject({ content: "hey @everyone, say `@corev link`", allowed_mentions: { parse: [] } });
  });

  test("validate checks the token shape and settings; the app id comes from the token", () => {
    expect(discordDriver.validate({}, { bot_token: "nope" })[0]).toContain("Discord bot token");
    expect(discordDriver.validate({ allow: ["2001"] }, { bot_token: DISCORD_TOKEN })).toEqual([]);
    expect(discordDriver.validate({ webhook: "x" }, {})).toEqual(['"webhook" isn\'t a Discord setting']);
    expect(discordAppId(DISCORD_TOKEN)).toBe(APP_ID);
    expect(CHANNEL).toBeTruthy();
  });
});
