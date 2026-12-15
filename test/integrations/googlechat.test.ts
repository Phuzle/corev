import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import type { Actor } from "../../src/auth/rbac";
import { GoogleChatBot, googleChatDriver, parseServiceAccount, renderGoogleChat, type ServiceAccount } from "../../src/integrations/chat/googlechat";
import { handleChatHook } from "../../src/integrations/chat/hooks";
import { ChatRuntime } from "../../src/integrations/chat/run";
import { ChatThreadStore } from "../../src/integrations/chat/threads";
import type { IntegrationRecord, IntegrationStatus } from "../../src/integrations/types";
import { TenantStore } from "../../src/store/tenant";
import { tempHome } from "../helpers";
import { fakeCorev, member, record, testKey, until } from "./bots-helpers";
import { fakeGoogle, type FakeGoogle, type GSent, PROJECT_NUMBER, SPACE } from "./googlechat-fake";

// The Google Chat app against a fake Google (token endpoint, signing keys, Chat API on
// loopback) with test-signed tokens, and the chat runtime over a fake corev. Events arrive
// the way the worker's "chat.hook" hands them over; main's route is in bots-e2e.test.ts.

let home: ReturnType<typeof tempHome>;
let store: TenantStore;
beforeAll(() => {
  home = tempHome("corev-gchat-");
  store = new TenantStore("acme", randomBytes(32));
});
afterAll(() => {
  store.close();
  home.done();
});

const ENDPOINT = "https://corev.acme.dev/hooks/chat/acme/googlechat-0000beef";

interface Rig {
  g: FakeGoogle;
  bot: GoogleChatBot;
  rt: ChatRuntime;
  corev: ReturnType<typeof fakeCorev>;
  statuses: Omit<IntegrationStatus, "at">[];
  rec: IntegrationRecord;
  deliver(ev: unknown, token?: string | null): Promise<{ status: number; body?: any }>;
}
const rigs: Rig[] = [];

async function rig(o: { edition?: "personal" | "enterprise"; members?: Record<string, Actor>; config?: Record<string, unknown>; audience?: "project" | "url" } = {}): Promise<Rig> {
  const g = await fakeGoogle();
  const corev = fakeCorev(o.edition ?? "personal", o.members);
  const rt = new ChatRuntime(corev.deps, () => new ChatThreadStore(store), { editEveryMs: 0 });
  const statuses: Omit<IntegrationStatus, "at">[] = [];
  const rec = record("googlechat", o.config ?? { project_number: PROJECT_NUMBER, allow: ["111"] });
  const audience = o.audience ?? "project";
  const bot = new GoogleChatBot({ record: rec, sa: parseServiceAccount(g.serviceAccount) as ServiceAccount, audience, projectNumber: PROJECT_NUMBER, endpoint: ENDPOINT, base: g.base, runtime: rt, setStatus: (s) => statuses.push(s) });
  await bot.start();
  const good = () => (audience === "project" ? g.projectToken() : g.urlToken(ENDPOINT));
  const deliver = (ev: unknown, token: string | null = good()) => handleChatHook({ integration: rec.id, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(ev) });
  const r = { g, bot, rt, corev, statuses, rec, deliver };
  rigs.push(r);
  return r;
}
afterEach(async () => {
  for (const r of rigs.splice(0)) {
    await r.bot.stop();
    r.g.close();
  }
});

const card = (b: any) => b.cardsV2?.[0]?.card;
const buttons = (b: any) => (card(b)?.sections ?? []).flatMap((s: any) => s.widgets).flatMap((w: any) => w.buttonList?.buttons ?? []);

describe("inbound events", () => {
  test("project-number audience: only Google Chat's own tokens for this project", async () => {
    const r = await rig();
    const ev = r.g.event({ user: "111", text: "review acme/web#1" });
    expect((await r.deliver(ev, null)).status).toBe(401);
    expect((await r.deliver(ev, r.g.projectToken({ aud: "999999999" }))).body.error).toBe("meant for someone else (audience)");
    expect((await r.deliver(ev, r.g.projectToken({}, testKey("chat-1")))).body.error).toBe("bad signature");
    expect((await r.deliver(ev, r.g.projectToken({ iss: "someone@evil.iam.gserviceaccount.com" }))).body.error).toContain("unexpected issuer");
    expect((await r.deliver(ev, r.g.urlToken(ENDPOINT))).status).toBe(401);
    await Bun.sleep(30);
    expect(r.corev.started.length).toBe(0);
    expect((await r.deliver(ev)).status).toBe(200);
    await until(() => r.corev.started.length === 1, 2000, "started");
  });

  test("endpoint-URL audience: a Google ID token for chat@system.gserviceaccount.com and this URL", async () => {
    const r = await rig({ audience: "url" });
    const ev = r.g.event({ user: "111", text: "status" });
    expect((await r.deliver(ev, r.g.urlToken("https://other.example/hooks"))).status).toBe(401);
    expect((await r.deliver(ev, r.g.urlToken(ENDPOINT, { email: "someone@gmail.com" }))).body.error).toBe("not sent by Google Chat");
    expect((await r.deliver(ev, r.g.urlToken(ENDPOINT, { email_verified: false }))).status).toBe(401);
    expect((await r.deliver(ev)).status).toBe(200);
    await until(() => r.g.sent.length === 1, 2000, "answered");
  });

  test("replays and stale events are refused", async () => {
    const r = await rig();
    const ev = r.g.event({ user: "111", text: "review acme/web#1" });
    await r.deliver(ev);
    await r.deliver(ev);
    expect((await r.deliver(r.g.event({ user: "111", text: "status", eventTime: new Date(Date.now() - 3600_000).toISOString() }))).body.error).toBe("stale event");
    await until(() => r.corev.started.length === 1, 2000, "started");
    await Bun.sleep(80);
    expect(r.corev.started.length).toBe(1);
  });

  test("added to a space, it says hello in the response", async () => {
    const r = await rig();
    const res = await r.deliver({ ...r.g.event({ user: "111" }), type: "ADDED_TO_SPACE" });
    expect(res.body.text).toContain("Hi, I'm corev");
  });
});

