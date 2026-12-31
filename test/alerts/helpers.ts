import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { createEvent, type AlertEvent, type EventDataMap, type EventType } from "../../src/alerts/events";

export const AT = "2026-12-10T09:30:00.000Z";
export const T0 = Date.parse(AT);

/** A clock tests move by hand. */
export function fakeClock(start = T0) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms), set: (ms: number) => (t = ms) };
}

export const ACTOR = { id: "u_1", name: "Dana Kim", email: "dana@example.com", kind: "user" as const };

/** One sample of every event, with fixed times and ids. */
export const SAMPLE_DATA: { [K in EventType]: { data: EventDataMap[K]; repo?: string; actor?: boolean } } = {
  "auth.signin.new_device": { data: { user: "dana@example.com", ip: "203.0.113.7", device: "Firefox on Linux", method: "github" } },
  "auth.signin.failed": { data: { user: "dana@example.com", ip: "203.0.113.7", method: "email", reason: "the code expired", count: 3 } },
  "auth.member.joined": { data: { member: "lee@example.com", role: "reviewer", via: "invite" } },
  "auth.member.removed": { data: { member: "lee@example.com" }, actor: true },
  "auth.role.changed": { data: { member: "lee@example.com", from: "reviewer", to: "admin" }, actor: true },
  "auth.token.created": { data: { name: "ci-bot", scopes: ["review.run"], expires_at: "2027-03-01T00:00:00.000Z" }, actor: true },
  "auth.settings.changed": { data: { setting: "required sign-in method", summary: "now OIDC only" }, actor: true },
  "auth.vault.unlocked": { data: { ip: "127.0.0.1" } },
  "agents.run.failed": { data: { agent: "security", review_id: "rv_42", error: "model returned invalid JSON" }, repo: "acme/api" },
  "agents.run.timeout": { data: { agent: "perf", review_id: "rv_42", after_ms: 600_000 }, repo: "acme/api" },
  "agents.connector.error": { data: { connector: "anthropic-prod", model: "claude-opus-5-5", error: "429 rate limited" } },
  "agents.config.changed": { data: { kind: "skill", name: "sql-injection", change: "updated" }, actor: true },
  "agents.skill.publish_asked": { data: { skill: "money-rules", reason: "Other teams asked for it." }, actor: true },
  "agents.skill.needs_approval": { data: { kind: "skill", change: "new", skills: ["acme/pii-fields", "acme/k8s-baseline"], source: "acme", host: "skills.acme.dev", pin: `sha256:${"a1".repeat(32)}` }, actor: true },
  "review.started": { data: { review_id: "rv_42", title: "Add billing export (#123)", url: "https://github.com/acme/api/pull/123", changes: 1, agents: 4 }, repo: "acme/api" },
  "review.finished": {
    data: { review_id: "rv_42", title: "Add billing export (#123)", findings: { critical: 1, major: 2, minor: 5 }, duration_ms: 154_000 },
    repo: "acme/api",
  },
  "review.failed": {
    data: { review_id: "rv_42", title: "Add billing export (#123)", error: "the model connector returned 401" },
    repo: "acme/api",
  },
  "review.critical_finding": {
    data: { review_id: "rv_42", title: "Add billing export (#123)", finding: "SQL built from user input", path: "src/export.ts", line: 88, category: "security" },
    repo: "acme/api",
  },
  "review.posted": { data: { review_id: "rv_42", title: "Add billing export (#123)", comments: 7 }, repo: "acme/api", actor: true },
  "review.post_blocked": { data: { review_id: "rv_42", title: "Add billing export (#123)", reason: "posting needs a human approval", policy: "require-approval" }, repo: "acme/api" },
  "limits.budget.80": { data: { scope: "team", name: "backend", metric: "cost", period: "month", used: 160, limit: 200 } },
  "limits.budget.100": { data: { scope: "tenant", metric: "tokens", period: "day", used: 2_000_000, limit: 2_000_000 } },
  "limits.guardrail.triggered": { data: { guardrail: "secret redaction", action: "masked secrets before sending to the model", count: 3, review_id: "rv_42" }, repo: "acme/api" },
  "limits.rate_limited": { data: { limit: "API", scope: "token ci-bot", retry_after_s: 60 } },
  "system.worker.crashed": { data: { worker: "acme", code: 137, signal: "SIGKILL", restarted: true } },
  "system.migration.ran": { data: { db: "tenant.db", from: 3, to: 4 } },
  "system.update.available": { data: { current: "2.0.0", latest: "2.1.0", url: "https://github.com/Phuzle/corev/releases/tag/v2.1.0" } },
};

