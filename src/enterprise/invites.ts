import type { Context, Hono } from "hono";
import type { Role } from "../auth/rbac";
import { holdActive } from "../auth/active";
import { requestActor, tenantActor } from "../auth/request";
import { randomToken } from "../crypto";
import { HttpError } from "../exec";
import type { InviteLinkCreated, InvitePreview, InviteSent, InviteStatus, OrgInvite } from "../shared/orgs";
import type { ControlStore } from "../store/control";
import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { sendInstanceMail } from "./mail";
import { emailAllowed, orgSettings } from "./orgs";
import { instanceBaseUrl } from "./instance/settings";
import { body, DAY, EMAIL_RE, isRole, mustGrant, NEVER, parseJson, sha256, userById } from "./org-util";
import type { EnterpriseDeps } from "./routes";

// Invites: by email (one person, one use) or as a shareable link (a role, teams, an
// expiry and a use limit). corev keeps only each invite's SHA-256 hash, so a link is
// shown once, when it's made. Accepting happens after sign-in at /invite/<token>.
// Allowed email domains apply to both kinds.
//
// control.db `invites.teams` holds {"teams": [ids], "label": "…"} (older rows: a bare id list).

interface InviteRow {
  hash: string;
  tenant: string;
  email: string | null;
  role: Role;
  teams: string;
  created_by: string | null;
  created_at: number;
  expires_at: number;
  max_uses: number;
  uses: number;
  revoked_at: number | null;
}

const INVITE_DAYS = 7;

function extra(r: Pick<InviteRow, "teams">): { teams: string[]; label: string | null } {
  const x = parseJson<unknown>(r.teams, []);
  if (Array.isArray(x)) return { teams: x.map(String), label: null };
  const o = (x ?? {}) as { teams?: unknown; label?: unknown };
  return { teams: Array.isArray(o.teams) ? o.teams.map(String) : [], label: typeof o.label === "string" ? o.label : null };
}

function status(r: InviteRow, now = Date.now()): InviteStatus {
  if (r.revoked_at) return "revoked";
  if (r.email && r.uses > 0) return "accepted";
  if (r.max_uses > 0 && r.uses >= r.max_uses) return "used_up";
  if (r.expires_at <= now) return "expired";
  return "pending";
}

/** Why an invite can't be used now, or null. */
function problem(r: InviteRow | null): string | null {
  if (!r) return "this invite link isn't valid: ask for a new one";
  const s = status(r);
  if (s === "revoked") return "this invite was revoked: ask for a new one";
  if (s === "accepted" || s === "used_up") return "this invite has been used up: ask for a new one";
  if (s === "expired") return "this invite expired: ask for a new one";
  return null;
}

async function byToken(control: ControlStore, token: string): Promise<InviteRow | null> {
  const i = control.orm.t.invites;
  return ((await control.orm.db.select().from(i).where(eq(i.hash, sha256(token))))[0] as InviteRow | undefined) ?? null;
}

