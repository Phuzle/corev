import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { canRun, parseCommand, refInRepo } from "../../src/triggers/command";
import { decide } from "../../src/triggers/engine";
import { checkRepo, cleanConfig } from "../../src/triggers/store";
import { deliveryId, handleWebhook } from "../../src/triggers/webhook";
import { cfg, fakeHost, tempStore } from "./helpers";

let t: ReturnType<typeof tempStore>;
let h: ReturnType<typeof fakeHost>;
let secret = "";
beforeEach(async () => {
  t = tempStore();
  h = fakeHost(t.store);
  await t.store.save("github:acme/app", cfg({ on_open: true, on_push: true, comment: true, webhook: true, poll: false }));
  secret = await t.store.rotateSecret("github:acme/app");
});
afterEach(() => t.done());

const opened = (n = 1, repo = "acme/app") => ({ kind: "pr.opened", ref: `github.com/${repo}#${n}`, repository: { full_name: repo } });

describe("webhooks", () => {
  test("a signed delivery starts a review and is logged", async () => {
    const r = await handleWebhook(t.store, h.deps, h.deliver(opened(), secret));
    expect(r).toEqual({ status: 202, outcome: "started review rev1" });
    expect(h.s.started).toEqual([{ ref: "github.com/acme/app#1", options: { mode: "review", trigger: "webhook" } }]);
    expect((await t.store.events())[0]).toMatchObject({ repo: "github:acme/app", source: "webhook", kind: "pr.opened", outcome: "started", review_id: "rev1" });
  });

  test("a bad signature is refused, logged, and changes nothing", async () => {
    const r = await handleWebhook(t.store, h.deps, h.deliver(opened(), "not-the-secret"));
    expect(r).toEqual({ status: 401, outcome: "bad signature" });
    expect(h.s.started).toEqual([]);
    expect((await t.store.events())[0]).toMatchObject({ repo: "github:acme/app", source: "webhook", outcome: "denied", detail: "the signature didn't match any repo's webhook secret" });
  });

  test("a redelivery is ignored; a forged one can't use up its id first", async () => {
    const forged = h.deliver(opened(), "guess", "same-id");
    expect((await handleWebhook(t.store, h.deps, forged)).status).toBe(401);
    const good = h.deliver(opened(), secret, "same-id");
    expect((await handleWebhook(t.store, h.deps, good)).status).toBe(202);
    expect(await handleWebhook(t.store, h.deps, good)).toEqual({ status: 200, outcome: "duplicate delivery" });
    expect(h.s.started).toHaveLength(1);
  });

  test("only GitHub's pull request and review events count as a change to look at, and only signed ones", async () => {
    const heard: string[] = [];
    const deps = { ...h.deps, heard: (key: string) => void heard.push(key) };
    const send = (event: string, key: string) => {
      const d = h.deliver(opened(), key);
      return handleWebhook(t.store, deps, { ...d, headers: { ...d.headers, "X-GitHub-Event": event } });
    };
    await send("check_run", secret);
    await send("pull_request", "not-the-secret");
    expect(heard).toEqual([]);
    await send("pull_request_review", secret);
    expect(heard).toEqual(["github:acme/app"]);
  });

  test("finds the right repo's secret among several", async () => {
    await t.store.save("github:acme/api", cfg({ on_open: true, webhook: true }));
    const other = await t.store.rotateSecret("github:acme/api");
    const r = await handleWebhook(t.store, h.deps, h.deliver(opened(2, "acme/api"), other));
    expect(r.status).toBe(202);
    expect((await t.store.events())[0].repo).toBe("github:acme/api");
  });

  test("one repo's secret can't start reviews in another repo", async () => {
    await t.store.save("github:acme/api", cfg({ on_open: true, webhook: true }));
    await t.store.rotateSecret("github:acme/api");
    const r = await handleWebhook(t.store, h.deps, h.deliver(opened(3, "acme/api"), secret));
    expect(r).toEqual({ status: 403, outcome: "this secret belongs to another repo" });
    expect(h.s.started).toEqual([]);
    expect((await t.store.events())[0]).toMatchObject({ repo: "github:acme/app", outcome: "denied", detail: "the delivery is about acme/api, not acme/app" });
  });

  test("comment commands follow the allowlist", async () => {
    const comment = (author: string) => ({ kind: "pr.comment", ref: "github.com/acme/app#4", comment: { body: "@corev review quick", author } });
    expect((await handleWebhook(t.store, h.deps, h.deliver(comment("eve"), secret))).outcome).toBe("denied: eve isn't allowed to run reviews (add github:eve to the allowlist)");
    await t.store.setAllow(["github:eve"]);
    expect((await handleWebhook(t.store, h.deps, h.deliver(comment("eve"), secret))).status).toBe(202);
    expect(h.s.started).toEqual([{ ref: "github.com/acme/app#4", options: { group: "quick", mode: "review", trigger: "comment" } }]);
    // corev's own comment never starts a run.
    expect(await handleWebhook(t.store, h.deps, h.deliver(comment("corev-bot"), secret))).toEqual({ status: 202, outcome: "ignored" });
  });

  test("CI finished goes to the CI wait", async () => {
    const r = await handleWebhook(t.store, h.deps, h.deliver({ kind: "ci.finished", ref: "github.com/acme/app#5", sha: "abc123" }, secret));
    expect(r.status).toBe(202);
    expect(h.s.ci).toEqual([["github.com/acme/app#5", "abc123"]]);
  });

  test("events corev ignores, hosts without webhooks, repos without webhooks", async () => {
    expect(await handleWebhook(t.store, h.deps, h.deliver({ zen: "hi" }, secret))).toEqual({ status: 202, outcome: "ignored: not an event corev acts on" });
    h.s.parseUnsupported = true;
    expect((await handleWebhook(t.store, h.deps, h.deliver(opened(), secret))).status).toBe(501);
    expect(await handleWebhook(t.store, h.deps, { ...h.deliver(opened(), secret), provider: "gitlab" })).toEqual({ status: 404, outcome: "no repo here takes webhooks from gitlab" });
    expect((await handleWebhook(t.store, h.deps, { ...h.deliver(opened(), secret), provider: "nope" })).status).toBe(404);
  });

  test("delivery ids come from the host's header, else the body", () => {
    expect(deliveryId({ "x-github-delivery": "abc" }, "{}")).toBe("x-github-delivery:abc");
    expect(deliveryId({ "x-gitlab-event-uuid": "u1" }, "{}")).toBe("x-gitlab-event-uuid:u1");
    expect(deliveryId({}, "{}")).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});

describe("comment commands and permissions", () => {
  test("parseCommand", () => {
    expect(parseCommand("@corev review")).toEqual({});
    expect(parseCommand("Thanks!\n@CoreV review Deep\n")).toEqual({ group: "deep" });
    expect(parseCommand("@corev review quick.")).toEqual({ group: "quick" });
    expect(parseCommand("> @corev review")).toBeNull();
    expect(parseCommand("please @corev review this")).toBeNull();
    expect(parseCommand("@corev review everything")).toBeNull();
    expect(parseCommand("@corevx review")).toBeNull();
  });

  test("the allowlist is per host and ignores case and @", () => {
    expect(canRun({ provider: "github", login: "@Dana" }, ["github:dana"])).toBe(true);
    expect(canRun({ provider: "gitlab", login: "dana" }, ["github:dana"])).toBe(false);
    expect(canRun({ provider: "github", login: "dan" }, ["github:dana"])).toBe(false);
  });

  test("setAllow checks entries", async () => {
    expect(await t.store.setAllow(["GitHub:@Dana", "gitlab:ops-bot", "github:dana"])).toEqual(["github:dana", "gitlab:ops-bot"]);
    await expect(t.store.setAllow(["dana"])).rejects.toThrow(/isn't host:login/);
    await expect(t.store.setAllow(["svn:dana"])).rejects.toThrow(/isn't host:login/);
  });

  test("labels nobody asked for and plain comments aren't decisions", () => {
    const c = cfg({ comment: true, label: "corev" });
    const ctx = { provider: "github" as const, allow: [], self: null };
    expect(decide(c, { kind: "pr.labeled", ref: "r#1", label: "bug" }, ctx)).toBeNull();
    expect(decide(c, { kind: "pr.comment", ref: "r#1", comment: { body: "nice", author: "x" } }, ctx)).toBeNull();
  });

  test("repo names and configs are checked", () => {
    expect(checkRepo("github", " acme/app/ ")).toEqual({ provider: "github", repo: "acme/app", key: "github:acme/app" });
    expect(checkRepo("gitea", "codeberg.org/acme/app").key).toBe("gitea:codeberg.org/acme/app");
    expect(() => checkRepo("local", "x/y")).toThrow();
    expect(() => checkRepo("github", "acme")).toThrow();
    expect(() => checkRepo("github", "acme/../x")).toThrow();
    expect(cleanConfig({ on_open: true, interval_min: 0, run: { mode: "yolo", group: "bad group!", effort: "max" }, extra: 1 })).toEqual({ ...cfg({ on_open: true, interval_min: 1 }), run: { effort: "max", mode: "review" } });
    expect(refInRepo("codeberg.org/acme/app#3", "codeberg.org/acme/app")).toBe(true);
    expect(refInRepo("github.com/acme/app#3", "acme/app")).toBe(true);
    expect(refInRepo("github.com/acme/app2#3", "acme/app")).toBe(false);
  });
});
