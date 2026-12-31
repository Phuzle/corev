import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { EDITION } from "../../src/edition";
import { makeLimits, setLimits } from "../../src/enterprise/signin/ratelimit";
import { issueResetToken, issueSetupToken } from "../../src/enterprise/signin/setup";
import { fakeSmtp, parseMail } from "../alerts/helpers";
import { HOST, tempHome, testInstance } from "../helpers";
import { fakeIdp } from "./signin-fakes";
import { sqlAll, sqlGet, sqlRun } from "../db";

// Enterprise sign-in end to end, against a fake identity provider and a fake SMTP server on
// loopback. Run by signin.test.ts in a child process with COREV_BUILD_EDITION=enterprise.

let home: ReturnType<typeof tempHome>;
let inst: Awaited<ReturnType<typeof testInstance>>;
let idp: Awaited<ReturnType<typeof fakeIdp>>;
let smtp: Awaited<ReturnType<typeof fakeSmtp>>;
let ipN = 0;

/** One browser: its own cookies, IP and user agent. */
class Browser {
  jar = new Map<string, string>();
  constructor(
    public ip = `198.51.100.${++ipN}`,
    public ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  ) {}
  cookieHeader() {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  absorb(r: Response) {
    for (const sc of r.headers.getSetCookie()) {
      const [pair] = sc.split(";");
      const [k, ...v] = pair!.split("=");
      const val = v.join("=");
      if (!val || /max-age=0/i.test(sc) || /expires=Thu, 01 Jan 1970/i.test(sc)) this.jar.delete(k!.trim());
      else this.jar.set(k!.trim(), val);
    }
  }
  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { ...HOST, "x-forwarded-for": this.ip, "user-agent": this.ua, ...headers };
    if (this.jar.size) h.cookie = this.cookieHeader();
    if (method !== "GET") Object.assign(h, { "x-corev": "1", "content-type": "application/json" });
    const r = await inst.app.request(path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    this.absorb(r);
    return r;
  }
  async json(method: string, path: string, body?: unknown, headers?: Record<string, string>) {
    const r = await this.req(method, path, body, headers);
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  }
  async meta() {
    return (await this.json("GET", "/api/meta")).body;
  }
}

const errorOf = (r: Response) => {
  if (!r.headers.get("location")?.startsWith("/signin?failed=1")) return "";
  const c = r.headers.getSetCookie().find((x) => x.startsWith("corev_signin_error="));
  return c ? decodeURIComponent(c.split(";")[0]!.slice("corev_signin_error=".length)) : "";
};

async function start(b: Browser, provider: string, extra: Record<string, unknown> = {}) {
  const r = await b.json("POST", "/api/auth/start", { provider, ...extra });
  expect(r.status).toBe(200);
  return r.body.url as string;
}

async function callback(b: Browser, provider: string, url: string, code: string, extra: Record<string, string> = {}) {
  const state = new URL(url).searchParams.get("state")!;
  return b.req("GET", `/api/auth/${provider}/callback?${new URLSearchParams({ code, state, ...extra })}`);
}

async function signInWith(b: Browser, provider: string, grant: Parameters<typeof idp.grant>[1], extra: Record<string, unknown> = {}) {
  const url = await start(b, provider, extra);
  return callback(b, provider, url, idp.grant(url, grant));
}

const oidcClaims = (sub: string, email: string, more: Record<string, unknown> = {}) => ({ claims: { sub, email, email_verified: true, name: sub, ...more } });

let admin: Browser;

beforeAll(async () => {
  process.env.COREV_TRUST_PROXY = "1";
  home = tempHome();
  inst = await testInstance({ workers: 1 });
  idp = await fakeIdp();
  smtp = await fakeSmtp();
});

afterAll(async () => {
  await Bun.sleep(200); // new-device emails are sent in the background
  idp?.stop();
  await smtp?.close();
  await inst?.close();
  home?.done();
});

beforeEach(() => setLimits(makeLimits()));

describe("enterprise sign-in", () => {
  test("runs as Enterprise", () => expect(EDITION).toBe("enterprise"));

  test("nothing but sign-in is open before anyone signs in", async () => {
    const b = new Browser();
    expect((await b.json("GET", "/api/w/demo/reviews")).status).toBe(401);
    expect((await b.json("GET", "/api/instance/signin")).status).toBe(401);
    const opts = (await b.json("GET", "/api/auth/providers")).body;
    expect(opts.buttons).toEqual([]);
    expect(opts.setup_needed).toBe(true);
    expect((await b.meta()).setup_needed).toBe(true);
  });

  test("first run: the setup link sets up a provider, and whoever signs in through it becomes instance admin", async () => {
    const token = (await issueSetupToken(inst.control))!;
    const b = new Browser();
    expect((await b.json("GET", `/api/auth/setup?token=${token}`)).body.valid).toBe(true);
    // Without the link's token, setup routes refuse.
    expect((await b.json("PUT", "/api/auth/setup/signin/providers/okta", { kind: "oidc" }, { "x-corev-setup": "nope" })).status).toBe(403);
    const put = await b.json(
      "PUT",
      "/api/auth/setup/signin/providers/okta",
      { kind: "oidc", preset: "okta", name: "Okta", issuer: `${idp.base}/oidc`, client_id: "corev-client", client_secret: "s3cret-oidc", enabled: true },
      { "x-corev-setup": token },
    );
    expect(put.status).toBe(200);
    expect(put.body.providers[0]).toMatchObject({ id: "okta", has_secret: true, enabled: true });
    expect(JSON.stringify(put.body)).not.toContain("s3cret-oidc");
    // The secret is sealed, not stored in the clear.
    const sealed = await sqlGet(inst.control, "SELECT sealed FROM instance_secrets WHERE name = 'signin.okta.client_secret'") as { sealed: string };
    expect(sealed.sealed).toStartWith("v1.");
    expect(sealed.sealed).not.toContain("s3cret");

    const r = await signInWith(b, "okta", oidcClaims("admin-1", "ines@acme.test"), { setup: token });
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/");
    const me = (await b.meta()).me;
    expect(me).toMatchObject({ email: "ines@acme.test", instance_admin: true, method: "okta" });
    // The link worked once.
    expect((await b.json("GET", `/api/auth/setup?token=${token}`)).body.valid).toBe(false);
    expect((await new Browser().json("GET", "/api/auth/setup/signin", undefined, { "x-corev-setup": token })).status).toBe(403);
    expect(await issueSetupToken(inst.control)).toBeNull();
    admin = b;
    // The client secret went to the token endpoint with HTTP Basic, never in a URL.
    const tok = idp.requests.filter((x) => x.path === "/oidc/token").at(-1)!;
    expect(tok.auth).toStartWith("Basic ");
    expect(idp.requests.every((x) => !x.path.includes("s3cret"))).toBe(true);
  });

  test("the session cookie is HttpOnly, SameSite=Lax and holds a token stored only as a hash", async () => {
    const b = new Browser();
    const url = await start(b, "okta");
    const code = idp.grant(url, oidcClaims("admin-1", "ines@acme.test"));
    const state = new URL(url).searchParams.get("state")!;
    const r = await inst.app.request(`/api/auth/okta/callback?code=${code}&state=${state}`, { headers: { ...HOST, cookie: b.cookieHeader(), "x-forwarded-for": b.ip } });
    const sc = r.headers.getSetCookie().find((c) => c.startsWith("corev_sid="))!;
    expect(sc).toMatch(/HttpOnly/i);
    expect(sc).toMatch(/SameSite=Lax/i);
    expect(sc).not.toMatch(/Secure/i); // plain http here
    const token = sc.split(";")[0]!.split("=")[1]!;
    expect(await sqlGet(inst.control, "SELECT 1 FROM sessions WHERE hash = ?", token)).toBeNull();
    // Behind TLS the cookie is Secure.
    const t = new Browser();
    const u2 = await start(t, "okta");
    const r2 = await inst.app.request(`https://corev.localhost:4985/api/auth/okta/callback?code=${idp.grant(u2, oidcClaims("admin-1", "ines@acme.test"))}&state=${new URL(u2).searchParams.get("state")}`, {
      headers: { ...HOST, cookie: t.cookieHeader(), "x-forwarded-for": t.ip },
    });
    expect(r2.headers.getSetCookie().find((c) => c.startsWith("corev_sid="))).toMatch(/Secure/i);
  });

  test("OIDC: PKCE, state and nonce are sent, and the callback URL is this instance's", async () => {
    const url = new URL(await start(new Browser(), "okta"));
    expect(url.origin + url.pathname).toBe(`${idp.base}/oidc/authorize`);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
    expect(url.searchParams.get("nonce")).toMatch(/^[\w-]{16,}$/);
    expect(url.searchParams.get("state")).toMatch(/^[\w-]{24,}$/);
    expect(url.searchParams.get("redirect_uri")).toBe("http://corev.localhost:4985/api/auth/okta/callback");
    expect(url.searchParams.get("scope")).toContain("openid");
  });

  test("restricted sign-up: a stranger is refused, then let in once sign-up is open", async () => {
    const b = new Browser();
    const r = await signInWith(b, "okta", oidcClaims("stranger", "sam@else.test"));
    expect(r.status).toBe(302);
    expect(errorOf(r)).toContain("no corev account");
    expect((await b.meta()).me).toBeNull();
    expect((await admin.json("PUT", "/api/instance/signin", { signup: "open" })).status).toBe(200);
    const ok = await signInWith(b, "okta", oidcClaims("stranger", "sam@else.test"));
    expect(ok.headers.get("location")).toBe("/");
    expect((await b.meta()).me.email).toBe("sam@else.test");
  });

  test("OIDC: bad state, another browser, bad signature, alg none, wrong nonce, expired token, unverified email", async () => {
    const b = new Browser();
    // Unknown state.
    const url = await start(b, "okta");
    const code = idp.grant(url, oidcClaims("x1", "x1@acme.test"));
    let r = await b.req("GET", `/api/auth/okta/callback?code=${code}&state=forged`);
    expect(errorOf(r)).toContain("expired or started in another browser");
    // The right state, but from a browser without the flow cookie.
    const url2 = await start(b, "okta");
    const other = new Browser();
    r = await callback(other, "okta", url2, idp.grant(url2, oidcClaims("x1", "x1@acme.test")));
    expect(errorOf(r)).toContain("another browser");
    // A state works once.
    const url3 = await start(b, "okta");
    const c3 = idp.grant(url3, oidcClaims("x1", "x1@acme.test"));
    const state3 = new URL(url3).searchParams.get("state")!;
    await b.req("GET", `/api/auth/okta/callback?code=bogus&state=${state3}`);
    r = await b.req("GET", `/api/auth/okta/callback?code=${c3}&state=${state3}`);
    expect(errorOf(r)).toContain("expired");

    const cases: [Parameters<typeof idp.grant>[1], string][] = [
      [{ ...oidcClaims("x1", "x1@acme.test"), badSignature: true }, "signature doesn't match"],
      [{ ...oidcClaims("x1", "x1@acme.test"), algNone: true }, "isn't accepted"],
      [{ ...oidcClaims("x1", "x1@acme.test"), nonce: "not-the-nonce" }, "nonce doesn't match"],
      [{ claims: { sub: "x1", email: "x1@acme.test", email_verified: true, exp: Math.floor(Date.now() / 1000) - 3600 } }, "expired"],
      [{ claims: { sub: "x1", email: "x1@acme.test", email_verified: true, aud: "someone-else" } }, "another client"],
      [{ claims: { sub: "x1", email: "x1@acme.test", email_verified: true, iss: "https://evil.test" } }, "another issuer"],
      [{ claims: { sub: "x1", email: "x1@acme.test", email_verified: false } }, "verified"],
    ];
    for (const [g, msg] of cases) {
      const res = await signInWith(b, "okta", g);
      expect(errorOf(res)).toContain(msg);
    }
    expect((await b.meta()).me).toBeNull();
    const fails = await sqlGet(inst.control, "SELECT COUNT(*) AS n FROM audit WHERE action = 'auth.signin_failed'") as { n: number };
    expect(fails.n).toBeGreaterThanOrEqual(cases.length + 3);
  });

  test("OIDC: no email in the ID token falls back to userinfo", async () => {
    const b = new Browser();
    const r = await signInWith(b, "okta", { claims: { sub: "ui-1" } });
    expect(r.headers.get("location")).toBe("/");
    expect((await b.meta()).me.email).toBe("from-userinfo@acme.test");
  });

  test("GitHub OAuth (Enterprise Server URL): verified primary email, org restriction", async () => {
    const put = await admin.json("PUT", "/api/instance/signin/providers/github", { kind: "github", base_url: `${idp.base}/gh`, client_id: "gh-client", client_secret: "gh-secret", enabled: true, allowed_orgs: ["acme"] });
    expect(put.status).toBe(200);
    const b = new Browser();
    const url = await start(b, "github");
    expect(url).toStartWith(`${idp.base}/gh/login/oauth/authorize?`);
    expect(new URL(url).searchParams.get("scope")).toContain("read:org");
    const user = { id: 4242, login: "octo", name: "Octo Cat", avatar_url: "https://avatars.example/octo" };
    // Not in the org.
    let r = await callback(b, "github", url, idp.grant(url, { user, emails: [{ email: "octo@acme.test", primary: true, verified: true }], orgs: ["other"] }));
    expect(errorOf(r)).toContain("only members of acme");
    // No verified email.
    r = await signInWith(b, "github", { user, emails: [{ email: "octo@acme.test", primary: true, verified: false }], orgs: ["acme"] });
    expect(errorOf(r)).toContain("verified");
    // A wrong code.
    const u3 = await start(b, "github");
    r = await callback(b, "github", u3, "wrong-code");
    expect(errorOf(r)).toContain("didn't accept the sign-in code");
    // Good.
    r = await signInWith(b, "github", { user, emails: [{ email: "other@x.test", primary: false, verified: true }, { email: "Octo@Acme.test", primary: true, verified: true }], orgs: ["ACME"] });
    expect(r.headers.get("location")).toBe("/");
    const me = (await b.meta()).me;
    expect(me).toMatchObject({ email: "octo@acme.test", name: "Octo Cat", method: "github" });
  });

  test("an identity links to the existing user with the same verified email", async () => {
    // ines@acme.test signed in with Okta at setup; now GitHub with the same email.
    const b = new Browser();
    const r = await signInWith(b, "github", { user: { id: 7, login: "ines" }, emails: [{ email: "ines@acme.test", primary: true, verified: true }], orgs: ["acme"] });
    expect(r.headers.get("location")).toBe("/");
    const me = (await b.meta()).me;
    expect(me.instance_admin).toBe(true);
    const ids = await sqlAll(inst.control, "SELECT provider FROM identities WHERE user_id = ? ORDER BY provider", me.id) as { provider: string }[];
    expect(ids.map((x) => x.provider)).toEqual(["github", "okta"]);
  });

  test("GitLab OAuth (self-managed): confirmed email only", async () => {
    expect((await admin.json("PUT", "/api/instance/signin/providers/gitlab", { kind: "gitlab", base_url: `${idp.base}/gl`, client_id: "gl-app", client_secret: "gl-secret", enabled: true })).status).toBe(200);
    const b = new Browser();
    let r = await signInWith(b, "gitlab", { user: { id: 99, username: "gl", name: "Gil Lab", email: "gil@acme.test", confirmed_at: null, state: "active" } });
    expect(errorOf(r)).toContain("verified");
    r = await signInWith(b, "gitlab", { user: { id: 99, username: "gl", name: "Gil Lab", email: "gil@acme.test", confirmed_at: "2026-01-01T00:00:00Z", state: "active" } });
    expect(r.headers.get("location")).toBe("/");
    expect((await b.meta()).me).toMatchObject({ email: "gil@acme.test", method: "gitlab" });
    const tok = idp.requests.filter((x) => x.path === "/gl/oauth/token").at(-1)!;
    expect(tok.body).toContain("code_verifier=");
  });

  test("Sign in with Slack: one workspace only", async () => {
    expect((await admin.json("PUT", "/api/instance/signin/providers/slack", { kind: "slack", issuer: `${idp.base}/slack`, client_id: "sl-client", client_secret: "sl-secret", team_id: "T0ACME", enabled: true })).status).toBe(200);
    const b = new Browser();
    let r = await signInWith(b, "slack", oidcClaims("U1", "sasha@acme.test", { "https://slack.com/team_id": "T0OTHER" }));
    expect(errorOf(r)).toContain("Slack workspace");
    r = await signInWith(b, "slack", oidcClaims("U1", "sasha@acme.test", { "https://slack.com/team_id": "T0ACME" }));
    expect(r.headers.get("location")).toBe("/");
    expect((await b.meta()).me.method).toBe("slack");
    const opts = (await new Browser().json("GET", "/api/auth/providers")).body;
    expect(opts.buttons.map((x: any) => x.id).sort()).toEqual(["github", "gitlab", "okta", "slack"]);
  });

  test("instance settings: admins only, secrets write-only, bad input refused", async () => {
    const b = new Browser();
    await signInWith(b, "okta", oidcClaims("stranger", "sam@else.test"));
    expect((await b.json("GET", "/api/instance/signin")).status).toBe(403);
    expect((await b.json("PUT", "/api/instance/email", { host: "x" })).status).toBe(403);
    const view = (await admin.json("GET", "/api/instance/signin")).body;
    expect(JSON.stringify(view)).not.toMatch(/s3cret|gh-secret|gl-secret|sl-secret/);
    expect(view.providers.find((p: any) => p.id === "okta").users).toBeGreaterThan(0);
    expect((await admin.json("PUT", "/api/instance/signin/providers/evil", { kind: "oidc", issuer: "http://evil.example.com", client_id: "x" })).body.error).toContain("https");
    expect((await admin.json("PUT", "/api/instance/signin/providers/github", { kind: "oidc" })).status).toBe(400);
    expect((await admin.json("PUT", "/api/instance/signin", { public_url: "https://corev.acme.test/path" })).status).toBe(400);
    expect((await admin.json("PUT", "/api/instance/signin", { session_days: 0 })).status).toBe(400);
    // The OIDC check reads discovery.
    expect((await admin.json("POST", "/api/instance/signin/providers/okta/test")).body.ok).toBe(true);
  });

  test("redirect after sign-in goes only to a path inside corev", async () => {
    const b = new Browser();
    let r = await signInWith(b, "okta", oidcClaims("stranger", "sam@else.test"), { return_to: "/w/demo/reviews" });
    expect(r.headers.get("location")).toBe("/w/demo/reviews");
    for (const bad of ["https://evil.test/", "//evil.test", "/\\evil.test"]) {
      r = await signInWith(b, "okta", oidcClaims("stranger", "sam@else.test"), { return_to: bad });
      expect(r.headers.get("location")).toBe("/");
    }
  });
});

describe("email sign-in", () => {
  const lastMail = () => ({ text: parseMail(smtp.messages.at(-1)!.data).text ?? "" });
  const codeIn = (text: string) => /\b(\d{6})\b/.exec(text)?.[1] ?? "";
  const linkIn = (text: string) => /https?:\/\/\S+email_token=([\w%-]+)/.exec(text)?.[1] ?? "";

  test("needs instance email first", async () => {
    const r = await admin.json("PUT", "/api/instance/signin/providers/email", { kind: "email", enabled: true });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain("email first");
    const e = await admin.json("PUT", "/api/instance/email", { preset: "custom", host: "127.0.0.1", port: smtp.port, security: "none", user: "", from: "corev <signin@acme.test>" });
    expect(e.status).toBe(200);
    expect(e.body.configured).toBe(true);
    expect((await admin.json("POST", "/api/instance/email/verify")).body.ok).toBe(true);
    const t = await admin.json("POST", "/api/instance/email/test", { to: "ines@acme.test" });
    expect(t.body.ok).toBe(true);
    expect(smtp.messages.at(-1)!.to).toEqual(["ines@acme.test"]);
    expect((await admin.json("PUT", "/api/instance/signin/providers/email", { kind: "email", enabled: true, mode: "both", expires_min: 15 })).status).toBe(200);
    expect((await new Browser().json("GET", "/api/auth/providers")).body.email).toEqual({ mode: "both", expires_min: 15 });
  });

  test("a link signs in once", async () => {
    const b = new Browser();
    const n = smtp.messages.length;
    const r = await b.json("POST", "/api/auth/email/start", { email: "Octo@acme.test" });
    expect(r.body).toEqual({ sent: true, mode: "both", expires_min: 15 });
    expect(smtp.messages.length).toBe(n + 1);
    const mail = lastMail();
    const token = decodeURIComponent(linkIn(mail.text)!);
    expect(codeIn(mail.text)).toMatch(/^\d{6}$/);
    // The stored row is a hash, never the token.
    expect(await sqlGet(inst.control, "SELECT 1 FROM signin_codes WHERE hash = ?", token)).toBeNull();
    const ok = await b.json("POST", "/api/auth/email/link", { token });
    expect(ok.status).toBe(200);
    expect((await b.meta()).me).toMatchObject({ email: "octo@acme.test", method: "email" });
    const again = await new Browser().json("POST", "/api/auth/email/link", { token });
    expect(again.status).toBe(410);
    expect(again.body.error).toContain("already used");
  });

  test("a code signs in; the link of the same email then stops working", async () => {
    const b = new Browser();
    await b.json("POST", "/api/auth/email/start", { email: "gil@acme.test" });
    const mail = lastMail();
    const ok = await b.json("POST", "/api/auth/email/code", { email: "gil@acme.test", code: codeIn(mail.text) });
    expect(ok.status).toBe(200);
    expect((await b.meta()).me.email).toBe("gil@acme.test");
    expect((await new Browser().json("POST", "/api/auth/email/link", { token: decodeURIComponent(linkIn(mail.text)!) })).status).toBe(410);
  });

  test("wrong codes: five end the code; another address's code never matches", async () => {
    const b = new Browser();
    await b.json("POST", "/api/auth/email/start", { email: "gil@acme.test" });
    const code = codeIn(lastMail().text)!;
    const wrong = code === "000000" ? "111111" : "000000";
    expect((await b.json("POST", "/api/auth/email/code", { email: "octo@acme.test", code })).status).toBe(400);
    for (let i = 0; i < 4; i++) expect((await b.json("POST", "/api/auth/email/code", { email: "gil@acme.test", code: wrong })).status).toBe(400);
    const fifth = await b.json("POST", "/api/auth/email/code", { email: "gil@acme.test", code: wrong });
    expect(fifth.body.error).toContain("too many wrong codes");
    expect((await b.json("POST", "/api/auth/email/code", { email: "gil@acme.test", code })).status).toBe(410);
  });

  test("an expired code is refused", async () => {
    const b = new Browser();
    await b.json("POST", "/api/auth/email/start", { email: "gil@acme.test" });
    const code = codeIn(lastMail().text)!;
    await sqlRun(inst.control, "UPDATE signin_codes SET expires_at = ? WHERE email = 'gil@acme.test' AND used_at IS NULL", Date.now() - 1000);
    const r = await b.json("POST", "/api/auth/email/code", { email: "gil@acme.test", code });
    expect(r.status).toBe(410);
    expect(r.body.error).toContain("expired");
  });

  test("an address without an account gets the same answer and no email", async () => {
    await admin.json("PUT", "/api/instance/signin", { signup: "restricted" });
    const n = smtp.messages.length;
    const r = await new Browser().json("POST", "/api/auth/email/start", { email: "nobody@nowhere.test" });
    expect(r.body).toEqual({ sent: true, mode: "both", expires_min: 15 });
    expect(smtp.messages.length).toBe(n);
  });

  test("rate limits: emails per address, and attempts per IP", async () => {
    const b = new Browser();
    for (let i = 0; i < 5; i++) expect((await b.json("POST", "/api/auth/email/start", { email: "gil@acme.test" })).status).toBe(200);
    const sixth = await b.json("POST", "/api/auth/email/start", { email: "gil@acme.test" });
    expect(sixth.status).toBe(429);
    setLimits(makeLimits());
    const c = new Browser();
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await c.json("POST", "/api/auth/start", { provider: "okta" })).status;
    expect(last).toBe(429);
    // Another IP is fine.
    expect((await new Browser().json("POST", "/api/auth/start", { provider: "okta" })).status).toBe(200);
  });
});

