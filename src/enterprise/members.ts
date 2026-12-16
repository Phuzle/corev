import type { Context, Hono } from "hono";
import { type Actor, PERMS, ROLE_PERMS, type Role, ROLES } from "../auth/rbac";
import { tenantActor } from "../auth/request";
import { HttpError } from "../exec";
import type { MyAccess, OrgMember, RolesInfo, TeamBudget } from "../shared/orgs";
import type { ControlStore } from "../store/control";
import { body, isRole, mustGrant, parseJson } from "./org-util";
import type { EnterpriseDeps } from "./routes";
import { cleanBudget } from "./teams";

// Members of an org: list, change role, suspend, remove. The rules:
// - members.manage to change anyone; only Owners make Owners or change an Owner;
// - an org always keeps at least one active Owner;
// - nobody changes their own role or suspends themselves (an Owner may step down
//   while another Owner remains);
// - removing or suspending someone revokes their API tokens in the org.

interface MemberRow {
  user_id: string;
  role: Role;
  created_at: number;
  invited_by: string | null;
  data: string;
  email: string;
  name: string;
  avatar: string | null;
  last_seen: number | null;
}

export const isSuspended = (data: string | null | undefined) => !!parseJson<{ suspended?: boolean }>(data, {}).suspended;

/** Active Owners of an org (suspended ones don't count). */
export function activeOwners(control: ControlStore, tenant: string): string[] {
  return (control.db.query("SELECT user_id, data FROM memberships WHERE tenant = ? AND role = 'owner'").all(tenant) as { user_id: string; data: string }[])
    .filter((r) => !isSuspended(r.data))
    .map((r) => r.user_id);
}

export function listMembers(control: ControlStore, tenant: string, withIdentities: boolean): OrgMember[] {
  const rows = control.db
    .query(
      `SELECT m.user_id, m.role, m.created_at, m.invited_by, m.data, u.email, u.name, u.avatar, u.last_seen
       FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant = ? ORDER BY u.name COLLATE NOCASE, u.email`,
    )
    .all(tenant) as MemberRow[];
  const teams = control.db
    .query("SELECT tm.user_id, t.id, t.name, tm.role FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE t.tenant = ? ORDER BY t.name COLLATE NOCASE")
    .all(tenant) as { user_id: string; id: string; name: string; role: string }[];
  const ids = withIdentities
    ? (control.db
        .query("SELECT i.user_id, i.provider, i.login, i.email FROM identities i JOIN memberships m ON m.user_id = i.user_id WHERE m.tenant = ? ORDER BY i.created_at")
        .all(tenant) as { user_id: string; provider: string; login: string | null; email: string | null }[])
    : [];
  return rows.map((r) => ({
    id: r.user_id,
    email: r.email,
    name: r.name,
    avatar: r.avatar,
    role: r.role,
    teams: teams.filter((t) => t.user_id === r.user_id).map((t) => ({ id: t.id, name: t.name, lead: t.role === "lead" })),
    identities: ids.filter((i) => i.user_id === r.user_id).map(({ provider, login, email }) => ({ provider, login, email })),
    last_seen: r.last_seen,
    joined_at: r.created_at,
    suspended: isSuspended(r.data),
    invited_by: r.invited_by,
  }));
}

/** Revokes a person's API tokens in one org (removed or suspended). */
export function revokeTokensOf(control: ControlStore, tenant: string, userId: string): number {
  return control.db.query("UPDATE api_tokens SET revoked_at = ? WHERE tenant = ? AND user_id = ? AND revoked_at IS NULL").run(Date.now(), tenant, userId).changes;
}

