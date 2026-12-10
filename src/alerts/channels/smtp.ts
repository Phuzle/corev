// A small SMTP client on node:net / node:tls, for alert emails and (later) the
// Enterprise email sign-in. It does implicit TLS (465) and STARTTLS (587, never
// silently skipped), AUTH PLAIN and LOGIN, multipart text + HTML mail in
// quoted-printable, dot-stuffing, and a per-step timeout (30 s by default).
// Errors say what went wrong (auth, TLS, refused recipients) without ever
// including the password.

import { randomBytes } from "node:crypto";
import net from "node:net";
import { hostname } from "node:os";
import tls from "node:tls";
import { renderTest } from "../render";
import { DeliveryError, type ChannelDriver, type EmailConfig, type RenderedEmail, type SendOptions, type SendResult, type SmtpConfig, type TestOptions } from "../types";

export const DEFAULT_TIMEOUT_MS = 30_000;

export type SmtpErrorKind = "config" | "connect" | "timeout" | "tls" | "auth" | "protocol" | "rejected" | "closed";

export class SmtpError extends DeliveryError {
  declare readonly kind: SmtpErrorKind;
  readonly reply?: { code: number; text: string };
  constructor(kind: SmtpErrorKind, message: string, opts: { retryable?: boolean; reply?: { code: number; text: string } } = {}) {
    super(message, { retryable: opts.retryable ?? false, kind, status: opts.reply?.code });
    this.name = "SmtpError";
    this.reply = opts.reply;
  }
}

export interface MailMessage {
  /** Default: the SMTP config's `from`. */
  from?: string;
  to: string[];
  cc?: string[];
  /** Envelope only; never in the headers. */
  bcc?: string[];
  replyTo?: string;
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
}

export interface SendMailResult extends SendResult {
  messageId: string;
  accepted: string[];
  rejected: string[];
  /** The server's answer to the message, e.g. "2.0.0 Ok: queued as 4F2A". */
  response: string;
}

// ---- addresses and headers --------------------------------------------------

