import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import type { Actor } from "../../src/auth/rbac";
import { handleChatHook } from "../../src/integrations/chat/hooks";
import { ChatRuntime } from "../../src/integrations/chat/run";
import { TeamsBot, teamsDriver, teamsText, renderTeams, escTeams } from "../../src/integrations/chat/teams";
import { ChatThreadStore } from "../../src/integrations/chat/threads";
import type { IntegrationRecord, IntegrationStatus } from "../../src/integrations/types";
import { TenantStore } from "../../src/store/tenant";
import { tempHome } from "../helpers";
import { fakeCorev, member, record, testKey, until } from "./bots-helpers";
import { fakeTeams, type FakeTeams, TEAMS_APP_ID, TEAMS_SECRET, TEAMS_TENANT, type TeamsSent } from "./teams-fake";

// The Teams bot against a fake Bot Framework (OpenID metadata, keys, token endpoint and a
// Bot Connector on loopback) with test-signed JWTs, and the chat runtime over a fake corev.
// Activities arrive the way the worker's "chat.hook" hands them over; main's
// /hooks/chat route and the real worker are in bots-e2e.test.ts.

let home: ReturnType<typeof tempHome>;
let store: TenantStore;
beforeAll(() => {
  home = tempHome("corev-teams-");
  store = new TenantStore("acme", randomBytes(32));
});
afterAll(() => {
  store.close();
  home.done();
});

const ADA = { from: "29:ada", aad: randomUUID(), name: "Ada" };
const VAL = { from: "29:val", aad: randomUUID(), name: "Val" };
const MAX = { from: "29:max", aad: randomUUID(), name: "Max" };

interface Rig {
  t: FakeTeams;
  bot: TeamsBot;
  rt: ChatRuntime;
  corev: ReturnType<typeof fakeCorev>;
  statuses: Omit<IntegrationStatus, "at">[];
  rec: IntegrationRecord;
  /** POSTs an activity as Teams would, with a token (a good one unless given). */
  deliver(activity: unknown, token?: string | null): Promise<{ status: number; body?: any }>;
}
const rigs: Rig[] = [];

async function rig(o: { edition?: "personal" | "enterprise"; members?: Record<string, Actor>; config?: Record<string, unknown>; tenantId?: string } = {}): Promise<Rig> {
  const t = await fakeTeams({ members: { [ADA.from]: { aad: ADA.aad, upn: "ada@acme.dev" }, [MAX.from]: { aad: MAX.aad, email: "max@acme.dev", upn: "max@acme.onmicrosoft.com" } } });
  const corev = fakeCorev(o.edition ?? "personal", o.members);
  const rt = new ChatRuntime(corev.deps, () => new ChatThreadStore(store), { editEveryMs: 0 });
  const statuses: Omit<IntegrationStatus, "at">[] = [];
  const rec = record("teams", o.config ?? { app_id: TEAMS_APP_ID, allow: [ADA.aad] });
  const bot = new TeamsBot({ record: rec, appId: TEAMS_APP_ID, password: TEAMS_SECRET, tenantId: o.tenantId, base: t.base, runtime: rt, setStatus: (s) => statuses.push(s), endpoint: `https://corev.acme.dev/hooks/chat/acme/${rec.id}`, kv: store });
  await bot.start();
  const deliver = (a: unknown, token: string | null = t.token()) => handleChatHook({ integration: rec.id, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: JSON.stringify(a) });
  const r = { t, bot, rt, corev, statuses, rec, deliver };
  rigs.push(r);
  return r;
}
afterEach(async () => {
  for (const r of rigs.splice(0)) {
    await r.bot.stop();
    r.t.close();
  }
});

const cardOf = (b: any) => b.attachments?.[0]?.content;
const texts = (b: any) => JSON.stringify(cardOf(b)?.body ?? b.text);