export function memberRoutes(app: Hono, d: EnterpriseDeps) {
  const { control, audit, need } = d;

  const target = (ws: string, uid: string) => {
    const r = control.db
      .query("SELECT m.user_id, m.role, m.data, u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant = ? AND m.user_id = ?")
      .get(ws, uid) as { user_id: string; role: Role; data: string; email: string } | null;
    if (!r) throw new HttpError(404, "they aren't in this org");
    return r;
  };
  /** Changing an Owner (role, suspension, removal) is for Owners. */
  const mayTouch = (a: Actor, t: { role: Role }) => {
    if (t.role === "owner" && a.role !== "owner") throw new HttpError(403, "only Owners can change an Owner");
  };
  const keepsAnOwner = (ws: string, uid: string) => {
    const owners = activeOwners(control, ws);
    if (owners.length === 1 && owners[0] === uid) throw new HttpError(400, "an organization needs at least one Owner: make someone else an Owner first");
  };
  const me = (c: Context) => tenantActor(c)!;

  /** What the caller can do here; the UI hides what they can't. */
  app.get("/api/w/:ws/access", (c) => {
    const a = me(c);
    const out: MyAccess = {
      id: a.id,
      kind: a.kind,
      name: a.name,
      role: a.role ?? null,
      perms: [...a.perms],
      repos: a.repos ?? null,
      teams: a.teams ?? [],
      instance_admin: !!a.instance_admin,
    };
    return c.json(out);
  });

  /** The read-only role matrix (src/auth/rbac.ts ROLE_PERMS) with how many hold each role. */
  app.get("/api/w/:ws/roles", (c) => {
    const counts = Object.fromEntries(ROLES.map((r) => [r, 0])) as RolesInfo["counts"];
    for (const r of control.db.query("SELECT role, COUNT(*) AS n FROM memberships WHERE tenant = ? GROUP BY role").all(c.req.param("ws")) as { role: Role; n: number }[]) {
      if (r.role in counts) counts[r.role] = r.n;
    }
    const out: RolesInfo = { roles: [...ROLES], perms: [...PERMS], matrix: Object.fromEntries(ROLES.map((r) => [r, [...ROLE_PERMS[r]]])) as RolesInfo["matrix"], counts };
    return c.json(out);
  });

  // Every member can see who's in the org; sign-in identities only with members.manage.
  app.get("/api/w/:ws/members", (c) => c.json(listMembers(control, c.req.param("ws"), me(c).perms.includes("members.manage"))));

  app.patch("/api/w/:ws/members/:user", async (c) => {
    const ws = c.req.param("ws");
    const a = me(c);
    const b = await body<{ role?: string; suspended?: boolean; budget?: TeamBudget | null }>(c);
    // Roles and suspension are people management; a member's own budget is policy.
    if (b.role !== undefined || b.suspended !== undefined) await need(c, "members.manage");
    if (b.budget !== undefined) await need(c, "policy.manage");
    if (b.role === undefined && b.suspended === undefined && b.budget === undefined) throw new HttpError(400, "nothing to change");
    const t = target(ws, c.req.param("user"));
    mayTouch(a, t);

    if (b.role !== undefined && b.role !== t.role) {
      if (!isRole(b.role)) throw new HttpError(400, `unknown role "${b.role}"`);
      const self = a.kind === "user" && a.id === t.user_id;
      // Stepping down is the one change to your own role: an Owner handing over.
      if (self && a.role !== "owner") throw new HttpError(403, "you can't change your own role");
      mustGrant(a, b.role);
      if (t.role === "owner") keepsAnOwner(ws, t.user_id);
      control.db.query("UPDATE memberships SET role = ? WHERE tenant = ? AND user_id = ?").run(b.role, ws, t.user_id);
      audit(c, "member.role", t.email, { from: t.role, to: b.role }, ws);
    }

    if (b.suspended !== undefined && !!b.suspended !== isSuspended(t.data)) {
      if (a.kind === "user" && a.id === t.user_id) throw new HttpError(403, "you can't suspend yourself");
      if (b.suspended && t.role === "owner") keepsAnOwner(ws, t.user_id);
      const { suspended: _, ...rest } = parseJson<Record<string, unknown>>(t.data, {});
      const data = b.suspended ? { ...rest, suspended: true } : rest;
      control.db.query("UPDATE memberships SET data = ? WHERE tenant = ? AND user_id = ?").run(JSON.stringify(data), ws, t.user_id);
      const revoked = b.suspended ? revokeTokensOf(control, ws, t.user_id) : 0;
      audit(c, b.suspended ? "member.suspended" : "member.restored", t.email, revoked ? { tokens_revoked: revoked } : undefined, ws);
    }
    if (b.budget !== undefined) {
      // memberships.data { budget }: read with the team budgets by src/auth/grants.ts.
      const row = control.db.query("SELECT data FROM memberships WHERE tenant = ? AND user_id = ?").get(ws, t.user_id) as { data: string };
      const cur = parseJson<Record<string, unknown>>(row.data, {});
      const { budget: old, ...rest } = cur;
      const next = b.budget === null ? null : cleanBudget((old ?? {}) as TeamBudget, b.budget);
      const data = next && Object.values(next).some((v) => typeof v === "number") ? { ...rest, budget: next } : rest;
      control.db.query("UPDATE memberships SET data = ? WHERE tenant = ? AND user_id = ?").run(JSON.stringify(data), ws, t.user_id);
      audit(c, "member.budget", t.email, { budget: next }, ws);
    }
    return c.json(listMembers(control, ws, true).find((m) => m.id === t.user_id));
  });

  app.delete("/api/w/:ws/members/:user", async (c) => {
    const ws = c.req.param("ws");
    const a = me(c);
    const t = target(ws, c.req.param("user"));
    const self = a.kind === "user" && a.id === t.user_id;
    // Anyone may leave; removing someone else takes members.manage.
    if (!self) {
      await need(c, "members.manage");
      mayTouch(a, t);
    }
    if (t.role === "owner") keepsAnOwner(ws, t.user_id);
    let revoked = 0;
    control.db.transaction(() => {
      control.db.query("DELETE FROM team_members WHERE user_id = ? AND team_id IN (SELECT id FROM teams WHERE tenant = ?)").run(t.user_id, ws);
      revoked = revokeTokensOf(control, ws, t.user_id);
      control.db.query("DELETE FROM memberships WHERE tenant = ? AND user_id = ?").run(ws, t.user_id);
    })();
    audit(c, self ? "member.left" : "member.removed", t.email, { role: t.role, ...(revoked ? { tokens_revoked: revoked } : {}) }, ws);
    return c.json({ ok: true });
  });
}