const ADDR = /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.?[^\s@<>()",;:\\[\]]*$/;
const NO_CRLF = (s: string) => !/[\r\n\0]/.test(s);

export interface Address {
  name?: string;
  address: string;
}

/** "Name <a@b.c>" or "a@b.c". Throws on anything else. */
export function parseAddress(input: string): Address {
  const s = input.trim();
  if (!NO_CRLF(s)) throw new SmtpError("config", "an email address contains a line break");
  const m = /^(.*?)\s*<([^<>]+)>$/.exec(s);
  const address = (m ? m[2]! : s).trim();
  if (!ADDR.test(address)) throw new SmtpError("config", `"${truncate(address, 80)}" isn't an email address`);
  let name = m ? m[1]!.trim() : undefined;
  if (name?.startsWith('"') && name.endsWith('"') && name.length >= 2) name = name.slice(1, -1).replace(/\\(.)/g, "$1");
  return name ? { name, address } : { address };
}

const truncate = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
const isAscii = (s: string) => /^[\x20-\x7e]*$/.test(s);

/** RFC 2047 encoded words for non-ASCII header text, split on whole characters. */
export function encodeHeaderText(s: string): string {
  if (isAscii(s)) return s;
  const chunks: string[] = [];
  let cur = "";
  for (const ch of s) {
    if (Buffer.byteLength(cur + ch) > 39) {
      chunks.push(cur);
      cur = "";
    }
    cur += ch;
  }
  if (cur) chunks.push(cur);
  return chunks.map((c) => `=?UTF-8?B?${Buffer.from(c).toString("base64")}?=`).join("\r\n ");
}

function formatAddress(a: Address): string {
  if (!a.name) return a.address;
  const name = isAscii(a.name)
    ? /[()<>[\]:;@\\,."]/.test(a.name)
      ? `"${a.name.replace(/(["\\])/g, "\\$1")}"`
      : a.name
    : encodeHeaderText(a.name);
  return `${name} <${a.address}>`;
}

/** Folds a long ASCII header at spaces so no line passes 78 characters. */
function fold(line: string): string {
  if (line.length <= 78 || line.includes("\r\n")) return line;
  const words = line.split(" ");
  const out: string[] = [];
  let cur = "";
  for (const w of words) {
    if (cur && cur.length + 1 + w.length > 76) {
      out.push(cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) out.push(cur);
  return out.join("\r\n ");
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const p2 = (n: number) => String(n).padStart(2, "0");
export function rfc5322Date(ms: number): string {
  const d = new Date(ms);
  return `${DAYS[d.getUTCDay()]}, ${p2(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())} +0000`;
}

/** Quoted-printable (RFC 2045) with CRLF line ends and soft breaks at 76 characters. Dots are left alone; the transport stuffs them. */
export function encodeQuotedPrintable(s: string): string {
  const out: string[] = [];
  for (const line of s.replace(/\r\n?/g, "\n").split("\n")) {
    const bytes = Buffer.from(line, "utf8");
    let cur = "";
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]!;
      const last = i === bytes.length - 1;
      const t = (b >= 33 && b <= 126 && b !== 61) || ((b === 32 || b === 9) && !last) ? String.fromCharCode(b) : `=${b.toString(16).toUpperCase().padStart(2, "0")}`;
      if (cur.length + t.length > 75) {
        out.push(`${cur}=`);
        cur = "";
      }
      cur += t;
    }
    out.push(cur);
  }
  return out.join("\r\n");
}

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const OWN_HEADERS = new Set(["from", "to", "cc", "bcc", "reply-to", "subject", "date", "message-id", "mime-version", "content-type", "content-transfer-encoding"]);

/** The full RFC 5322 message (CRLF line ends, not yet dot-stuffed). */
export function buildMessage(msg: MailMessage, from: Address, opts: { now?: number; messageId?: string; boundary?: string } = {}): { data: string; messageId: string } {
  if (!NO_CRLF(msg.subject)) throw new SmtpError("config", "the subject contains a line break");
  const domain = from.address.split("@")[1] ?? "localhost";
  const messageId = opts.messageId ?? `<${randomBytes(16).toString("hex")}@${domain}>`;
  const h: string[] = [
    `From: ${formatAddress(from)}`,
    fold(`To: ${msg.to.map((a) => formatAddress(parseAddress(a))).join(", ")}`),
  ];
  if (msg.cc?.length) h.push(fold(`Cc: ${msg.cc.map((a) => formatAddress(parseAddress(a))).join(", ")}`));
  if (msg.replyTo) h.push(`Reply-To: ${formatAddress(parseAddress(msg.replyTo))}`);
  h.push(
    isAscii(msg.subject) ? fold(`Subject: ${msg.subject}`) : `Subject: ${encodeHeaderText(msg.subject)}`,
    `Date: ${rfc5322Date(opts.now ?? Date.now())}`,
    `Message-ID: ${messageId}`,
    "MIME-Version: 1.0",
    "Auto-Submitted: auto-generated",
  );
  for (const [k, v] of Object.entries(msg.headers ?? {})) {
    if (!HEADER_NAME.test(k) || OWN_HEADERS.has(k.toLowerCase())) throw new SmtpError("config", `header "${k}" can't be set`);
    if (!NO_CRLF(v)) throw new SmtpError("config", `header ${k} contains a line break`);
    if (k.toLowerCase() === "auto-submitted") continue;
    h.push(isAscii(v) ? fold(`${k}: ${v}`) : `${k}: ${encodeHeaderText(v)}`);
  }
  const part = (type: string, body: string) =>
    [`Content-Type: ${type}; charset=utf-8`, "Content-Transfer-Encoding: quoted-printable", "", encodeQuotedPrintable(body)].join("\r\n");
  let body: string;
  if (msg.html) {
    const b = opts.boundary ?? `corev-${randomBytes(12).toString("hex")}`;
    h.push(`Content-Type: multipart/alternative; boundary="${b}"`);
    body = ["", `--${b}`, part("text/plain", msg.text), `--${b}`, part("text/html", msg.html), `--${b}--`, ""].join("\r\n");
    return { data: `${h.join("\r\n")}\r\n${body}`, messageId };
  }
  h.push("Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: quoted-printable");
  body = `\r\n${encodeQuotedPrintable(msg.text)}\r\n`;
  return { data: `${h.join("\r\n")}\r\n${body}`, messageId };
}

/** Lines starting with "." get another "." (RFC 5321 §4.5.2). */
export const dotStuff = (data: string) =>
  data
    .split("\r\n")
    .map((l) => (l.startsWith(".") ? `.${l}` : l))
    .join("\r\n");

// ---- config -----------------------------------------------------------------

export function validateSmtp(x: unknown): string[] {
  const c = x as Partial<SmtpConfig> | null;
  if (!c || typeof c !== "object") return ["smtp must be an object"];
  const errs: string[] = [];
  if (typeof c.host !== "string" || !/^[A-Za-z0-9.:[\]-]{1,253}$/.test(c.host)) errs.push("smtp.host must be a host name or IP");
  if (c.port !== undefined && (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535)) errs.push("smtp.port must be 1-65535");
  if (c.security !== undefined && !["tls", "starttls", "none"].includes(c.security)) errs.push('smtp.security must be "tls", "starttls" or "none"');
  if (c.auth !== undefined && !["auto", "plain", "login"].includes(c.auth)) errs.push('smtp.auth must be "auto", "plain" or "login"');
  if (typeof c.from !== "string") errs.push("smtp.from is required");
  else
    try {
      parseAddress(c.from);
    } catch (e) {
      errs.push(`smtp.from: ${(e as Error).message}`);
    }
  if (c.user !== undefined && (typeof c.user !== "string" || !NO_CRLF(c.user))) errs.push("smtp.user must be a single-line string");
  if (c.user && !c.pass) errs.push("smtp.pass is required with smtp.user");
  if (c.pass !== undefined && (typeof c.pass !== "string" || !NO_CRLF(c.pass))) errs.push("smtp.pass must be a single-line string");
  if (c.timeoutMs !== undefined && (typeof c.timeoutMs !== "number" || c.timeoutMs < 1000 || c.timeoutMs > 300_000)) errs.push("smtp.timeoutMs must be 1000-300000");
  if (c.heloName !== undefined && (typeof c.heloName !== "string" || !/^[A-Za-z0-9.[\]:-]{1,253}$/.test(c.heloName))) errs.push("smtp.heloName must be a host name");
  return errs;
}

export function validate(x: unknown): string[] {
  const c = x as Partial<EmailConfig> | null;
  if (!c || typeof c !== "object") return ["config must be an object"];
  const errs: string[] = [];
  const list = (v: unknown, field: string, required: boolean) => {
    if (v === undefined && !required) return;
    if (!Array.isArray(v) || (required && !v.length)) return errs.push(`${field} must list at least one address`);
    if (v.length > 50) errs.push(`${field} has more than 50 addresses`);
    for (const a of v)
      try {
        parseAddress(String(a));
      } catch (e) {
        errs.push(`${field}: ${(e as Error).message}`);
      }
  };
  list(c.to, "to", true);
  list(c.cc, "cc", false);
  errs.push(...validateSmtp(c.smtp));
  return errs;
}

// ---- the connection -----------------------------------------------------------

interface Reply {
  code: number;
  lines: string[];
}
const replyText = (r: Reply) => truncate(r.lines.join(" ").replace(/\s+/g, " ").trim(), 300);

const LOOPBACK = (h: string) => h === "localhost" || h === "::1" || h === "[::1]" || /^127\./.test(h);

function defaultHelo(): string {
  const h = hostname();
  return /^[A-Za-z0-9.-]{1,253}$/.test(h) && h.includes(".") ? h : "localhost";
}

const CERT_ERR = /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|HOSTNAME|ALTNAME|DEPTH_ZERO/i;
const TLS_ERR = /TLS|SSL|HANDSHAKE|WRONG_VERSION|wrong version|packet length|EPROTO|ALERT|certificate/i;

class Session {
  private sock!: net.Socket | tls.TLSSocket;
  private buf = "";
  private pending: string[] = [];
  private replies: Reply[] = [];
  private waiter: { resolve: (r: Reply) => void; reject: (e: Error) => void } | null = null;
  private failure: Error | null = null;
  readonly host: string;
  readonly port: number;
  readonly security: "tls" | "starttls" | "none";
  readonly timeoutMs: number;
  secure = false;
  caps = new Map<string, string>();

  constructor(readonly cfg: SmtpConfig) {
    this.host = cfg.host;
    // Default: implicit TLS on 465, plain to a loopback relay, STARTTLS (required) otherwise.
    this.security = cfg.security ?? (cfg.port === 465 ? "tls" : LOOPBACK(cfg.host) ? "none" : "starttls");
    this.port = cfg.port ?? (this.security === "tls" ? 465 : this.security === "starttls" ? 587 : 25);
    this.timeoutMs = cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  private get where() {
    return `${this.host}:${this.port}`;
  }

  private tlsOptions(): tls.ConnectionOptions {
    const t = this.cfg.tls ?? {};
    const servername = t.servername ?? (net.isIP(this.host.replace(/^\[|\]$/g, "")) ? undefined : this.host);
    return {
      ...(servername ? { servername } : {}),
      rejectUnauthorized: t.rejectUnauthorized ?? true,
      ...(t.ca ? { ca: t.ca } : {}),
      minVersion: t.minVersion ?? "TLSv1.2",
    };
  }

  private tlsError(err: Error & { code?: string }): SmtpError {
    const raw = `${err.code ?? ""} ${err.message ?? ""}`.trim();
    if (CERT_ERR.test(raw))
      return new SmtpError(
        "tls",
        `TLS with ${this.where} failed: the server's certificate isn't trusted (${raw}). Fix the certificate, or add its CA to tls.ca.`,
      );
    const hint =
      this.security === "tls"
        ? ` If the server uses STARTTLS (usually port 587), set security to "starttls".`
        : ` If the server uses implicit TLS (usually port 465), set security to "tls".`;
    return new SmtpError("tls", `TLS handshake with ${this.where} failed (${raw}).${hint}`);
  }

  private connectError(err: Error & { code?: string }): SmtpError {
    if (this.security === "tls" && TLS_ERR.test(`${err.code ?? ""} ${err.message}`)) return this.tlsError(err);
    const code = err.code ?? "";
    const what =
      code === "ECONNREFUSED"
        ? "connection refused"
        : code === "ENOTFOUND" || code === "EAI_AGAIN"
          ? "host not found"
          : code === "ECONNRESET"
            ? "connection reset"
            : err.message || code;
    return new SmtpError("connect", `couldn't connect to SMTP server ${this.where}: ${what}`, { retryable: true });
  }

  private attach(s: net.Socket | tls.TLSSocket) {
    this.sock = s;
    s.on("data", this.onData);
    s.on("error", this.onError);
    s.on("close", this.onClose);
  }

  private detach(s: net.Socket | tls.TLSSocket) {
    s.off("data", this.onData);
    s.off("error", this.onError);
    s.off("close", this.onClose);
  }

  private onData = (chunk: Buffer | string) => {
    this.buf += typeof chunk === "string" ? chunk : chunk.toString("latin1");
    let i: number;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).replace(/\r$/, "");
      this.buf = this.buf.slice(i + 1);
      const m = /^(\d{3})([ -]?)(.*)$/.exec(line);
      if (!m) return this.fail(new SmtpError("protocol", `${this.where} sent something that isn't SMTP: "${truncate(line, 80)}"`, { retryable: true }));
      this.pending.push(m[3]!);
      if (m[2] !== "-") {
        const r = { code: Number(m[1]), lines: this.pending };
        this.pending = [];
        if (this.waiter) {
          const w = this.waiter;
          this.waiter = null;
          w.resolve(r);
        } else this.replies.push(r);
      }
    }
    if (this.buf.length > 64 * 1024) this.fail(new SmtpError("protocol", `${this.where} sent an over-long line`, { retryable: true }));
  };

  private onError = (err: Error & { code?: string }) => {
    this.fail(this.secure && TLS_ERR.test(`${err.code ?? ""} ${err.message}`) ? this.tlsError(err) : this.connectError(err));
  };

  private onClose = () => {
    this.fail(new SmtpError("closed", `${this.where} closed the connection`, { retryable: true }));
  };

  private fail(err: Error) {
    if (!this.failure) this.failure = err;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.reject(this.failure);
    }
    this.sock?.destroy();
  }

  /** Waits (up to the timeout) for the next complete reply. */
  read(stage: string): Promise<Reply> {
    const queued = this.replies.shift();
    if (queued) return Promise.resolve(queued);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(() => {
        const hint =
          stage === "greeting" && this.security !== "tls" && this.port === 465 ? ' Port 465 expects implicit TLS: set security to "tls".' : "";
        this.fail(new SmtpError("timeout", `${this.where} didn't answer ${stage} within ${Math.round(this.timeoutMs / 1000)}s.${hint}`, { retryable: true }));
      }, this.timeoutMs);
      this.waiter = {
        resolve: (r) => (clearTimeout(timer), resolve(r)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      };
    });
  }

  write(line: string) {
    if (this.failure) throw this.failure;
    this.sock.write(`${line}\r\n`);
  }

  /** Sends a command and checks the reply code. Errors quote the server's reply, never the command. */
  async command(line: string, expect: number[], stage: string): Promise<Reply> {
    this.write(line);
    const r = await this.read(stage);
    if (!expect.includes(r.code)) throw this.replyError(stage, r);
    return r;
  }

  replyError(stage: string, r: Reply, kind: SmtpErrorKind = "protocol"): SmtpError {
    return new SmtpError(kind, `SMTP ${stage} was refused by ${this.where}: ${r.code} ${replyText(r)}`, { retryable: r.code >= 400 && r.code < 500, reply: { code: r.code, text: replyText(r) } });
  }

  async connect(): Promise<void> {
    const sock = await new Promise<net.Socket | tls.TLSSocket>((resolve, reject) => {
      const s = this.security === "tls" ? tls.connect({ host: this.host, port: this.port, ...this.tlsOptions() }) : net.connect({ host: this.host, port: this.port });
      const timer = setTimeout(() => {
        s.destroy();
        reject(new SmtpError("timeout", `couldn't connect to SMTP server ${this.where} within ${Math.round(this.timeoutMs / 1000)}s`, { retryable: true }));
      }, this.timeoutMs);
      s.once(this.security === "tls" ? "secureConnect" : "connect", () => {
        clearTimeout(timer);
        s.removeAllListeners("error");
        resolve(s);
      });
      s.once("error", (err) => {
        clearTimeout(timer);
        s.destroy();
        reject(this.connectError(err));
      });
    });
    this.secure = this.security === "tls";
    this.attach(sock);
    const greeting = await this.read("greeting");
    if (greeting.code !== 220) throw this.replyError("connection", greeting, "rejected");
  }

  async ehlo(): Promise<void> {
    const name = this.cfg.heloName ?? defaultHelo();
    this.write(`EHLO ${name}`);
    let r = await this.read("EHLO");
    if (r.code >= 500) {
      r = await this.command(`HELO ${name}`, [250], "HELO");
      this.caps = new Map();
      return;
    }
    if (r.code !== 250) throw this.replyError("EHLO", r);
    this.caps = new Map();
    for (const l of r.lines.slice(1)) {
      const [k, ...rest] = l.trim().split(/[\s=]+/);
      if (!k) continue;
      const key = k.toUpperCase();
      const prev = this.caps.get(key);
      this.caps.set(key, [prev, rest.join(" ")].filter(Boolean).join(" ").toUpperCase());
    }
  }

  async startTls(): Promise<void> {
    if (!this.caps.has("STARTTLS"))
      throw new SmtpError("tls", `${this.where} doesn't offer STARTTLS, so corev won't send over it. Use security "tls" for port 465, or "none" only for a trusted local relay.`);
    await this.command("STARTTLS", [220], "STARTTLS");
    const raw = this.sock;
    this.detach(raw);
    // Anything the server sent after its 220 arrived in plain text: drop it.
    this.buf = "";
    this.pending = [];
    this.replies = [];
    const secure = await new Promise<tls.TLSSocket>((resolve, reject) => {
      const s = tls.connect({ socket: raw as net.Socket, ...this.tlsOptions() });
      const timer = setTimeout(() => {
        s.destroy();
        reject(new SmtpError("timeout", `TLS handshake with ${this.where} didn't finish within ${Math.round(this.timeoutMs / 1000)}s`, { retryable: true }));
      }, this.timeoutMs);
      s.once("secureConnect", () => {
        clearTimeout(timer);
        s.removeAllListeners("error");
        resolve(s);
      });
      s.once("error", (err) => {
        clearTimeout(timer);
        s.destroy();
        reject(this.tlsError(err));
      });
    });
    this.secure = true;
    this.attach(secure);
    await this.ehlo();
  }

  async auth(): Promise<void> {
    const { user, pass } = this.cfg;
    if (!user) return;
    if (!pass) throw new SmtpError("config", "smtp.pass is required with smtp.user");
    if (!this.secure && !LOOPBACK(this.host) && !this.cfg.allowInsecureAuth)
      throw new SmtpError("config", `refusing to send the SMTP password to ${this.where} without TLS; set security to "starttls" or "tls"`);
    const offered = (this.caps.get("AUTH") ?? "").split(/\s+/).filter(Boolean);
    if (!offered.length)
      throw new SmtpError("auth", `${this.where} doesn't offer AUTH${this.secure ? "" : " on an unencrypted connection"}; check the port and security, or remove the user name`);
    const want = this.cfg.auth ?? "auto";
    let mech: "PLAIN" | "LOGIN";
    if (want === "plain" || want === "login") {
      mech = want.toUpperCase() as "PLAIN" | "LOGIN";
      if (!offered.includes(mech)) throw new SmtpError("auth", `${this.where} doesn't offer AUTH ${mech} (it offers ${offered.join(", ")})`);
    } else if (offered.includes("PLAIN")) mech = "PLAIN";
    else if (offered.includes("LOGIN")) mech = "LOGIN";
    else throw new SmtpError("auth", `${this.where} offers AUTH ${offered.join(", ")}; corev supports PLAIN and LOGIN`);

    const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
    let r: Reply;
    if (mech === "PLAIN") {
      this.write(`AUTH PLAIN ${b64(`\0${user}\0${pass}`)}`);
      r = await this.read("AUTH");
      if (r.code === 334) {
        this.write(b64(`\0${user}\0${pass}`));
        r = await this.read("AUTH");
      }
    } else {
      this.write("AUTH LOGIN");
      r = await this.read("AUTH");
      if (r.code === 334) {
        this.write(b64(user));
        r = await this.read("AUTH");
        if (r.code === 334) {
          this.write(b64(pass));
          r = await this.read("AUTH");
        }
      }
    }
    if (r.code !== 235) {
      const temporary = r.code === 454 || (r.code >= 400 && r.code < 500);
      throw new SmtpError(
        "auth",
        `SMTP authentication as "${user}" failed at ${this.where} (${r.code} ${replyText(r)}). ${temporary ? "The server says it's temporary." : "Check the user name and password (some providers need an app password)."}`,
        { retryable: temporary, reply: { code: r.code, text: replyText(r) } },
      );
    }
  }

  async quit() {
    try {
      this.write("QUIT");
      await Promise.race([this.read("QUIT"), new Promise((r) => setTimeout(r, 1000))]);
    } catch {
      // the message is already sent; a rude goodbye doesn't matter
    }
  }

  close() {
    this.failure ??= new SmtpError("closed", "closed", { retryable: true });
    this.waiter = null;
    this.sock?.end();
    this.sock?.destroy();
  }
}

