import { createHash, randomBytes } from "node:crypto";
import type { Role } from "../../auth/rbac";
import { HttpError } from "../../exec";
import type { ControlStore } from "../../store/control";
import type { OrmDb } from "../../store/orm";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { signInSettings } from "../instance/settings";
import { ipAllowed } from "../../auth/client-ip";
import { ACCOUNT_OFF } from "./session";
import { autoJoinOrgs, emailDomain, orgSignInPolicy } from "./policy";

// People and how they sign in. A sign-in finds the identity (provider + subject); else the
// user with the same verified email, and links the identity to them; else a new user,
// when the instance lets this person in.

/** What a provider tells corev about the person, after its checks passed. */
export interface Profile {
  /** The provider's id in instance settings ("github", "okta", "email"). */
  provider: string;
  /** The provider's stable id for the person (GitHub user id, OIDC `sub`, the email). */
  subject: string;
  email: string;
  email_verified: boolean;
  name?: string;
  login?: string;
  avatar?: string;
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
  data: string;
}

const EMAIL = /^[^\s@<>]{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,}$/i;
export const normalEmail = (e: string) => e.trim().toLowerCase();
export const validEmail = (e: string) => EMAIL.test(e) && e.length <= 320;

export async function userById(control: ControlStore, id: string, db: OrmDb = control.orm.db): Promise<UserRow | null> {
  const u = control.orm.t.users;
  return ((await db.select().from(u).where(eq(u.id, id)))[0] as UserRow | undefined) ?? null;
}
export async function userByEmail(control: ControlStore, email: string, db: OrmDb = control.orm.db): Promise<UserRow | null> {
  const u = control.orm.t.users;
  return ((await db.select().from(u).where(eq(u.email, normalEmail(email))))[0] as UserRow | undefined) ?? null;
}
export async function anyInstanceAdmin(control: ControlStore, db: OrmDb = control.orm.db): Promise<boolean> {
  const u = control.orm.t.users;
  return (await db.select({ id: u.id }).from(u).where(and(eq(u.instance_admin, 1), eq(u.disabled, 0))).limit(1)).length > 0;
}

const newUserId = () => `u_${randomBytes(9).toString("base64url")}`;

/**
 * May a person without an account get one? "open" lets anyone with a verified email in;
 * "restricted" (the default) only people with an invite, from an auto-join domain, or the
 * first-run admin.
 */
export async function maySignUp(control: ControlStore, email: string, method: string, opts: { setup?: boolean; invite?: string | null }): Promise<boolean> {
  if (opts.setup) return true;
  if ((await signInSettings(control)).signup === "open") return true;
  const now = Date.now();
  const { db, t } = control.orm;
  const i = t.invites;
  const valid = and(isNull(i.revoked_at), gt(i.expires_at, now), lt(i.uses, i.max_uses));
  if ((await db.select({ hash: i.hash }).from(i).where(and(sql`lower(${i.email}) = ${normalEmail(email)}`, valid)).limit(1)).length) return true;
  if (opts.invite && (await db.select({ hash: i.hash }).from(i).where(and(eq(i.hash, createHash("sha256").update(opts.invite).digest("hex")), valid))).length) return true;
  return (await autoJoinOrgs(control, email, method)).length > 0;
}

export interface SignInResult {
  user: UserRow;
  created: boolean;
  linked: boolean;
}

/** Finds or creates the user for a verified profile. Throws 403 with a reason when refused. */
export async function upsertUser(control: ControlStore, p: Profile, opts: { setup?: boolean; invite?: string | null } = {}): Promise<SignInResult> {
  if (!p.email_verified) throw new HttpError(403, `${p.provider} didn't confirm that ${p.email || "your email"} is verified`);
  const email = normalEmail(p.email);
  if (!validEmail(email)) throw new HttpError(403, `${p.provider} gave no usable email address`);
  const now = Date.now();
  // Read before the transaction: it only matters when the email has no account yet.
  const mayJoin = await maySignUp(control, email, p.provider, opts);
  const { t } = control.orm;
  const ids = t.identities;
  return control.orm.tx(async (db): Promise<SignInResult> => {
    const [ident] = await db.select({ user_id: ids.user_id }).from(ids).where(and(eq(ids.provider, p.provider), eq(ids.subject, p.subject)));
    let user = ident ? await userById(control, ident.user_id, db) : null;
    let created = false;
    let linked = false;
    if (!user) {
      user = await userByEmail(control, email, db);
      if (!user) {
        if (!mayJoin) throw new HttpError(403, `${email} has no corev account here: ask an admin for an invite`);
        const id = newUserId();
        await db.insert(t.users).values({ id, email, name: (p.name ?? "").slice(0, 100), avatar: safeAvatar(p.avatar), created_at: now });
        user = (await userById(control, id, db))!;
        created = true;
      }
      await db.insert(ids).values({ provider: p.provider, subject: p.subject, user_id: user.id, email, login: p.login ?? null, created_at: now, last_used: now });
      linked = !created;
    } else {
      await db
        .update(ids)
        .set({ email, login: p.login ?? null, last_used: now })
        .where(and(eq(ids.provider, p.provider), eq(ids.subject, p.subject)));
    }
    if (user.disabled) throw new HttpError(403, ACCOUNT_OFF);
    // Fill in a name or picture the user doesn't have yet.
    if ((!user.name && p.name) || (!user.avatar && p.avatar)) {
      await db
        .update(t.users)
        .set({ name: user.name || (p.name ?? "").slice(0, 100), avatar: user.avatar ?? safeAvatar(p.avatar) })
        .where(eq(t.users.id, user.id));
      user = (await userById(control, user.id, db))!;
    }
    return { user, created, linked };
  });
}

const safeAvatar = (u?: string) => (u && /^https:\/\/[^\s"'<>]{1,500}$/.test(u) ? u : null);

/** Joins the orgs whose policy auto-joins this email; returns the org ids joined now. */
export async function applyAutoJoin(control: ControlStore, userId: string, email: string, method: string): Promise<{ tenant: string; role: Role }[]> {
  const joined: { tenant: string; role: Role }[] = [];
  const { db, t } = control.orm;
  for (const o of await autoJoinOrgs(control, email, method)) {
    const r = await db
      .insert(t.memberships)
      .values({ tenant: o.tenant, user_id: userId, role: o.role, created_at: Date.now(), data: JSON.stringify({ via: "auto_join", domain: emailDomain(email) }) })
      .onConflictDoNothing()
      .returning({ tenant: t.memberships.tenant });
    if (r.length) joined.push(o);
  }
  return joined;
}

/** Why an org's policy keeps this session out (its IP allowlist, or a required provider), or null. */
export async function orgBlock(control: ControlStore, tenant: string, method: string | undefined, ip: string | null): Promise<"provider" | "ip" | null> {
  const p = await orgSignInPolicy(control, tenant);
  if (p.ip_allowlist.length && !ipAllowed(ip, p.ip_allowlist)) return "ip";
  if (p.required_provider && method !== undefined && method !== p.required_provider) return "provider";
  return null;
}
