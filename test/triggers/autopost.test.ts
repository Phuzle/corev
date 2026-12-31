import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { SYSTEM_ACTOR } from "../../src/auth/worker";
import { seed } from "../../src/dev/seed";
import { gates } from "../../src/gates";
import { providers } from "../../src/providers";
import type { Change } from "../../src/providers/types";
import { getJob, type Job, startReview } from "../../src/review";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { takeOver, triggerStore } from "../../src/triggers";
import { Vault } from "../../src/vault";
import { clearTenant, setTenant } from "../../src/worker/context";
import { Endpoint } from "../../src/worker/rpc";
import { tempHome } from "../helpers";

// Reviews that post by themselves, on a fake GitHub with the mock model: started from the
// run dialog as well as by a trigger, every change of a bundle, and only while policy allows it.

const SHOP = "github.com/acme/shop#7";
const STOCK = "github.com/acme/stock#8";
const diff = (path: string) => `diff --git a/${path} b/${path}
--- a/${path}
+++ b/${path}
@@ -1,3 +1,4 @@
 export function total(items: { price: number }[], discount = 0) {
-  return items.reduce((n, i) => n + i.price, 0) * (1 - discount);
+  if (!items.length) return 0;
+  return items.reduce((n, i) => n + i.price, 0);
 }
`;

let home: ReturnType<typeof tempHome>;
let control: ControlStore;
let store: TenantStore;
let ws = "";
let posts: string[] = [];
let down = "";
const gh = providers.github;
const real = { fetch: gh.fetch, whoami: gh.whoami, post: gh.post, checks: gh.checks, branchChecks: gh.branchChecks };
const savedGates = { ...gates };

beforeAll(async () => {
  home = tempHome();
  control = await ControlStore.open();
  const vault = await Vault.open(control);
  ws = await seed(control, vault);
  store = await TenantStore.open(ws, await vault.tenantKey(ws));
  const main: Endpoint = new Endpoint((m) => {
    if (m.t !== "req") return;
    queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: m.method === "policy.upper" ? [] : null }));
  }, ws);
  setTenant({ id: ws, store, hostCredentials: false, main, emit() {}, setBusy() {} });
  Object.assign(gh, {
    fetch: async (_w: unknown, ref: string): Promise<Change> => {
      const stock = ref.includes("/stock");
      return {
        ref: stock ? STOCK : SHOP, provider: "github", owner: "acme", repo: stock ? "acme/stock" : "acme/shop", number: stock ? 8 : 7, title: "Skip the discount", body: "Returns early.",
        author: "dev", url: null, base_label: "main", head_label: "x", head_sha: "a".repeat(40), base_sha: "b".repeat(40),
        diff: diff(stock ? "src/stock.ts" : "src/cart.ts"), can_post: true, readHead: async () => null, readBase: async () => null,
      };
    },
    whoami: async () => ({ login: "corev-bot", via: "test" }),
    post: async (_w: unknown, input: { ref: string; comments: unknown[] }) => {
      if (input.ref === down) throw new Error("GitHub said no");
      posts.push(input.ref);
      return { url: null, inline: input.comments.length, failed: 0 };
    },
    checks: async () => [],
    branchChecks: async () => [],
  });
});
afterAll(() => {
  Object.assign(gh, real);
  Object.assign(gates, savedGates);
  clearTenant();
  store.close();
  control.close();
  home.done();
});

const set = (key: string, value: unknown, locked = false) => store.setPolicy("tenant", "", key, value === null ? null : { value, locked });
beforeEach(async () => {
  posts = [];
  down = "";
  await set("posting.autopost_allowed", true);
  await set("review.mode", null);
  await set("ci.wait", "off");
});

/** Runs a review to its end, then what follows a finished one (the same path as a worker taking it over). */
async function run(refs: string[], options: Record<string, unknown>, between?: () => Promise<void>) {
  const { id } = await startReview(ws, refs, { group: "quick", fresh: true, ...options });
  let j: Job = await getJob(ws, id);
  for (let i = 0; i < 300 && !["done", "error"].includes(j.state); i++) {
    await Bun.sleep(20);
    j = await getJob(ws, id);
  }
  expect(j.error).toBe(null);
  await Bun.sleep(20);
  await between?.();
  await takeOver([{ id, refs, who: SYSTEM_ACTOR, attempts: 0 }]);
  for (let i = 0; i < 200; i++) {
    const s = (await store.review<Job>(id))!;
    if (!s.post_when_done && i > 5) return s;
    await Bun.sleep(20);
  }
  throw new Error("nothing followed the review");
}

test("a run started by hand with auto-post posts when it's done, once", async () => {
  const j = await run([SHOP], { mode: "autopost" });
  expect(posts).toEqual([SHOP]);
  expect(j.changes[0].posted?.by).toBe("corev-bot");
  expect((await triggerStore().events())[0]).toMatchObject({ kind: "autopost", outcome: "started", review_id: j.id });
  await takeOver([{ id: j.id, refs: [SHOP], who: SYSTEM_ACTOR, attempts: 0 }]);
  await Bun.sleep(100);
  expect(posts).toEqual([SHOP]);
});

test("other modes never post by themselves", async () => {
  await run([SHOP], { mode: "review" });
  await run([SHOP], { mode: "approve" });
  await run([SHOP], {});
  expect(posts).toEqual([]);
});

test("every change of a bundle is posted; one that fails says so and doesn't stop the other", async () => {
  await run([SHOP, STOCK], { mode: "autopost" });
  expect(posts.sort()).toEqual([SHOP, STOCK]);
  posts = [];
  down = SHOP;
  const j = await run([SHOP, STOCK], { mode: "autopost" });
  expect(posts).toEqual([STOCK]);
  expect(j.notes.join("\n")).toContain(`Not posted to ${SHOP} by itself: GitHub said no`);
});

test("policy decides when it starts and again when it posts", async () => {
  await set("posting.autopost_allowed", null);
  await expect(startReview(ws, [SHOP], { mode: "autopost" })).rejects.toThrow("auto-post isn't allowed by policy");
  await set("posting.autopost_allowed", true);
  await set("review.mode", "review", true);
  await expect(startReview(ws, [SHOP], { mode: "autopost" })).rejects.toThrow("an admin locked");
  await set("review.mode", null);
  // Locked, or turned off, while the review ran.
  let j = await run([SHOP], { mode: "autopost" }, () => set("review.mode", "review", true) as Promise<void>);
  expect(j.notes.join("\n")).toContain("review.mode");
  await set("review.mode", null);
  j = await run([SHOP], { mode: "autopost" }, () => set("posting.autopost_allowed", false) as Promise<void>);
  expect(j.notes.join("\n")).toContain("posting.autopost_allowed");
  expect(posts).toEqual([]);
});

test("a triggered run still reviews when it may not post, and waits for a person", async () => {
  await set("posting.autopost_allowed", null);
  const j = await run([SHOP], { mode: "autopost", trigger: "webhook" });
  expect(j.options?.mode).toBe("approve");
  expect(posts).toEqual([]);
});
