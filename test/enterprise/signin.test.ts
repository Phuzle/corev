import { describe, expect, test } from "bun:test";
import { constants, generateKeyPairSync, sign } from "node:crypto";
import { ipAllowed, validCidr } from "../../src/enterprise/signin/ip";
import { checkClaims, verifyJwt } from "../../src/enterprise/signin/jwt";
import { RateLimiter } from "../../src/enterprise/signin/ratelimit";
import { safeReturn } from "../../src/enterprise/signin/routes";
import { HOST, tempHome, testInstance } from "../helpers";
import { runEnterprise } from "./orgs-helpers";

// Sign-in end to end runs in an Enterprise child process (signin.ent.ts); the pieces that
// don't depend on the edition are tested here.

runEnterprise("signin.ent.ts");

describe("IP allowlists", () => {
  test("addresses and CIDR ranges, IPv4 and IPv6", () => {
    expect(ipAllowed("10.1.2.3", ["10.0.0.0/8"])).toBe(true);
    expect(ipAllowed("11.0.0.1", ["10.0.0.0/8"])).toBe(false);
    expect(ipAllowed("203.0.113.4", ["203.0.113.4"])).toBe(true);
    expect(ipAllowed("203.0.113.5", ["203.0.113.4"])).toBe(false);
    expect(ipAllowed("::ffff:10.0.0.1", ["10.0.0.0/8"])).toBe(true);
    expect(ipAllowed("2001:db8::1", ["2001:db8::/32"])).toBe(true);
    expect(ipAllowed("2001:db9::1", ["2001:db8::/32"])).toBe(false);
    expect(ipAllowed("1.2.3.4", ["0.0.0.0/0"])).toBe(true);
    expect(ipAllowed(null, ["0.0.0.0/0"])).toBe(false);
    expect(ipAllowed("nonsense", ["0.0.0.0/0"])).toBe(false);
    for (const bad of ["10.0.0.0/33", "10.0.0/8", "2001:db8::/129", "x", "10.0.0.0/8/1"]) expect(validCidr(bad)).toBe(false);
  });
});

describe("rate limiter", () => {
  test("a sliding window per key", () => {
    let t = 0;
    const l = new RateLimiter(3, 1000, () => t);
    expect([l.hit("a"), l.hit("a"), l.hit("a"), l.hit("a")]).toEqual([true, true, true, false]);
    expect(l.hit("b")).toBe(true);
    t = 1001;
    expect(l.hit("a")).toBe(true);
    expect(() => {
      l.take("a");
      l.take("a");
      l.take("a");
    }).toThrow("too many");
  });
});

describe("ID tokens", () => {
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const make = (alg: string, key: any, claims: unknown, kid = "k") => {
    const data = `${b64({ alg, kid })}.${b64(claims)}`;
    const sig =
      alg === "ES256"
        ? sign("sha256", Buffer.from(data), { key, dsaEncoding: "ieee-p1363" })
        : alg === "PS256"
          ? sign("sha256", Buffer.from(data), { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 })
          : sign("sha256", Buffer.from(data), key);
    return `${data}.${sig.toString("base64url")}`;
  };
  const jwkOf = (k: any) => ({ ...k.export({ format: "jwk" }), kid: "k" });

  test("RS256, PS256 and ES256 verify; a swapped key, HS256 and none don't", () => {
    expect(verifyJwt(make("RS256", rsa.privateKey, { a: 1 }), [jwkOf(rsa.publicKey)])).toEqual({ a: 1 });
    expect(verifyJwt(make("PS256", rsa.privateKey, { a: 2 }), [jwkOf(rsa.publicKey)])).toEqual({ a: 2 });
    expect(verifyJwt(make("ES256", ec.privateKey, { a: 3 }), [jwkOf(ec.publicKey)])).toEqual({ a: 3 });
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
    expect(() => verifyJwt(make("RS256", other.privateKey, { a: 1 }), [jwkOf(rsa.publicKey)])).toThrow("signature");
    expect(() => verifyJwt(`${b64({ alg: "none" })}.${b64({ a: 1 })}.`, [jwkOf(rsa.publicKey)])).toThrow("isn't accepted");
    expect(() => verifyJwt(`${b64({ alg: "HS256" })}.${b64({ a: 1 })}.x`, [jwkOf(rsa.publicKey)])).toThrow("isn't accepted");
    // A tampered payload.
    const t = make("RS256", rsa.privateKey, { a: 1 }).split(".");
    expect(() => verifyJwt(`${t[0]}.${b64({ a: 2 })}.${t[2]}`, [jwkOf(rsa.publicKey)])).toThrow("signature");
  });

  test("claims: issuer, audience, authorized party, expiry, nonce", () => {
    const now = 1_800_000_000_000;
    const ok = { iss: "https://idp", aud: "c", exp: now / 1000 + 60, iat: now / 1000, nonce: "n" };
    const want = { issuer: "https://idp", clientId: "c", nonce: "n", now };
    expect(() => checkClaims(ok, want)).not.toThrow();
    expect(() => checkClaims({ ...ok, aud: ["c", "d"] }, want)).toThrow("authorized party");
    expect(() => checkClaims({ ...ok, aud: ["c", "d"], azp: "c" }, want)).not.toThrow();
    expect(() => checkClaims({ ...ok, exp: now / 1000 - 600 }, want)).toThrow("expired");
    expect(() => checkClaims({ ...ok, iat: now / 1000 + 600 }, want)).toThrow("future");
    expect(() => checkClaims({ ...ok, nonce: undefined }, want)).toThrow("nonce");
    expect(() => checkClaims({ ...ok, iss: "https://idp/" }, want)).toThrow("issuer");
  });
});

test("return paths stay inside corev", () => {
  expect(safeReturn("/w/acme/reviews?x=1")).toBe("/w/acme/reviews?x=1");
  for (const bad of ["https://evil.test", "//evil.test", "/\\evil.test", "evil", "/api/auth/signout", "/a\nb", 5]) expect(safeReturn(bad)).toBeUndefined();
});

describe("Personal edition", () => {
  test("has no sign-in routes", async () => {
    const home = tempHome();
    const inst = testInstance({ workers: 1 });
    try {
      const r = await inst.app.request("/api/auth/providers", { headers: HOST });
      // Not a route: the page (or a 404) answers, never sign-in JSON.
      expect(r.headers.get("content-type") ?? "").not.toContain("application/json");
      const meta = (await (await inst.app.request("/api/meta", { headers: HOST })).json()) as any;
      expect(meta.me).toBeNull();
      expect(meta.setup_needed).toBe(false);
    } finally {
      await inst.close();
      home.done();
    }
  });
});
