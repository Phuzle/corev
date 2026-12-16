import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { seed } from "../../src/dev/seed";
import { gates } from "../../src/gates";
import { providers } from "../../src/providers";
import { buildPost, type Job, postReview } from "../../src/review";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { fixedReply, replyWhenFixed } from "../../src/triggers/fixed";
import { Vault } from "../../src/vault";
import { clearTenant, setTenant } from "../../src/worker/context";
import { Endpoint } from "../../src/worker/rpc";
import { tempHome } from "../helpers";
import { tempStore } from "./helpers";

// setTenant makes this process look like a worker; later suites in the same run must not.
afterAll(clearTenant);

const THREAD = "github:acme/app#4";
const finding = (id: string, title: string) => ({ id, change: 0, path: "src/a.ts", old_path: "src/a.ts", side: "RIGHT", line: 3, start_line: 0, severity: "major", category: "correctness", title, body: "b", suggestion: "", inline: true, snippet: [], agents: ["correctness"] });

function job(id: string, created: number, over: Record<string, unknown> = {}): Job {
  return {
    id, ws: "t-trig", title: "PR 4", state: "done", created, progress: 1, model: "mock/m", notes: [], error: null, summary: "", findings: [], thread: THREAD,
    changes: [{ ref: "github.com/acme/app#4", provider: "github", repo: "acme/app", number: 4, title: "PR 4", url: null, author: "dana", base_label: "main", head_label: "x", head_sha: "bbbbbbb222", base_sha: "base", can_post: true, files: [], summary: "" }],
    ...over,
  } as unknown as Job;
}

describe("reply when fixed", () => {
  let t: ReturnType<typeof tempStore>;
  let replies: [string, string, string][];
  let on = true;
  let fail = false;
  const deps = {
    reply: async (ref: string, id: string, body: string) => {
      if (fail) throw new Error("host down");
      replies.push([ref, id, body]);
      return { url: null };
    },
    policy: async () => ({ "review.reply_when_fixed": on }),
  };
  beforeEach(async () => {
    t = tempStore();
    replies = [];
    on = true;
    fail = false;
    const first = job("r1", 1000, { findings: [finding("f1", "Null check missing"), finding("f2", "Leaks a handle")] });
    first.changes[0].posted = { url: null, at: 1, inline: 2, failed: 0, by: "corev-bot", ids: { f1: "c-101", f2: "c-102" } };
    await t.db.saveReview(first);
  });
  afterEach(() => t.done());

  const followup = (resolved: { id: string; title: string; status: "fixed" | "outdated" }[]) =>
    job("r2", 2000, { followup: { from: "r1", mode: "incremental", files: 1, suppressed: 0, duplicates: 0, resolved: resolved.map((r) => ({ finding: finding(r.id, r.title), status: r.status, why: "" })) } });

  test("replies under corev's own comment, once per finding", async () => {
    const j = followup([{ id: "f1", title: "Null check missing", status: "fixed" }, { id: "f2", title: "Leaks a handle", status: "outdated" }]);
    expect(await replyWhenFixed(t.db, j, deps)).toBe(1);
    expect(replies).toEqual([["github.com/acme/app#4", "c-101", fixedReply("bbbbbbb222")]]);
    expect(replies[0][2]).toContain("`bbbbbbb`");
    expect(replies[0][2]).toStartWith("🤖 **AI agent (corev)**");
    // The same run seen again, or a later run that finds it fixed too: no second reply.
    expect(await replyWhenFixed(t.db, j, deps)).toBe(0);
    expect(await replyWhenFixed(t.db, job("r3", 3000, { followup: j.followup }), deps)).toBe(0);
    expect(replies).toHaveLength(1);
    expect((await t.db.auditLog()).some((a: any) => a.action === "review.replied_fixed")).toBe(true);
  });

  test("off by default (policy), and never for findings it didn't post", async () => {
    on = false;
    expect(await replyWhenFixed(t.db, followup([{ id: "f1", title: "Null check missing", status: "fixed" }]), deps)).toBe(0);
    on = true;
    // Same id, other finding (ids restart per run): the title must match too.
    expect(await replyWhenFixed(t.db, followup([{ id: "f1", title: "Something else", status: "fixed" }]), deps)).toBe(0);
    expect(await replyWhenFixed(t.db, followup([{ id: "f9", title: "Never posted", status: "fixed" }]), deps)).toBe(0);
    expect(replies).toEqual([]);
  });

  test("a failed reply is tried again by the next run", async () => {
    const j = followup([{ id: "f2", title: "Leaks a handle", status: "fixed" }]);
    fail = true;
    expect(await replyWhenFixed(t.db, j, deps)).toBe(0);
    fail = false;
    expect(await replyWhenFixed(t.db, j, deps)).toBe(1);
    expect(replies.map((r) => r[1])).toEqual(["c-102"]);
  });

  test("local changes and bundles never get replies", async () => {
    const j = followup([{ id: "f1", title: "Null check missing", status: "fixed" }]);
    j.changes[0].can_post = false;
    expect(await replyWhenFixed(t.db, j, deps)).toBe(0);
  });
});

describe("posting keeps each finding's comment id", () => {
  let home: ReturnType<typeof tempHome>;
  beforeAll(() => (home = tempHome()));
  afterAll(() => home.done());

  test("buildPost keys inline comments by finding; postReview stores the host's ids; auto-post needs policy", async () => {
    const control = await ControlStore.open();
    const vault = await Vault.open(control);
    const id = await seed(control, vault);
    const store = await TenantStore.open(id, await vault.tenantKey(id));
    const main: Endpoint = new Endpoint((m) => {
      if (m.t !== "req") return;
      if (m.method === "policy.upper") queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: [] }));
      else queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: null }));
    }, id);
    const savedGates = { ...gates };
    setTenant({ id, store, hostCredentials: false, main, emit() {}, setBusy() {} });
    const review = (await store.review<Job>("20261201-100000-demo1"))!;
    review.changes[0].can_post = true;
    await store.saveReview(review);
    const gh = providers.github;
    const real = { whoami: gh.whoami, post: gh.post };
    gh.whoami = async () => ({ login: "corev-bot", via: "test" });
    let keys: (string | undefined)[] = [];
    gh.post = async (_w, input) => {
      keys = input.comments.map((c) => c.key);
      return { url: "https://github.com/acme/orders/pull/42#r1", inline: input.comments.length, failed: 0, ids: Object.fromEntries(input.comments.map((c, i) => [c.key!, `c-${i + 1}`])) };
    };
    try {
      const req = { change: 0, summary: "s", findings: review.findings.map((f) => ({ id: f.id, body: f.body })) };
      const built = buildPost(review, req, "corev-bot");
      expect(built.inline.every((c) => review.findings.some((f) => f.id === c.key))).toBe(true);

      // No person approved, and auto-post isn't allowed by default.
      await expect(postReview(id, review.id, req, { auto: true })).rejects.toThrow(/review.mode|autopost/);
      expect(keys).toEqual([]);

      const posted = await postReview(id, review.id, req);
      expect(keys.length).toBeGreaterThan(0);
      expect(posted.ids).toEqual(Object.fromEntries(keys.map((k, i) => [k!, `c-${i + 1}`])));
      expect((await store.review<Job>(review.id))!.changes[0].posted?.ids).toEqual(posted.ids);
    } finally {
      Object.assign(gh, real);
      Object.assign(gates, savedGates);
      store.close();
      control.close();
    }
  });
});
