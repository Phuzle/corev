import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { type Actor, ROLE_PERMS } from "../../src/auth/rbac";
import { HttpError } from "../../src/exec";
import { type ChatDescription, inChannels, type SentMessage } from "../../src/integrations/chat/descriptions";
import { ChatRuntime, type ChatDeps } from "../../src/integrations/chat/run";
import { ChatThreadStore } from "../../src/integrations/chat/threads";
import { SlackBot } from "../../src/integrations/slack/bot";
import { describeValue } from "../../src/integrations/slack/render";
import type { IntegrationRecord } from "../../src/integrations/types";
import { TenantStore } from "../../src/store/tenant";
import { tempHome } from "../helpers";
import { APP_TOKEN, BOT_TOKEN, fakeSlack, until } from "./slack-fake";

// A drafted PR description in Slack: which channels get it, and who can apply it from there.

const REF = "github.com/acme/web#7";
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
let stop: (() => Promise<void>) | null = null;
afterEach(async () => {
  await stop?.();
  stop = null;
});

const member = (id: string, role: keyof typeof ROLE_PERMS): Actor => ({ kind: "user", id, name: `${id}@acme.dev`, role, perms: [...ROLE_PERMS[role]] });

async function rig() {
  const slack = await fakeSlack({ users: { U1: { name: "Ada" }, U2: { name: "Val" } } });
  const d: ChatDescription = { ref: REF, provider: "github", state: "waiting", title: "Fix <the> cart", url: null, text: "corev's part\n<!channel>", updated_at: 1000, replacing: false, by: null };
  let sent: SentMessage[] = [];
  const applied: { who: string; ref: string; seen: number }[] = [];
  const members: Record<string, Actor> = { U1: member("ada", "maintainer"), U2: member("val", "viewer") };
  const deps = {
    edition: "enterprise",
    member: async (u: { id: string }) => members[u.id] ?? null,
    url: (p: string) => `http://corev.localhost:4985${p}`,
    ws: () => "acme",
    audit() {},
    descriptions: {
      get: async () => ({ ...d }),
      async apply(who: Actor, ref: string, seen: number) {
        if (!who.perms.includes("review.edit_description")) throw new HttpError(403, "you need the review.edit_description permission");
        if (seen !== d.updated_at) throw new HttpError(409, "there is a newer draft: look at it before you apply it");
        applied.push({ who: who.id, ref, seen });
      },
      messages: async () => sent,
      setMessages: async (_r: string, m: SentMessage[]) => void (sent = m),
    },
  } as unknown as ChatDeps;
  const rt = new ChatRuntime(deps, () => new ChatThreadStore(store), { editEveryMs: 0 });
  const rec: IntegrationRecord = { id: `slack-${randomBytes(3).toString("hex")}`, kind: "slack", name: "Slack", enabled: true, config: { channels: { C0WEB: { repos: ["acme/web"] }, C0API: { repos: ["acme/api"] } } }, secrets: [], status: { state: "off", at: 0 }, created_at: 0, updated_at: 0 };
  let up = false;
  const bot = new SlackBot({ record: rec, botToken: BOT_TOKEN, appToken: APP_TOKEN, base: slack.base, runtime: rt, setStatus: (s) => void (up = s.state === "connected"), socket: { minBackoffMs: 20, maxBackoffMs: 80, helloTimeoutMs: 1000 } });
  stop = async () => {
    await bot.stop();
    slack.close();
  };
  await bot.start();
  await until(() => up, 3000, "connected");
  return { slack, rt, d, applied, sent: () => sent };
}

test("a waiting draft goes to the repo's channel, once, and stays current there", async () => {
  const { slack, rt, d, sent } = await rig();
  rt.described(REF);
  await rt.settle();
  const [msg, ...more] = slack.sent("message");
  expect(more).toEqual([]);
  expect(msg!.channel).toBe("C0WEB");
  const blocks = JSON.stringify(slack.view(msg!).blocks);
  // Text from a PR can't ping a channel or make a link.
  expect(blocks).toContain("Fix &lt;the&gt; cart (acme/web#7)");
  expect(blocks).toContain("&lt;!channel&gt;");
  expect(blocks).toContain(`"value":"1000|${REF}"`);

  expect(blocks).toContain("The text around it stays as it is.");

  d.updated_at = 2000;
  d.text = "Rewritten";
  // Now it would take a person's words away: the message and the button say so.
  d.replacing = true;
  rt.described(REF);
  await rt.settle();
  expect(slack.sent("message").length).toBe(1);
  expect(JSON.stringify(slack.view(msg!).blocks)).toContain("what they left there is replaced");
  expect(JSON.stringify(slack.view(msg!).blocks)).toContain(`2000|${REF}`);

  Object.assign(d, { state: "applied", by: "maya" });
  rt.described(REF);
  await rt.settle();
  expect(slack.view(msg!).text).toContain("Description applied by maya");
  expect(JSON.stringify(slack.view(msg!).blocks)).not.toContain("corev_describe");
  expect(sent()).toEqual([]);
});

test("applying from Slack needs review.edit_description, and the newest draft", async () => {
  const { slack, rt, d, applied } = await rig();
  rt.described(REF);
  await rt.settle();
  const msg = slack.sent("message")[0]!;
  slack.click("U2", msg, `1000|${REF}`, "corev_describe");
  const no = await until(() => slack.sent("ephemeral").find((p) => p.user === "U2"), 2000, "refusal");
  expect(no.text).toContain("you need the review.edit_description permission");
  slack.click("U9", msg, `1000|${REF}`, "corev_describe");
  expect((await until(() => slack.sent("ephemeral").find((p) => p.user === "U9"), 2000, "unknown")).text).toContain("@corev link");
  d.updated_at = 2000;
  slack.click("U1", msg, `1000|${REF}`, "corev_describe");
  expect((await until(() => slack.sent("ephemeral").find((p) => p.user === "U1"), 2000, "stale")).text).toContain("newer draft");
  expect(applied).toEqual([]);
  slack.click("U1", msg, `2000|${REF}`, "corev_describe");
  await until(() => slack.sent("message").find((p) => p.text.startsWith("Applied to the PR by Ada")), 2000, "applied");
  expect(applied).toEqual([{ who: "ada", ref: REF, seen: 2000 }]);
});

test("channels: a bare name is GitHub's; other hosts are named in full", () => {
  const c = { A: { repos: ["acme/web"] }, B: { repos: ["gitlab.com/acme/web"] }, C: {} };
  expect(inChannels(c, { ref: REF, provider: "github" })).toEqual(["A"]);
  expect(inChannels(c, { ref: "gitlab.com/acme/web!7", provider: "gitlab" })).toEqual(["B"]);
  expect(describeValue("rev-1")).toBeNull();
});
