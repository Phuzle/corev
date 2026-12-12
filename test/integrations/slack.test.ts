import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { type Actor, can, PERMS, ROLE_PERMS } from "../../src/auth/rbac";
import { HttpError } from "../../src/exec";
import { ChatRuntime, type ChatDeps } from "../../src/integrations/chat/run";
import { ChatThreadStore } from "../../src/integrations/chat/threads";
import { SlackBot } from "../../src/integrations/slack/bot";
import { slackManifest, slackManifestUrl } from "../../src/integrations/slack/manifest";
import { mrkdwn, renderSlack } from "../../src/integrations/slack/render";
import { slackDriver } from "../../src/integrations/slack";
import type { IntegrationRecord, IntegrationStatus } from "../../src/integrations/types";
import type { Job } from "../../src/review";
import { TenantStore } from "../../src/store/tenant";
import { tempHome } from "../helpers";
import { APP_TOKEN, BOT_TOKEN, BOT_USER, fakeSlack, type FakeSlack, type Posted, until } from "./slack-fake";

// The Slack bot against a fake Slack (Web API + Socket Mode on loopback), with the chat
// runtime over a fake corev (reviews, members, posting), in this process.
// The real worker path is in slack-e2e.test.ts and slack.ent.ts.

let home: ReturnType<typeof tempHome>;
let store: TenantStore;
beforeAll(() => {
  home = tempHome("corev-slack-");
  store = new TenantStore("acme", randomBytes(32));
});
afterAll(() => {
  store.close();
  home.done();
});

const member = (id: string, role: keyof typeof ROLE_PERMS, repos?: string[]): Actor => ({ kind: "user", id, name: `${id}@acme.dev`, role, perms: [...ROLE_PERMS[role]], ...(repos ? { repos } : {}) });

