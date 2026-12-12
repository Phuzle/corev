import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import type { Actor } from "../../src/auth/rbac";
import { handleChatHook } from "../../src/integrations/chat/hooks";
import { checkAction, MattermostBot, mattermostDriver, renderMattermost, signAction } from "../../src/integrations/chat/mattermost";
import { ChatRuntime } from "../../src/integrations/chat/run";
import { ChatThreadStore } from "../../src/integrations/chat/threads";
import type { IntegrationRecord, IntegrationStatus } from "../../src/integrations/types";
import { TenantStore } from "../../src/store/tenant";
import { tempHome } from "../helpers";
import { fakeCorev, member, record, until } from "./bots-helpers";
import { fakeMattermost, type FakeMattermost, MM_CHANNEL, MM_TOKEN, mmId, type MmPost } from "./mattermost-fake";

// The Mattermost bot against a fake Mattermost (REST + WebSocket on loopback), with the
// chat runtime over a fake corev. Button presses arrive the way the worker's "chat.hook"
// hands them over (main's /hooks/chat route is covered in bots-e2e.test.ts).

let home: ReturnType<typeof tempHome>;
let store: TenantStore;
beforeAll(() => {
  home = tempHome("corev-mm-");
  store = new TenantStore("acme", randomBytes(32));
});
afterAll(() => {
  store.close();
  home.done();
});

const ADA = mmId();
const VAL = mmId();
const MAX = mmId();
const EVE = mmId();
const OUT = mmId();

interface Rig {
  mm: FakeMattermost;
  bot: MattermostBot;
  rt: ChatRuntime;
  corev: ReturnType<typeof fakeCorev>;
  statuses: Omit<IntegrationStatus, "at">[];
  rec: IntegrationRecord;
  key: Buffer;
}
const rigs: Rig[] = [];

async function rig(o: { edition?: "personal" | "enterprise"; members?: Record<string, Actor>; config?: Record<string, unknown>; connect?: boolean; pingMs?: number; callback?: string | null } = {}): Promise<Rig> {
  const mm = await fakeMattermost({
    users: {
      [ADA]: { username: "ada", email: "ada@acme.dev", auth_service: "saml" },
      [VAL]: { username: "val", email: "val@acme.dev", auth_service: "" },
      [MAX]: { username: "max" },
      [EVE]: { username: "eve" },
      [OUT]: { username: "outsider" },
    },
    members: [ADA, VAL, MAX, EVE],
  });
  const corev = fakeCorev(o.edition ?? "personal", o.members);
  const rt = new ChatRuntime(corev.deps, () => new ChatThreadStore(store), { editEveryMs: 0 });
  const statuses: Omit<IntegrationStatus, "at">[] = [];
  const rec = record("mattermost", o.config ?? { url: mm.url, allow: [ADA, OUT] });
  const key = randomBytes(32);
  const bot = new MattermostBot({ record: rec, url: mm.url, token: MM_TOKEN, runtime: rt, setStatus: (s) => statuses.push(s), callback: o.callback === undefined ? `https://corev.acme.dev/hooks/chat/acme/${rec.id}` : o.callback, key, minBackoffMs: 20, maxBackoffMs: 80, pingMs: o.pingMs });
  const r = { mm, bot, rt, corev, statuses, rec, key };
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
    r.mm.close();
  }
});

const view = (p: MmPost) => p.edits.at(-1) ?? { message: p.message, props: p.props };
const card = (p: MmPost) => view(p).props.attachments?.[0];
const press = (r: Rig, post: MmPost, user: string, opts: Parameters<FakeMattermost["pressBody"]>[2] = {}) => {
  const b = r.mm.pressBody(post, user, opts);
  return handleChatHook({ integration: r.rec.id, headers: { "content-type": "application/json" }, body: JSON.stringify(b.body) });
};

