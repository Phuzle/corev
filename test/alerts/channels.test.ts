import { describe, expect, test } from "bun:test";
import { send as discord, validate as validateDiscord } from "../../src/alerts/channels/discord";
import { send as googlechat } from "../../src/alerts/channels/googlechat";
import { postJson } from "../../src/alerts/channels/http";
import { validateChannel } from "../../src/alerts/channels/index";
import { send as mattermost } from "../../src/alerts/channels/mattermost";
import { send as slack, test as testSlack } from "../../src/alerts/channels/slack";
import { send as teams } from "../../src/alerts/channels/teams";
import { send as sendWebhook, sign, test as testWebhook, validate as validateWebhook, verify, verifyRequest } from "../../src/alerts/channels/webhook";
import { render } from "../../src/alerts/render";
import { DeliveryError } from "../../src/alerts/types";
import { fakeFetch, sample, T0 } from "./helpers";

const OPTS = { baseUrl: "https://corev.acme.dev" };
const SECRET = "whsec_0123456789abcdef0123456789abcdef";
const HOOK = "https://hooks.example.com/services/T1/B1/SLACKSECRETTOKEN";

describe("webhook signing", () => {
  const body = JSON.stringify({ hello: "world" });
  const ts = Math.floor(T0 / 1000);
  const now = () => T0;

  test("a good signature verifies", () => {
    expect(verify({ secret: SECRET, body, signature: sign(SECRET, ts, body), timestamp: String(ts), now })).toEqual({ ok: true });
    expect(sign(SECRET, ts, body)).toMatch(/^sha256=[0-9a-f]{64}$/);
  });

  test("the wrong secret fails", () => {
    expect(verify({ secret: "whsec_wrong_wrong_wrong_wrong", body, signature: sign(SECRET, ts, body), timestamp: ts, now })).toEqual({ ok: false, reason: "bad_signature" });
  });

  test("a stale or future timestamp fails, even with a good signature", () => {
    const old = ts - 301;
    expect(verify({ secret: SECRET, body, signature: sign(SECRET, old, body), timestamp: old, now })).toEqual({ ok: false, reason: "stale" });
    const future = ts + 600;
    expect(verify({ secret: SECRET, body, signature: sign(SECRET, future, body), timestamp: future, now })).toEqual({ ok: false, reason: "stale" });
    expect(verify({ secret: SECRET, body, signature: sign(SECRET, old, body), timestamp: old, now, toleranceSec: 600 })).toEqual({ ok: true });
  });

  test("a changed body or a moved timestamp fails", () => {
    expect(verify({ secret: SECRET, body: body.replace("world", "w0rld"), signature: sign(SECRET, ts, body), timestamp: ts, now }).ok).toBe(false);
    expect(verify({ secret: SECRET, body, signature: sign(SECRET, ts, body), timestamp: ts - 1, now }).ok).toBe(false);
  });

  test("missing and malformed headers", () => {
    expect(verify({ secret: SECRET, body, signature: null, timestamp: ts, now })).toEqual({ ok: false, reason: "missing" });
    expect(verify({ secret: SECRET, body, signature: "sha256=abc", timestamp: ts, now })).toEqual({ ok: false, reason: "malformed" });
    expect(verify({ secret: SECRET, body, signature: sign(SECRET, ts, body), timestamp: "soon", now })).toEqual({ ok: false, reason: "malformed" });
  });

  test("several secrets while rotating", () => {
    expect(verify({ secret: ["whsec_old_old_old_old_old", SECRET], body, signature: sign(SECRET, ts, body), timestamp: ts, now })).toEqual({ ok: true });
  });
});

