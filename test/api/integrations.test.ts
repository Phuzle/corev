import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { addressOf } from "../../src/api/integrations";
import { EMAIL_PRESETS } from "../../src/shared/governance";
import { tenantDbFile } from "../../src/store/tenant";
import { fakeSmtp } from "../alerts/helpers";
import { HOST, tempHome, testInstance, W } from "../helpers";

// Integrations → Email through the HTTP API and a real tenant worker, against a
// fake SMTP server on loopback.

describe("integrations API: email", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let smtp: Awaited<ReturnType<typeof fakeSmtp>>;
  let ws = "";
  const PASS = "smtp-" + "p4ss-w0rd-123456";

  const get = async (path: string) => {
    const r = await inst.app.request(`/api/w/${ws}${path}`, { headers: HOST });
    return { status: r.status, body: (await r.json()) as any };
  };
  const send = async (method: string, path: string, body?: unknown) => {
    const r = await inst.app.request(`/api/w/${ws}${path}`, { method, headers: W, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance({ workers: 1 });
    smtp = await fakeSmtp({ users: { corev: PASS }, auth: ["PLAIN", "LOGIN"], requireAuth: true });
    ws = ((await (await inst.app.request("/api/workspaces", { method: "POST", headers: W, body: JSON.stringify({ name: "Mail" }) })).json()) as any).id;
  });
  afterAll(async () => {
    await smtp.close();
    await inst.close();
    home.done();
  });

  const setup = (over: Record<string, unknown> = {}) => ({ preset: "custom", host: "127.0.0.1", port: smtp.port, security: "none", user: "corev", from: "corev <alerts@example.com>", ...over });

  test("nothing is set up at first, and sending says so", async () => {
    const r = await get("/email");
    expect(r.body.configured).toBe(false);
    expect((await send("POST", "/email/test", { to: "me@example.com" })).status).toBe(409);
  });

  test("bad settings are refused with a reason", async () => {
    expect((await send("PUT", "/email", setup({ host: "smtp example com" }))).body.error).toContain("host");
    expect((await send("PUT", "/email", setup({ port: 70000 }))).status).toBe(400);
    expect((await send("PUT", "/email", setup({ security: "ssl" }))).status).toBe(400);
    expect((await send("PUT", "/email", setup({ from: "not an address" }))).body.error).toContain("from");
    expect((await send("PUT", "/email", setup({ preset: "made-up" }))).status).toBe(400);
  });

  test("the password is sealed and never returned", async () => {
    const r = await send("PUT", "/email", setup({ pass: PASS }));
    expect(r.status).toBe(200);
    expect(r.body.has_pass).toBe(true);
    expect(JSON.stringify(r.body)).not.toContain(PASS);
    expect(JSON.stringify((await get("/email")).body)).not.toContain(PASS);
    expect(readFileSync(tenantDbFile(ws)).includes(PASS)).toBe(false);
    // Saving again without `pass` keeps it.
    expect((await send("PUT", "/email", setup())).body.has_pass).toBe(true);
  });

  test("test connection logs in without sending", async () => {
    const r = await send("POST", "/email/verify");
    expect(r.body.ok).toBe(true);
    expect(r.body.auth).toContain("PLAIN");
    expect(smtp.messages).toHaveLength(0);
  });

  test("a test email goes out and shows in the log with the server's reply", async () => {
    expect((await send("POST", "/email/test", { to: "nope" })).status).toBe(400);
    const r = await send("POST", "/email/test", { to: "me@example.com" });
    expect(r.body.ok).toBe(true);
    expect(smtp.messages).toHaveLength(1);
    expect(smtp.messages[0]!.to).toEqual(["me@example.com"]);
    expect(smtp.messages[0]!.from).toBe("alerts@example.com");
    const log = (await get("/email/log")).body;
    expect(log[0].event_type).toBe("test");
    expect(log[0].status).toBe("sent");
    expect(log[0].response).toBeTruthy();
  });

  test("a wrong password fails the test with the server's reason, logged", async () => {
    await send("PUT", "/email", setup({ pass: "wrong-password" }));
    const r = await send("POST", "/email/test", { to: "me@example.com" });
    expect(r.body.ok).toBe(false);
    expect(r.body.error).toMatch(/auth|535|accepted/i);
    expect(r.body.error).not.toContain("wrong-password");
    const log = (await get("/email/log")).body;
    expect(log[0].status).toBe("failed");
    await send("PUT", "/email", setup({ pass: PASS }));
  });

  test("an email alert channel sends through the workspace's email setup", async () => {
    const ch = await send("POST", "/alerts/channels", { type: "email", name: "Team inbox", config: { to: "a@example.com, b@example.com", smtp: { host: "evil.example.com", from: "x@evil.example.com" } } });
    expect(ch.status).toBe(201);
    expect(ch.body.config.to).toEqual(["a@example.com", "b@example.com"]);
    expect(ch.body.config.smtp).toBeUndefined();
    const before = smtp.messages.length;
    const r = await send("POST", `/alerts/channels/${ch.body.id}/test`);
    expect(r.body.ok).toBe(true);
    expect(smtp.messages.length).toBe(before + 1);
    expect(smtp.messages.at(-1)!.to).toEqual(["a@example.com", "b@example.com"]);
    expect((await get("/email/log")).body.some((l: any) => l.channel_id === ch.body.id)).toBe(true);
  });

  test("the sender check needs an address", async () => {
    expect((await send("POST", "/email/sender-check", { from: "nobody" })).status).toBe(400);
    expect((await send("POST", "/email/sender-check", { from: "a@example.com", selector: "bad selector!" })).status).toBe(400);
  });

  test("removing the setup forgets the sender and erases the password", async () => {
    expect((await send("PUT", "/email", setup({ pass: PASS }))).status).toBe(200);
    const r = await send("DELETE", "/email");
    expect(r.status).toBe(200);
    expect(r.body.configured).toBe(false);
    expect(r.body.has_pass).toBe(false);
    expect((await send("POST", "/email/test", { to: "dev@example.com" })).status).toBe(409);
    // Set it up again for any later test.
    expect((await send("PUT", "/email", setup({ pass: PASS }))).status).toBe(200);
  });

  test("From parsing and presets", () => {
    expect(addressOf("corev <alerts@example.com>")).toBe("alerts@example.com");
    expect(addressOf("alerts@example.com")).toBe("alerts@example.com");
    expect(addressOf("corev")).toBeNull();
    for (const p of EMAIL_PRESETS) {
      if (p.id === "custom") continue;
      expect(p.source).toStartWith("https://");
      expect(p.host).toBeTruthy();
      expect([465, 587]).toContain(p.port);
      expect(p.security).toBe(p.port === 465 ? "tls" : "starttls");
    }
  });
});