describe("a Chat app built as a Workspace add-on", () => {
  const addonRig = () => rig({ audience: "url" });

  test("only this project's add-on token, and each format with its own token", async () => {
    const r = await addonRig();
    const ev = r.g.addon(r.g.event({ user: "111", text: "review acme/web#1" }));
    const other = r.g.addonToken(ENDPOINT, { email: "service-999999999@gcp-sa-gsuiteaddons.iam.gserviceaccount.com" });
    expect((await r.deliver(ev, other)).body.error).toBe("sent for another project's add-on");
    expect((await r.deliver(ev, r.g.addonToken("https://other.example/hooks"))).status).toBe(401);
    expect((await r.deliver(ev, r.g.addonToken(ENDPOINT, { email_verified: false }))).status).toBe(401);
    expect((await r.deliver(ev, r.g.urlToken(ENDPOINT))).body.error).toBe("an add-on event needs the add-on's token");
    expect((await r.deliver(r.g.event({ user: "111", text: "status" }), r.g.addonToken(ENDPOINT))).status).toBe(401);
    await Bun.sleep(30);
    expect(r.corev.started.length).toBe(0);
    expect((await r.deliver(ev, r.g.addonToken(ENDPOINT))).status).toBe(200);
    await until(() => r.corev.started.length === 1, 2000, "started");
  });

  test("without a project number, add-on events are refused", async () => {
    const g = await fakeGoogle();
    const corev = fakeCorev("personal");
    const rec = record("googlechat", { allow: ["111"] });
    const bot = new GoogleChatBot({ record: rec, sa: parseServiceAccount(g.serviceAccount) as ServiceAccount, audience: "url", endpoint: ENDPOINT, base: g.base, runtime: new ChatRuntime(corev.deps, () => new ChatThreadStore(store), { editEveryMs: 0 }), setStatus: () => {} });
    await bot.start();
    try {
      const res = await handleChatHook({ integration: rec.id, headers: { authorization: `Bearer ${g.addonToken(ENDPOINT)}` }, body: JSON.stringify(g.addon(g.event({ user: "111", text: "status" }))) });
      expect((res.body as { error?: string }).error).toBe("set the project number to accept a Workspace add-on's events");
    } finally {
      await bot.stop();
      g.close();
    }
  });

  test("added to a space: the hello comes back as a createMessageAction", async () => {
    const r = await addonRig();
    const res = await r.deliver(r.g.addon({ ...r.g.event({ user: "111" }), type: "ADDED_TO_SPACE" }), r.g.addonToken(ENDPOINT));
    expect(res.body.hostAppDataAction.chatDataAction.createMessageAction.message.text).toContain("Hi, I'm corev");
  });

  test("a message → a card whose button calls the endpoint → the click posts", async () => {
    const r = await addonRig();
    const ev = r.g.event({ user: "111", text: "review acme/web#7" });
    expect((await r.deliver(r.g.addon(ev), r.g.addonToken(ENDPOINT))).body).toEqual({});
    const msg: GSent = await until(() => r.g.sent.find((m) => card(m.body)), 2000, "card");
    expect(msg.space).toBe(SPACE);
    expect(msg.body.thread).toEqual({ name: ev.message.thread.name });
    r.corev.finish(r.rt, "rev-1");
    await until(() => JSON.stringify(r.g.view(msg)).includes("critical"), 2000, "final");
    const post = buttons(r.g.view(msg)).find((b: any) => b.onClick.action);
    expect(post.onClick.action).toEqual({ function: ENDPOINT, parameters: [{ key: "action", value: "corev_post" }, { key: "review_id", value: "rev-1" }] });
    const click = r.g.addon(r.g.event({ type: "CARD_CLICKED", user: "111", fn: ENDPOINT, params: { action: "corev_post", review_id: "rev-1" }, message: msg.name, thread: ev.message.thread.name }));
    expect((await r.deliver(click, r.g.addonToken(ENDPOINT))).body).toEqual({});
    await until(() => r.corev.posted.length === 1, 2000, "posted");
  });

  test("a slash command (appCommandPayload) reads like a message", async () => {
    const r = await addonRig();
    await r.deliver(r.g.addon(r.g.event({ user: "111", text: "review acme/web#3" }), { slash: true }), r.g.addonToken(ENDPOINT));
    await until(() => r.corev.started.length === 1, 2000, "started");
  });
});

