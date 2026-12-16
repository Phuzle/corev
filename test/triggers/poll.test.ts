import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { HttpError } from "../../src/exec";
import { duePolls, MAX_STARTS_PER_POLL, pollRepo } from "../../src/triggers/poller";
import { cfg, fakeHost, pr, tempStore } from "./helpers";

const KEY = "github:acme/app";
const MIN = 60_000;

let t: ReturnType<typeof tempStore>;
let h: ReturnType<typeof fakeHost>;
beforeEach(() => {
  t = tempStore();
  h = fakeHost(t.store);
});
afterEach(() => t.done());

const repo = async (over: Parameters<typeof cfg>[0] = {}) => {
  const config = cfg({ on_open: true, on_push: true, ...over });
  await t.store.save(KEY, config);
  return { provider: "github" as const, repo: "acme/app", key: KEY, config };
};
/** Polls after the interval, with a new ETag so the host answers in full. */
const next = async (r: Awaited<ReturnType<typeof repo>>, etag = `e${Math.random()}`) => {
  h.s.clock += r.config.interval_min * MIN;
  h.s.etag = etag;
  return pollRepo(t.store, h.deps, r);
};

describe("polling", () => {
  test("the first poll only remembers what is open", async () => {
    const r = await repo();
    h.s.items = [pr(1), pr(2)];
    expect((await pollRepo(t.store, h.deps, r)).started).toBe(0);
    expect(h.s.started).toEqual([]);
    expect((await t.store.events())[0]).toMatchObject({ repo: KEY, source: "poll", outcome: "skipped", detail: "watching 2 open PRs; reviews start on the next change" });
    expect(await t.store.pollStatus(KEY)).toMatchObject({ open: 2, failures: 0, error: null, next_at: h.s.clock + 5 * MIN });
  });

  test("a new PR and new commits start reviews, once per head", async () => {
    const r = await repo({ run: { group: "deep", effort: "high", mode: "review" } });
    h.s.items = [pr(1)];
    await pollRepo(t.store, h.deps, r);
    h.s.items = [pr(1), pr(2)];
    expect((await next(r)).started).toBe(1);
    expect(h.s.started).toEqual([{ ref: "github.com/acme/app#2", options: { group: "deep", effort: "high", mode: "review", trigger: "poll" } }]);
    h.s.items = [pr(1, { head_sha: "head1b" }), pr(2)];
    await next(r);
    expect(h.s.started.map((x) => x.ref)).toEqual(["github.com/acme/app#2", "github.com/acme/app#1"]);
    await next(r);
    expect(h.s.started).toHaveLength(2);
    const ev = (await t.store.events()).filter((e) => e.outcome === "started");
    expect(ev.map((e) => [e.kind, e.review_id])).toEqual([["pr.updated", "rev2"], ["pr.opened", "rev1"]]);
  });

  test("triggers that are off are logged as skipped, with why", async () => {
    const r = await repo({ on_open: false, on_push: false, comment: true });
    h.s.items = [];
    await pollRepo(t.store, h.deps, r);
    h.s.items = [pr(3)];
    await next(r);
    expect(h.s.started).toEqual([]);
    expect((await t.store.events())[0]).toMatchObject({ kind: "pr.opened", outcome: "skipped", detail: "PR opened, but this trigger is off for the repo" });
  });

  test("sends the ETag back; an unchanged list costs nothing", async () => {
    const r = await repo();
    h.s.items = [pr(1)];
    await pollRepo(t.store, h.deps, r);
    h.s.clock += 5 * MIN;
    const res = await pollRepo(t.store, h.deps, r);
    expect(res.notModified).toBe(true);
    expect(h.s.opened).toEqual([undefined, "e1"]);
    expect((await t.store.pollStatus(KEY)).next_at).toBe(h.s.clock + 5 * MIN);
    expect((await t.store.pollStatus(KEY)).open).toBe(1);
  });

  test("drafts wait until they are ready for review", async () => {
    const r = await repo();
    await pollRepo(t.store, h.deps, r);
    h.s.items = [pr(4, { draft: true })];
    await next(r);
    expect(h.s.started).toEqual([]);
    expect((await t.store.events())[0].detail).toBe("PR opened on a draft PR; drafts are skipped");
    h.s.items = [pr(4, { draft: false })];
    await next(r);
    expect(h.s.started.map((x) => x.ref)).toEqual(["github.com/acme/app#4"]);
  });

  test("adding the trigger label starts a review", async () => {
    const r = await repo({ on_open: false, on_push: false, label: "corev" });
    h.s.items = [pr(5, { labels: ["bug"] })];
    await pollRepo(t.store, h.deps, r);
    h.s.items = [pr(5, { labels: ["bug", "Corev"] })];
    await next(r);
    expect(h.s.started).toHaveLength(1);
    expect((await t.store.events())[0]).toMatchObject({ source: "label", kind: "pr.labeled", outcome: "started" });
    await next(r);
    expect(h.s.started).toHaveLength(1);
  });

  test("new PRs past the cap wait for the next poll", async () => {
    const r = await repo();
    await pollRepo(t.store, h.deps, r);
    h.s.items = Array.from({ length: MAX_STARTS_PER_POLL + 2 }, (_, i) => pr(10 + i));
    expect((await next(r)).started).toBe(MAX_STARTS_PER_POLL);
    expect((await next(r)).started).toBe(2);
    expect(new Set(h.s.started.map((x) => x.ref)).size).toBe(MAX_STARTS_PER_POLL + 2);
  });

  test("a review a webhook already started covers the head the poll sees", async () => {
    const r = await repo();
    h.s.items = [pr(1)];
    await pollRepo(t.store, h.deps, r);
    h.s.clock += MIN;
    await t.store.markStarted(KEY, "github.com/acme/app#1", h.s.clock);
    h.s.items = [pr(1, { head_sha: "head1b" })];
    await next(r);
    expect(h.s.started).toEqual([]);
    // The next push is new again.
    h.s.items = [pr(1, { head_sha: "head1c" })];
    await next(r);
    expect(h.s.started).toHaveLength(1);
  });

  test("limits and running reviews are skipped, not errors", async () => {
    const r = await repo();
    await pollRepo(t.store, h.deps, r);
    h.s.items = [pr(6)];
    h.s.startError = new HttpError(429, "this workspace reached its limit of 3 reviews today (limits.reviews_per_day)");
    await next(r);
    expect((await t.store.events())[0]).toMatchObject({ outcome: "skipped", detail: expect.stringContaining("limits.reviews_per_day") });
    h.s.startError = null;
    h.s.running.add("github.com/acme/app#7");
    h.s.items = [pr(6), pr(7)];
    await next(r);
    expect((await t.store.events())[0]).toMatchObject({ outcome: "skipped", review_id: "already", detail: "PR opened: a review of this PR is already running (one waiting for CI now waits on the new head)" });
  });

  test("backs off after errors, and waits an hour when the host can't list PRs yet", async () => {
    const r = await repo();
    h.s.fail = new HttpError(502, "bad gateway");
    await pollRepo(t.store, h.deps, r);
    expect(await t.store.pollStatus(KEY)).toMatchObject({ failures: 1, error: "bad gateway", next_at: h.s.clock + 10 * MIN });
    await pollRepo(t.store, h.deps, r);
    expect(await t.store.pollStatus(KEY)).toMatchObject({ failures: 2, next_at: h.s.clock + 20 * MIN });
    // One log line per new problem, not one per retry.
    expect((await t.store.events()).filter((e) => e.outcome === "error")).toHaveLength(1);

    h.s.fail = new HttpError(501, "github can't list open changes yet");
    await pollRepo(t.store, h.deps, r);
    expect((await t.store.pollStatus(KEY)).next_at).toBe(h.s.clock + 60 * MIN);
    expect((await t.store.events())[0].detail).toBe("github can't list open changes yet; polling again in an hour");

    h.s.fail = null;
    await pollRepo(t.store, h.deps, r);
    expect(await t.store.pollStatus(KEY)).toMatchObject({ failures: 0, error: null });
  });

  test("only repos with a trigger on and polling on are due", async () => {
    await repo();
    await t.store.save("github:acme/off", cfg());
    await t.store.save("github:acme/hooks", cfg({ on_open: true, poll: false, webhook: true }));
    expect((await duePolls(t.store, h.s.clock)).map((r) => r.key)).toEqual([KEY]);
    await pollRepo(t.store, h.deps, { provider: "github", repo: "acme/app", key: KEY, config: (await t.store.get(KEY))! });
    expect(await duePolls(t.store, h.s.clock)).toEqual([]);
    expect((await duePolls(t.store, h.s.clock + 5 * MIN)).map((r) => r.key)).toEqual([KEY]);
  });
});