async function open(cfg: SmtpConfig): Promise<Session> {
  const bad = validateSmtp(cfg);
  if (bad.length) throw new SmtpError("config", `SMTP settings: ${bad.join("; ")}`);
  const s = new Session(cfg);
  try {
    await s.connect();
    await s.ehlo();
    if (s.security === "starttls") await s.startTls();
    await s.auth();
    return s;
  } catch (e) {
    s.close();
    throw e;
  }
}

// ---- public -------------------------------------------------------------------

/** Sends one message. Throws SmtpError; partial recipient refusals are reported in `rejected`. */
export async function sendMail(cfg: SmtpConfig, msg: MailMessage, opts: { now?: () => number } = {}): Promise<SendMailResult> {
  const bad = validateSmtp(cfg);
  if (bad.length) throw new SmtpError("config", `SMTP settings: ${bad.join("; ")}`);
  const from = parseAddress(msg.from ?? cfg.from);
  const rcpts = [...msg.to, ...(msg.cc ?? []), ...(msg.bcc ?? [])].map((a) => parseAddress(a).address);
  if (!rcpts.length) throw new SmtpError("config", "an email needs at least one recipient");
  const unique = [...new Set(rcpts)];
  const { data, messageId } = buildMessage(msg, from, { now: (opts.now ?? Date.now)() });

  const s = await open(cfg);
  try {
    const utf8 = !isAscii(from.address) || unique.some((a) => !isAscii(a));
    if (utf8 && !s.caps.has("SMTPUTF8")) throw new SmtpError("config", `${cfg.host} doesn't accept non-ASCII email addresses (no SMTPUTF8)`);
    await s.command(`MAIL FROM:<${from.address}>${utf8 ? " SMTPUTF8" : ""}`, [250], "MAIL FROM");
    const accepted: string[] = [];
    const refused: { address: string; reply: Reply }[] = [];
    for (const a of unique) {
      s.write(`RCPT TO:<${a}>`);
      const r = await s.read("RCPT TO");
      if (r.code === 250 || r.code === 251) accepted.push(a);
      else refused.push({ address: a, reply: r });
    }
    if (!accepted.length) {
      const first = refused[0]!.reply;
      throw new SmtpError("rejected", `the SMTP server refused every recipient: ${refused.map((x) => `${x.address} (${x.reply.code} ${replyText(x.reply)})`).join("; ")}`, {
        retryable: refused.every((x) => x.reply.code >= 400 && x.reply.code < 500),
        reply: { code: first.code, text: replyText(first) },
      });
    }
    await s.command("DATA", [354], "DATA");
    s.write(`${dotStuff(data.replace(/\r\n$/, ""))}\r\n.`);
    const done = await s.read("the message");
    if (done.code !== 250) throw s.replyError("the message", done, "rejected");
    await s.quit();
    return {
      status: done.code,
      messageId,
      accepted,
      rejected: refused.map((x) => x.address),
      response: replyText(done),
    };
  } finally {
    s.close();
  }
}

/** Connects, upgrades to TLS and signs in, then quits: checks settings without sending. */
export async function verifySmtp(cfg: SmtpConfig): Promise<{ secure: boolean; auth: string[] }> {
  const s = await open(cfg);
  try {
    const out = { secure: s.secure, auth: (s.caps.get("AUTH") ?? "").split(/\s+/).filter(Boolean) };
    await s.quit();
    return out;
  } finally {
    s.close();
  }
}

export async function send(config: EmailConfig, rendered: RenderedEmail, opts: SendOptions = {}): Promise<SendMailResult> {
  const bad = validate(config);
  if (bad.length) throw new SmtpError("config", `Email: ${bad.join("; ")}`);
  return sendMail(config.smtp, { to: config.to, cc: config.cc, subject: rendered.subject, text: rendered.text, html: rendered.html, headers: rendered.headers }, opts);
}

export const test = (config: EmailConfig, opts: TestOptions = {}) => send(config, renderTest("email", opts), opts);

export const driver: ChannelDriver<"email"> = { type: "email", label: "Email", validate, send, test };