describe("inbound activities", () => {
  test("ready: the status names the messaging endpoint", async () => {
    const { statuses, rec } = await rig();
    expect(statuses.at(-1)).toEqual({ state: "connected", detail: `Ready: Teams sends messages to https://corev.acme.dev/hooks/chat/acme/${rec.id}` });
  });

  test("tokens that aren't Bot Framework's for this bot are refused before anything else", async () => {
    const r = await rig();
    const a = r.t.activity({ ...ADA, text: "review acme/web#1" });
    expect((await r.deliver(a, null)).status).toBe(401);
    expect((await r.deliver(a, r.t.token({}, testKey("bf-1")))).body.error).toBe("bad signature");
    expect((await r.deliver(a, r.t.token({ aud: randomUUID() }))).body.error).toBe("meant for someone else (audience)");
    expect((await r.deliver(a, r.t.token({ iss: "https://evil.example" }))).body.error).toContain("unexpected issuer");
    expect((await r.deliver(a, r.t.token({ exp: Math.floor(Date.now() / 1000) - 3600 }))).body.error).toBe("expired");
    expect((await r.deliver(a, r.t.token({ serviceurl: "https://smba.trafficmanager.net/amer/" }))).body.error).toBe("the token is for another service URL");
    expect((await r.deliver({ ...a, channelId: "slack" })).body.error).toBe("the key isn't endorsed for this channel");
    await Bun.sleep(50);
    expect(r.corev.started.length).toBe(0);
    expect(r.t.sent.length).toBe(0);
  });

  test("an activity delivered twice (a retry or a replay) is handled once", async () => {
    const r = await rig();
    const a = r.t.activity({ ...ADA, text: "review acme/web#1" });
    expect((await r.deliver(a)).status).toBe(200);
    expect((await r.deliver(a)).status).toBe(200);
    await until(() => r.corev.started.length === 1, 2000, "started");
    await Bun.sleep(80);
    expect(r.corev.started.length).toBe(1);
  });

  test("a bot restricted to one Entra tenant refuses others", async () => {
    const r = await rig({ tenantId: TEAMS_TENANT });
    expect((await r.deliver(r.t.activity({ ...ADA, text: "status", tenant: randomUUID() }))).status).toBe(403);
    expect((await r.deliver(r.t.activity({ ...ADA, text: "status" }))).status).toBe(200);
  });
});

