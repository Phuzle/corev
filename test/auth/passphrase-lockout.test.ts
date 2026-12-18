import { afterAll, beforeAll, expect, test } from "bun:test";
import { lockoutKey } from "../../src/server";
import { tempHome, testInstance, W } from "../helpers";

// Ten wrong passphrases in ten minutes lock out the address that sent them, not everyone.

let home: ReturnType<typeof tempHome>;
let inst: Awaited<ReturnType<typeof testInstance>>;
const PASS = ["correct", "horse", "battery"].join(" ");

beforeAll(async () => {
  home = tempHome();
  inst = await testInstance();
  process.env.COREV_TRUST_PROXY = "1";
  expect((await inst.app.request("/api/vault/passphrase", { method: "POST", headers: W, body: JSON.stringify({ next: PASS }) })).status).toBe(200);
  await inst.app.request("/api/vault/lock", { method: "POST", headers: W, body: "{}" });
});
afterAll(async () => {
  delete process.env.COREV_TRUST_PROXY;
  await inst.close();
  home.done();
});

const unlock = async (from: string, passphrase: string) =>
  (await inst.app.request("/api/vault/unlock", { method: "POST", headers: { ...W, "x-forwarded-for": from }, body: JSON.stringify({ passphrase }) })).status;

test("one address's wrong passphrases don't lock out another", async () => {
  for (let i = 0; i < 10; i++) expect(await unlock("198.51.100.7", "wrong one here")).toBe(403);
  expect(await unlock("198.51.100.7", PASS)).toBe(429);
  expect(await unlock("198.51.100.8", "wrong one here")).toBe(403);
  expect(await unlock("198.51.100.8", PASS)).toBe(200);
});

test("an IPv6 /64 counts as one address", async () => {
  expect(lockoutKey("2001:db8:1:2::5")).toBe("2001:db8:1:2::/64");
  expect(lockoutKey("2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
  expect(lockoutKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
  expect(lockoutKey("198.51.100.7")).toBe("198.51.100.7");
  expect(lockoutKey(null)).toBe("unknown");
  for (let i = 0; i < 10; i++) expect(await unlock(`2001:db8:9:9::${i + 1}`, "wrong one here")).toBe(403);
  expect(await unlock("2001:db8:9:9::ffff", PASS)).toBe(429);
});

test("many addresses together hit the overall ceiling", async () => {
  // 21 wrong so far from the tests above; fill up to 100 from fresh addresses, 5 each.
  let sent = 21;
  for (let a = 0; sent < 100; a++) {
    for (let i = 0; i < 5 && sent < 100; i++, sent++) expect(await unlock(`203.0.113.${a}`, "wrong one here")).toBe(403);
  }
  expect(await unlock("192.0.2.200", PASS)).toBe(429);
}, 30_000); // ~80 passphrase checks: slower than the 5 s default on CI's macOS runners