describe("comment commands found by polling", () => {
  const comment = (id: string, body: string, author: string, at: string) => ({ id, body, author, at });

  test("run for people on the allowlist, with the group they ask for", async () => {
    const r = await repo({ on_open: false, on_push: false, comment: true, run: { mode: "approve" } });
    await t.store.setAllow(["github:Dana"]);
    h.s.items = [pr(8)];
    await pollRepo(t.store, h.deps, r);
    const ref = "github.com/acme/app#8";
    h.s.comments[ref] = [
      comment("c1", "LGTM so far\n@corev review deep", "dana", "2026-12-11T10:01:00Z"),
      comment("c2", "@corev review", "mallory", "2026-12-11T10:02:00Z"),
      comment("c3", "> @corev review\nquoting it", "dana", "2026-12-11T10:03:00Z"),
      comment("c4", "@corev review quick", "corev-bot", "2026-12-11T10:03:00Z"),
      comment("c5", "@corev review", "dana", "2026-12-11T10:03:00Z"),
    ];
    h.s.items = [pr(8, { updated: "2026-12-11T10:03:00Z" })];
    await next(r);
    expect(h.s.started).toEqual([{ ref, options: { group: "deep", mode: "approve", trigger: "comment" } }]);
    const ev = await t.store.events();
    expect(ev.map((e) => [e.source, e.actor, e.outcome])).toEqual([
      ["comment", "dana", "skipped"],
      ["comment", "mallory", "denied"],
      ["comment", "dana", "started"],
      ["poll", null, "skipped"],
    ]);
    // A second command in the same poll doesn't start a second review.
    expect(ev[0].detail).toBe("@corev review: a review of this PR just started");

    // Read once: the same comments don't run again.
    h.s.items = [pr(8, { updated: "2026-12-11T10:04:00Z" })];
    await next(r);
    expect(h.s.started).toHaveLength(1);
  });

  test("someone not on the allowlist is denied", async () => {
    const r = await repo({ on_open: false, on_push: false, comment: true });
    h.s.items = [pr(9)];
    await pollRepo(t.store, h.deps, r);
    h.s.comments["github.com/acme/app#9"] = [comment("c9", "@corev review", "mallory", "2026-12-11T10:05:00Z")];
    h.s.items = [pr(9, { updated: "2026-12-11T10:05:00Z" })];
    await next(r);
    expect(h.s.started).toEqual([]);
    expect((await t.store.events())[0]).toMatchObject({ outcome: "denied", actor: "mallory", detail: "mallory isn't allowed to run reviews (add github:mallory to the allowlist)" });
  });

  test("with comment commands off, a command is logged as skipped", async () => {
    const r = await repo({ on_open: false, on_push: false, label: "x" });
    await t.store.setAllow(["github:dana"]);
    h.s.items = [pr(9)];
    await pollRepo(t.store, h.deps, r);
    h.s.comments["github.com/acme/app#9"] = [comment("c9", "@corev review", "dana", "2026-12-11T10:05:00Z")];
    h.s.items = [pr(9, { updated: "2026-12-11T10:05:00Z" })];
    await next(r);
    // Comments aren't even read when the trigger is off.
    expect((await t.store.events()).some((e) => e.kind === "pr.comment")).toBe(false);
  });
});
