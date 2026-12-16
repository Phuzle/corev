import { teamGrants } from "../enterprise/teams";
import type { ControlStore } from "../store/control";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Actor, Role } from "./rbac";

// Main-process side of team grants: what a member's teams allow beyond repo patterns
// (agent groups, connectors) and the budgets that apply to their runs. They travel to
// the worker on the actor; src/auth/worker.ts and src/review.ts enforce them.

type Extra = Pick<Actor, "teams" | "grants" | "budgets">;

const parse = <T>(s: string | null | undefined, d: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : d;
  } catch {
    return d;
  }
};

/** Union of the teams' lists; null (no limit) as soon as one team doesn't limit it, or with no teams. */
function union(lists: (string[] | null)[]): string[] | undefined {
  if (!lists.length || lists.some((l) => l === null)) return undefined;
  return [...new Set(lists.flat() as string[])];
}

/**
 * The member's teams (ordered by name: the order their policy layers apply), grants and
 * budgets in one org. Owners and Admins aren't limited by team grants; budgets apply to everyone.
 */
export async function memberGrants(control: ControlStore, tenant: string, userId: string, role: Role): Promise<Extra> {
  const { db, t: tb } = control.orm;
  const teams = await db
    .select({ id: tb.teams.id, name: tb.teams.name, data: tb.teams.data })
    .from(tb.team_members)
    .innerJoin(tb.teams, eq(tb.teams.id, tb.team_members.team_id))
    .where(and(eq(tb.teams.tenant, tenant), eq(tb.team_members.user_id, userId)))
    .orderBy(asc(sql`lower(${tb.teams.name})`), asc(tb.teams.id));
  const g = teams.map((t) => ({ ...t, grants: teamGrants(t.data) }));
  const free = role === "owner" || role === "admin";
  const groups = free ? undefined : union(g.map((t) => t.grants.groups));
  const connectors = free ? undefined : union(g.map((t) => t.grants.connectors));
  const budgets: NonNullable<Actor["budgets"]> = [];
  const set = (b: { daily_tokens?: number | null; monthly_cost_usd?: number | null; reviews_per_day?: number | null } | undefined) =>
    !!b && [b.daily_tokens, b.monthly_cost_usd, b.reviews_per_day].some((v) => typeof v === "number");
  for (const t of g) {
    if (!set(t.grants.budget)) continue;
    const members = (await db.select({ user_id: tb.team_members.user_id }).from(tb.team_members).where(eq(tb.team_members.team_id, t.id)).orderBy(asc(tb.team_members.user_id))).map((r) => r.user_id);
    budgets.push({ scope: "team", id: t.id, name: t.name, ...t.grants.budget, members });
  }
  // A member's own budget: memberships.data { budget: { daily_tokens, monthly_cost_usd, reviews_per_day } }.
  const [m] = await db.select({ data: tb.memberships.data }).from(tb.memberships).where(and(eq(tb.memberships.tenant, tenant), eq(tb.memberships.user_id, userId)));
  const own = parse<{ budget?: Record<string, unknown> }>(m?.data, {}).budget;
  if (own && set(own as any)) {
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
    budgets.push({ scope: "member", id: userId, name: "you", daily_tokens: num(own.daily_tokens), monthly_cost_usd: num(own.monthly_cost_usd), reviews_per_day: num(own.reviews_per_day), members: [userId] });
  }
  return {
    teams: g.map((t) => t.id),
    ...(groups || connectors ? { grants: { ...(groups ? { groups } : {}), ...(connectors ? { connectors } : {}) } } : {}),
    ...(budgets.length ? { budgets } : {}),
  };
}
