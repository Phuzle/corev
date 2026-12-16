import { afterAll, beforeAll, expect, test } from "bun:test";
import { tempHome, testInstance, W } from "../helpers";

// Ten wrong passphrases in ten minutes lock out the address that sent them, not everyone.

let home: ReturnType<typeof tempHome>;
let inst: ReturnType<typeof testInstance>;
const PASS = ["correct", "horse", "battery"].join(" ");

beforeAll(async () => {
  home = tempHome();
  inst = testInstance();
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
