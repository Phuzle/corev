import type { Hono } from "hono";
import type { Role } from "../auth/rbac";
import { HttpError } from "../exec";
import type { OrgTeam, TeamBudget, TeamGrants } from "../shared/orgs";
import type { ControlStore } from "../store/control";
import { and, asc, eq } from "drizzle-orm";
import { body, newId, parseJson } from "./org-util";
import type { EnterpriseDeps } from "./routes";

// Teams sit on top of roles inside an org. Each grants repo patterns ("github:acme/*"),
// the agent groups and model connectors its members may use, and budgets. The worker
// enforces groups, connectors and budgets (m6-rbac); repo scope travels on the actor.

/** A team's grants from its `data` JSON, with defaults for anything missing. */
export function teamGrants(data: string | null | undefined): TeamGrants {
  const d = parseJson<Partial<TeamGrants>>(data, {});
  const list = (x: unknown) => (Array.isArray(x) ? x.map(String) : null);
  const b = (d.budget ?? {}) as TeamBudget;
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : null);
  return {
    ...(typeof d.description === "string" && d.description ? { description: d.description } : {}),
    repos: list(d.repos) ?? [],
    groups: list(d.groups),
    connectors: list(d.connectors),
    budget: { daily_tokens: num(b.daily_tokens), monthly_cost_usd: num(b.monthly_cost_usd), reviews_per_day: num(b.reviews_per_day) },
  };
}

/**
 * A member's repo patterns (absent = every repo) and team ids in one org.
 * - Owners and Admins see every repo.
 * - Otherwise: every pattern of every team they're in.
 * - In no team (or only teams without patterns): every repo, unless the org turned on
 *   `team_scoped_repos`, which leaves them none.
 */
export async function teamScope(control: ControlStore, tenant: string, userId: string, role: Role): Promise<{ repos?: string[]; teams: string[] }> {
  const { db, t } = control.orm;
  const rows = await db
    .select({ id: t.teams.id, data: t.teams.data })
    .from(t.team_members)
    .innerJoin(t.teams, eq(t.teams.id, t.team_members.team_id))
    .where(and(eq(t.teams.tenant, tenant), eq(t.team_members.user_id, userId)))
    .orderBy(asc(t.teams.id));
  const teams = rows.map((r) => r.id);
  if (role === "owner" || role === "admin") return { teams };
  const repos = [...new Set(rows.flatMap((r) => teamGrants(r.data).repos))];
  if (repos.length) return { repos, teams };
  const [s] = await db.select({ data: t.org_settings.data }).from(t.org_settings).where(eq(t.org_settings.tenant, tenant));
  return parseJson<{ team_scoped_repos?: boolean }>(s?.data, {}).team_scoped_repos ? { repos: [], teams } : { teams };
}

/** The teams of an org with their members. */
export function listTeams(control: ControlStore, tenant: string): OrgTeam[] {
  const teams = control.db.query("SELECT id, name, created_at, data FROM teams WHERE tenant = ? ORDER BY name COLLATE NOCASE").all(tenant) as { id: string; name: string; created_at: number; data: string }[];
  const people = control.db
    .query(
      `SELECT tm.team_id, tm.role AS team_role, u.id, u.email, u.name, m.role FROM team_members tm
       JOIN teams t ON t.id = tm.team_id JOIN users u ON u.id = tm.user_id
       JOIN memberships m ON m.user_id = tm.user_id AND m.tenant = t.tenant
       WHERE t.tenant = ? ORDER BY u.name COLLATE NOCASE, u.email`,
    )
    .all(tenant) as { team_id: string; team_role: string; id: string; email: string; name: string; role: Role }[];
  return teams.map((t) => ({
    id: t.id,
    name: t.name,
    created_at: t.created_at,
    ...teamGrants(t.data),
    members: people.filter((p) => p.team_id === t.id).map((p) => ({ id: p.id, email: p.email, name: p.name, role: p.role, lead: p.team_role === "lead" })),
  }));
}

const PATTERN = /^[a-z0-9-]+:[^\s]+$/i;

function cleanGrants(cur: TeamGrants, b: Partial<TeamGrants>): TeamGrants {
  const next: TeamGrants = { ...cur, budget: { ...cur.budget } };
  if (b.description !== undefined) next.description = String(b.description ?? "").slice(0, 300) || undefined;
  if (b.repos !== undefined) {
    if (!Array.isArray(b.repos)) throw new HttpError(400, "repos is a list of patterns");
    const ps = [...new Set(b.repos.map((p) => String(p).trim()).filter(Boolean))];
    for (const p of ps) if (!PATTERN.test(p)) throw new HttpError(400, `"${p}" isn't a repo pattern: write it like github:acme/* or gitlab:acme/**`);
    next.repos = ps.slice(0, 200);
  }
  for (const k of ["groups", "connectors"] as const) {
    if (b[k] === undefined) continue;
    if (b[k] !== null && !Array.isArray(b[k])) throw new HttpError(400, `${k} is a list of ids, or null for all`);
    next[k] = b[k] === null ? null : [...new Set(b[k]!.map(String).filter(Boolean))].slice(0, 200);
  }
  if (b.budget !== undefined) next.budget = cleanBudget(cur.budget, b.budget);
  return next;
}