/** A corev with reviews in memory: start() queues one; the test moves it along. */
function fakeCorev(edition: "personal" | "enterprise", members: Record<string, Actor> = {}) {
  const jobs = new Map<string, Job>();
  const started: { who: Actor; refs: string[]; options: { group?: string } }[] = [];
  const posted: { who: string; id: string }[] = [];
  const links: string[] = [];
  let n = 0;
  const f = {
    jobs,
    started,
    posted,
    links,
    autopostAllowed: true,
    startError: null as Error | null,
    deps: null as unknown as ChatDeps,
    /** Moves a review along and tells the runtime, as the worker's emit does. */
    set(rt: ChatRuntime, id: string, patch: Partial<Job>) {
      Object.assign(jobs.get(id)!, patch);
      rt.changed(id);
    },
  };
  const keyOf = (c: Job["changes"][number]) => `github:${c.repo}`;
  f.deps = {
    edition,
    member: async (u) => members[u.id] ?? null,
    async start(who, refs, options) {
      if (f.startError) throw f.startError;
      for (const r of refs) if (edition === "enterprise" && !can(who, "review.run", `github:${r.replace(/#\d+$/, "")}`)) throw new HttpError(403, who.perms.includes("review.run") ? `github:${r.replace(/#\d+$/, "")} isn't in your teams' repos` : "you need the review.run permission");
      started.push({ who, refs, options });
      const id = `rev-${++n}`;
      const job = {
        id,
        ws: "acme",
        title: refs.length > 1 ? `Bundle of ${refs.length}` : `Fix the cart (${refs[0]})`,
        state: "queued",
        created: Date.now(),
        progress: 0,
        model: "mock/mock",
        notes: [],
        error: null,
        summary: "",
        findings: [],
        runs: [],
        changes: refs.map((r) => ({ ref: r, provider: "github", repo: r.replace(/#\d+$/, ""), can_post: true, summary: "" })),
      } as unknown as Job;
      jobs.set(id, job);
      return job;
    },
    review: (id) => jobs.get(id),
    running: () => [...jobs.values()].filter((j) => j.state !== "done").map((j) => ({ id: j.id, title: j.title, state: j.state })),
    mayPost: (who, job) => edition !== "enterprise" || job.changes.every((c) => can(who, "review.post", keyOf(c))),
    async postBlocked(who, job) {
      if (edition === "enterprise" && !job.changes.every((c) => can(who, "review.post", keyOf(c)))) return "you need the review.post permission";
      return f.autopostAllowed ? null : "posting without a person approving it isn't allowed by policy";
    },
    async post(who, id) {
      const j = jobs.get(id)!;
      if (edition === "enterprise" && !j.changes.every((c) => can(who, "review.post", keyOf(c)))) throw new HttpError(403, "you need the review.post permission");
      if (j.changes.every((c) => c.posted)) throw new Error("nothing left to post");
      for (const c of j.changes) c.posted = { url: `https://github.com/${c.repo}/pull/1#review`, at: Date.now(), inline: 1, failed: 0, by: who.name };
      posted.push({ who: who.id, id });
      return j.changes.map((c) => c.posted!.url!);
    },
    async link(u) {
      links.push(u.id);
      return { url: `http://corev.localhost:4985/w/acme/link/chat/tok-${u.id}`, expires_at: Date.now() + 900_000 };
    },
    unlink: async () => 1,
    url: (p) => `http://corev.localhost:4985${p}`,
    ws: () => "acme",
    audit() {},
  };
  return f;
}

const record = (config: Record<string, unknown> = {}): IntegrationRecord => ({ id: `slack-${randomBytes(3).toString("hex")}`, kind: "slack", name: "Slack", enabled: true, config, secrets: ["bot_token", "app_token"], status: { state: "off", at: 0 }, created_at: 0, updated_at: 0 });

interface Rig {
  slack: FakeSlack;
  bot: SlackBot;
  rt: ChatRuntime;
  corev: ReturnType<typeof fakeCorev>;
  statuses: Omit<IntegrationStatus, "at">[];
  rec: IntegrationRecord;
}
const rigs: Rig[] = [];

async function rig(o: { edition?: "personal" | "enterprise"; config?: Record<string, unknown>; members?: Record<string, Actor>; rate?: { count: number; windowMs: number }; users?: NonNullable<Parameters<typeof fakeSlack>[0]>["users"]; connect?: boolean } = {}): Promise<Rig> {
  const slack = await fakeSlack({ users: o.users ?? { U1: { name: "Ada" }, U2: { name: "Val" } } });
  const corev = fakeCorev(o.edition ?? "personal", o.members);
  const rt = new ChatRuntime(corev.deps, () => new ChatThreadStore(store), { editEveryMs: 0, ...(o.rate ? { rate: o.rate } : {}) });
  const statuses: Omit<IntegrationStatus, "at">[] = [];
  const rec = record(o.config ?? { allow: ["U1"] });
  const bot = new SlackBot({ record: rec, botToken: BOT_TOKEN, appToken: APP_TOKEN, base: slack.base, runtime: rt, setStatus: (s) => statuses.push(s), socket: { minBackoffMs: 20, maxBackoffMs: 80, helloTimeoutMs: 1000 } });
  const r = { slack, bot, rt, corev, statuses, rec };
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
    r.slack.close();
  }
});

const blockText = (blocks: any[]) => JSON.stringify(blocks);
const buttons = (blocks: any[]) => (blocks.find((b) => b.type === "actions")?.elements ?? []) as any[];

describe("Socket Mode", () => {
  test("connects with the app token, checks the bot token, says who it is", async () => {
    const { slack, statuses } = await rig();
    expect(slack.calls.find((c) => c.method === "auth.test")!.token).toBe(BOT_TOKEN);
    expect(slack.calls.find((c) => c.method === "apps.connections.open")!.token).toBe(APP_TOKEN);
    expect(statuses.at(-1)).toEqual({ state: "connected", detail: "Connected as @corev in Acme (Socket Mode)" });
    expect(slack.connected()).toBe(1);
  });

  test("acks every envelope, even ones it doesn't handle", async () => {
    const { slack } = await rig();
    const ids = [slack.push("events_api", { event_id: "Ev-x", event: { type: "reaction_added", user: "U1" } }), slack.push("something_new", {}), slack.dm("U1", "help")];
    await until(() => ids.every((id) => slack.acks.includes(id)), 2000, "acks");
  });

  test("reconnects at once when Slack asks, and with backoff when the socket drops", async () => {
    const { slack, statuses, bot } = await rig();
    slack.disconnect("refresh_requested");
    await until(() => slack.state.opens === 2 && slack.connected() === 1, 3000, "reconnect after disconnect");
    expect(statuses.some((s) => s.state === "connecting" && /reconnecting: Slack asked to reconnect \(refresh_requested\)/.test(s.detail ?? ""))).toBe(true);
    slack.drop();
    await until(() => slack.state.opens === 3 && slack.connected() === 1, 3000, "reconnect after drop");
    expect(statuses.some((s) => s.state === "connecting" && /reconnecting in \d+ s/.test(s.detail ?? ""))).toBe(true);
    expect(statuses.at(-1)!.state).toBe("connected");
    expect(bot.connections).toBe(3);
    // Still works after reconnecting.
    slack.dm("U1", "help");
    await until(() => slack.last()?.text.includes("Here's what I can do"), 2000, "reply after reconnect");
  });

  test("retries a failed open with backoff; stops on a token Slack refuses", async () => {
    const a = await rig({ connect: false });
    a.slack.state.openErrors.push("internal_error", "internal_error");
    await a.bot.start();
    await until(() => a.statuses.at(-1)?.state === "connected", 3000, "connected after retries");
    expect(a.statuses.filter((s) => s.state === "connecting" && /internal_error/.test(s.detail ?? "")).length).toBe(2);

    const b = await rig({ connect: false });
    b.slack.state.openErrors.push("invalid_auth");
    await b.bot.start();
    await until(() => b.statuses.at(-1)?.state === "error", 3000, "error");
    expect(b.statuses.at(-1)!.detail).toContain("invalid_auth");
    await Bun.sleep(150);
    expect(b.slack.state.opens).toBe(0);
  });

  test("Socket Mode turned off for the app (link_disabled) stops with an error", async () => {
    const { slack, statuses } = await rig();
    slack.disconnect("link_disabled");
    await until(() => statuses.at(-1)?.state === "error", 2000, "error");
    expect(statuses.at(-1)!.detail).toContain("Socket Mode is turned off");
    await Bun.sleep(100);
    expect(slack.state.opens).toBe(1);
  });

  test("a retried event is handled once; the bot's own and edited messages are ignored", async () => {
    const { slack, corev } = await rig();
    slack.mention("U1", "review acme/web#1", { eventId: "EvSame" });
    slack.mention("U1", "review acme/web#1", { eventId: "EvSame" });
    slack.event({ type: "app_mention", user: BOT_USER, text: "review acme/web#2", channel: "C0WEB" });
    slack.event({ type: "message", channel_type: "im", user: "U1", subtype: "message_changed", text: "review acme/web#3", channel: "D0DM" });
    await until(() => slack.acks.length >= 4, 2000, "acks");
    await Bun.sleep(100);
    expect(corev.started.map((s) => s.refs)).toEqual([["acme/web#1"]]);
  });
});

describe("a review from Slack", () => {
  test("mention → started in the thread → edited live → done with counts, summary, tokens and buttons", async () => {
    const { slack, corev, rt } = await rig();
    slack.mention("U1", "review <https://github.com/acme/web/pull/7|acme/web#7> deep");
    const msg = await until(() => slack.sent("message")[0], 2000, "started message");
    expect(corev.started[0]!.refs).toEqual(["https://github.com/acme/web/pull/7"]);
    expect(corev.started[0]!.options).toEqual({ group: "deep" });
    expect(msg.thread_ts).toBeTruthy(); // in the mention's thread
    expect(msg.text).toContain("Review queued");
    expect(blockText(msg.blocks)).toContain("http://corev.localhost:4985/w/acme/reviews/rev-1");
    expect(buttons(msg.blocks).map((b) => b.text.text)).toEqual(["Open in corev"]);

    corev.set(rt, "rev-1", {
      state: "reviewing",
      runs: [
        { node: "sec", agent: "Security", state: "running" },
        { node: "perf#1", agent: "Performance", state: "done" },
        { node: "perf#2", agent: "Performance", state: "running" },
      ] as Job["runs"],
    });
    await rt.settle();
    const live = slack.view(msg);
    expect(live.text).toContain("Reviewing Fix the cart");
    expect(live.text).toContain("1 of 3 agents done");
    expect(blockText(live.blocks)).toContain("Security · running");
    expect(blockText(live.blocks)).toContain("Performance · running 1/2");

    corev.set(rt, "rev-1", {
      state: "done",
      summary: "**Risky**: the cart total <b>overflows</b>.",
      usage: { input_tokens: 12_000, output_tokens: 400 },
      findings: [
        { id: "f1", severity: "critical", change: 0 },
        { id: "f2", severity: "minor", change: 0 },
        { id: "f3", severity: "minor", change: 0, state: "rejected" },
      ] as unknown as Job["findings"],
    });
    await rt.settle();
    const done = slack.view(msg);
    expect(done.text).toContain("Review done: Fix the cart");
    expect(done.text).toContain("1 critical, 1 minor");
    const b = blockText(done.blocks);
    expect(b).toContain(":red_circle: 1 critical");
    expect(b).toContain("*Risky*: the cart total &lt;b&gt;overflows&lt;/b&gt;.");
    expect(b).toContain("12.4k tokens");
    expect(buttons(done.blocks).map((x) => [x.action_id, x.text.text])).toEqual([
      ["corev_post", "Post to PR"],
      ["corev_open_1", "Open in corev"],
    ]);
    // A later save of a finished review doesn't edit it again.
    const edits = msg.updates.length;
    corev.set(rt, "rev-1", { title: "Renamed" });
    await rt.settle();
    expect(msg.updates.length).toBe(edits);
  });

  test("Post to PR: refused without review.post, posted with it, then the button is gone", async () => {
    const { slack, corev, rt } = await rig({
      edition: "enterprise",
      config: {},
      members: { U1: member("u-ada", "reviewer"), U2: member("u-val", "viewer"), U3: member("u-sam", "reviewer", ["github:other/*"]) },
    });
    // The viewer can't start one at all.
    slack.mention("U2", "review acme/web#9");
    const refusal = await until(() => slack.sent("ephemeral").find((p) => p.user === "U2"), 2000, "refusal");
    expect(refusal.text).toContain("I can't start that review: you need the review.run permission");

    slack.mention("U1", "review acme/web#9");
    const msg = await until(() => slack.sent("message")[0], 2000, "started");
    corev.set(rt, "rev-1", { state: "done", summary: "Fine.", findings: [] });
    await rt.settle();
    expect(buttons(slack.view(msg).blocks)[0].action_id).toBe("corev_post");

    // Someone without review.post (and someone whose teams don't cover the repo) clicks.
    slack.click("U2", msg, "rev-1");
    const no = await until(() => slack.sent("ephemeral").find((p) => p.user === "U2" && p.text.includes("post")), 2000, "post refusal");
    expect(no.text).toContain("I can't post that review: you need the review.post permission");
    slack.click("U3", msg, "rev-1");
    await until(() => slack.sent("ephemeral").some((p) => p.user === "U3"), 2000, "post refusal 2");
    // Someone unknown clicks.
    slack.click("U9", msg, "rev-1");
    const who = await until(() => slack.sent("ephemeral").find((p) => p.user === "U9"), 2000, "unknown clicker");
    expect(who.text).toContain("@corev link");
    expect(corev.posted).toEqual([]);

    slack.click("U1", msg, "rev-1");
    const ok = await until(() => slack.sent("message").find((p) => p.text.startsWith("Posted to the PR by")), 2000, "posted");
    expect(ok.text).toContain("Posted to the PR by Ada: https://github.com/acme/web/pull/1#review");
    expect(ok.thread_ts).toBe(msg.thread_ts);
    expect(corev.posted).toEqual([{ who: "u-ada", id: "rev-1" }]);
    const after = slack.view(msg);
    expect(blockText(after.blocks)).toContain("posted to the PR");
    expect(buttons(after.blocks).map((x) => x.action_id)).toEqual(["corev_open_0"]);
  });

  test("the card has no Post button when the asker can't post", async () => {
    const { slack, corev, rt } = await rig({ edition: "enterprise", config: {}, members: { U1: { ...member("u-run", "reviewer"), perms: member("u-run", "reviewer").perms.filter((p) => p !== "review.post") } } });
    slack.mention("U1", "review acme/web#2");
    const msg = await until(() => slack.sent("message")[0], 2000, "started");
    corev.set(rt, "rev-1", { state: "done", summary: "ok", findings: [] });
    await rt.settle();
    expect(buttons(slack.view(msg).blocks).map((x) => x.action_id)).toEqual(["corev_open_0"]);
  });

  test("`post` posts when done if allowed; otherwise the card says why not", async () => {
    const { slack, corev, rt } = await rig();
    slack.mention("U1", "review acme/web#3 post");
    const msg = await until(() => slack.sent("message")[0], 2000, "started");
    expect(msg.text).toContain("Posts to the PR when done.");
    corev.set(rt, "rev-1", { state: "done", summary: "ok", findings: [] });
    await rt.settle();
    expect(corev.posted).toEqual([{ who: "personal", id: "rev-1" }]);
    expect(slack.view(msg).text).toContain("Posted to the PR: https://github.com/acme/web/pull/1#review");

    corev.autopostAllowed = false;
    slack.mention("U1", "review acme/web#4 post");
    const msg2 = await until(() => slack.sent("message")[1], 2000, "second");
    expect(msg2.text).toContain("Won't post when done: posting without a person approving it isn't allowed by policy");
    corev.set(rt, "rev-2", { state: "done", summary: "ok", findings: [] });
    await rt.settle();
    expect(corev.posted.length).toBe(1);
    expect(buttons(slack.view(msg2).blocks)[0].action_id).toBe("corev_post");
  });

  test("several links make one bundle; a failed start says why", async () => {
    const { slack, corev } = await rig();
    slack.mention("U1", "review https://github.com/acme/web/pull/1 https://github.com/acme/api/pull/2");
    await until(() => corev.started.length === 1, 2000, "bundle");
    expect(corev.started[0]!.refs).toEqual(["https://github.com/acme/web/pull/1", "https://github.com/acme/api/pull/2"]);
    expect((await until(() => slack.sent("message")[0], 2000, "msg")).text).toContain("Bundle of 2");

    corev.startError = new HttpError(429, "the daily token limit is used up");
    slack.mention("U1", "review acme/web#5");
    expect((await until(() => slack.last("ephemeral"), 2000, "refusal")).text).toBe("I can't start that review: the daily token limit is used up");
  });

  test("a channel's default repos and agent group", async () => {
    const { slack, corev } = await rig({ config: { allow: ["U1"], channels: { C0PAY: { repos: ["acme/payments"], group: "deep" } } } });
    slack.mention("U1", "review #42 and #43", { channel: "C0PAY" });
    await until(() => corev.started.length === 1, 2000, "started");
    expect(corev.started[0]).toMatchObject({ refs: ["acme/payments#42", "acme/payments#43"], options: { group: "deep" } });
    // A group in the command wins; other channels have no defaults.
    slack.mention("U1", "review #44 quick", { channel: "C0PAY" });
    await until(() => corev.started.length === 2, 2000, "second");
    expect(corev.started[1]!.options).toEqual({ group: "quick" });
    slack.mention("U1", "review #45", { channel: "C0WEB" });
    expect((await until(() => slack.last("ephemeral"), 2000, "which PR")).text).toContain("Which pull request?");
  });
});

describe("who may use it", () => {
  test("Personal: only the allowlist; others are told their user ID", async () => {
    const { slack, corev } = await rig({ config: { allow: ["u1"] } });
    slack.mention("U2", "review acme/web#1");
    const no = await until(() => slack.last("ephemeral"), 2000, "refusal");
    expect(no.user).toBe("U2");
    expect(no.text).toContain("not on this bot's allowlist");
    expect(no.text).toContain("`U2`");
    expect(corev.started).toEqual([]);
    // Allowlist ids match case-insensitively.
    slack.mention("U1", "status");
    expect((await until(() => slack.sent("ephemeral").find((p) => p.user === "U1"), 2000, "status")).text).toBe("Nothing is running right now.");
    // link is an Enterprise thing.
    slack.mention("U1", "link");
    expect((await until(() => slack.sent("ephemeral").find((p) => p.user === "U1" && p.text.includes("allowlist")), 2000, "link")).text).toContain("Yours is `U1`");
  });

  test("Enterprise: unknown users are told how to link; link sends a private link", async () => {
    const { slack, corev } = await rig({ edition: "enterprise", config: {} });
    slack.mention("U2", "status");
    expect((await until(() => slack.last("ephemeral"), 2000, "unknown")).text).toContain("Say `@corev link`");
    slack.mention("U2", "link");
    const l = await until(() => slack.sent("ephemeral").find((p) => p.text.includes("Open this link")), 2000, "link");
    expect(l.user).toBe("U2");
    expect(l.text).toContain("http://corev.localhost:4985/w/acme/link/chat/tok-U2");
    expect(buttons(l.blocks)[0].url).toBe("http://corev.localhost:4985/w/acme/link/chat/tok-U2");
    expect(corev.links).toEqual(["U2"]);
  });

  test("Enterprise email matching asks Slack for the verified email only when it's on", async () => {
    const seen: (string | undefined)[] = [];
    const r = await rig({ edition: "enterprise", config: { match_email: true }, users: { U1: { name: "Ada", email: "ada@acme.dev", confirmed: true }, U2: { name: "Val", email: "val@acme.dev", confirmed: false } } });
    const inner = r.corev.deps.member;
    r.corev.deps.member = async (u, match) => {
      seen.push(match && u.emailVerified ? u.email : undefined);
      return inner(u, match);
    };
    r.slack.mention("U1", "status");
    r.slack.mention("U2", "status");
    await until(() => seen.length === 2, 2000, "lookups");
    expect(seen.sort()).toEqual(["ada@acme.dev", undefined]);
  });

  test("commands are rate-limited per user", async () => {
    const { slack } = await rig({ rate: { count: 2, windowMs: 60_000 } });
    for (let i = 0; i < 3; i++) slack.mention("U1", "status");
    const slow = await until(() => slack.sent("ephemeral").find((p) => p.text.startsWith("Slow down")), 2000, "rate limit");
    expect(slow.text).toMatch(/try again in \d+ s/);
    slack.mention("U2", "help"); // someone else isn't limited
    await until(() => slack.sent("ephemeral").some((p) => p.user === "U2"), 2000, "other user");
  });
});

describe("DMs and /corev", () => {
  test("a DM is answered in the DM, without ephemerals", async () => {
    const { slack } = await rig();
    slack.dm("U1", "help");
    const r = await until(() => slack.last(), 2000, "dm reply");
    expect(r.kind).toBe("message");
    expect(r.channel).toBe("D0DM");
    expect(r.text).toContain("@corev review");
  });

  test("/corev status answers privately; in a channel the bot isn't in, through the response URL", async () => {
    const { slack, corev } = await rig();
    slack.slash("U1", "status");
    expect((await until(() => slack.last("ephemeral"), 2000, "slash")).text).toBe("Nothing is running right now.");
    slack.slash("U1", "review acme/web#8", "CNOTIN");
    const r = await until(() => slack.last("response_url"), 2000, "response url");
    expect(r.text).toContain("Review queued");
    expect(corev.started.length).toBe(1);
  });
});

describe("rendering and the manifest", () => {
  test("text from reviews can't make mentions or links", () => {
    expect(mrkdwn("<!channel> & <https://evil.test|click>")).toBe("&lt;!channel&gt; &amp; &lt;https://evil.test|click&gt;");
    expect(mrkdwn("see [docs](https://ok.test/a?b=1&c=2)")).toBe("see <https://ok.test/a?b=1&c=2|docs>");
    const m = renderSlack({ text: "<@U1> hi", private: true });
    expect(m.text).toBe("&lt;@U1&gt; hi");
    expect(JSON.stringify(m.blocks)).not.toContain("<@U1>");
  });

  test("the manifest asks for Socket Mode, the events and scopes the bot uses, and /corev", () => {
    const m = slackManifest();
    expect(m.settings.socket_mode_enabled).toBe(true);
    expect(m.settings.interactivity.is_enabled).toBe(true);
    expect(m.settings.event_subscriptions.bot_events).toEqual(["app_mention", "message.im"]);
    expect(m.oauth_config.scopes.bot).toContain("users:read.email");
    expect(m.features.slash_commands![0]!.command).toBe("/corev");
    expect("slash_commands" in slackManifest({ slashCommand: false }).features).toBe(false);
    const url = new URL(slackManifestUrl(m));
    expect(url.origin + url.pathname).toBe("https://api.slack.com/apps");
    expect(JSON.parse(url.searchParams.get("manifest_json")!)).toEqual(m);
  });

  test("the driver checks token kinds and settings", () => {
    expect(slackDriver.validate({}, { bot_token: BOT_TOKEN, app_token: APP_TOKEN })).toEqual([]);
    expect(slackDriver.validate({}, { bot_token: APP_TOKEN }).join()).toContain("xoxb-");
    expect(slackDriver.validate({}, { app_token: BOT_TOKEN }).join()).toContain("xapp-");
    expect(slackDriver.validate({ allow: ["U 1"] }, {}).join()).toContain("isn't a chat user id");
    expect(slackDriver.validate({ channels: { C1: { repos: ["not a repo"] } } }, {}).join()).toContain("isn't a repo");
    expect(slackDriver.validate({ surprise: 1 }, {}).join()).toContain("isn't a Slack setting");
    expect(slackDriver.validate({ api_base: "ftp://x" }, {}).join()).toContain("http(s)");
    expect(PERMS).toContain("review.post");
  });
});

/** For a quick look at a message while debugging. */
export const show = (p: Posted) => ({ text: p.text, updates: p.updates.map((u) => u.text) });
