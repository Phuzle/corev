import { createHash } from "node:crypto";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Actor } from "../../auth/rbac";
import { randomToken } from "../../crypto";
import type { SessionView } from "../../shared/signin";
import type { ControlStore } from "../../store/control";
import { signInSettings } from "../instance/settings";

// Sign-in sessions: a random token in an HttpOnly cookie; control.db `sessions` keeps only
// its SHA-256. A session ends at its lifetime or after the idle timeout (instance settings).

export const SESSION_COOKIE = "corev_sid";
/** A long-lived random id per browser, to notice sign-ins from a new device. */
export const DEVICE_COOKIE = "corev_device";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** last_seen is written at most this often. */
const TOUCH_MS = 60_000;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
/** What the UI calls a session: a prefix of its hash (the token itself is never shown). */
export const sessionId = (hash: string) => hash.slice(0, 16);

interface SessionRow {
  hash: string;
  user_id: string;
  created_at: number;
  last_seen: number;
  expires_at: number;
  ip: string | null;
  user_agent: string | null;
  method: string | null;
  data: string;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  avatar: string | null;
  instance_admin: number;
  disabled: number;
}

// Per actor object: how they signed in and which session it is. sessionActor makes a new
// actor per request, so these maps hold nothing longer than a request does.
const methods = new WeakMap<Actor, string>();
const hashes = new WeakMap<Request, string>();

/** How this actor's session signed in ("github", "okta", "email", "dev"); undefined for tokens. */
export const sessionMethod = (a: Actor) => methods.get(a);
/** The session hash behind this request, when it has one. */
export const sessionHashOf = (c: Context) => hashes.get(c.req.raw);

/** Secure cookies when the page is served over TLS: directly, behind a trusted proxy, or per the public URL. */
export const secureCookies = async (c: Context, control: ControlStore) =>
  new URL(c.req.url).protocol === "https:" ||
  (process.env.COREV_TRUST_PROXY === "1" && c.req.header("x-forwarded-proto") === "https") ||
  (await signInSettings(control)).public_url.startsWith("https:");

async function lifetimes(control: ControlStore) {
  const s = await signInSettings(control);
  return { lifetime: s.session_days * DAY, idle: s.idle_hours * HOUR };
}

/** The signed-in user of a request, as an actor with no org role yet; null when none. */
export async function sessionActor(c: Context, control: ControlStore): Promise<Actor | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token || token.length > 100) return null;
  const hash = sha256(token);
  const s = control.db.query("SELECT * FROM sessions WHERE hash = ?").get(hash) as SessionRow | null;
  if (!s) return null;
  const now = Date.now();
  const { idle } = await lifetimes(control);
  if (s.expires_at <= now || s.last_seen + idle <= now) {
    control.db.query("DELETE FROM sessions WHERE hash = ?").run(hash);
    return null;
  }
  const u = control.db.query("SELECT id, email, name, avatar, instance_admin, disabled FROM users WHERE id = ?").get(s.user_id) as UserRow | null;
  if (!u || u.disabled) return null;
  if (now - s.last_seen > TOUCH_MS) {
    control.db.query("UPDATE sessions SET last_seen = ? WHERE hash = ?").run(now, hash);
    control.db.query("UPDATE users SET last_seen = ? WHERE id = ?").run(now, u.id);
  }
  const a: Actor = { kind: "user", id: u.id, name: u.name || u.email, email: u.email, instance_admin: !!u.instance_admin, perms: [] };
  methods.set(a, s.method ?? "");
  hashes.set(c.req.raw, hash);
  return a;
}

/** Starts a session for `userId`, replacing the one this browser had (rotation). */
export async function startSession(c: Context, control: ControlStore, userId: string, method: string, ip: string | null): Promise<string> {
  const old = getCookie(c, SESSION_COOKIE);
  if (old && old.length <= 100) control.db.query("DELETE FROM sessions WHERE hash = ?").run(sha256(old));
  const token = randomToken();
  const now = Date.now();
  const { lifetime } = await lifetimes(control);
  const ua = (c.req.header("user-agent") ?? "").slice(0, 300);
  control.db
    .query("INSERT INTO sessions (hash, user_id, created_at, last_seen, expires_at, ip, user_agent, method) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(sha256(token), userId, now, now, now + lifetime, ip, ua, method);
  control.db.query("UPDATE users SET last_seen = ? WHERE id = ?").run(now, userId);
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, sameSite: "Lax", path: "/", secure: await secureCookies(c, control), maxAge: Math.floor(lifetime / 1000) });
  return sha256(token);
}

/** Tests and tools: a session row for `userId` without a request. Returns the raw cookie
 * token (send it as `${SESSION_COOKIE}=<token>`); only its SHA-256 is stored. */
export async function createSession(control: ControlStore, userId: string, opts: { method?: string; ip?: string | null; userAgent?: string } = {}): Promise<string> {
  const token = randomToken();
  const now = Date.now();
  const { lifetime } = await lifetimes(control);
  control.db
    .query("INSERT INTO sessions (hash, user_id, created_at, last_seen, expires_at, ip, user_agent, method) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(sha256(token), userId, now, now, now + lifetime, opts.ip ?? null, opts.userAgent ?? null, opts.method ?? "dev");
  return token;
}

/** Ends this browser's session. */
export async function endSession(c: Context, control: ControlStore): Promise<string | null> {
  const token = getCookie(c, SESSION_COOKIE);
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: await secureCookies(c, control) });
  if (!token || token.length > 100) return null;
  const hash = sha256(token);
  const r = control.db.query("DELETE FROM sessions WHERE hash = ? RETURNING user_id").get(hash) as { user_id: string } | null;
  return r?.user_id ?? null;
}

/** A user-agent string in a few words: "Firefox on macOS". */
export function deviceName(ua: string | null): string {
  if (!ua) return "Unknown browser";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /curl\//.test(ua) ? "curl" : "A browser";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

export async function listSessions(control: ControlStore, userId: string, currentHash?: string): Promise<SessionView[]> {
  const now = Date.now();
  const { idle } = await lifetimes(control);
  const rows = control.db.query("SELECT * FROM sessions WHERE user_id = ? ORDER BY last_seen DESC").all(userId) as SessionRow[];
  return rows
    .filter((s) => s.expires_at > now && s.last_seen + idle > now)
    .map((s) => ({
      id: sessionId(s.hash),
      current: s.hash === currentHash,
      created_at: s.created_at,
      last_seen: s.last_seen,
      expires_at: Math.min(s.expires_at, s.last_seen + idle),
      ip: s.ip,
      device: deviceName(s.user_agent),
      method: s.method ?? "",
    }));
}

/** Revokes one of the user's sessions by its id; false when there's no such session. */
export function revokeSession(control: ControlStore, userId: string, id: string): boolean {
  if (!/^[0-9a-f]{16}$/.test(id)) return false;
  const r = control.db.query("DELETE FROM sessions WHERE user_id = ? AND substr(hash, 1, 16) = ? RETURNING hash").all(userId, id);
  return r.length > 0;
}

/** Revokes every session of the user except `keepHash`; returns how many ended. */
export function revokeOtherSessions(control: ControlStore, userId: string, keepHash?: string): number {
  return control.db.query("DELETE FROM sessions WHERE user_id = ? AND hash != ? RETURNING hash").all(userId, keepHash ?? "").length;
}

/** Drops expired sessions (called now and then). */
export async function pruneSessions(control: ControlStore) {
  const now = Date.now();
  const { idle } = await lifetimes(control);
  control.db.query("DELETE FROM sessions WHERE expires_at <= ? OR last_seen <= ?").run(now, now - idle);
}
