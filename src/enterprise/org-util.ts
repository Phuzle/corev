import { createHash, randomBytes } from "node:crypto";
import type { Context } from "hono";
import { type Actor, PERMS, type Perm, ROLE_PERMS, type Role, ROLES } from "../auth/rbac";
import { HttpError } from "../exec";
import type { ControlStore } from "../store/control";

// Small helpers shared by the org, member, team, invite and token routes.

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** A short random id with a prefix, e.g. "team_k3j9x2qa". */
export const newId = (prefix: string, bytes = 6) => `${prefix}_${randomBytes(bytes).toString("hex")}`;

export const isRole = (r: unknown): r is Role => typeof r === "string" && (ROLES as readonly string[]).includes(r);
export const isPerm = (p: unknown): p is Perm => typeof p === "string" && (PERMS as readonly string[]).includes(p);

export function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

/**
 * May `a` hand out role `r` (on a member, an invite, auto-join)? Only Owners make Owners;
 * anyone else may give a role whose permissions they all hold themselves. This works for
 * API tokens too: a token never has the Owner role, and its scopes bound what it can grant.
 */
export function canGrantRole(a: Actor, r: Role): boolean {
  if (r === "owner") return a.role === "owner";
  return ROLE_PERMS[r].every((p) => a.perms.includes(p));
}

export function mustGrant(a: Actor, r: Role) {
  if (!canGrantRole(a, r)) throw new HttpError(403, r === "owner" ? "only Owners can make Owners" : `you can't give the ${r} role: it can do more than you can`);
}

export async function body<T = any>(c: Context): Promise<T> {
  try {
    return (await c.req.json()) as T;
  } catch {
    return {} as T;
  }
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  avatar: string | null;
  instance_admin: number;
  disabled: number;
  created_at: number;
  last_seen: number | null;
}

export const userById = (control: ControlStore, id: string) => control.db.query("SELECT * FROM users WHERE id = ?").get(id) as UserRow | null;
export const userByEmail = (control: ControlStore, email: string) => control.db.query("SELECT * FROM users WHERE email = ?").get(email.trim()) as UserRow | null;

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The user with this email, created (with no sign-in identity yet) when there is none. */
export function ensureUser(control: ControlStore, email: string, name = ""): UserRow {
  const e = email.trim().toLowerCase();
  if (!EMAIL_RE.test(e)) throw new HttpError(400, `"${email}" isn't an email address`);
  const have = userByEmail(control, e);
  if (have) return have;
  const id = newId("u");
  control.db.query("INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)").run(id, e, name.slice(0, 80), Date.now());
  return userById(control, id)!;
}

export const DAY = 86_400_000;
/** "Never" for invite links: expires_at is NOT NULL, so use the end of time. */
export const NEVER = 8_640_000_000_000_000;
