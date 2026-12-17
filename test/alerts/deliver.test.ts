import { describe, expect, test } from "bun:test";
import { createAlertBus } from "../../src/alerts/bus";
import { verify } from "../../src/alerts/channels/webhook";
import { backoffMs, createDeliveryQueue, DEFAULT_RETRY, MemoryAlertStore, type DeliveryJob } from "../../src/alerts/deliver";
import type { Subscription } from "../../src/alerts/subscriptions";
import { DeliveryError, type Channel, type ChannelDriver, type Rendered, type RenderedSlack } from "../../src/alerts/types";
import { fakeClock, fakeFetch, sample, T0 } from "./helpers";

const MIN = 60_000;
const half = () => 0.5; // no jitter

/** A Slack driver whose sends fail with the queued errors, then succeed. */
function scriptedSlack(errors: unknown[]) {
  const sent: { rendered: RenderedSlack; deliveryId?: string }[] = [];
  const driver: ChannelDriver<"slack"> = {
    type: "slack",
    label: "Slack",
    validate: () => [],
    async send(_config, rendered, opts) {
      const e = errors.shift();
      if (e) throw e;
      sent.push({ rendered, deliveryId: opts?.deliveryId });
      return { status: 200 };
    },
    test: async () => ({}),
  };
  return { driver, sent };
}

const SLACK: Channel<"slack"> = { id: "ch_slack", type: "slack", config: { url: "https://hooks.slack.example/T/B/SECRET-IN-CONFIG" } };
const retryable = (msg = "Slack answered HTTP 503") => new DeliveryError(msg, { retryable: true, status: 503 });

describe("backoff", () => {
  test("5 tries over about 30 minutes: +2, +4, +8, +16 min", () => {
    const delays = [1, 2, 3, 4].map((n) => backoffMs(n, DEFAULT_RETRY, half));
    expect(delays).toEqual([2 * MIN, 4 * MIN, 8 * MIN, 16 * MIN]);
    expect(delays.reduce((a, b) => a + b) / MIN).toBe(30);
    expect(DEFAULT_RETRY.maxAttempts).toBe(5);
  });

  test("jitter stays within ±20%", () => {
    expect(backoffMs(1, DEFAULT_RETRY, () => 0)).toBe(0.8 * 2 * MIN);
    expect(backoffMs(1, DEFAULT_RETRY, () => 0.999999)).toBeLessThanOrEqual(1.2 * 2 * MIN);
    expect(backoffMs(1, DEFAULT_RETRY, () => 0.999999)).toBeGreaterThan(1.19 * 2 * MIN);
    const seen = new Set(Array.from({ length: 50 }, () => backoffMs(2, DEFAULT_RETRY)));
    expect(seen.size).toBeGreaterThan(1);
    for (const d of seen) expect(d >= 3.2 * MIN && d <= 4.8 * MIN).toBe(true);
  });

  test("capped at maxMs", () => {
    expect(backoffMs(20, DEFAULT_RETRY, half)).toBe(30 * MIN);
  });
});