describe("webhook channel", () => {
  test("POSTs signed JSON that the receiver can verify", async () => {
    const f = fakeFetch(() => new Response(null, { status: 204 }));
    const rendered = render(sample("review.critical_finding"), "webhook", OPTS);
    const res = await sendWebhook({ url: "https://hooks.acme.dev/corev", secret: SECRET, headers: { Authorization: "Bearer receiver-token" } }, rendered, {
      fetch: f.fetch,
      deliveryId: "dlv_1",
      now: () => T0,
    });
    expect(res.status).toBe(204);
    const c = f.calls[0]!;
    expect(c.method).toBe("POST");
    expect(c.url).toBe("https://hooks.acme.dev/corev");
    expect(c.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(c.headers["x-corev-event"]).toBe("review.critical_finding");
    expect(c.headers["x-corev-delivery"]).toBe("dlv_1");
    expect(c.headers["x-corev-timestamp"]).toBe(String(T0 / 1000));
    expect(c.headers.authorization).toBe("Bearer receiver-token");
    expect(JSON.parse(c.body).url).toBe("https://corev.acme.dev/w/acme/reviews/rv_42");
    expect(verify({ secret: SECRET, body: c.body, signature: c.headers["x-corev-signature"], timestamp: c.headers["x-corev-timestamp"], now: () => T0 })).toEqual({ ok: true });
    expect(c.body).not.toContain(SECRET);
  });

  test("end to end against a real server with verifyRequest", async () => {
    const got: { ok: boolean; body: string }[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const r = await verifyRequest(req, SECRET);
        got.push(r);
        return new Response(r.ok ? "ok" : "bad", { status: r.ok ? 200 : 401 });
      },
    });
    try {
      const url = `http://127.0.0.1:${server.port}/hook`;
      const res = await testWebhook({ url, secret: SECRET }, OPTS);
      expect(res.status).toBe(200);
      expect(got[0]!.ok).toBe(true);
      expect(JSON.parse(got[0]!.body).type).toBe("corev.test");
      const err = await testWebhook({ url, secret: "whsec_not_the_right_one" }, OPTS).catch((e) => e);
      expect(err).toBeInstanceOf(DeliveryError);
      expect(err.retryable).toBe(false);
      expect(err.message).toContain("HTTP 401");
    } finally {
      server.stop(true);
    }
  });

  test("config checks", () => {
    expect(validateWebhook({ url: "https://x.dev", secret: SECRET })).toEqual([]);
    const errs = validateWebhook({ url: "ftp://x.dev", secret: "short", headers: { "X-Corev-Signature": "x", "Bad Header": "y", "X-Ok": "a\nb" } });
    expect(errs).toContain("url must be an http(s) URL");
    expect(errs).toContain("secret must be at least 16 characters");
    expect(errs).toContain("header X-Corev-Signature is set by corev");
    expect(errs).toContain('header name "Bad Header" isn\'t valid');
    expect(errs).toContain("header X-Ok must be a single-line string");
    expect(validateChannel("pager", {})).toEqual(['unknown channel type "pager"']);
  });
});

describe("HTTP errors", () => {
  const post = (status: number, headers: Record<string, string> = {}, body = "nope") =>
    postJson(HOOK, { a: 1 }, { service: "Slack", fetch: fakeFetch(() => new Response(body, { status, headers })).fetch, now: () => T0 }).catch((e) => e);

  test("5xx and 429 retry; 429 honours Retry-After", async () => {
    const e500 = await post(503);
    expect(e500).toBeInstanceOf(DeliveryError);
    expect(e500.retryable).toBe(true);
    expect(e500.status).toBe(503);
    const e429 = await post(429, { "retry-after": "120" });
    expect(e429.retryable).toBe(true);
    expect(e429.retryAfterMs).toBe(120_000);
    const dated = await post(429, { "retry-after": new Date(T0 + 30_000).toUTCString() });
    expect(dated.retryAfterMs).toBe(30_000);
  });

  test("4xx fails at once, with a hint", async () => {
    const e404 = await post(404, {}, "no_service");
    expect(e404.retryable).toBe(false);
    expect(e404.message).toBe("Slack answered HTTP 404: no_service (the webhook was deleted or the URL is wrong)");
    const e403 = await post(403, {}, "invalid_token");
    expect(e403.message).toContain("check the webhook URL or secret");
  });

  test("redirects aren't followed", async () => {
    const e = await post(302, { location: "https://elsewhere.example" }, "");
    expect(e.retryable).toBe(false);
    expect(e.message).toContain("redirected");
  });

  test("the URL (which holds the token) never appears in errors", async () => {
    const echo = await post(400, {}, `bad request to ${HOOK}`);
    expect(echo.message).not.toContain("SLACKSECRETTOKEN");
    const net = await postJson(HOOK, {}, {
      service: "Slack",
      fetch: fakeFetch(() => {
        throw Object.assign(new Error(`connect ECONNREFUSED for ${HOOK}`), {});
      }).fetch,
    }).catch((e) => e);
    expect(net.retryable).toBe(true);
    expect(net.message).toContain("couldn't connect");
    expect(net.message).not.toContain("SLACKSECRETTOKEN");
  });

  test("timeouts are retryable", async () => {
    const neverFetch = ((_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "TimeoutError"))))) as unknown as typeof fetch;
    const e = await postJson(HOOK, {}, { service: "Slack", fetch: neverFetch, timeoutMs: 50 }).catch((x) => x);
    expect(e.retryable).toBe(true);
    expect(e.message).toBe("Slack: no response within 50ms");
  });

  test("bad URLs are config errors", async () => {
    const e = await postJson("not a url", {}, { service: "Slack" }).catch((x) => x);
    expect(e.retryable).toBe(false);
    expect(e.message).toBe("Slack: url is not a valid URL");
    expect(validateChannel("slack", { url: "https://user:pass@x.dev/h" })).toEqual(["url must not contain a user name or password"]);
  });
});

