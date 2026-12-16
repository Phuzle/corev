import { createHash, randomBytes } from "node:crypto";
import type { Role } from "../../auth/rbac";
import { HttpError } from "../../exec";
import type { ControlStore } from "../../store/control";
import { signInSettings } from "../instance/settings";
import { ipAllowed } from "../../auth/client-ip";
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

export const userById = (control: ControlStore, id: string) => control.db.query("SELECT * FROM users WHERE id = ?").get(id) as UserRow | null;
export const userByEmail = (control: ControlStore, email: string) => control.db.query("SELECT * FROM users WHERE email = ?").get(normalEmail(email)) as UserRow | null;
export const anyInstanceAdmin = (control: ControlStore) => !!control.db.query("SELECT 1 FROM users WHERE instance_admin = 1 AND disabled = 0").get();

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
  const valid = "revoked_at IS NULL AND expires_at > ? AND uses < max_uses";
  if (control.db.query(`SELECT 1 FROM invites WHERE email = ? COLLATE NOCASE AND ${valid}`).get(normalEmail(email), now)) return true;
  if (opts.invite && control.db.query(`SELECT 1 FROM invites WHERE hash = ? AND ${valid}`).get(createHash("sha256").update(opts.invite).digest("hex"), now)) return true;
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
  const db = control.db;
  // Read before the (synchronous) transaction: it only matters when the email has no account yet.
  const mayJoin = await maySignUp(control, email, p.provider, opts);
  return db.transaction((): SignInResult => {
    const ident = db.query("SELECT user_id FROM identities WHERE provider = ? AND subject = ?").get(p.provider, p.subject) as { user_id: string } | null;
    let user = ident ? userById(control, ident.user_id) : null;
    let created = false;
    let linked = false;
    if (!user) {
      user = userByEmail(control, email);
      if (!user) {
        if (!mayJoin) throw new HttpError(403, `${email} has no corev account here: ask an admin for an invite`);
        const id = newUserId();
        db.query("INSERT INTO users (id, email, name, avatar, created_at) VALUES (?, ?, ?, ?, ?)").run(id, email, (p.name ?? "").slice(0, 100), safeAvatar(p.avatar), now);
        user = userById(control, id)!;
        created = true;
      }
      db.query("INSERT INTO identities (provider, subject, user_id, email, login, created_at, last_used) VALUES (?, ?, ?, ?, ?, ?, ?)").run(p.provider, p.subject, user.id, email, p.login ?? null, now, now);
      linked = !created;
    } else {
      db.query("UPDATE identities SET email = ?, login = ?, last_used = ? WHERE provider = ? AND subject = ?").run(email, p.login ?? null, now, p.provider, p.subject);
    }
    if (user.disabled) throw new HttpError(403, "this account is turned off: ask an instance admin");
    // Fill in a name or picture the user doesn't have yet.
    if ((!user.name && p.name) || (!user.avatar && p.avatar)) {
      db.query("UPDATE users SET name = CASE WHEN name = '' THEN ? ELSE name END, avatar = COALESCE(avatar, ?) WHERE id = ?").run((p.name ?? "").slice(0, 100), safeAvatar(p.avatar), user.id);
      user = userById(control, user.id)!;
    }
    return { user, created, linked };
  })();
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
