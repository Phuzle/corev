import type { Context, Hono } from "hono";
import { type Actor, PERMS, ROLE_PERMS, type Role, ROLES } from "../auth/rbac";
import { tenantActor } from "../auth/request";
import { HttpError } from "../exec";
import type { MyAccess, OrgMember, RolesInfo, TeamBudget } from "../shared/orgs";
import type { ControlStore } from "../store/control";
import type { OrmDb } from "../store/orm";
import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { body, isRole, mustGrant, parseJson } from "./org-util";
import type { EnterpriseDeps } from "./routes";
import { cleanBudget } from "./teams";

// Members of an org: list, change role, suspend, remove. The rules:
// - members.manage to change anyone; only Owners make Owners or change an Owner;
// - an org always keeps at least one active Owner;
// - nobody changes their own role or suspends themselves (an Owner may step down
//   while another Owner remains);
// - removing or suspending someone revokes their API tokens in the org; removing also deletes
//   the GitHub token they connected for publishing skills.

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

/** Everyone in an org, suspended members too. */
export async function memberIds(control: ControlStore, tenant: string): Promise<string[]> {
  const { db, t } = control.orm;
  return (await db.select({ id: t.memberships.user_id }).from(t.memberships).where(eq(t.memberships.tenant, tenant))).map((r) => r.id);
}

/** Active Owners of an org (suspended ones don't count). */
export async function activeOwners(control: ControlStore, tenant: string): Promise<string[]> {
  const m = control.orm.t.memberships;
  return (await control.orm.db.select({ user_id: m.user_id, data: m.data }).from(m).where(and(eq(m.tenant, tenant), eq(m.role, "owner"))).orderBy(asc(m.user_id)))
    .filter((r) => !isSuspended(r.data))
    .map((r) => r.user_id);
}

