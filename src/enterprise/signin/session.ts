import { createHash } from "node:crypto";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { holdActive } from "../../auth/active";
import type { Actor } from "../../auth/rbac";
import { randomToken } from "../../crypto";
import { HttpError } from "../../exec";
import type { SessionView } from "../../shared/signin";
import type { ControlStore } from "../../store/control";
import { and, desc, eq, lte, ne, or, sql } from "drizzle-orm";
import { signInSettings } from "../instance/settings";
import { parseJson } from "../org-util";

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
export async function sessionActor(c: Context, control: ControlStore, o: { quiet?: boolean } = {}): Promise<Actor | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token || token.length > 100) return null;
  const hash = sha256(token);
  const { db, t } = control.orm;
  const [s] = (await db.select().from(t.sessions).where(eq(t.sessions.hash, hash))) as SessionRow[];
  if (!s) return null;
  const now = Date.now();
  const { idle } = await lifetimes(control);
  if (s.expires_at <= now || s.last_seen + idle <= now) {
    await db.delete(t.sessions).where(eq(t.sessions.hash, hash));
    return null;
  }
  const u = t.users;
  const [user] = (await db.select({ id: u.id, email: u.email, name: u.name, avatar: u.avatar, instance_admin: u.instance_admin, disabled: u.disabled }).from(u).where(eq(u.id, s.user_id))) as UserRow[];
  if (!user || user.disabled) return null;
  if (!o.quiet && now - s.last_seen > TOUCH_MS) {
    await db.update(t.sessions).set({ last_seen: now }).where(eq(t.sessions.hash, hash));
    await db.update(u).set({ last_seen: now }).where(eq(u.id, user.id));
  }
  const a: Actor = { kind: "user", id: user.id, name: user.name || user.email, email: user.email, instance_admin: !!user.instance_admin, perms: [] };
  methods.set(a, s.method ?? "");
  hashes.set(c.req.raw, hash);
  return a;
}

/** What every sign-in is refused with once the account is off. */
export const ACCOUNT_OFF = "this account is turned off: ask an instance admin";

/** Starts a session for `userId`, replacing the one this browser had (rotation). Throws 403 when their account is off. */
export async function startSession(c: Context, control: ControlStore, userId: string, method: string, ip: string | null): Promise<string> {
  const { db, t } = control.orm;
  const old = getCookie(c, SESSION_COOKIE);
  if (old && old.length <= 100) await db.delete(t.sessions).where(eq(t.sessions.hash, sha256(old)));
  const token = randomToken();
  const now = Date.now();
  const { lifetime } = await lifetimes(control);
  const ua = (c.req.header("user-agent") ?? "").slice(0, 300);
  const on = await control.orm.tx(async (tx) => {
    if (!(await holdActive(control, tx, userId))) return false;
    await tx.insert(t.sessions).values({ hash: sha256(token), user_id: userId, created_at: now, last_seen: now, expires_at: now + lifetime, ip, user_agent: ua, method });
    // users.last_seen moves with every request; the Users page shows when they last signed in.
    const [u] = await tx.select({ data: t.users.data }).from(t.users).where(eq(t.users.id, userId));
    const data = JSON.stringify({ ...parseJson<Record<string, unknown>>(u?.data, {}), signed_in_at: now });
    await tx.update(t.users).set({ last_seen: now, data }).where(eq(t.users.id, userId));
    return true;
  });
  if (!on) throw new HttpError(403, ACCOUNT_OFF);
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, sameSite: "Lax", path: "/", secure: await secureCookies(c, control), maxAge: Math.floor(lifetime / 1000) });
  return sha256(token);
}

/** Tests and tools: a session row for `userId` without a request. Returns the raw cookie
 * token (send it as `${SESSION_COOKIE}=<token>`); only its SHA-256 is stored. */
export async function createSession(control: ControlStore, userId: string, opts: { method?: string; ip?: string | null; userAgent?: string } = {}): Promise<string> {
  const token = randomToken();
  const now = Date.now();
  const { lifetime } = await lifetimes(control);
  const { db, t } = control.orm;
  await db.insert(t.sessions).values({ hash: sha256(token), user_id: userId, created_at: now, last_seen: now, expires_at: now + lifetime, ip: opts.ip ?? null, user_agent: opts.userAgent ?? null, method: opts.method ?? "dev" });
  return token;
}

/** Ends this browser's session. */
export async function endSession(c: Context, control: ControlStore): Promise<string | null> {
  const token = getCookie(c, SESSION_COOKIE);
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: await secureCookies(c, control) });
  if (!token || token.length > 100) return null;
  const hash = sha256(token);
  const { db, t } = control.orm;
  const [r] = await db.delete(t.sessions).where(eq(t.sessions.hash, hash)).returning({ user_id: t.sessions.user_id });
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
  const { db, t } = control.orm;
  const rows = (await db.select().from(t.sessions).where(eq(t.sessions.user_id, userId)).orderBy(desc(t.sessions.last_seen), desc(t.sessions.hash))) as SessionRow[];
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
export async function revokeSession(control: ControlStore, userId: string, id: string): Promise<boolean> {
  if (!/^[0-9a-f]{16}$/.test(id)) return false;
  const { db, t } = control.orm;
  const r = await db
    .delete(t.sessions)
    .where(and(eq(t.sessions.user_id, userId), sql`substr(${t.sessions.hash}, 1, 16) = ${id}`))
    .returning({ hash: t.sessions.hash });
  return r.length > 0;
}

/** Revokes every session of the user except `keepHash`; returns how many ended. */
export async function revokeOtherSessions(control: ControlStore, userId: string, keepHash?: string): Promise<number> {
  const { db, t } = control.orm;
  return (await db.delete(t.sessions).where(and(eq(t.sessions.user_id, userId), ne(t.sessions.hash, keepHash ?? ""))).returning({ hash: t.sessions.hash })).length;
}

/** Drops expired sessions (called now and then). */
export async function pruneSessions(control: ControlStore) {
  const now = Date.now();
  const { idle } = await lifetimes(control);
  const { db, t } = control.orm;
  await db.delete(t.sessions).where(or(lte(t.sessions.expires_at, now), lte(t.sessions.last_seen, now - idle)));
}