describe("delivery queue with a fake clock", () => {
  function setup(errors: unknown[], channels: Channel[] = [SLACK]) {
    const clock = fakeClock();
    const store = new MemoryAlertStore();
    const slack = scriptedSlack(errors);
    const q = createDeliveryQueue({ store, channels, now: clock.now, random: half, drivers: { slack: slack.driver } });
    const job = () =>
      q.enqueue({ tenant: "acme", event_id: "evt_1", event_type: "review.critical_finding", severity: "critical", channel_id: "ch_slack", channel_type: "slack", rendered: { text: "hi", blocks: [] } as Rendered });
    return { clock, store, slack, q, job };
  }

  test("retries on the backoff schedule, then succeeds", async () => {
    const { clock, store, slack, q, job } = setup([retryable(), retryable()]);
    const j = await job();
    const [r1] = await q.deliver([j]);
    expect(r1!.status).toBe("retrying");
    expect(r1!.attempts).toBe(1);
    expect(store.getJob(j.id)!.next_at).toBe(T0 + 2 * MIN);

    clock.advance(2 * MIN - 1);
    expect(await q.runDue()).toEqual([]);
    clock.advance(1);
    const [r2] = await q.runDue();
    expect(r2!.status).toBe("retrying");
    expect(store.getJob(j.id)!.next_at).toBe(T0 + 2 * MIN + 4 * MIN);

    clock.advance(4 * MIN);
    const [r3] = await q.runDue();
    expect(r3!.status).toBe("sent");
    expect(r3!.last_error).toBeNull();
    expect(store.getJob(j.id)!.status).toBe("sent");
    expect(slack.sent).toHaveLength(1);
    expect(slack.sent[0]!.deliveryId).toBe(j.id);

    clock.advance(60 * MIN);
    expect(await q.runDue()).toEqual([]);
    expect(store.listLog().map((r) => [r.status, r.attempts])).toEqual([
      ["sent", 3],
      ["retrying", 2],
      ["retrying", 1],
    ]);
  });

  test("gives up after 5 tries (~30 minutes) and logs every attempt", async () => {
    const { clock, store, q, job } = setup(Array.from({ length: 10 }, () => retryable()));
    const j = await job();
    await q.deliver([j]);
    for (const d of [2, 4, 8, 16]) {
      clock.advance(d * MIN);
      await q.runDue();
    }
    expect(clock.now() - T0).toBe(30 * MIN);
    const final = store.getJob(j.id)!;
    expect(final.status).toBe("failed");
    expect(final.attempts).toBe(5);
    expect(final.last_error).toBe("Slack answered HTTP 503");
    clock.advance(24 * 60 * MIN);
    expect(await q.runDue()).toEqual([]);
    const log = store.listLog({ delivery_id: j.id });
    expect(log.map((r) => r.status)).toEqual(["failed", "retrying", "retrying", "retrying", "retrying"]);
    expect(log.map((r) => r.attempts)).toEqual([5, 4, 3, 2, 1]);
    for (const r of log) {
      expect(r.event_type).toBe("review.critical_finding");
      expect(r.channel_id).toBe("ch_slack");
      expect(r.id).toMatch(/^dla_/);
      expect(r.delivery_id).toBe(j.id);
    }
    expect(log[0]!.at).toBe(new Date(T0 + 30 * MIN).toISOString());
  });

  test("a permanent error fails at once", async () => {
    const { store, q, job } = setup([new DeliveryError("Slack answered HTTP 404: no_service", { retryable: false, status: 404 })]);
    const j = await job();
    const [r] = await q.deliver([j]);
    expect(r!.status).toBe("failed");
    expect(store.getJob(j.id)!.attempts).toBe(1);
  });

  test("unknown errors are retried", async () => {
    const { q, job } = setup([new Error("socket hang up")]);
    const [r] = await q.deliver([await job()]);
    expect(r!.status).toBe("retrying");
    expect(r!.last_error).toBe("socket hang up");
  });

  test("Retry-After pushes the next try out", async () => {
    const { store, q, job } = setup([new DeliveryError("429", { retryable: true, retryAfterMs: 10 * MIN })]);
    const j = await job();
    await q.deliver([j]);
    expect(store.getJob(j.id)!.next_at).toBe(T0 + 10 * MIN);
  });

  test("a channel deleted between tries fails the delivery", async () => {
    const channels: Channel[] = [SLACK];
    const { clock, store, q, job } = setup([retryable()], channels);
    const j = await job();
    await q.deliver([j]);
    channels.length = 0;
    clock.advance(2 * MIN);
    const [r] = await q.runDue();
    expect(r!.status).toBe("failed");
    expect(r!.last_error).toBe("the channel was deleted");
    expect(store.getJob(j.id)!.status).toBe("failed");
  });

  test("errors in the log are scrubbed", async () => {
    const { q, job } = setup([new DeliveryError("boom ghp_abcdefghijklmnopqrstuvwxyz0123456789", { retryable: false })]);
    const [r] = await q.deliver([await job()]);
    expect(r!.last_error).toBe("boom [redacted]");
  });

  test("the same job isn't tried twice at once", async () => {
    const { q, job } = setup([]);
    const j = await job();
    const [a, b] = await Promise.all([q.attempt(j), q.attempt(j)]);
    expect(a!.status).toBe("sent");
    expect(b).toBeNull();
    expect(await q.attempt({ ...j, status: "sent" } as DeliveryJob)).toBeNull();
  });

  test("a stale copy of a job that was already tried isn't sent again", async () => {
    const { store, slack, q, job } = setup([]);
    const j = await job();
    const staleCopy = store.dueJobs(T0, 10)[0]!;
    await q.deliver([j]);
    expect(await q.attempt(staleCopy)).toBeNull();
    expect(slack.sent).toHaveLength(1);
  });

  test("jobs survive a restart: a new queue on the same store picks them up", async () => {
    const { clock, store, job, q } = setup([retryable()]);
    const j = await job();
    await q.deliver([j]);
    const again = scriptedSlack([]);
    const q2 = createDeliveryQueue({ store, channels: [SLACK], now: clock.now, random: half, drivers: { slack: again.driver } });
    clock.advance(2 * MIN);
    const [r] = await q2.runDue();
    expect(r!.status).toBe("sent");
    expect(again.sent).toHaveLength(1);
  });

  test("start() retries on a timer; stop() ends it", async () => {
    const { store, q, job } = setup([]);
    const j = await job();
    q.start(5);
    await Bun.sleep(40);
    q.stop();
    await q.idle();
    expect(store.getJob(j.id)!.status).toBe("sent");
  });

  test("prune drops old finished jobs and log rows", async () => {
    const { clock, store, q, job } = setup([]);
    await q.deliver([await job()]);
    clock.advance(31 * 24 * 60 * MIN);
    expect(store.prune(clock.now() - 30 * 24 * 60 * MIN)).toEqual({ jobs: 1, log: 1 });
    expect(store.listLog()).toEqual([]);
  });
});