export async function listMembers(control: ControlStore, tenant: string, withIdentities: boolean): Promise<OrgMember[]> {
  const { db, t: tb } = control.orm;
  const m = tb.memberships;
  const u = tb.users;
  const rows = (await db
    .select({ user_id: m.user_id, role: m.role, created_at: m.created_at, invited_by: m.invited_by, data: m.data, email: u.email, name: u.name, avatar: u.avatar, last_seen: u.last_seen })
    .from(m)
    .innerJoin(u, eq(u.id, m.user_id))
    .where(eq(m.tenant, tenant))
    .orderBy(asc(sql`lower(${u.name})`), asc(u.email))) as MemberRow[];
  const teams = await db
    .select({ user_id: tb.team_members.user_id, id: tb.teams.id, name: tb.teams.name, role: tb.team_members.role })
    .from(tb.team_members)
    .innerJoin(tb.teams, eq(tb.teams.id, tb.team_members.team_id))
    .where(eq(tb.teams.tenant, tenant))
    .orderBy(asc(sql`lower(${tb.teams.name})`), asc(tb.teams.id));
  const i = tb.identities;
  const ids = withIdentities
    ? await db
        .select({ user_id: i.user_id, provider: i.provider, login: i.login, email: i.email })
        .from(i)
        .innerJoin(m, eq(m.user_id, i.user_id))
        .where(eq(m.tenant, tenant))
        .orderBy(asc(i.created_at), asc(i.provider), asc(i.subject))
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
export async function revokeTokensOf(control: ControlStore, tenant: string, userId: string, db: OrmDb = control.orm.db): Promise<number> {
  const k = control.orm.t.api_tokens;
  return (await db.update(k).set({ revoked_at: Date.now() }).where(and(eq(k.tenant, tenant), eq(k.user_id, userId), isNull(k.revoked_at))).returning({ id: k.id })).length;
}

export function memberRoutes(app: Hono, d: EnterpriseDeps) {
  const { control, audit, need } = d;

  const { t: tb } = control.orm;
  const mem = tb.memberships;
  const ofMember = (ws: string, uid: string) => and(eq(mem.tenant, ws), eq(mem.user_id, uid));
  const setMember = (ws: string, uid: string, set: { role?: string; data?: string }) => control.orm.db.update(mem).set(set).where(ofMember(ws, uid));
  const target = async (ws: string, uid: string) => {
    const [r] = (await control.orm.db
      .select({ user_id: mem.user_id, role: mem.role, data: mem.data, email: tb.users.email })
      .from(mem)
      .innerJoin(tb.users, eq(tb.users.id, mem.user_id))
      .where(ofMember(ws, uid))) as { user_id: string; role: Role; data: string; email: string }[];
    if (!r) throw new HttpError(404, "they aren't in this org");
    return r;
  };
  /** Changing an Owner (role, suspension, removal) is for Owners. */
  const mayTouch = (a: Actor, t: { role: Role }) => {
    if (t.role === "owner" && a.role !== "owner") throw new HttpError(403, "only Owners can change an Owner");
  };
  const keepsAnOwner = async (ws: string, uid: string) => {
    const owners = await activeOwners(control, ws);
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
  app.get("/api/w/:ws/roles", async (c) => {
    const counts = Object.fromEntries(ROLES.map((r) => [r, 0])) as RolesInfo["counts"];
    for (const r of await control.orm.db.select({ role: mem.role, n: count() }).from(mem).where(eq(mem.tenant, c.req.param("ws"))).groupBy(mem.role)) {
      if (r.role in counts) counts[r.role as Role] = Number(r.n);
    }
    const out: RolesInfo = { roles: [...ROLES], perms: [...PERMS], matrix: Object.fromEntries(ROLES.map((r) => [r, [...ROLE_PERMS[r]]])) as RolesInfo["matrix"], counts };
    return c.json(out);
  });

  // Every member can see who's in the org; sign-in identities only with members.manage.
  app.get("/api/w/:ws/members", async (c) => c.json(await listMembers(control, c.req.param("ws"), me(c).perms.includes("members.manage"))));

  app.patch("/api/w/:ws/members/:user", async (c) => {
    const ws = c.req.param("ws");
    const a = me(c);
    const b = await body<{ role?: string; suspended?: boolean; budget?: TeamBudget | null }>(c);
    // Roles and suspension are people management; a member's own budget is policy.
    if (b.role !== undefined || b.suspended !== undefined) await need(c, "members.manage");
    if (b.budget !== undefined) await need(c, "policy.manage");
    if (b.role === undefined && b.suspended === undefined && b.budget === undefined) throw new HttpError(400, "nothing to change");
    const t = await target(ws, c.req.param("user"));
    mayTouch(a, t);

    if (b.role !== undefined && b.role !== t.role) {
      if (!isRole(b.role)) throw new HttpError(400, `unknown role "${b.role}"`);
      const self = a.kind === "user" && a.id === t.user_id;
      // Stepping down is the one change to your own role: an Owner handing over.
      if (self && a.role !== "owner") throw new HttpError(403, "you can't change your own role");
      mustGrant(a, b.role);
      if (t.role === "owner") await keepsAnOwner(ws, t.user_id);
      await setMember(ws, t.user_id, { role: b.role });
      audit(c, "member.role", t.email, { from: t.role, to: b.role }, ws);
    }

    if (b.suspended !== undefined && !!b.suspended !== isSuspended(t.data)) {
      if (a.kind === "user" && a.id === t.user_id) throw new HttpError(403, "you can't suspend yourself");
      if (b.suspended && t.role === "owner") await keepsAnOwner(ws, t.user_id);
      const { suspended: _, ...rest } = parseJson<Record<string, unknown>>(t.data, {});
      const data = b.suspended ? { ...rest, suspended: true } : rest;
      await setMember(ws, t.user_id, { data: JSON.stringify(data) });
      const revoked = b.suspended ? await revokeTokensOf(control, ws, t.user_id) : 0;
      audit(c, b.suspended ? "member.suspended" : "member.restored", t.email, revoked ? { tokens_revoked: revoked } : undefined, ws);
    }
    if (b.budget !== undefined) {
      // memberships.data { budget }: read with the team budgets by src/enterprise/grants.ts.
      const [row] = await control.orm.db.select({ data: mem.data }).from(mem).where(ofMember(ws, t.user_id));
      const cur = parseJson<Record<string, unknown>>(row?.data, {});
      const { budget: old, ...rest } = cur;
      const next = b.budget === null ? null : cleanBudget((old ?? {}) as TeamBudget, b.budget);
      const data = next && Object.values(next).some((v) => typeof v === "number") ? { ...rest, budget: next } : rest;
      await setMember(ws, t.user_id, { data: JSON.stringify(data) });
      audit(c, "member.budget", t.email, { budget: next }, ws);
    }
    return c.json((await listMembers(control, ws, true)).find((m) => m.id === t.user_id));
  });

  app.delete("/api/w/:ws/members/:user", async (c) => {
    const ws = c.req.param("ws");
    const a = me(c);
    const t = await target(ws, c.req.param("user"));
    const self = a.kind === "user" && a.id === t.user_id;
    // Anyone may leave; removing someone else takes members.manage.
    if (!self) {
      await need(c, "members.manage");
      mayTouch(a, t);
    }
    if (t.role === "owner") await keepsAnOwner(ws, t.user_id);
    const revoked = await control.orm.tx(async (db) => {
      const orgTeams = db.select({ id: tb.teams.id }).from(tb.teams).where(eq(tb.teams.tenant, ws));
      await db.delete(tb.team_members).where(and(eq(tb.team_members.user_id, t.user_id), inArray(tb.team_members.team_id, orgTeams)));
      const n = await revokeTokensOf(control, ws, t.user_id, db);
      await db.delete(mem).where(ofMember(ws, t.user_id));
      return n;
    });
    // Their own GitHub sign-ins go too: the account they review with, and the token for publishing skills.
    // The org's worker holds them. They are theirs alone and nobody else can use them, but they shouldn't
    // stay: a busy worker is asked again.
    const forget = (method: string, again: number[]): Promise<unknown> =>
      d.sup.call(ws, method, { user: t.user_id, by: a.name }).catch((e) => {
        console.error(`[members] ${method}:`, (e as Error).message);
        if (again.length) setTimeout(() => void forget(method, again.slice(1)), again[0]).unref();
      });
    for (const m of ["accounts.forget", "skills.publish.forget"]) void forget(m, [2_000, 30_000, 300_000]);
    audit(c, self ? "member.left" : "member.removed", t.email, { role: t.role, ...(revoked ? { tokens_revoked: revoked } : {}) }, ws);
    return c.json({ ok: true });
  });
}