describe("the WebSocket", () => {
  test("authenticates with the bot token and says who it is", async () => {
    const { mm, statuses } = await rig();
    expect(mm.state.auths).toBe(1);
    expect(statuses.at(-1)!.detail).toMatch(/^Connected as @corev on 127\.0\.0\.1:\d+$/);
  });

  test("reconnects after a drop, and when pings go unanswered", async () => {
    const { mm, statuses } = await rig({ pingMs: 40 });
    mm.dropAll();
    await until(() => mm.state.auths === 2 && mm.connected() === 1, 3000, "reconnected");
    expect(statuses.some((s) => s.state === "connecting" && /reconnecting in/.test(s.detail ?? ""))).toBe(true);
    mm.state.answerPings = false;
    await until(() => mm.state.auths === 3, 3000, "reconnect after dead pings");
    mm.state.answerPings = true;
    mm.dm(ADA, "status");
    await until(() => mm.posts.some((p) => p.message === "Nothing is running right now."), 2000, "still answers");
  });

  test("a token Mattermost refuses stops with an error", async () => {
    const { mm, statuses, bot } = await rig({ connect: false });
    mm.state.badSocketToken = true;
    await bot.start();
    await until(() => statuses.at(-1)?.state === "error", 2000, "error");
    expect(statuses.at(-1)!.detail).toContain("refused the bot token");
  });
});