describe("a review from Google Chat", () => {
  test("mention → a card in the thread → edited live → done → the card button posts", async () => {
    const r = await rig();
    const ev = r.g.event({ user: "111", text: "review acme/web#7" });
    await r.deliver(ev);
    const msg: GSent = await until(() => r.g.sent.find((m) => card(m.body)), 2000, "card");
    expect(r.g.state.tokens).toBe(1);
    expect(msg.space).toBe(SPACE);
    expect(msg.body.thread).toEqual({ name: ev.message.thread.name });
    expect(msg.query).toBe("?messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD");
    expect(card(msg.body).header.subtitle).toContain("Queued");
    r.corev.set(r.rt, "rev-1", { state: "reviewing", runs: [{ node: "s", agent: "Security", state: "running" }] as never });
    await until(() => msg.edits.some((e) => card(e.body).header.subtitle.includes("Reviewing")), 2000, "progress");
    expect(msg.edits[0]!.mask).toBe("text,cardsV2");
    r.corev.finish(r.rt, "rev-1");
    await until(() => JSON.stringify(r.g.view(msg)).includes("critical"), 2000, "final");
    const done = JSON.stringify(card(r.g.view(msg)));
    expect(done).toContain("&lt;script&gt;");
    expect(done).toContain('<a href=\\"https://example.com/x\\">cart</a>');
    const post = buttons(r.g.view(msg)).find((b: any) => b.onClick.action);
    expect(post.onClick.action).toEqual({ function: "corev_post", parameters: [{ key: "review_id", value: "rev-1" }] });
    expect(buttons(r.g.view(msg)).find((b: any) => b.onClick.openLink).onClick.openLink.url).toBe("http://corev.localhost:4985/w/acme/reviews/rev-1");

    const res = await r.deliver(r.g.event({ type: "CARD_CLICKED", user: "111", fn: "corev_post", params: { review_id: "rev-1" }, message: msg.name, thread: ev.message.thread.name }));
    expect(res.body).toEqual({});
    await until(() => r.corev.posted.length === 1, 2000, "posted");
    await until(() => r.g.sent.some((m) => m.body.text?.startsWith("Posted to the PR by Ada")), 2000, "note");
  });

  test("private answers in a space are private messages; in a DM, plain messages", async () => {
    const r = await rig();
    await r.deliver(r.g.event({ user: "222", name: "Eve", text: "status" }));
    const p = await until(() => r.g.sent[0], 2000, "private");
    expect(p.body.privateMessageViewer).toEqual({ name: "users/222" });
    expect(p.body.text).toContain("`222`");
    await r.deliver(r.g.event({ user: "111", text: "status", dm: true }));
    const d = await until(() => r.g.sent[1], 2000, "dm");
    expect(d.space).toBe("DM111");
    expect(d.body.privateMessageViewer).toBeUndefined();
  });

  test("Enterprise: the email Google sends matches a member; a viewer's Post is refused privately", async () => {
    const members = { "email:max@acme.dev": member("max", "maintainer"), "333": member("val", "viewer") };
    const r = await rig({ edition: "enterprise", members, config: { project_number: PROJECT_NUMBER, match_email: true } });
    await r.deliver(r.g.event({ user: "444", name: "Max", email: "max@acme.dev", text: "review acme/web#1" }));
    const msg = await until(() => r.g.sent.find((m) => card(m.body)), 2000, "card");
    expect(r.corev.started[0]!.who.id).toBe("max");
    r.corev.finish(r.rt, "rev-1");
    await until(() => buttons(r.g.view(msg)).some((b: any) => b.onClick.action), 2000, "post button");
    await r.deliver(r.g.event({ type: "CARD_CLICKED", user: "333", name: "Val", fn: "corev_post", params: { review_id: "rev-1" } }));
    const no = await until(() => r.g.sent.find((m) => m.body.privateMessageViewer?.name === "users/333"), 2000, "private refusal");
    expect(no.body.text).toContain("you need the review.post permission");
    expect(r.corev.posted.length).toBe(0);
  });
});

describe("rendering and the driver", () => {
  test("validate", async () => {
    const g = await fakeGoogle();
    try {
      expect(googleChatDriver.validate({ project_number: PROJECT_NUMBER, audience: "project" }, { service_account: g.serviceAccount })).toEqual([]);
      expect(googleChatDriver.validate({}, { service_account: "{}" })[0]).toContain("service account");
      expect(googleChatDriver.validate({ project_number: "acme" }, {})[0]).toContain("digits");
      expect(googleChatDriver.validate({ audience: "both" }, {})[0]).toContain("audience");
    } finally {
      g.close();
    }
  });

  test("a plain answer is plain text", () => {
    expect(renderGoogleChat({ text: "Nothing is running right now." })).toEqual({ text: "Nothing is running right now." });
  });
});