describe("sessions", () => {
  beforeAll(async () => {
    await admin.json("PUT", "/api/instance/signin", { signup: "open" });
  });

  test("list, revoke another, revoke all others, sign out", async () => {
    const a = new Browser();
    const b = new Browser("203.0.113.7", "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0");
    await signInWith(a, "okta", oidcClaims("multi", "multi@acme.test"));
    await signInWith(b, "okta", oidcClaims("multi", "multi@acme.test"));
    const list = (await a.json("GET", "/api/auth/sessions")).body;
    expect(list).toHaveLength(2);
    expect(list.filter((s: any) => s.current)).toHaveLength(1);
    const theirs = list.find((s: any) => !s.current);
    expect(theirs.device).toBe("Firefox on Linux");
    expect(theirs.ip).toBe("203.0.113.7");
    expect(JSON.stringify(list)).not.toMatch(/hash/);
    // Can't revoke someone else's or a made-up one.
    expect((await admin.json("DELETE", `/api/auth/sessions/${theirs.id}`)).status).toBe(404);
    expect((await a.json("DELETE", `/api/auth/sessions/${theirs.id}`)).status).toBe(200);
    expect((await b.meta()).me).toBeNull();
    await signInWith(b, "okta", oidcClaims("multi", "multi@acme.test"));
    expect((await a.json("POST", "/api/auth/sessions/revoke-others")).body.revoked).toBe(1);
    expect((await b.meta()).me).toBeNull();
    expect((await a.json("POST", "/api/auth/signout")).status).toBe(200);
    expect((await a.meta()).me).toBeNull();
    expect((await a.json("GET", "/api/auth/sessions")).status).toBe(401);
    const outs = await sqlGet(inst.control, "SELECT COUNT(*) AS n FROM audit WHERE action = 'auth.signout' AND actor = 'multi@acme.test'") as { n: number };
    expect(outs.n).toBe(1);
  });

  test("signing in again rotates the session", async () => {
    const a = new Browser();
    await signInWith(a, "okta", oidcClaims("rot", "rot@acme.test"));
    const first = a.jar.get("corev_sid")!;
    await signInWith(a, "okta", oidcClaims("rot", "rot@acme.test"));
    expect(a.jar.get("corev_sid")).not.toBe(first);
    const stale = new Browser();
    stale.jar.set("corev_sid", first);
    expect((await stale.meta()).me).toBeNull();
  });

  test("idle timeout and lifetime end a session", async () => {
    const a = new Browser();
    await signInWith(a, "okta", oidcClaims("idle", "idle@acme.test"));
    const uid = (await a.meta()).me.id;
    await sqlRun(inst.control, "UPDATE sessions SET last_seen = ? WHERE user_id = ?", Date.now() - 13 * 3_600_000, uid);
    expect((await a.meta()).me).toBeNull();
    await signInWith(a, "okta", oidcClaims("idle", "idle@acme.test"));
    await sqlRun(inst.control, "UPDATE sessions SET expires_at = ? WHERE user_id = ?", Date.now() - 1, uid);
    expect((await a.meta()).me).toBeNull();
    // A shorter idle timeout applies to sessions at once.
    await signInWith(a, "okta", oidcClaims("idle", "idle@acme.test"));
    await sqlRun(inst.control, "UPDATE sessions SET last_seen = ? WHERE user_id = ?", Date.now() - 2 * 3_600_000, uid);
    expect((await a.meta()).me).not.toBeNull();
    await admin.json("PUT", "/api/instance/signin", { idle_hours: 1 });
    await sqlRun(inst.control, "UPDATE sessions SET last_seen = ? WHERE user_id = ?", Date.now() - 2 * 3_600_000, uid);
    expect((await a.meta()).me).toBeNull();
    await admin.json("PUT", "/api/instance/signin", { idle_hours: 12 });
  });

  test("a new browser is audited and emailed; a known one isn't", async () => {
    const a = new Browser();
    await signInWith(a, "okta", oidcClaims("dev1", "devices@acme.test"));
    const n = smtp.messages.length;
    await signInWith(a, "okta", oidcClaims("dev1", "devices@acme.test"));
    const b = new Browser("192.0.2.55", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1");
    await signInWith(b, "okta", oidcClaims("dev1", "devices@acme.test"));
    await Bun.sleep(300);
    const mails = smtp.messages.slice(n).filter((m) => m.to.includes("devices@acme.test"));
    expect(mails).toHaveLength(1);
    expect(parseMail(mails[0]!.data).text).toContain("Safari on iOS");
    const audits = await sqlAll(inst.control, "SELECT ip FROM audit WHERE action = 'auth.signin.new_device' AND actor = 'devices@acme.test'") as { ip: string }[];
    expect(audits.map((x) => x.ip)).toEqual(["192.0.2.55"]);
  });
});

describe("org sign-in policy", () => {
  const setPolicy = async (tenant: string, data: unknown) =>
    await sqlRun(inst.control, "INSERT INTO org_settings (tenant, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(tenant) DO UPDATE SET data = excluded.data", tenant, JSON.stringify(data), Date.now());

  test("auto-join by verified email domain, with the org's default role", async () => {
    const { createTenant } = await import("../../src/store/tenants");
    await createTenant(inst.control, inst.vault, "Acme", { id: "acme" });
    await setPolicy("acme", { allowed_domains: ["acme.test"], auto_join_role: "reviewer" });
    const b = new Browser();
    // Restricted sign-up still lets an auto-join domain in.
    const r = await signInWith(b, "okta", oidcClaims("aj", "newbie@eng.acme.test"));
    expect(r.headers.get("location")).toBe("/");
    const meta = await b.meta();
    expect(meta.workspaces.map((w: any) => w.id)).toEqual(["acme"]);
    const m = await sqlGet(inst.control, "SELECT role FROM memberships WHERE tenant = 'acme' AND user_id = ?", meta.me.id) as { role: string };
    expect(m.role).toBe("reviewer");
    expect((await b.json("GET", "/api/w/acme")).status).toBe(200);
  });

  test("a required provider keeps other sessions out of the org, and says which one it wants", async () => {
    await setPolicy("acme", { allowed_domains: ["acme.test"], auto_join_role: "reviewer", required_provider: "okta" });
    const b = new Browser();
    await signInWith(b, "github", { user: { id: 31337, login: "nb" }, emails: [{ email: "newbie@eng.acme.test", primary: true, verified: true }], orgs: ["acme"] });
    const meta = await b.meta();
    expect(meta.me.method).toBe("github");
    expect(meta.workspaces).toEqual([]);
    expect(meta.me.blocked_orgs).toEqual([{ id: "acme", name: "Acme", reason: "provider", provider: { id: "okta", name: "Okta", kind: "oidc" } }]);
    expect((await b.json("GET", "/api/w/acme")).status).toBe(404);
    await signInWith(b, "okta", oidcClaims("aj", "newbie@eng.acme.test"));
    expect((await b.json("GET", "/api/w/acme")).status).toBe(200);
  });

  test("the org's IP allowlist", async () => {
    await setPolicy("acme", { ip_allowlist: ["10.0.0.0/8", "2001:db8::/32"] });
    const b = new Browser("10.1.2.3");
    await signInWith(b, "okta", oidcClaims("aj", "newbie@eng.acme.test"));
    expect((await b.json("GET", "/api/w/acme")).status).toBe(200);
    b.ip = "192.0.2.10";
    expect((await b.json("GET", "/api/w/acme")).status).toBe(404);
    expect((await b.meta()).me.blocked_orgs[0]).toMatchObject({ id: "acme", reason: "ip" });
    b.ip = "2001:db8::42";
    expect((await b.json("GET", "/api/w/acme")).status).toBe(200);
    await setPolicy("acme", {});
  });
});

describe("dev sign-in", () => {
  test("only seeded people, only in source checkouts", async () => {
    const { seedEnterprise } = await import("../../src/enterprise/signin/seed");
    await seedEnterprise(inst.control, inst.vault, "acme");
    const opts = (await new Browser().json("GET", "/api/auth/providers")).body;
    const rev = opts.dev_users.find((u: any) => u.email === "raj.reviewer@corev.test");
    expect(rev.summary).toContain("reviewer in");
    const b = new Browser();
    expect((await b.json("POST", "/api/auth/dev/signin", { user_id: rev.id })).status).toBe(200);
    expect((await b.meta()).me).toMatchObject({ email: "raj.reviewer@corev.test", method: "dev" });
    // A real user can't be impersonated this way.
    const real = (await sqlGet(inst.control, "SELECT id FROM users WHERE email = 'ines@acme.test'") as { id: string }).id;
    expect((await new Browser().json("POST", "/api/auth/dev/signin", { user_id: real })).status).toBe(404);
  });
});

describe("a turned-off account", () => {
  test("no sign-in method works, nor a setup link, and an email sent before stops working", async () => {
    await admin.json("PUT", "/api/instance/signin", { signup: "open" });
    const github = (id: number, email: string) => ({ user: { id, login: email.split("@")[0]! }, emails: [{ email, primary: true, verified: true }], orgs: ["acme"] });
    const email = "tess@acme.test";
    const slack = oidcClaims("U77", email, { "https://slack.com/team_id": "T0ACME" });
    const gitlab = { user: { id: 177, username: "tess", name: "Tess", email, confirmed_at: "2026-01-01T00:00:00Z", state: "active" } };
    const b = new Browser();
    expect((await signInWith(b, "okta", oidcClaims("tess", email))).headers.get("location")).toBe("/");
    const { id } = (await b.meta()).me;
    const seen = async () => (await admin.json("GET", "/api/instance/users")).body.find((u: any) => u.id === id);
    // The Users page shows when they signed in, by which method.
    expect(Date.now() - (await seen()).signed_in_at).toBeLessThan(60_000);
    expect((await seen()).identities).toEqual([{ provider: "okta", name: "Okta", brand: "okta", login: null }]);

    // A link and a code already in their inbox.
    await b.json("POST", "/api/auth/email/start", { email });
    const text = parseMail(smtp.messages.at(-1)!.data).text ?? "";
    const link = decodeURIComponent(/email_token=([\w%-]+)/.exec(text)![1]!);
    const code = /\b(\d{6})\b/.exec(text)![1]!;
    // And a sign-in at the provider that is half done.
    const half = new Browser();
    const url = await start(half, "okta");

    expect((await admin.json("PUT", `/api/instance/users/${id}`, { disabled: true })).body.disabled).toBe(true);
    expect((await b.meta()).me).toBeNull();
    expect((await seen()).signed_in_at).toBeGreaterThan(0);

    const refused = async (x: Browser, r: Response) => {
      expect(errorOf(r)).toContain("turned off");
      expect((await x.meta()).me).toBeNull();
    };
    await refused(half, await callback(half, "okta", url, idp.grant(url, oidcClaims("tess", email))));
    for (const [provider, grant] of [["okta", oidcClaims("tess", email)], ["github", github(777, email)], ["gitlab", gitlab], ["slack", slack]] as const) {
      const x = new Browser();
      await refused(x, await signInWith(x, provider, grant));
    }
    expect((await new Browser().json("POST", "/api/auth/email/link", { token: link })).status).toBe(410);
    expect((await new Browser().json("POST", "/api/auth/email/code", { email, code })).status).toBe(410);
    const n = smtp.messages.length;
    expect((await new Browser().json("POST", "/api/auth/email/start", { email })).body).toEqual({ sent: true, mode: "both", expires_min: 15 });
    expect(smtp.messages.length).toBe(n);

    // A setup link doesn't get them in either, and stays good for somebody else.
    const setup = await issueResetToken(inst.control);
    const x = new Browser();
    await refused(x, await signInWith(x, "okta", oidcClaims("tess", email), { setup }));
    expect((await x.json("GET", `/api/auth/setup?token=${setup}`)).body.valid).toBe(true);
    const y = new Browser();
    await signInWith(y, "okta", oidcClaims("lead", "lead@acme.test"), { setup });
    expect((await y.meta()).me).toMatchObject({ email: "lead@acme.test", instance_admin: true });
    expect((await admin.meta()).me.instance_admin).toBe(true);
    expect((await x.json("GET", `/api/auth/setup?token=${setup}`)).body.valid).toBe(false);

    // On again: the same methods work.
    expect((await admin.json("PUT", `/api/instance/users/${id}`, { disabled: false })).status).toBe(200);
    const z = new Browser();
    await signInWith(z, "okta", oidcClaims("tess", email));
    expect((await z.meta()).me.id).toBe(id);
  });
});

describe("alerts from sign-in", () => {
  test("alerts.raise takes only auth.* alerts, and people can't reach it", async () => {
    const { signInAlerts } = await import("../../src/enterprise/signin/alerts-area");
    const raise = (signInAlerts.handlers as any)()["alerts.raise"];
    expect(() => raise({ type: "review.started", data: {} })).toThrow("only auth.*");
    expect(() => raise({ type: "auth.nope", data: {} })).toThrow("only auth.*");
    const { METHOD_PERMS } = await import("../../src/auth/methods");
    expect(METHOD_PERMS["alerts.raise"]).toBe("webhook");
  });

  // The Windows runner never gets the worker's answer here (Bun kills the worker after the
  // timeout); the rule itself is checked above on every platform.
  test.skipIf(process.platform === "win32")("the main process raises auth.* alerts in an org's worker", async () => {
    expect(await inst.sup.call("acme", "alerts.raise", { type: "auth.signin.new_device", data: { user: "a@acme.test", device: "Firefox on Linux" } })).toEqual({ ok: true });
    await expect(inst.sup.call("acme", "alerts.raise", { type: "review.started", data: {} })).rejects.toThrow("only auth.*");
  }, 30_000);
});