export function inviteRoutes(app: Hono, d: EnterpriseDeps) {
  const { control, vault, audit, need } = d;

  const { db, t: tb } = control.orm;
  const inv = tb.invites;
  const teamNames = async (ws: string) => new Map((await db.select({ id: tb.teams.id, name: tb.teams.name }).from(tb.teams).where(eq(tb.teams.tenant, ws))).map((t) => [t.id, t.name]));
  const revoke = (where: ReturnType<typeof and>) => db.update(inv).set({ revoked_at: Date.now() }).where(where);
  const view = (r: InviteRow, names: Map<string, string>): OrgInvite => {
    const x = extra(r);
    return {
      id: r.hash,
      kind: r.email ? "email" : "link",
      email: r.email,
      label: x.label,
      role: r.role,
      teams: x.teams.filter((t) => names.has(t)).map((t) => ({ id: t, name: names.get(t)! })),
      created_by: r.created_by,
      created_at: r.created_at,
      expires_at: r.expires_at >= NEVER ? null : r.expires_at,
      max_uses: r.max_uses,
      uses: r.uses,
      revoked_at: r.revoked_at,
      status: status(r),
    };
  };
  /** Checks role and teams for a new invite. */
  const checkGrant = async (c: Context, ws: string, role: unknown, teams: unknown): Promise<{ role: Role; teams: string[] }> => {
    if (!isRole(role)) throw new HttpError(400, `unknown role "${role}"`);
    mustGrant(tenantActor(c)!, role);
    const ids = Array.isArray(teams) ? [...new Set(teams.map(String))] : [];
    const names = await teamNames(ws);
    for (const t of ids) if (!names.has(t)) throw new HttpError(400, "no such team");
    return { role, teams: ids };
  };
  const insert = async (ws: string, c: Context, v: { email: string | null; role: Role; teams: string[]; label?: string; expires: number; maxUses: number }) => {
    const token = randomToken(24);
    const hash = sha256(token);
    await db.insert(inv).values({
      hash,
      tenant: ws,
      email: v.email,
      role: v.role,
      teams: JSON.stringify({ teams: v.teams, ...(v.label ? { label: v.label } : {}) }),
      created_by: requestActor(c)?.name ?? null,
      created_at: Date.now(),
      expires_at: v.expires,
      max_uses: v.maxUses,
    });
    return { token, hash, url: `${await instanceBaseUrl(control, c)}/invite/${token}` };
  };
  const mail = async (c: Context, ws: string, to: string, url: string, role: Role): Promise<string | undefined> => {
    const org = (await control.tenant(ws))!.name;
    const by = requestActor(c)?.name ?? "someone";
    try {
      await sendInstanceMail(control, vault, {
        to,
        subject: `Join ${org} on corev`,
        text: `${by} invited you to ${org} on corev as ${role}.\n\nJoin: ${url}\n\nThe link works for ${INVITE_DAYS} days. If you didn't expect this, ignore it.`,
      });
      return undefined;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
  const invite = async (ws: string, id: string) => {
    const [r] = (await db.select().from(inv).where(and(eq(inv.hash, id), eq(inv.tenant, ws)))) as InviteRow[];
    if (!r) throw new HttpError(404, "no such invite");
    return r;
  };

  app.get("/api/w/:ws/invites", async (c) => {
    await need(c, "members.manage");
    const ws = c.req.param("ws");
    const names = await teamNames(ws);
    const rows = (await db.select().from(inv).where(eq(inv.tenant, ws)).orderBy(desc(inv.created_at), desc(inv.hash)).limit(500)) as InviteRow[];
    return c.json(rows.map((r) => view(r, names)));
  });

  /** Email invites: one per address. When mail isn't set up, the links come back to share by hand. */
  app.post("/api/w/:ws/invites", async (c) => {
    await need(c, "members.manage");
    const ws = c.req.param("ws");
    const b = await body<{ emails?: string[] | string; role?: string; teams?: string[] }>(c);
    const g = await checkGrant(c, ws, b.role ?? "reviewer", b.teams);
    const list = (Array.isArray(b.emails) ? b.emails : String(b.emails ?? "").split(/[\s,;]+/)).map((e) => String(e).trim().toLowerCase()).filter(Boolean);
    const emails = [...new Set(list)];
    if (!emails.length) throw new HttpError(400, "add at least one email address");
    if (emails.length > 100) throw new HttpError(400, "invite at most 100 people at once");
    const settings = await orgSettings(control, ws);
    for (const e of emails) {
      if (!EMAIL_RE.test(e)) throw new HttpError(400, `"${e}" isn't an email address`);
      if (!emailAllowed(settings, e)) throw new HttpError(400, `${e} isn't in the org's allowed domains (${settings.allowed_domains.join(", ")})`);
    }
    const out: InviteSent[] = [];
    for (const email of emails) {
      // A fresh invite replaces any pending one for the same address.
      await revoke(and(eq(inv.tenant, ws), eq(inv.email, email), isNull(inv.revoked_at), eq(inv.uses, 0)));
      const r = await insert(ws, c, { email, ...g, expires: Date.now() + INVITE_DAYS * DAY, maxUses: 1 });
      const error = await mail(c, ws, email, r.url, g.role);
      out.push({ id: r.hash, email, url: r.url, mailed: !error, ...(error ? { error } : {}) });
      audit(c, "invite.created", email, { role: g.role, teams: g.teams, mailed: !error }, ws);
    }
    return c.json(out, 201);
  });

  app.post("/api/w/:ws/invites/links", async (c) => {
    await need(c, "members.manage");
    const ws = c.req.param("ws");
    const b = await body<{ label?: string; role?: string; teams?: string[]; max_uses?: number; expires_days?: number | null }>(c);
    const g = await checkGrant(c, ws, b.role ?? "reviewer", b.teams);
    const maxUses = b.max_uses === undefined ? 25 : Number(b.max_uses);
    if (!Number.isInteger(maxUses) || maxUses < 0 || maxUses > 100_000) throw new HttpError(400, "max_uses is a whole number (0 = no limit)");
    const days = b.expires_days === null ? null : b.expires_days === undefined ? INVITE_DAYS : Number(b.expires_days);
    if (days !== null && (!Number.isFinite(days) || days <= 0 || days > 3650)) throw new HttpError(400, "expires_days is 1 to 3650, or null for never");
    const label = String(b.label ?? "").trim().slice(0, 60) || "Invite link";
    const r = await insert(ws, c, { email: null, ...g, label, expires: days === null ? NEVER : Date.now() + days * DAY, maxUses });
    audit(c, "invite.link_created", label, { role: g.role, teams: g.teams, max_uses: maxUses, expires_days: days }, ws);
    const out: InviteLinkCreated = { id: r.hash, url: r.url };
    return c.json(out, 201);
  });

  /** A new link for an email invite (the old one stops working: corev can't show it again). */
  app.post("/api/w/:ws/invites/:id/resend", async (c) => {
    await need(c, "members.manage");
    const ws = c.req.param("ws");
    const old = await invite(ws, c.req.param("id"));
    if (!old.email) throw new HttpError(400, "invite links can't be resent: make a new one");
    if (status(old) === "accepted") throw new HttpError(400, "they already joined");
    const x = extra(old);
    const names = await teamNames(ws);
    const g = await checkGrant(c, ws, old.role, x.teams.filter((t) => names.has(t)));
    await revoke(and(eq(inv.hash, old.hash), isNull(inv.revoked_at)));
    const r = await insert(ws, c, { email: old.email, ...g, expires: Date.now() + INVITE_DAYS * DAY, maxUses: 1 });
    const error = await mail(c, ws, old.email, r.url, g.role);
    audit(c, "invite.resent", old.email, { mailed: !error }, ws);
    const out: InviteSent = { id: r.hash, email: old.email, url: r.url, mailed: !error, ...(error ? { error } : {}) };
    return c.json(out);
  });

  app.delete("/api/w/:ws/invites/:id", async (c) => {
    await need(c, "members.manage");
    const ws = c.req.param("ws");
    const r = await invite(ws, c.req.param("id"));
    if (!r.revoked_at) await revoke(and(eq(inv.hash, r.hash)));
    audit(c, "invite.revoked", r.email ?? extra(r).label ?? "invite link", undefined, ws);
    return c.json({ ok: true });
  });

  // ---- accepting (the /invite/<token> page)

  /** What an invite is for, before signing in (under the open /api/auth/ prefix). */
  app.get("/api/auth/invite/:token", async (c) => {
    const r = await byToken(control, c.req.param("token"));
    if (!r || !(await control.tenant(r.tenant))) throw new HttpError(404, "this invite link isn't valid: ask for a new one");
    const names = await teamNames(r.tenant);
    const out: InvitePreview = {
      org: { id: r.tenant, name: (await control.tenant(r.tenant))!.name },
      role: r.role,
      teams: extra(r).teams.flatMap((t) => (names.has(t) ? [names.get(t)!] : [])),
      invited_by: r.created_by,
      email: r.email,
      expires_at: r.expires_at >= NEVER ? null : r.expires_at,
      problem: problem(r),
    };
    return c.json(out);
  });

  app.post("/api/invite/:token/accept", async (c) => {
    const a = requestActor(c);
    if (a?.kind !== "user") throw new HttpError(403, "sign in as yourself to join an organization");
    const r = await byToken(control, c.req.param("token"));
    const p = problem(r);
    if (p || !r) {
      if (r) audit(c, "invite.refused", a.email ?? a.name, { reason: p }, r.tenant);
      throw new HttpError(410, p ?? "this invite link isn't valid");
    }
    const ws = r.tenant;
    const user = await userById(control, a.id);
    if (!user) throw new HttpError(401, "sign in first");
    const m = tb.memberships;
    if ((await db.select({ u: m.user_id }).from(m).where(and(eq(m.tenant, ws), eq(m.user_id, user.id)))).length) {
      return c.json({ org: ws, already: true });
    }
    if (r.email && r.email.toLowerCase() !== user.email.toLowerCase()) {
      audit(c, "invite.refused", user.email, { reason: "different email", invited: r.email }, ws);
      throw new HttpError(403, `this invite is for ${r.email}: sign in with that address`);
    }
    if (!emailAllowed(await orgSettings(control, ws), user.email)) {
      audit(c, "invite.refused", user.email, { reason: "domain not allowed" }, ws);
      throw new HttpError(403, `${user.email} isn't in this organization's allowed email domains`);
    }
    const now = Date.now();
    const joined = await control.orm.tx(async (tx) => {
      if (!(await holdActive(control, tx, user.id))) return "off";
      // Counting a use and checking the limit in one statement, so two people can't both take the last one.
      const used = await tx
        .update(inv)
        .set({ uses: sql`${inv.uses} + 1` })
        .where(and(eq(inv.hash, r.hash), isNull(inv.revoked_at), gt(inv.expires_at, now), or(eq(inv.max_uses, 0), sql`${inv.uses} < ${inv.max_uses}`)))
        .returning({ hash: inv.hash });
      if (!used.length) return false;
      await tx.insert(m).values({ tenant: ws, user_id: user.id, role: r.role, created_at: now, invited_by: r.created_by });
      for (const t of extra(r).teams) {
        if ((await tx.select({ id: tb.teams.id }).from(tb.teams).where(and(eq(tb.teams.id, t), eq(tb.teams.tenant, ws)))).length) {
          await tx.insert(tb.team_members).values({ team_id: t, user_id: user.id, role: "member" }).onConflictDoNothing();
        }
      }
      return true;
    });
    if (joined === "off") throw new HttpError(401, "sign in first");
    if (!joined) throw new HttpError(410, "this invite has been used up: ask for a new one");
    audit(c, "member.joined", user.email, { role: r.role, via: r.email ? "email invite" : "invite link" }, ws);
    return c.json({ org: ws, already: false });
  });
}