describe("chat channels", () => {
  const e = sample("review.critical_finding");

  test("Slack posts Block Kit as is", async () => {
    const f = fakeFetch();
    await slack({ url: HOOK }, render(e, "slack", OPTS), { fetch: f.fetch });
    const body = JSON.parse(f.calls[0]!.body);
    expect(f.calls[0]!.url).toBe(HOOK);
    expect(body.blocks[0].type).toBe("header");
    expect(body.text).toContain("Critical finding in acme/api");
    await testSlack({ url: HOOK }, { ...OPTS, fetch: f.fetch });
    expect(JSON.parse(f.calls[1]!.body).text).toContain("corev test alert");
  });

  test("Teams posts an Adaptive Card", async () => {
    const f = fakeFetch(() => new Response(null, { status: 202 }));
    const res = await teams({ url: "https://prod-1.westus.logic.azure.com/workflows/x/triggers/manual/paths/invoke?sig=abc" }, render(e, "teams", OPTS), { fetch: f.fetch });
    expect(res.status).toBe(202);
    const body = JSON.parse(f.calls[0]!.body);
    expect(body.type).toBe("message");
    expect(body.attachments[0].contentType).toBe("application/vnd.microsoft.card.adaptive");
    expect(body.attachments[0].content.type).toBe("AdaptiveCard");
    expect(body.attachments[0].content.actions[0]).toEqual({ type: "Action.OpenUrl", title: "Open in corev", url: "https://corev.acme.dev/w/acme/reviews/rv_42" });
  });

  test("Discord: embed, name override and thread", async () => {
    const f = fakeFetch(() => new Response(null, { status: 204 }));
    await discord({ url: "https://discord.com/api/webhooks/1/tok", username: "corev", thread_id: "123456" }, render(e, "discord", OPTS), { fetch: f.fetch });
    expect(f.calls[0]!.url).toBe("https://discord.com/api/webhooks/1/tok?thread_id=123456");
    const body = JSON.parse(f.calls[0]!.body);
    expect(body.username).toBe("corev");
    expect(body.embeds[0].color).toBe(0xdc2626);
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(validateDiscord({ url: "https://discord.com/api/webhooks/1/tok", thread_id: "abc" })).toEqual(["thread_id must be a Discord id"]);
  });

  test("Google Chat: card, optional thread key", async () => {
    const f = fakeFetch(() => Response.json({ name: "spaces/X/messages/Y" }));
    const url = "https://chat.googleapis.com/v1/spaces/X/messages?key=K&token=T";
    await googlechat({ url, thread_key: "corev-alerts" }, render(e, "googlechat", OPTS), { fetch: f.fetch });
    const u = new URL(f.calls[0]!.url);
    expect(u.searchParams.get("key")).toBe("K");
    expect(u.searchParams.get("messageReplyOption")).toBe("REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD");
    const body = JSON.parse(f.calls[0]!.body);
    expect(body.thread).toEqual({ threadKey: "corev-alerts" });
    expect(body.cardsV2[0].card.header.title).toBe("Critical finding in acme/api");
  });

  test("Mattermost: attachment plus channel and name overrides", async () => {
    const f = fakeFetch();
    await mattermost({ url: "https://mm.acme.dev/hooks/abc", channel: "alerts", username: "corev" }, render(e, "mattermost", OPTS), { fetch: f.fetch });
    const body = JSON.parse(f.calls[0]!.body);
    expect(body.channel).toBe("alerts");
    expect(body.username).toBe("corev");
    expect(body.attachments[0].title_link).toBe("https://corev.acme.dev/w/acme/reviews/rv_42");
  });
});
