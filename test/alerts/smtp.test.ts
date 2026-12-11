import { afterEach, describe, expect, test } from "bun:test";
import { buildMessage, dotStuff, encodeQuotedPrintable, parseAddress, send as sendEmail, sendMail, SmtpError, validate, verifySmtp } from "../../src/alerts/channels/smtp";
import { render, renderSignInEmail } from "../../src/alerts/render";
import type { SmtpConfig } from "../../src/alerts/types";
import { decodeQP, decodeWords, fakeSmtp, parseMail, sample, selfSignedCert, T0 } from "./helpers";

const servers: { close(): Promise<void> }[] = [];
afterEach(async () => {
  while (servers.length) await servers.pop()!.close();
});
async function server(opts: Parameters<typeof fakeSmtp>[0] = {}) {
  const s = await fakeSmtp(opts);
  servers.push(s);
  return s;
}

const USERS = { "alerts@acme.dev": "correct horse battery staple" };
const cfg = (port: number, over: Partial<SmtpConfig> = {}): SmtpConfig => ({
  host: "127.0.0.1",
  port,
  security: "none",
  user: "alerts@acme.dev",
  pass: USERS["alerts@acme.dev"],
  from: "corev <alerts@acme.dev>",
  timeoutMs: 5000,
  ...over,
});

