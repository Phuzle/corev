import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { HttpError } from "../../src/exec";
import { type Describer, decideDescribe, readsComments } from "../../src/describe/triggers";
import { DESCRIBE_LABEL, DESCRIBE_DEFAULTS, type DescribeConfig } from "../../src/shared/describe";
import { duePolls, MAX_STARTS_PER_POLL, pollRepo, polledRepos } from "../../src/triggers/poller";
import { handleWebhook } from "../../src/triggers/webhook";
import { cfg, fakeHost, pr, tempStore } from "../triggers/helpers";

// Descriptions start from the same host events as reviews, on their own setting.

const KEY = "github:acme/app";
const on = (over: Partial<DescribeConfig> = {}): DescribeConfig => ({ ...DESCRIBE_DEFAULTS, mode: "approval", skill: { source: "repo", name: "s" }, ...over });
const ctx = { provider: "github" as const, allow: ["github:maya"], self: "corev-bot", repo: KEY };
const REF = "github.com/acme/app#1";
const comment = (body: string, author = "maya") => ({ kind: "pr.comment" as const, ref: REF, comment: { body, author } });

describe("one event", () => {
  test("off means off", () => {
    for (const c of [undefined, on({ mode: "off" })]) for (const ev of [{ kind: "pr.opened" as const, ref: REF }, comment("@corev describe"), comment("@corev apply"), { kind: "pr.labeled" as const, ref: REF, label: "corev:describe" }]) expect(decideDescribe(c, ev, ctx)).toBeNull();
  });

  test("opened and new commits, each with its own switch; drafts are skipped", () => {
    expect(decideDescribe(on(), { kind: "pr.opened", ref: REF }, ctx)).toMatchObject({ do: "describe", cause: "open" });
    expect(decideDescribe(on(), { kind: "pr.updated", ref: REF }, ctx)).toMatchObject({ do: "describe", cause: "push" });
    expect(decideDescribe(on({ on_push: false }), { kind: "pr.updated", ref: REF }, ctx)).toBeNull();
    expect(decideDescribe(on(), { kind: "pr.opened", ref: REF, draft: true }, ctx)).toMatchObject({ do: "nothing", outcome: "skipped" });
  });

  test("the label, only that one and only when it's on", () => {
    expect(decideDescribe(on(), { kind: "pr.labeled", ref: REF, label: "corev:describe" }, ctx)).toBeNull();
    expect(decideDescribe(on({ label: true }), { kind: "pr.labeled", ref: REF, label: "Corev:Describe" }, ctx)).toMatchObject({ do: "describe", cause: "label" });
    expect(decideDescribe(on({ label: true }), { kind: "pr.labeled", ref: REF, label: "corev" }, ctx)).toBeNull();
  });

  test("commands: from people on the list, never from corev itself or a quote", () => {
    expect(decideDescribe(on({ comment: true }), comment("Please\n@corev describe"), ctx)).toMatchObject({ do: "describe", cause: "comment", by: { login: "maya" } });
    expect(decideDescribe(on(), comment("@corev describe"), ctx)).toMatchObject({ do: "nothing", outcome: "skipped" });
    expect(decideDescribe(on(), comment("@corev apply"), ctx)).toMatchObject({ do: "apply", by: { provider: "github", login: "maya" } });
    expect(decideDescribe(on(), comment("@corev apply", "mallory"), ctx)).toMatchObject({ do: "nothing", outcome: "denied" });
    expect(decideDescribe(on(), comment("@corev apply", "Corev-Bot"), ctx)).toBeNull();
    expect(decideDescribe(on(), comment("> @corev apply\nno"), ctx)).toBeNull();
    expect(readsComments(on())).toBe(true);
    expect(readsComments(on({ mode: "auto" }))).toBe(false);
  });
});