describe("a review from Teams", () => {
  test("mention → an Adaptive Card in the thread → updated live → done → Post to PR (Action.Submit)", async () => {
    const r = await rig();
    const a = r.t.activity({ ...ADA, text: 'review <a href="https://github.com/acme/web/pull/7">https://github.com/acme/web/pull/7</a>&nbsp;quick' });
    await r.deliver(a);
    const msg: TeamsSent = await until(() => r.t.sent.find((m) => cardOf(m.body)), 2000, "card");
    expect(r.corev.started[0]!.refs).toEqual(["https://github.com/acme/web/pull/7"]);
    expect(r.corev.started[0]!.options).toEqual({ group: "quick" });
    expect(msg.replyTo).toBe(a.id);
    expect(msg.conversation).toBe(a.conversation.id);
    expect(r.t.state.tokens).toBe(1);
    expect(texts(msg.body)).toContain("Queued");

    r.corev.set(r.rt, "rev-1", { state: "reviewing", runs: [{ node: "s", agent: "Security", state: "running" }] as never });
    await until(() => msg.edits.some((e) => texts(e).includes("Reviewing")), 2000, "progress");
    r.corev.finish(r.rt, "rev-1");
    await until(() => texts(r.t.view(msg)).includes("critical"), 2000, "final");
    const card = cardOf(r.t.view(msg));
    expect(card.body[0].text).toBe("Fix the \\*cart\\* @here \\(https://github.com/acme/web/pull/7\\)");
    expect(texts(r.t.view(msg))).toContain("🔴 1 critical   🟡 1 minor");
    expect(texts(r.t.view(msg))).toContain("[cart](https://example.com/x)");
    expect(texts(r.t.view(msg))).toContain("&lt;script>");
    const submit = card.actions.find((x: any) => x.type === "Action.Submit");
    expect(submit).toEqual({ type: "Action.Submit", title: "Post to PR", style: "positive", data: { corev: "corev_post", review_id: "rev-1" } });
    expect(card.actions.find((x: any) => x.type === "Action.OpenUrl").url).toBe("http://corev.localhost:4985/w/acme/reviews/rev-1");

    // Action.Submit comes back as a message with `value`.
    await r.deliver(r.t.activity({ ...ADA, value: submit.data, replyToId: msg.id }));
    await until(() => r.corev.posted.length === 1, 2000, "posted");
    await until(() => r.t.sent.some((m) => m.body.text?.startsWith("Posted to the PR by Ada")), 2000, "note");
  });

  test("Action.Execute invokes are answered at once and handled too", async () => {
    const r = await rig();
    await r.deliver(r.t.activity({ ...ADA, text: "review acme/web#1" }));
    await until(() => r.t.sent.length, 2000, "card");
    r.corev.finish(r.rt, "rev-1");
    const res = await r.deliver({ ...r.t.activity({ ...ADA }), type: "invoke", name: "adaptiveCard/action", value: { action: { type: "Action.Execute", verb: "post", data: { corev: "corev_post", review_id: "rev-1" } } } });
    expect(res.body).toEqual({ statusCode: 200, type: "application/vnd.microsoft.activity.message", value: "On it." });
    await until(() => r.corev.posted.length === 1, 2000, "posted");
  });

  test("Enterprise: a viewer's Post is refused in a private 1:1 chat; members are matched by Entra UPN", async () => {
    const members = { "email:ada@acme.dev": member("ada", "maintainer"), [VAL.aad]: member("val", "viewer") };
    const r = await rig({ edition: "enterprise", members, config: { app_id: TEAMS_APP_ID, match_email: true } });
    await r.deliver(r.t.activity({ ...ADA, text: "review acme/web#1" }));
    const msg = await until(() => r.t.sent.find((m) => cardOf(m.body)), 2000, "card");
    expect(r.corev.asked.find((x) => x.id === ADA.aad)).toEqual({ id: ADA.aad, email: "ada@acme.dev", verified: true });
    r.corev.finish(r.rt, "rev-1");
    await until(() => cardOf(r.t.view(msg)).actions?.some((x: any) => x.type === "Action.Submit"), 2000, "post button");
    await r.deliver(r.t.activity({ ...VAL, value: { corev: "corev_post", review_id: "rev-1" } }));
    await until(() => r.t.conversations.length === 1, 2000, "1:1 chat");
    expect(r.t.conversations[0]!.body.members).toEqual([{ id: VAL.from }]);
    expect(r.t.conversations[0]!.body.tenantId).toBe(TEAMS_TENANT);
    const dm = await until(() => r.t.sent.find((m) => m.conversation === r.t.conversations[0]!.id), 2000, "private refusal");
    expect(dm.body.text).toContain("you need the review.post permission");
    expect(r.corev.posted.length).toBe(0);
  });

  test("strangers are answered privately with their Entra object id; a 1:1 chat needs no mention", async () => {
    const r = await rig();
    await r.deliver(r.t.activity({ ...MAX, text: "status" }));
    const dm = await until(() => r.t.sent.find((m) => m.conversation.startsWith("a:1on1")), 2000, "private");
    expect(dm.body.text).toContain(`\`${MAX.aad}\``);
    await r.deliver(r.t.activity({ ...ADA, text: "status", channel: false }));
    const p = await until(() => r.t.sent.find((m) => m.conversation === `a:personal-${ADA.aad}`), 2000, "1:1 reply");
    expect(p.body.text).toBe("Nothing is running right now.");
  });
});

describe("rendering and the driver", () => {
  test("Teams text: mentions dropped, links unwrapped, entities decoded", () => {
    expect(teamsText('<at>corev</at> review <a href="https://x/pull/1">x</a> &amp; <b>deep</b>')).toBe("review  https://x/pull/1  & deep");
    expect(renderTeams({ text: "Nothing is running right now." })).toEqual({ type: "message", textFormat: "plain", text: "Nothing is running right now." });
    expect(escTeams("[a](b) *c*")).toBe("\\[a\\]\\(b\\) \\*c\\*");
  });

  test("validate", () => {
    expect(teamsDriver.validate({ app_id: TEAMS_APP_ID, public_url: "https://corev.acme.dev" }, { app_password: TEAMS_SECRET })).toEqual([]);
    expect(teamsDriver.validate({ app_id: "nope" }, {})[0]).toContain("GUID");
    expect(teamsDriver.validate({ tenant_id: "x" }, {})[0]).toContain("tenant id");
    expect(teamsDriver.validate({}, { app_password: "short" })[0]).toContain("client secret");
  });
});
