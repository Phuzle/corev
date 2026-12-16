import { afterAll, beforeAll, expect, test } from "bun:test";
import { seed } from "../src/dev/seed";
import { gates } from "../src/gates";
import { providers } from "../src/providers";
import { postReview, type Job } from "../src/review";
import { ControlStore } from "../src/store/control";
import { TenantStore } from "../src/store/tenant";
import { Vault } from "../src/vault";
import { clearTenant, setTenant } from "../src/worker/context";
import { Endpoint } from "../src/worker/rpc";
import { tempHome } from "./helpers";

// setTenant makes this process look like a worker; later suites in the same run must not.
afterAll(clearTenant);

let home: ReturnType<typeof tempHome>;
beforeAll(() => (home = tempHome()));
afterAll(() => home.done());

test("two clicks on Post make one post", async () => {
  const control = await ControlStore.open();
  const vault = await Vault.open(control);
  const id = await seed(control, vault);
  const store = await TenantStore.open(id, await vault.tenantKey(id));
  // No main process here: no instance policy layer, and every other call fails.
  const main: Endpoint = new Endpoint((m) => {
    if (m.t !== "req") return;
    if (m.method === "policy.upper") queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: [] }));
    else if (m.method === "slot.acquire" || m.method === "slot.release") queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: null }));
    else queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: false, error: { status: 503, message: "no main in this test" } }));
  }, id);
  // setTenant installs this worker's capacity gates globally; put the old ones back after.
  const savedGates = { ...gates };
  setTenant({ id, store, hostCredentials: false, main, emit() {}, setBusy() {} });

  const review = (await store.review<Job>("20261201-100000-demo1"))!;
  review.changes[0].can_post = true;
  await store.saveReview(review);

  const gh = providers.github;
  const real = { whoami: gh.whoami, post: gh.post };
  let posts = 0;
  gh.whoami = async () => ({ login: "me", via: "test" });
  gh.post = async () => {
    posts++;
    await Bun.sleep(30);
    return { url: "https://github.com/acme/orders/pull/42#pullrequestreview-1", inline: 3, failed: 0 };
  };
  try {
    const req = { change: 0, summary: "Looks risky.", findings: review.findings.map((f) => ({ id: f.id, body: f.body })) };
    const [a, b] = await Promise.allSettled([postReview(id, review.id, req), postReview(id, review.id, req)]);
    expect(posts).toBe(1);
    expect(a.status).toBe("fulfilled");
    expect(b.status === "rejected" && (b.reason as Error).message).toMatch(/already posting/);
    // A later click sees the saved post.
    await expect(postReview(id, review.id, req)).rejects.toThrow(/already posted/);
    expect((await store.review<Job>(review.id))!.changes[0].posted?.by).toBe("me");
  } finally {
    Object.assign(gh, real);
    Object.assign(gates, savedGates);
    store.close();
    control.close();
  }
});