describe("a review from Mattermost", () => {
  test("mention → card in the thread → edited live → done → Post to PR through the signed button", async () => {
    const r = await rig();
    const { mm, corev, rt } = r;
    const asked = mm.mention(ADA, "review acme/web#7");
    const post = await until(() => mm.posts.find((p) => p.props.attachments), 2000, "card");
    expect(post.root_id).toBe(asked);
    expect(card(post).title).toBe("Fix the *cart* @here (acme/web#7)");
    expect(card(post).text).toContain("Queued");
    corev.set(rt, "rev-1", { state: "reviewing", runs: [{ node: "s", agent: "Security", state: "running" }] as never });
    await until(() => post.edits.some((e) => e.props.attachments[0].text.includes("Reviewing")), 2000, "progress");
    corev.finish(rt, "rev-1");
    await until(() => card(post).fields?.some((f: any) => f.title === "Findings"), 2000, "final");
    const done = card(post);
    expect(done.fields[0].value).toBe("🔴 1 critical   🟡 1 minor");
    expect(done.text).toContain("@​everyone");
    const action = done.actions[0];
    expect(action.name).toBe("Post to PR");
    expect(action.integration.url).toBe(`https://corev.acme.dev/hooks/chat/acme/${r.rec.id}`);
    expect(checkAction(r.key, r.rec.id, action.integration.context)).toBe("rev-1");

    const once = JSON.stringify(mm.pressBody(post, ADA, { trigger: "t-1" }).body);
    const res = await handleChatHook({ integration: r.rec.id, headers: {}, body: once });
    expect(res.status).toBe(200);
    await until(() => corev.posted.length === 1, 2000, "posted");
    await until(() => mm.posts.some((p) => p.message.startsWith("Posted to the PR by ada")), 2000, "note");
    // The same press again (Mattermost retried, or someone replayed it) does nothing.
    expect((await handleChatHook({ integration: r.rec.id, headers: {}, body: once })).status).toBe(200);
    await Bun.sleep(80);
    expect(corev.posted.length).toBe(1);
  });

  test("forged, tampered or expired buttons are refused before anything else", async () => {
    const r = await rig();
    r.mm.mention(ADA, "review acme/web#1");
    const post = await until(() => r.mm.posts.find((p) => p.props.attachments), 2000, "card");
    r.corev.finish(r.rt, "rev-1");
    await until(() => card(post).actions, 2000, "button");
    const ctx = card(post).actions[0].integration.context;
    expect((await press(r, post, ADA, { context: { ...ctx, review_id: "rev-2" } })).status).toBe(401);
    expect((await press(r, post, ADA, { context: { ...ctx, sig: signAction(randomBytes(32), r.rec.id, "rev-1", ctx.exp) } })).status).toBe(401);
    const exp = Date.now() - 1000;
    expect((await press(r, post, ADA, { context: { ...ctx, exp, sig: signAction(r.key, r.rec.id, "rev-1", exp) } })).status).toBe(401);
    expect((await handleChatHook({ integration: r.rec.id, headers: {}, body: "not json" })).status).toBe(401);
    expect((await handleChatHook({ integration: "mattermost-00000000", headers: {}, body: "{}" })).status).toBe(404);
    await Bun.sleep(50);
    expect(r.corev.posted.length).toBe(0);
  });

  test("a press from someone outside the channel does nothing", async () => {
    const r = await rig();
    r.mm.mention(ADA, "review acme/web#1");
    const post = await until(() => r.mm.posts.find((p) => p.props.attachments), 2000, "card");
    r.corev.finish(r.rt, "rev-1");
    await until(() => card(post).actions, 2000, "button");
    expect((await press(r, post, OUT)).status).toBe(200);
    await Bun.sleep(100);
    expect(r.corev.posted.length).toBe(0);
  });

  test("Enterprise: the button is refused privately without review.post", async () => {
    const members = { [MAX]: member("max", "maintainer"), [VAL]: member("val", "viewer") };
    const r = await rig({ edition: "enterprise", members, config: { url: "x" } });
    r.mm.mention(MAX, "review acme/web#1");
    const post = await until(() => r.mm.posts.find((p) => p.props.attachments), 2000, "card");
    r.corev.finish(r.rt, "rev-1");
    await until(() => card(post).actions, 2000, "button");
    await press(r, post, VAL);
    const no = await until(() => r.mm.posts.find((p) => p.ephemeral === VAL), 2000, "private refusal");
    expect(no.message).toContain("you need the review.post permission");
    expect(r.corev.posted.length).toBe(0);
    await press(r, post, MAX);
    await until(() => r.corev.posted.length === 1, 2000, "posted by max");
  });

  test("Enterprise email matching only trusts an email from single sign-on", async () => {
    const members = { "email:ada@acme.dev": member("ada", "reviewer"), "email:val@acme.dev": member("val", "reviewer") };
    const r = await rig({ edition: "enterprise", members, config: { url: "x", match_email: true } });
    r.mm.mention(ADA, "status");
    await until(() => r.mm.posts.find((p) => p.ephemeral === ADA), 2000, "ada answered");
    expect(r.mm.posts.find((p) => p.ephemeral === ADA)!.message).toBe("Nothing is running right now.");
    r.mm.mention(VAL, "status");
    const v = await until(() => r.mm.posts.find((p) => p.ephemeral === VAL), 2000, "val answered");
    expect(v.message).toContain("I don't know who you are");
    expect(r.corev.asked.find((a) => a.id === VAL)).toEqual({ id: VAL, email: "val@acme.dev", verified: false });
  });

  test("private answers are ephemeral, or a DM when the bot may not post ephemeral messages", async () => {
    const r = await rig();
    r.mm.mention(EVE, "status");
    const e = await until(() => r.mm.posts.find((p) => p.ephemeral === EVE), 2000, "ephemeral");
    expect(e.message).toContain(`\`${EVE}\``);
    r.mm.state.ephemeralForbidden = true;
    r.mm.mention(MAX, "status");
    await until(() => r.mm.posts.find((p) => p.channel_id === r.mm.dms.get(MAX)), 2000, "DM instead");
  });

  test("chatter without a mention and the bot's own posts are ignored; a DM needs no mention", async () => {
    const r = await rig();
    r.mm.chatter(ADA, "review acme/web#1");
    const ch = r.mm.dm(ADA, "review acme/web#2");
    await until(() => r.corev.started.length === 1, 2000, "DM review");
    expect(r.corev.started[0]!.refs).toEqual(["acme/web#2"]);
    expect(r.mm.posts.find((p) => p.props.attachments)!.channel_id).toBe(ch);
  });

  test("without a public URL there's no Post button, and the card says nothing it can't do", async () => {
    const r = await rig({ callback: null });
    r.mm.mention(ADA, "review acme/web#1");
    const post = await until(() => r.mm.posts.find((p) => p.props.attachments), 2000, "card");
    r.corev.finish(r.rt, "rev-1");
    await until(() => card(post).fields, 2000, "done");
    expect(card(post).actions).toBeUndefined();
    expect(card(post).text).toContain("[Open in corev](http://corev.localhost:4985/w/acme/reviews/rev-1)");
  });
});

describe("rendering and the driver", () => {
  test("validate", () => {
    expect(mattermostDriver.validate({ url: "https://chat.acme.dev", public_url: "https://corev.acme.dev" }, { bot_token: MM_TOKEN })).toEqual([]);
    expect(mattermostDriver.validate({ url: "ftp://x" }, {})[0]).toContain("Mattermost's address");
    expect(mattermostDriver.validate({ public_url: "https://corev.acme.dev/x" }, {})[0]).toContain("scheme and host only");
    expect(mattermostDriver.validate({}, { bot_token: "xoxb-nope" })[0]).toContain("access token");
  });

  test("a plain answer is plain text; mentions are defused", () => {
    expect(renderMattermost({ text: "hi @all" }, () => null)).toEqual({ message: "hi @​all", props: {} });
    expect(MM_CHANNEL.length).toBe(26);
  });
});