export function sample<T extends EventType>(type: T, over: Partial<AlertEvent<T>> = {}): AlertEvent<T> {
  const s = SAMPLE_DATA[type];
  const e = createEvent(type, {
    tenant: "acme",
    data: s.data as EventDataMap[T],
    at: AT,
    id: `evt_${type.replace(/\./g, "_")}`,
    ...(s.repo ? { repo: s.repo } : {}),
    ...(s.actor ? { actor: ACTOR } : {}),
  });
  return { ...e, ...over } as AlertEvent<T>;
}

// ---- fake fetch ----------------------------------------------------------------

export interface FetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

export function fakeFetch(respond: (call: FetchCall) => Response | Promise<Response> = () => new Response("ok")) {
  const calls: FetchCall[] = [];
  const f = async (input: string | URL | Request, init: RequestInit = {}) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => (headers[k] = v));
    const call = { url: String(input), method: init.method ?? "GET", headers, body: String(init.body ?? "") };
    calls.push(call);
    return respond(call);
  };
  return { fetch: f as unknown as typeof fetch, calls };
}

// ---- quoted-printable / MIME, for reading what the fake server got ------------

export function decodeQP(s: string): string {
  const flat = s.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < flat.length; i++) {
    if (flat[i] === "=" && /^[0-9A-F]{2}$/i.test(flat.slice(i + 1, i + 3))) {
      bytes.push(parseInt(flat.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(flat.charCodeAt(i));
  }
  return Buffer.from(bytes).toString("utf8");
}

export interface ParsedMail {
  headers: Record<string, string>;
  text?: string;
  html?: string;
}

/** Enough MIME to read our own messages: unfolded headers and decoded text/html parts. */
export function parseMail(data: string): ParsedMail {
  const split = (s: string) => {
    const i = s.indexOf("\r\n\r\n");
    const head = s.slice(0, i).replace(/\r\n[ \t]+/g, " ");
    const headers: Record<string, string> = {};
    for (const l of head.split("\r\n")) {
      const j = l.indexOf(":");
      headers[l.slice(0, j).toLowerCase()] = l.slice(j + 1).trim();
    }
    return { headers, body: s.slice(i + 4) };
  };
  const { headers, body } = split(data);
  const out: ParsedMail = { headers };
  const b = /boundary="([^"]+)"/.exec(headers["content-type"] ?? "")?.[1];
  const parts = b
    ? body
        .split(`--${b}`)
        .slice(1, -1)
        .map((p) => split(p.replace(/^\r\n/, "")))
    : [{ headers, body }];
  for (const p of parts) {
    const decoded = decodeQP(p.body.replace(/\r\n$/, ""));
    if (p.headers["content-type"]?.startsWith("text/html")) out.html = decoded;
    else out.text = decoded;
  }
  return out;
}

/** RFC 2047 =?UTF-8?B?...?= words back to text. */
export const decodeWords = (s: string) =>
  s
    .replace(/\?=\s+=\?/g, "?==?")
    .replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b64) => Buffer.from(b64, "base64").toString("utf8"))
    .trim();

// ---- fake SMTP server --------------------------------------------------------------

export interface Received {
  from: string;
  to: string[];
  /** DATA lines exactly as they came over the wire (still dot-stuffed). */
  raw: string;
  /** The message after un-stuffing. */
  data: string;
  user?: string;
}

export interface FakeSmtpOptions {
  users?: Record<string, string>;
  auth?: ("PLAIN" | "LOGIN")[];
  /** Return a reply line (e.g. "550 5.1.1 no such user") to refuse a recipient. */
  rejectRcpt?: (address: string) => string | null;
  requireAuth?: boolean;
  /** Don't send a greeting (to test timeouts). */
  silent?: boolean;
  /** Implicit TLS with this key/cert. */
  tls?: { key: string; cert: string };
  /** Offer STARTTLS with this key/cert. */
  starttls?: { key: string; cert: string };
}

