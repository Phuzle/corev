import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { clientIp } from "../../src/auth/client-ip";
import { tempHome, testInstance, W } from "../helpers";

// X-Forwarded-For is the client's to choose: corev reads it only behind a proxy (COREV_TRUST_PROXY=1),
// and then only the last hop, the one that proxy added.

const ipOf = async (headers: Record<string, string>, socket?: string) => {
  const app = new Hono();
  app.get("/", (c) => c.text(clientIp(c) ?? "none"));
  const env = socket ? { requestIP: () => ({ address: socket }) } : undefined;
  return (await app.request("/", { headers }, env)).text();
};

describe("clientIp", () => {
  afterEach(() => {
    delete process.env.COREV_TRUST_PROXY;
  });

  test("ignores X-Forwarded-For unless COREV_TRUST_PROXY is on", async () => {
    expect(await ipOf({ "x-forwarded-for": "203.0.113.9" }, "::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(await ipOf({ "x-forwarded-for": "203.0.113.9" })).toBe("none");
  });

  test("behind a proxy, takes the last hop only, and only when it's an IP", async () => {
    process.env.COREV_TRUST_PROXY = "1";
    expect(await ipOf({ "x-forwarded-for": "203.0.113.9, 198.51.100.7" }, "192.0.2.1")).toBe("198.51.100.7");
    expect(await ipOf({ "x-forwarded-for": "203.0.113.9, not-an-ip" }, "192.0.2.1")).toBe("192.0.2.1");
  });
});

describe("main-process audit rows", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance();
  });
  afterAll(async () => {
    delete process.env.COREV_TRUST_PROXY;
    await inst.close();
    home.done();
  });
  const lastIp = async () => (await inst.control.auditLog(1))[0];

  test("don't store a spoofed X-Forwarded-For", async () => {
    await inst.app.request("/api/vault/lock", { method: "POST", headers: { ...W, "x-forwarded-for": "203.0.113.9" }, body: "{}" });
    expect(await lastIp()).toMatchObject({ action: "vault.locked", ip: null });
  });

  test("behind a proxy, store the proxy's hop, not the whole list", async () => {
    process.env.COREV_TRUST_PROXY = "1";
    await inst.app.request("/api/vault/lock", { method: "POST", headers: { ...W, "x-forwarded-for": "203.0.113.9, 198.51.100.7" }, body: "{}" });
    expect(await lastIp()).toMatchObject({ action: "vault.locked", ip: "198.51.100.7" });
  });
});