describe("alert bus", () => {
  const SECRET = "whsec_bus_secret_0123456789abcdef";
  const channels: Channel[] = [
    { id: "slack-sec", type: "slack", config: { url: "https://hooks.slack.example/T1/B1/SLACK-URL-SECRET" } },
    { id: "slack-dev", type: "slack", config: { url: "https://hooks.slack.example/T1/B2/SLACK-URL-SECRET-2" } },
    { id: "hook", type: "webhook", config: { url: "https://receiver.acme.dev/corev", secret: SECRET } },
    { id: "off", type: "discord", enabled: false, config: { url: "https://discord.example/api/webhooks/1/DISCORD-SECRET" } },
  ];
  const subs: Subscription[] = [
    { id: "s1", channel_id: "slack-sec", events: ["review.critical_finding", "auth.*"], filters: {}, locked: true, scope: { tenant: "acme" } },
    { id: "s2", channel_id: "slack-dev", events: ["review.*"], filters: { repos: ["acme/*"] }, scope: { tenant: "acme", team: "backend" } },
    { id: "s3", channel_id: "hook", events: ["*"], filters: { min_severity: "warning" }, scope: { tenant: "acme" } },
    { id: "s4", channel_id: "off", events: ["*"], filters: {}, scope: { tenant: "acme" } },
    { id: "s5", channel_id: "gone", events: ["*"], filters: {}, scope: { tenant: "acme" } },
  ];

  test("publish: match, render once per type, enqueue, deliver", async () => {
    const clock = fakeClock();
    const store = new MemoryAlertStore();
    const f = fakeFetch(() => new Response("ok"));
    const bus = createAlertBus({ store, channels, subscriptions: subs, baseUrl: "https://corev.acme.dev", now: clock.now, random: half, sendOptions: { fetch: f.fetch } });

    const res = await bus.publish(sample("review.critical_finding"));
    expect(res.event_id).toBe("evt_review_critical_finding");
    expect(res.channels).toEqual(["slack-sec", "slack-dev", "hook", "off", "gone"]);
    expect(res.skipped).toEqual([
      { channel_id: "off", reason: "disabled" },
      { channel_id: "gone", reason: "not_found" },
    ]);
    expect(res.deliveries.map((d) => [d.channel_id, d.status])).toEqual([
      ["slack-sec", "sent"],
      ["slack-dev", "sent"],
      ["hook", "sent"],
    ]);
    expect(f.calls.map((c) => c.url)).toEqual(["https://hooks.slack.example/T1/B1/SLACK-URL-SECRET", "https://hooks.slack.example/T1/B2/SLACK-URL-SECRET-2", "https://receiver.acme.dev/corev"]);
    // Both Slack channels got the same rendering.
    expect(f.calls[0]!.body).toBe(f.calls[1]!.body);
    // The webhook is signed and links back.
    const hook = f.calls[2]!;
    expect(verify({ secret: SECRET, body: hook.body, signature: hook.headers["x-corev-signature"], timestamp: hook.headers["x-corev-timestamp"], now: clock.now })).toEqual({ ok: true });
    expect(hook.headers["x-corev-delivery"]).toBe(res.deliveries[2]!.delivery_id);
    expect(JSON.parse(hook.body).url).toBe("https://corev.acme.dev/w/acme/reviews/rv_42");
    // Nothing secret from channel config is stored with the jobs or the log.
    const stored = JSON.stringify([...store.jobs.values(), ...store.log]);
    for (const s of ["SLACK-URL-SECRET", SECRET, "DISCORD-SECRET"]) expect(stored).not.toContain(s);
    expect((await bus.history({ channel_id: "hook" })).map((r) => r.status)).toEqual(["sent"]);
  });

  test("filters apply: info review events skip the warning+ webhook; other repos skip the team", async () => {
    const store = new MemoryAlertStore();
    const f = fakeFetch();
    const bus = createAlertBus({ store, channels, subscriptions: subs, baseUrl: "https://corev.acme.dev", sendOptions: { fetch: f.fetch } });
    const res = await bus.publish(sample("review.started", { repo: "tools/cli" }));
    expect(res.channels).toEqual(["off", "gone"]);
    expect(res.deliveries).toEqual([]);
    expect(f.calls).toHaveLength(0);
  });

  test("a failing channel is retried by runDue while the others are done", async () => {
    const clock = fakeClock();
    const store = new MemoryAlertStore();
    let hookUp = false;
    const f = fakeFetch((c) => (c.url.includes("receiver") && !hookUp ? new Response("down", { status: 502 }) : new Response("ok")));
    const bus = createAlertBus({ store, channels, subscriptions: subs, baseUrl: "https://corev.acme.dev", now: clock.now, random: half, sendOptions: { fetch: f.fetch } });
    const res = await bus.publish(sample("auth.signin.failed"));
    expect(res.deliveries.map((d) => [d.channel_id, d.status])).toEqual([
      ["slack-sec", "sent"],
      ["hook", "retrying"],
    ]);
    expect(res.deliveries[1]!.last_error).toBe("Webhook answered HTTP 502: down");
    hookUp = true;
    clock.advance(2 * MIN);
    const retried = await bus.runDue();
    expect(retried.map((d) => [d.channel_id, d.status, d.attempts])).toEqual([["hook", "sent", 2]]);
  });

  test("subscriptions and channels can be lookups (the tenant.db shape)", async () => {
    const store = new MemoryAlertStore();
    const f = fakeFetch();
    const seen: string[] = [];
    const bus = createAlertBus({
      store,
      channels: async (id) => channels.find((c) => c.id === id),
      subscriptions: async (e) => (seen.push(e.tenant), subs.filter((s) => s.scope.tenant === e.tenant)),
      baseUrl: "https://corev.acme.dev",
      sendOptions: { fetch: f.fetch },
    });
    const res = await bus.publish(sample("system.worker.crashed"));
    expect(seen).toEqual(["acme"]);
    expect(res.deliveries.map((d) => d.channel_id)).toEqual(["hook"]);
  });

  test("events get an id when they have none; bad events are refused", async () => {
    const bus = createAlertBus({ store: new MemoryAlertStore(), channels: [], subscriptions: [], baseUrl: "https://corev.acme.dev" });
    const { id: _drop, ...noId } = sample("review.started");
    expect((await bus.publish(noId as never)).event_id).toMatch(/^evt_/);
    await expect(bus.publish({ ...noId, type: "nope" } as never)).rejects.toThrow("unknown alert event");
    expect(() => createAlertBus({ store: new MemoryAlertStore(), channels: [], subscriptions: [], baseUrl: "not a url" })).toThrow();
  });

  test("test() sends a channel's test message", async () => {
    const f = fakeFetch();
    const bus = createAlertBus({ store: new MemoryAlertStore(), channels, subscriptions: [], baseUrl: "https://corev.acme.dev", sendOptions: { fetch: f.fetch } });
    await bus.test(channels[0]!);
    expect(JSON.parse(f.calls[0]!.body).text).toContain("corev test alert");
    await bus.test(channels[2]!, "tst_1");
    expect(f.calls[1]!.headers["x-corev-delivery"]).toBe("tst_1");
  });
});