export async function fakeSmtp(opts: FakeSmtpOptions = {}) {
  const messages: Received[] = [];
  const commands: string[] = [];
  const sockets = new Set<net.Socket>();
  let queued = 0;

  const handle = (sock: net.Socket, startSecure: boolean) => {
    sockets.add(sock);
    sock.on("close", () => sockets.delete(sock));
    sock.on("error", () => {});
    let secure = startSecure;
    let buf = "";
    let mode: "cmd" | "data" | "auth-plain" | "login-user" | "login-pass" = "cmd";
    let from = "";
    let to: string[] = [];
    let raw: string[] = [];
    let authed: string | undefined;
    let loginUser = "";
    let current = sock;
    const send = (s: string) => current.write(`${s}\r\n`);

    const checkAuth = (user: string, pass: string) => {
      if (opts.users?.[user] === pass) {
        authed = user;
        send("235 2.7.0 Authentication successful");
      } else send("535 5.7.8 Username and Password not accepted");
    };

    const onLine = (line: string) => {
      if (mode === "data") {
        if (line === ".") {
          mode = "cmd";
          const rawText = raw.join("\r\n");
          const data = raw.map((l) => (l.startsWith(".") ? l.slice(1) : l)).join("\r\n");
          messages.push({ from, to, raw: rawText, data, user: authed });
          send(`250 2.0.0 Ok: queued as Q${++queued}`);
          from = "";
          to = [];
          raw = [];
        } else raw.push(line);
        return;
      }
      if (mode === "auth-plain") {
        mode = "cmd";
        const [, u, p] = Buffer.from(line, "base64").toString("utf8").split("\0");
        return checkAuth(u ?? "", p ?? "");
      }
      if (mode === "login-user") {
        loginUser = Buffer.from(line, "base64").toString("utf8");
        mode = "login-pass";
        return send("334 UGFzc3dvcmQ6");
      }
      if (mode === "login-pass") {
        mode = "cmd";
        return checkAuth(loginUser, Buffer.from(line, "base64").toString("utf8"));
      }
      commands.push(line.startsWith("AUTH PLAIN ") ? "AUTH PLAIN ***" : line);
      const [verb = "", ...rest] = line.split(" ");
      const arg = rest.join(" ");
      switch (verb.toUpperCase()) {
        case "EHLO": {
          const caps = ["fake.smtp greets you", "8BITMIME", "SIZE 10485760"];
          if (opts.starttls && !secure) caps.push("STARTTLS");
          if (opts.auth?.length ?? opts.users) caps.push(`AUTH ${(opts.auth ?? ["PLAIN", "LOGIN"]).join(" ")}`);
          return send(caps.map((c, i) => `250${i === caps.length - 1 ? " " : "-"}${c}`).join("\r\n"));
        }
        case "HELO":
          return send("250 fake.smtp");
        case "STARTTLS": {
          if (!opts.starttls || secure) return send("502 5.5.1 not here");
          send("220 2.0.0 Ready to start TLS");
          sock.removeAllListeners("data");
          const t = new tls.TLSSocket(sock, { isServer: true, key: opts.starttls.key, cert: opts.starttls.cert });
          t.on("error", () => {});
          t.on("data", onData);
          current = t as unknown as net.Socket;
          secure = true;
          return;
        }
        case "AUTH": {
          const [mech, initial] = rest;
          if (mech?.toUpperCase() === "PLAIN") {
            if (initial) {
              const [, u, p] = Buffer.from(initial, "base64").toString("utf8").split("\0");
              return checkAuth(u ?? "", p ?? "");
            }
            mode = "auth-plain";
            return send("334 ");
          }
          if (mech?.toUpperCase() === "LOGIN") {
            mode = "login-user";
            return send("334 VXNlcm5hbWU6");
          }
          return send("504 5.5.4 Unrecognized authentication type");
        }
        case "MAIL":
          if (opts.requireAuth && !authed) return send("530 5.7.0 Authentication required");
          from = /<([^>]*)>/.exec(arg)?.[1] ?? "";
          return send("250 2.1.0 Ok");
        case "RCPT": {
          const a = /<([^>]*)>/.exec(arg)?.[1] ?? "";
          const refuse = opts.rejectRcpt?.(a);
          if (refuse) return send(refuse);
          to.push(a);
          return send("250 2.1.5 Ok");
        }
        case "DATA":
          if (!to.length) return send("554 5.5.1 No valid recipients");
          mode = "data";
          return send("354 End data with <CR><LF>.<CR><LF>");
        case "RSET":
        case "NOOP":
          return send("250 2.0.0 Ok");
        case "QUIT":
          send("221 2.0.0 Bye");
          return current.end();
        default:
          return send("502 5.5.2 Error: command not recognized");
      }
    };

    const onData = (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      let i: number;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        onLine(line);
      }
    };
    sock.on("data", onData);
    if (!opts.silent) send("220 fake.smtp ESMTP ready");
  };

  const server = opts.tls ? tls.createServer({ key: opts.tls.key, cert: opts.tls.cert }, (s) => handle(s as unknown as net.Socket, true)) : net.createServer((s) => handle(s, false));
  server.on("tlsClientError", () => {});
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as net.AddressInfo).port;
  return {
    port,
    messages,
    commands,
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}

/** A self-signed cert for "localhost" via openssl, or null if openssl isn't there. */
export function selfSignedCert(): { key: string; cert: string } | null {
  const dir = mkdtempSync(join(tmpdir(), "corev-alerts-tls-"));
  try {
    const r = spawnSync(
      "openssl",
      ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")],
      { stdio: "ignore", timeout: 20_000 },
    );
    if (r.status !== 0) return null;
    return { key: readFileSync(join(dir, "key.pem"), "utf8"), cert: readFileSync(join(dir, "cert.pem"), "utf8") };
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