describe("polling and webhooks", () => {
  let t: ReturnType<typeof tempStore>;
  let h: ReturnType<typeof fakeHost>;
  let did: string[] = [];
  let ats: number[] = [];
  let fail: Error | null = null;
  let configs = new Map<string, DescribeConfig>();
  const describer: Describer = {
    repos: async () => configs,
    describe: async (ref, cause, _by, at) => {
      if (fail) throw fail;
      if (at) ats.push(at);
      did.push(`${cause} ${ref.split("#")[1]}`);
      return { started: true };
    },
    apply: async (ref, by, at) => {
      if (fail) throw fail;
      if (at) ats.push(at);
      did.push(`apply ${ref.split("#")[1]} ${by.login}`);
    },
  };
  const poll = async (triggers = cfg()) => {
    h.s.clock += 10 * 60_000;
    h.s.etag = `e${h.s.clock}`;
    return pollRepo(t.store, h.deps, { provider: "github", repo: "acme/app", key: KEY, config: triggers, describe: configs.get(KEY) });
  };
  beforeEach(async () => {
    t = tempStore();
    h = fakeHost(t.store);
    h.deps.describer = describer;
    did = [];
    ats = [];
    fail = null;
    configs = new Map([[KEY, on()]]);
    await t.store.setAllow(["github:maya"]);
  });
  afterEach(() => t.done());

  test("a repo with no triggers of its own is polled, and only for descriptions", async () => {
    expect((await polledRepos(t.store, h.deps)).map((r) => r.key)).toEqual([KEY]);
    expect((await duePolls(t.store, h.s.clock, h.deps)).length).toBe(1);
    h.s.items = [pr(1)];
    await poll();
    // PRs open before it was turned on are left alone.
    expect(did).toEqual([]);
    h.s.items = [pr(1, { head_sha: "new" }), pr(2), pr(3, { draft: true })];
    await poll();
    expect(did).toEqual(["push 1", "open 2"]);
    expect(h.s.started).toEqual([]);
    h.s.items[2] = pr(3);
    await poll();
    expect(did.at(-1)).toBe("open 3");
  });

  test("webhooks replace polling only when they are on", async () => {
    await t.store.save(KEY, cfg({ webhook: true, poll: false }));
    expect(await polledRepos(t.store, h.deps)).toEqual([]);
    await t.store.save(KEY, cfg({ webhook: false, poll: false, on_open: true }));
    expect((await polledRepos(t.store, h.deps)).length).toBe(1);
    configs = new Map();
    expect(await polledRepos(t.store, h.deps)).toEqual([]);
  });

  test("reviews and descriptions both start, and neither hides the other", async () => {
    const both = cfg({ on_open: true, on_push: true });
    h.s.items = [];
    await poll(both);
    h.s.items = [pr(1)];
    await poll(both);
    expect(did).toEqual(["open 1"]);
    expect(h.s.started.map((s) => s.ref)).toEqual([REF]);
    const log = await t.store.events({ repo: KEY });
    expect(log.filter((e) => e.ref === REF).map((e) => e.outcome)).toEqual(["started", "started"]);
  });

  test("at most a few at once; the rest wait for the next poll", async () => {
    await poll();
    h.s.items = Array.from({ length: MAX_STARTS_PER_POLL + 2 }, (_, i) => pr(i + 1));
    await poll();
    expect(did.length).toBe(MAX_STARTS_PER_POLL);
    await poll();
    expect(did.length).toBe(MAX_STARTS_PER_POLL + 2);
    expect(new Set(did).size).toBe(did.length);
  });

  test("@corev apply in a comment, once", async () => {
    h.s.items = [pr(1)];
    await poll();
    h.s.comments[REF] = [{ id: "c1", at: new Date(h.s.clock + 1000).toISOString(), author: "maya", body: "@corev apply" } as never];
    h.s.items = [pr(1, { updated: "2026-12-11T11:00:00Z" })];
    await poll();
    h.s.items = [pr(1, { updated: "2026-12-11T12:00:00Z" })];
    await poll();
    expect(did).toEqual(["apply 1 maya"]);
  });

  test("descriptions alone are polled for: reviews that listen to webhooks only don't start from it", async () => {
    await t.store.save(KEY, cfg({ poll: false, webhook: false, on_open: true, on_push: true, comment: true }));
    const [r] = await polledRepos(t.store, h.deps);
    expect(r!.reviews).toBe(false);
    const go = async () => {
      h.s.clock += 10 * 60_000;
      h.s.etag = `e${h.s.clock}`;
      return pollRepo(t.store, h.deps, r!);
    };
    await go();
    h.s.items = [pr(1)];
    await go();
    expect(did).toEqual(["open 1"]);
    expect(h.s.started).toEqual([]);
  });

  test("what a webhook brought, a poll doesn't bring again", async () => {
    const both = cfg({ webhook: true, poll: true, comment: true, label: "corev" });
    configs = new Map([[KEY, on({ label: true })]]);
    await t.store.save(KEY, both);
    const secret = await t.store.rotateSecret(KEY);
    h.s.items = [pr(1)];
    await poll(both);
    const at = new Date(h.s.clock + 5000).toISOString();
    const say = (body: string) => handleWebhook(t.store, h.deps, h.deliver({ kind: "pr.comment", ref: REF, comment: { body, author: "maya", at } }, secret));
    await say("@corev apply");
    await say("@corev review");
    await handleWebhook(t.store, h.deps, h.deliver({ kind: "pr.labeled", ref: REF, label: DESCRIBE_LABEL }, secret));
    expect(did).toEqual(["apply 1 maya", "label 1"]);
    expect(ats).toEqual([Date.parse(at)]);
    expect(h.s.started.length).toBe(1);
    h.s.comments[REF] = [
      { id: "c1", at, author: "maya", body: "@corev apply" },
      { id: "c2", at, author: "maya", body: "@corev review" },
    ];
    h.s.items = [pr(1, { updated: "2026-12-11T11:00:00Z", labels: [DESCRIBE_LABEL] })];
    await poll(both);
    expect(did.length).toBe(2);
    expect(h.s.started.length).toBe(1);
    // The next one still counts.
    h.s.comments[REF]!.push({ id: "c3", at: new Date(h.s.clock + 5000).toISOString(), author: "maya", body: "@corev apply" });
    h.s.items = [pr(1, { updated: "2026-12-11T12:00:00Z", labels: [DESCRIBE_LABEL] })];
    await poll(both);
    expect(did.length).toBe(3);
  });

  test("webhooks: a new title or description isn't new commits, and a draft made ready is an opened PR", async () => {
    await t.store.save(KEY, cfg({ webhook: true, poll: false, on_open: true, on_push: true }));
    const secret = await t.store.rotateSecret(KEY);
    const send = (e: Parameters<typeof h.deliver>[0]) => handleWebhook(t.store, h.deps, h.deliver(e, secret));
    const A = "a".repeat(40);
    await send({ kind: "pr.opened", ref: REF, head: A.slice(0, 12), draft: true });
    expect(await send({ kind: "pr.updated", ref: REF, head: A, draft: true })).toMatchObject({ outcome: "ignored: no new commits" });
    expect(did).toEqual([]);
    await send({ kind: "pr.updated", ref: REF, head: A });
    expect(did).toEqual(["open 1"]);
    // corev's own write to the description comes back as an update too.
    await send({ kind: "pr.updated", ref: REF, head: A.slice(0, 12) });
    expect(did.length).toBe(1);
    expect(h.s.started.length).toBe(1);
    await send({ kind: "pr.updated", ref: REF, head: "b".repeat(40) });
    expect(did).toEqual(["open 1", "push 1"]);
    // Data Center's pr:modified is never about commits, also for a PR corev hears of for the first time.
    expect(await send({ kind: "pr.updated", ref: "github.com/acme/app#9", head: A, edited: true })).toMatchObject({ outcome: "ignored: no new commits" });
  });

  test("a refusal is logged as skipped, a fault as an error", async () => {
    h.s.items = [];
    await poll();
    fail = new HttpError(403, "not here");
    h.s.items = [pr(1)];
    await poll();
    fail = new Error("boom");
    h.s.items = [pr(1), pr(2)];
    await poll();
    const log = await t.store.events({ repo: KEY });
    expect(log.filter((e) => e.ref).map((e) => [e.outcome, e.detail])).toEqual([
      ["error", "description: PR opened: boom"],
      ["skipped", "description: PR opened: not here"],
    ]);
  });

  test("webhooks: a signed delivery starts it, a draft PR doesn't", async () => {
    await t.store.save(KEY, cfg({ webhook: true, poll: false, on_open: true }));
    const secret = await t.store.rotateSecret(KEY);
    expect(await handleWebhook(t.store, h.deps, h.deliver({ kind: "pr.opened", ref: REF }, "wrong"))).toMatchObject({ status: 401 });
    expect(did).toEqual([]);
    const r = await handleWebhook(t.store, h.deps, h.deliver({ kind: "pr.opened", ref: REF }, secret));
    expect(did).toEqual(["open 1"]);
    expect(r.outcome).toContain("started review");
    await handleWebhook(t.store, h.deps, h.deliver({ kind: "pr.opened", ref: "github.com/acme/app#2", draft: true }, secret));
    expect(did.length).toBe(1);
    expect(h.s.started.length).toBe(1);
  });
});