describe("smtp: sending", () => {
  test("AUTH PLAIN, several recipients, multipart text + HTML", async () => {
    const s = await server({ users: USERS, requireAuth: true });
    const res = await sendMail(
      cfg(s.port),
      {
        to: ["dana@example.com", "Lee Park <lee@example.com>"],
        cc: ["sec@example.com"],
        bcc: ["audit@example.com"],
        subject: "Critical finding in acme/api",
        text: "Hello text",
        html: "<p>Hello <b>html</b></p>",
        headers: { "X-Corev-Event": "review.critical_finding" },
      },
      { now: () => T0 },
    );
    expect(res.accepted).toEqual(["dana@example.com", "lee@example.com", "sec@example.com", "audit@example.com"]);
    expect(res.rejected).toEqual([]);
    expect(res.response).toContain("queued as Q1");
    expect(res.messageId).toMatch(/^<[0-9a-f]{32}@acme\.dev>$/);

    expect(s.commands).toContain("AUTH PLAIN ***");
    expect(s.messages).toHaveLength(1);
    const m = s.messages[0]!;
    expect(m.user).toBe("alerts@acme.dev");
    expect(m.from).toBe("alerts@acme.dev");
    expect(m.to).toEqual(["dana@example.com", "lee@example.com", "sec@example.com", "audit@example.com"]);
    const mail = parseMail(m.data);
    expect(mail.headers.from).toBe("corev <alerts@acme.dev>");
    expect(mail.headers.to).toBe("dana@example.com, Lee Park <lee@example.com>");
    expect(mail.headers.cc).toBe("sec@example.com");
    expect(mail.headers.bcc).toBeUndefined();
    expect(m.data).not.toContain("audit@example.com");
    expect(mail.headers.subject).toBe("Critical finding in acme/api");
    expect(mail.headers.date).toBe("Thu, 10 Dec 2026 09:30:00 +0000");
    expect(mail.headers["mime-version"]).toBe("1.0");
    expect(mail.headers["auto-submitted"]).toBe("auto-generated");
    expect(mail.headers["x-corev-event"]).toBe("review.critical_finding");
    expect(mail.headers["content-type"]).toMatch(/^multipart\/alternative; boundary="corev-[0-9a-f]+"$/);
    expect(mail.text).toBe("Hello text");
    expect(mail.html).toBe("<p>Hello <b>html</b></p>");
  });

  test("AUTH LOGIN", async () => {
    const s = await server({ users: USERS, auth: ["LOGIN"], requireAuth: true });
    const res = await sendMail(cfg(s.port), { to: ["dana@example.com"], subject: "hi", text: "plain only" });
    expect(res.accepted).toEqual(["dana@example.com"]);
    expect(s.commands).toContain("AUTH LOGIN");
    const mail = parseMail(s.messages[0]!.data);
    expect(mail.headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(mail.text).toBe("plain only");
  });

  test("auth: 'login' is used even when PLAIN is offered", async () => {
    const s = await server({ users: USERS, requireAuth: true });
    await sendMail(cfg(s.port, { auth: "login" }), { to: ["dana@example.com"], subject: "hi", text: "x" });
    expect(s.commands).toContain("AUTH LOGIN");
  });

  test("dot-stuffing: lines starting with a dot survive", async () => {
    const s = await server({ users: USERS });
    const text = "first\n.hidden line\n.\n..two dots\nlast";
    await sendMail(cfg(s.port), { to: ["dana@example.com"], subject: "dots", text, html: "<p>\n.html dot\n</p>" });
    const m = s.messages[0]!;
    // On the wire, each such line got another dot; the lone "." didn't end the message early.
    expect(m.raw).toContain("\r\n..hidden line\r\n");
    expect(m.raw).toContain("\r\n..\r\n");
    expect(m.raw).toContain("\r\n...two dots\r\n");
    expect(m.raw).toContain("\r\n..html dot\r\n");
    const mail = parseMail(m.data);
    expect(mail.text).toBe(text.replace(/\n/g, "\r\n"));
    expect(mail.html).toBe("<p>\r\n.html dot\r\n</p>");
  });

  test("non-ASCII subject, names and body", async () => {
    const s = await server({ users: USERS });
    const text = "Ünïcödé body — 日本語 ✓ ".repeat(8).trim();
    await sendMail(cfg(s.port, { from: "Café Bot <alerts@acme.dev>" }), { to: ["Zoë <zoe@example.com>"], subject: "Prüfung fehlgeschlagen: 日本語のテスト ✓", text });
    const mail = parseMail(s.messages[0]!.data);
    expect(decodeWords(mail.headers.subject!)).toBe("Prüfung fehlgeschlagen: 日本語のテスト ✓");
    expect(decodeWords(mail.headers.from!)).toBe("Café Bot <alerts@acme.dev>");
    expect(mail.text).toBe(text);
    for (const line of s.messages[0]!.raw.split("\r\n")) expect(line.length).toBeLessThanOrEqual(78);
  });

  test("a refused recipient is reported; the rest still get it", async () => {
    const s = await server({ users: USERS, rejectRcpt: (a) => (a === "gone@example.com" ? "550 5.1.1 <gone@example.com>: Recipient address rejected" : null) });
    const res = await sendMail(cfg(s.port), { to: ["dana@example.com", "gone@example.com"], subject: "x", text: "x" });
    expect(res.accepted).toEqual(["dana@example.com"]);
    expect(res.rejected).toEqual(["gone@example.com"]);
    expect(s.messages[0]!.to).toEqual(["dana@example.com"]);
  });

  test("every recipient refused: a clear, permanent error", async () => {
    const s = await server({ users: USERS, rejectRcpt: () => "550 5.1.1 Recipient address rejected" });
    const err = await sendMail(cfg(s.port), { to: ["a@example.com", "b@example.com"], subject: "x", text: "x" }).catch((e) => e);
    expect(err).toBeInstanceOf(SmtpError);
    expect(err.kind).toBe("rejected");
    expect(err.retryable).toBe(false);
    expect(err.message).toContain("refused every recipient");
    expect(err.message).toContain("a@example.com (550");
  });

  test("a 4xx recipient refusal is retryable", async () => {
    const s = await server({ users: USERS, rejectRcpt: () => "451 4.7.1 Greylisted, try again" });
    const err = await sendMail(cfg(s.port), { to: ["a@example.com"], subject: "x", text: "x" }).catch((e) => e);
    expect(err.kind).toBe("rejected");
    expect(err.retryable).toBe(true);
  });
});

describe("smtp: failures", () => {
  test("wrong password: an auth error that names the user, never the password", async () => {
    const s = await server({ users: USERS, requireAuth: true });
    const err = await sendMail(cfg(s.port, { pass: "Tr0ub4dor&3-wrong" }), { to: ["dana@example.com"], subject: "x", text: "x" }).catch((e) => e);
    expect(err).toBeInstanceOf(SmtpError);
    expect(err.kind).toBe("auth");
    expect(err.retryable).toBe(false);
    expect(err.reply.code).toBe(535);
    expect(err.message).toContain('authentication as "alerts@acme.dev" failed');
    expect(err.message).toContain("535");
    expect(err.message).not.toContain("Tr0ub4dor");
    expect(JSON.stringify(err)).not.toContain("Tr0ub4dor");
    expect(s.messages).toHaveLength(0);
  });

  test("wrong password with AUTH LOGIN", async () => {
    const s = await server({ users: USERS, auth: ["LOGIN"] });
    const err = await sendMail(cfg(s.port, { pass: "nope" }), { to: ["dana@example.com"], subject: "x", text: "x" }).catch((e) => e);
    expect(err.kind).toBe("auth");
  });

  test("a server that offers no AUTH", async () => {
    const s = await server({ auth: [] });
    const err = await sendMail(cfg(s.port), { to: ["dana@example.com"], subject: "x", text: "x" }).catch((e) => e);
    expect(err.kind).toBe("auth");
    expect(err.message).toContain("doesn't offer AUTH");
  });

  test("security starttls refuses a server without STARTTLS (no silent downgrade)", async () => {
    const s = await server({ users: USERS });
    const err = await sendMail(cfg(s.port, { security: "starttls" }), { to: ["dana@example.com"], subject: "x", text: "x" }).catch((e) => e);
    expect(err.kind).toBe("tls");
    expect(err.message).toContain("doesn't offer STARTTLS");
    expect(s.messages).toHaveLength(0);
  });

  test("times out when the server says nothing", async () => {
    const s = await server({ silent: true });
    const started = Date.now();
    const err = await sendMail(cfg(s.port, { timeoutMs: 1000, user: undefined, pass: undefined }), { to: ["dana@example.com"], subject: "x", text: "x" }).catch((e) => e);
    expect(err.kind).toBe("timeout");
    expect(err.retryable).toBe(true);
    expect(err.message).toContain("didn't answer greeting within 1s");
    expect(Date.now() - started).toBeLessThan(4000);
  });

  test("connection refused is a retryable connect error", async () => {
    const s = await server();
    const port = s.port;
    await servers.pop()!.close();
    const err = await sendMail(cfg(port, { user: undefined, pass: undefined }), { to: ["dana@example.com"], subject: "x", text: "x" }).catch((e) => e);
    expect(err.kind).toBe("connect");
    expect(err.retryable).toBe(true);
    expect(err.message).toContain(`127.0.0.1:${port}`);
  });

  test("bad settings fail before connecting", async () => {
    const err = await sendMail({ host: "smtp.example.com", from: "not an address" }, { to: ["x@example.com"], subject: "x", text: "x" }).catch((e) => e);
    expect(err.kind).toBe("config");
    expect(err.message).toContain("smtp.from");
  });

  test("header injection is refused", () => {
    expect(() => buildMessage({ to: ["a@example.com"], subject: "hi\r\nBcc: evil@example.com", text: "x" }, { address: "a@example.com" })).toThrow("line break");
    expect(() => parseAddress("a@example.com\r\nBcc: evil@example.com")).toThrow();
    expect(() => buildMessage({ to: ["a@example.com"], subject: "x", text: "x", headers: { "X-A": "b\r\nBcc: e@x.com" } }, { address: "a@example.com" })).toThrow();
    expect(() => buildMessage({ to: ["a@example.com"], subject: "x", text: "x", headers: { Bcc: "e@x.com" } }, { address: "a@example.com" })).toThrow();
  });
});

describe("smtp: encoding", () => {
  test("quoted-printable keeps lines short and round-trips", () => {
    const s = `${"x".repeat(200)}\nend with space \n= sign\ttab\n.dot`;
    const enc = encodeQuotedPrintable(s);
    for (const l of enc.split("\r\n")) expect(l.length).toBeLessThanOrEqual(76);
    expect(enc).toContain("space=20");
    expect(enc).toContain("=3D sign");
    expect(decodeQP(enc)).toBe(s.replace(/\n/g, "\r\n"));
  });

  test("dotStuff", () => {
    expect(dotStuff("a\r\n.b\r\n.\r\nc")).toBe("a\r\n..b\r\n..\r\nc");
    expect(dotStuff(".first")).toBe("..first");
  });

  test("validate an email channel config", () => {
    expect(validate({ to: ["a@example.com"], smtp: { host: "smtp.example.com", from: "a@example.com" } })).toEqual([]);
    const errs = validate({ to: [], smtp: { host: "bad host!", from: "x", user: "u", port: 70000 } });
    expect(errs).toContain("to must list at least one address");
    expect(errs.some((e) => e.startsWith("smtp.host"))).toBe(true);
    expect(errs.some((e) => e.startsWith("smtp.port"))).toBe(true);
    expect(errs.some((e) => e.startsWith("smtp.from"))).toBe(true);
    expect(errs).toContain("smtp.pass is required with smtp.user");
  });
});

describe("smtp: channel and sign-in email", () => {
  test("the email channel sends a rendered alert", async () => {
    const s = await server({ users: USERS });
    const rendered = render(sample("review.critical_finding"), "email", { baseUrl: "https://corev.acme.dev" });
    const res = await sendEmail({ to: ["sec@acme.dev"], smtp: cfg(s.port) }, rendered);
    expect(res.accepted).toEqual(["sec@acme.dev"]);
    const mail = parseMail(s.messages[0]!.data);
    expect(mail.headers.subject).toBe("[corev] Critical finding in acme/api");
    expect(mail.headers["x-corev-severity"]).toBe("critical");
    expect(mail.text).toContain("https://corev.acme.dev/w/acme/reviews/rv_42");
    expect(mail.html).toContain('href="https://corev.acme.dev/w/acme/reviews/rv_42"');
  });

  test("the Enterprise sign-in email goes over the same sender", async () => {
    const s = await server({ users: USERS });
    const msg = renderSignInEmail({ link: "https://corev.acme.dev/auth/email?t=abc123", code: "482-913", expiresMin: 15, instance: "Acme corev" });
    await sendMail(cfg(s.port), { to: ["dana@example.com"], ...msg });
    const mail = parseMail(s.messages[0]!.data);
    expect(mail.headers.subject).toBe("Sign in to Acme corev");
    expect(mail.text).toContain("https://corev.acme.dev/auth/email?t=abc123");
    expect(mail.text).toContain("482-913");
    expect(mail.text).toContain("15 minutes");
  });

  test("verifySmtp signs in without sending", async () => {
    const s = await server({ users: USERS });
    expect(await verifySmtp(cfg(s.port))).toEqual({ secure: false, auth: ["PLAIN", "LOGIN"] });
    expect(s.messages).toHaveLength(0);
    expect(s.commands.at(-1)).toBe("QUIT");
  });
});

const cert = selfSignedCert();
describe.skipIf(!cert)("smtp: TLS (self-signed cert from openssl)", () => {
  test("implicit TLS with the CA trusted", async () => {
    const s = await server({ users: USERS, tls: cert! });
    const res = await sendMail(cfg(s.port, { host: "localhost", security: "tls", tls: { ca: cert!.cert } }), { to: ["dana@example.com"], subject: "tls", text: "over tls" });
    expect(res.accepted).toEqual(["dana@example.com"]);
    expect(parseMail(s.messages[0]!.data).text).toBe("over tls");
  });

  test("implicit TLS with an untrusted certificate: a clear TLS error", async () => {
    const s = await server({ users: USERS, tls: cert! });
    const err = await sendMail(cfg(s.port, { host: "localhost", security: "tls" }), { to: ["dana@example.com"], subject: "x", text: "x" }).catch((e) => e);
    expect(err).toBeInstanceOf(SmtpError);
    expect(err.kind).toBe("tls");
    expect(err.retryable).toBe(false);
    expect(err.message).toContain("certificate isn't trusted");
  });

  test("implicit TLS against a plain server: a TLS error with a hint", async () => {
    const s = await server({ users: USERS });
    const err = await sendMail(cfg(s.port, { security: "tls", timeoutMs: 2000 }), { to: ["dana@example.com"], subject: "x", text: "x" }).catch((e) => e);
    expect(["tls", "timeout", "connect"]).toContain(err.kind);
    if (err.kind === "tls") expect(err.message).toContain('set security to "starttls"');
  });

  test("STARTTLS upgrade", async () => {
    const s = await server({ users: USERS, starttls: cert!, requireAuth: true });
    const res = await sendMail(cfg(s.port, { host: "localhost", security: "starttls", tls: { ca: cert!.cert } }), { to: ["dana@example.com"], subject: "starttls", text: "upgraded" });
    expect(res.accepted).toEqual(["dana@example.com"]);
    expect(s.commands).toContain("STARTTLS");
    expect(s.commands.filter((c) => c.startsWith("EHLO"))).toHaveLength(2);
    expect(parseMail(s.messages[0]!.data).text).toBe("upgraded");
  });
});