/** Checks a budget patch (a team's, or a member's own) over the current one; null clears a limit. */
export function cleanBudget(cur: TeamBudget, b: unknown): TeamBudget {
  if (b === null || typeof b !== "object") throw new HttpError(400, "budget is an object");
  const next = { ...cur };
  for (const k of ["daily_tokens", "monthly_cost_usd", "reviews_per_day"] as const) {
    if (!(k in b)) continue;
    const v = (b as Record<string, unknown>)[k];
    if (v === null || v === undefined || v === "") next[k] = null;
    else if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new HttpError(400, `budget.${k} is a number of 0 or more, or null`);
    else next[k] = k === "monthly_cost_usd" ? Math.round(v * 100) / 100 : Math.floor(v);
  }
  return next;
}

export function teamRoutes(app: Hono, d: EnterpriseDeps) {
  const { control, audit, need } = d;
  const team = (ws: string, id: string) => {
    const t = control.db.query("SELECT * FROM teams WHERE id = ? AND tenant = ?").get(id, ws) as { id: string; name: string; data: string } | null;
    if (!t) throw new HttpError(404, "no such team");
    return t;
  };
  const isMember = (ws: string, uid: string) => !!control.db.query("SELECT 1 FROM memberships WHERE tenant = ? AND user_id = ?").get(ws, uid);
  const one = (ws: string, id: string) => listTeams(control, ws).find((t) => t.id === id)!;
  const cleanName = (n: unknown) => {
    const s = String(n ?? "").trim().slice(0, 40);
    if (!s) throw new HttpError(400, "name the team");
    return s;
  };
  const nameFree = (ws: string, name: string, except?: string) => {
    const r = control.db.query("SELECT id FROM teams WHERE tenant = ? AND name = ? COLLATE NOCASE").get(ws, name) as { id: string } | null;
    if (r && r.id !== except) throw new HttpError(409, `there's already a team called ${name}`);
  };

  // Every member can see the teams (the repo scopes explain what they can review).
  app.get("/api/w/:ws/teams", (c) => c.json(listTeams(control, c.req.param("ws"))));

  app.post("/api/w/:ws/teams", async (c) => {
    await need(c, "members.manage");
    const ws = c.req.param("ws");
    const b = await body<Partial<TeamGrants> & { name?: string; lead?: string; members?: string[] }>(c);
    const name = cleanName(b.name);
    nameFree(ws, name);
    const grants = cleanGrants(teamGrants("{}"), b);
    const people = [...new Set([...(b.members ?? []), ...(b.lead ? [b.lead] : [])].map(String))];
    for (const u of people) if (!isMember(ws, u)) throw new HttpError(400, "everyone in a team must be in the org");
    const id = newId("team");
    control.db.transaction(() => {
      control.db.query("INSERT INTO teams (id, tenant, name, created_at, data) VALUES (?, ?, ?, ?, ?)").run(id, ws, name, Date.now(), JSON.stringify(grants));
      for (const u of people) control.db.query("INSERT INTO team_members (team_id, user_id, role) VALUES (?, ?, ?)").run(id, u, u === b.lead ? "lead" : "member");
    })();
    audit(c, "team.created", name, { id, ...grants, members: people.length }, ws);
    return c.json(one(ws, id), 201);
  });

  app.patch("/api/w/:ws/teams/:id", async (c) => {
    await need(c, "members.manage");
    const ws = c.req.param("ws");
    const t = team(ws, c.req.param("id"));
    const b = await body<Partial<TeamGrants> & { name?: string }>(c);
    const name = b.name === undefined ? t.name : cleanName(b.name);
    if (name !== t.name) nameFree(ws, name, t.id);
    const before = teamGrants(t.data);
    const next = cleanGrants(before, b);
    control.db.query("UPDATE teams SET name = ?, data = ? WHERE id = ?").run(name, JSON.stringify(next), t.id);
    const changed: Record<string, unknown> = {};
    if (name !== t.name) changed.name = { from: t.name, to: name };
    for (const k of Object.keys(next) as (keyof TeamGrants)[]) if (JSON.stringify(next[k]) !== JSON.stringify(before[k])) changed[k] = next[k];
    audit(c, "team.updated", name, changed, ws);
    return c.json(one(ws, t.id));
  });

  app.delete("/api/w/:ws/teams/:id", async (c) => {
    await need(c, "members.manage");
    const ws = c.req.param("ws");
    const t = team(ws, c.req.param("id"));
    control.db.query("DELETE FROM teams WHERE id = ?").run(t.id);
    audit(c, "team.deleted", t.name, { id: t.id }, ws);
    return c.json({ ok: true });
  });

  /** Adds people to a team, or changes their lead flag. */
  app.put("/api/w/:ws/teams/:id/members/:user", async (c) => {
    await need(c, "members.manage");
    const ws = c.req.param("ws");
    const t = team(ws, c.req.param("id"));
    const uid = c.req.param("user");
    if (!isMember(ws, uid)) throw new HttpError(404, "they aren't in this org");
    const { lead } = await body<{ lead?: boolean }>(c);
    control.db
      .query("INSERT INTO team_members (team_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT(team_id, user_id) DO UPDATE SET role = excluded.role")
      .run(t.id, uid, lead ? "lead" : "member");
    audit(c, "team.member_added", t.name, { user: uid, lead: !!lead }, ws);
    return c.json(one(ws, t.id));
  });

  app.delete("/api/w/:ws/teams/:id/members/:user", async (c) => {
    await need(c, "members.manage");
    const ws = c.req.param("ws");
    const t = team(ws, c.req.param("id"));
    const r = control.db.query("DELETE FROM team_members WHERE team_id = ? AND user_id = ?").run(t.id, c.req.param("user"));
    if (!r.changes) throw new HttpError(404, "they aren't in this team");
    audit(c, "team.member_removed", t.name, { user: c.req.param("user") }, ws);
    return c.json(one(ws, t.id));
  });
}
