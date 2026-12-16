import type { Context, Hono } from "hono";
import type { Role } from "../auth/rbac";
import { requestActor, tenantActor } from "../auth/request";
import { randomToken } from "../crypto";
import { HttpError } from "../exec";
import type { InviteLinkCreated, InvitePreview, InviteSent, InviteStatus, OrgInvite } from "../shared/orgs";
import type { ControlStore } from "../store/control";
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

const byToken = (control: ControlStore, token: string) => control.db.query("SELECT * FROM invites WHERE hash = ?").get(sha256(token)) as InviteRow | null;

export function inviteRoutes(app: Hono, d: EnterpriseDeps) {
  const { control, vault, audit, need } = d;

  const teamNames = (ws: string) => new Map((control.db.query("SELECT id, name FROM teams WHERE tenant = ?").all(ws) as { id: string; name: string }[]).map((t) => [t.id, t.name]));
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
  const checkGrant = (c: Context, ws: string, role: unknown, teams: unknown): { role: Role; teams: string[] } => {
    if (!isRole(role)) throw new HttpError(400, `unknown role "${role}"`);
    mustGrant(tenantActor(c)!, role);
    const ids = Array.isArray(teams) ? [...new Set(teams.map(String))] : [];
    const names = teamNames(ws);
    for (const t of ids) if (!names.has(t)) throw new HttpError(400, "no such team");
    return { role, teams: ids };
  };
  const insert = async (ws: string, c: Context, v: { email: string | null; role: Role; teams: string[]; label?: string; expires: number; maxUses: number }) => {
    const token = randomToken(24);
    const hash = sha256(token);
    control.db
      .query("INSERT INTO invites (hash, tenant, email, role, teams, created_by, created_at, expires_at, max_uses) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(hash, ws, v.email, v.role, JSON.stringify({ teams: v.teams, ...(v.label ? { label: v.label } : {}) }), requestActor(c)?.name ?? null, Date.now(), v.expires, v.maxUses);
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
  const invite = (ws: string, id: string) => {
    const r = control.db.query("SELECT * FROM invites WHERE hash = ? AND tenant = ?").get(id, ws) as InviteRow | null;
    if (!r) throw new HttpError(404, "no such invite");
    return r;
  };

  app.get("/api/w/:ws/invites", async (c) => {
    await need(c, "members.manage");
    const ws = c.req.param("ws");
    const names = teamNames(ws);
    const rows = control.db.query("SELECT * FROM invites WHERE tenant = ? ORDER BY created_at DESC LIMIT 500").all(ws) as InviteRow[];
    return c.json(rows.map((r) => view(r, names)));
  });

  /** Email invites: one per address. When mail isn't set up, the links come back to share by hand. */
  app.post("/api/w/:ws/invites", async (c) => {
    await need(c, "members.manage");
    const ws = c.req.param("ws");
    const b = await body<{ emails?: string[] | string; role?: string; teams?: string[] }>(c);
    const g = checkGrant(c, ws, b.role ?? "reviewer", b.teams);
    const list = (Array.isArray(b.emails) ? b.emails : String(b.emails ?? "").split(/[\s,;]+/)).map((e) => String(e).trim().toLowerCase()).filter(Boolean);
    const emails = [...new Set(list)];
    if (!emails.length) throw new HttpError(400, "add at least one email address");
    if (emails.length > 100) throw new HttpError(400, "invite at most 100 people at once");
    const settings = orgSettings(control, ws);
    for (const e of emails) {
      if (!EMAIL_RE.test(e)) throw new HttpError(400, `"${e}" isn't an email address`);
      if (!emailAllowed(settings, e)) throw new HttpError(400, `${e} isn't in the org's allowed domains (${settings.allowed_domains.join(", ")})`);
    }
    const out: InviteSent[] = [];
    for (const email of emails) {
      // A fresh invite replaces any pending one for the same address.
      control.db.query("UPDATE invites SET revoked_at = ? WHERE tenant = ? AND email = ? AND revoked_at IS NULL AND uses = 0").run(Date.now(), ws, email);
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
    const g = checkGrant(c, ws, b.role ?? "reviewer", b.teams);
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
    const old = invite(ws, c.req.param("id"));
    if (!old.email) throw new HttpError(400, "invite links can't be resent: make a new one");
    if (status(old) === "accepted") throw new HttpError(400, "they already joined");
    const x = extra(old);
    const g = checkGrant(c, ws, old.role, x.teams.filter((t) => teamNames(ws).has(t)));
    control.db.query("UPDATE invites SET revoked_at = ? WHERE hash = ? AND revoked_at IS NULL").run(Date.now(), old.hash);
    const r = await insert(ws, c, { email: old.email, ...g, expires: Date.now() + INVITE_DAYS * DAY, maxUses: 1 });
    const error = await mail(c, ws, old.email, r.url, g.role);
    audit(c, "invite.resent", old.email, { mailed: !error }, ws);
    const out: InviteSent = { id: r.hash, email: old.email, url: r.url, mailed: !error, ...(error ? { error } : {}) };
    return c.json(out);
  });

  app.delete("/api/w/:ws/invites/:id", async (c) => {
    await need(c, "members.manage");
    const ws = c.req.param("ws");
    const r = invite(ws, c.req.param("id"));
    if (!r.revoked_at) control.db.query("UPDATE invites SET revoked_at = ? WHERE hash = ?").run(Date.now(), r.hash);
    audit(c, "invite.revoked", r.email ?? extra(r).label ?? "invite link", undefined, ws);
    return c.json({ ok: true });
  });

  // ---- accepting (the /invite/<token> page)

  /** What an invite is for, before signing in (under the open /api/auth/ prefix). */
  app.get("/api/auth/invite/:token", async (c) => {
    const r = byToken(control, c.req.param("token"));
    if (!r || !await control.tenant(r.tenant)) throw new HttpError(404, "this invite link isn't valid: ask for a new one");
    const names = teamNames(r.tenant);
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
    const r = byToken(control, c.req.param("token"));
    const p = problem(r);
    if (p || !r) {
      if (r) audit(c, "invite.refused", a.email ?? a.name, { reason: p }, r.tenant);
      throw new HttpError(410, p ?? "this invite link isn't valid");
    }
    const ws = r.tenant;
    const user = await userById(control, a.id);
    if (!user) throw new HttpError(401, "sign in first");
    if (control.db.query("SELECT 1 FROM memberships WHERE tenant = ? AND user_id = ?").get(ws, user.id)) {
      return c.json({ org: ws, already: true });
    }
    if (r.email && r.email.toLowerCase() !== user.email.toLowerCase()) {
      audit(c, "invite.refused", user.email, { reason: "different email", invited: r.email }, ws);
      throw new HttpError(403, `this invite is for ${r.email}: sign in with that address`);
    }
    if (!emailAllowed(orgSettings(control, ws), user.email)) {
      audit(c, "invite.refused", user.email, { reason: "domain not allowed" }, ws);
      throw new HttpError(403, `${user.email} isn't in this organization's allowed email domains`);
    }
    const now = Date.now();
    let joined = false;
    control.db.transaction(() => {
      // Counting a use and checking the limit in one statement, so two people can't both take the last one.
      const used = control.db
        .query("UPDATE invites SET uses = uses + 1 WHERE hash = ? AND revoked_at IS NULL AND expires_at > ? AND (max_uses = 0 OR uses < max_uses)")
        .run(r.hash, now).changes;
      if (!used) return;
      control.db.query("INSERT INTO memberships (tenant, user_id, role, created_at, invited_by) VALUES (?, ?, ?, ?, ?)").run(ws, user.id, r.role, now, r.created_by);
      for (const t of extra(r).teams) {
        if (control.db.query("SELECT 1 FROM teams WHERE id = ? AND tenant = ?").get(t, ws)) {
          control.db.query("INSERT OR IGNORE INTO team_members (team_id, user_id, role) VALUES (?, ?, 'member')").run(t, user.id);
        }
      }
      joined = true;
    })();
    if (!joined) throw new HttpError(410, "this invite has been used up: ask for a new one");
    audit(c, "member.joined", user.email, { role: r.role, via: r.email ? "email invite" : "invite link" }, ws);
    return c.json({ org: ws, already: false });
  });
}
