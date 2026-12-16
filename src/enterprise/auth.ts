import type { Context } from "hono";
import { type Actor, type Perm, PERMS, ROLE_PERMS, type Role, ROLES } from "../auth/rbac";
import type { ControlStore } from "../store/control";
import { and, asc, eq } from "drizzle-orm";
import { sessionActor, sessionMethod } from "./signin/session";
import { orgBlock } from "./signin/users";
import { teamScope } from "./teams";
import { memberGrants } from "../auth/grants";
import { tokenActor } from "./tokens";
import { isSuspended } from "./members";

// Enterprise authentication: who a request is from (a session cookie, or an API token),
// and what they may do in one organization. Personal never calls this.

export interface EnterpriseAuth {
  /** The signed-in person or API token behind a request; null when nobody. */
  actorOf(c: Context): Promise<Actor | null>;
  /**
   * That actor's role, permissions and repo scope in one org; null when not a member. With `net`
   * (every HTTP request passes it), also null when the org's IP allowlist or required sign-in
   * provider keeps this request out (src/enterprise/signin/users.ts orgBlock).
   */
  inTenant(a: Actor, tenant: string, net?: { ip: string | null }): Promise<Actor | null>;
}

export function enterpriseAuth(control: ControlStore): EnterpriseAuth {
  return {
    actorOf: async (c) => (await sessionActor(c, control)) ?? (await tokenActor(c, control)),
    async inTenant(a, tenant, net) {
      if (net && (await orgBlock(control, tenant, a.kind === "user" ? (sessionMethod(a) ?? "") : undefined, net.ip))) return null;
      if (a.kind === "token") {
        // A token belongs to one org and carries its own scopes (set by tokenActor).
        return a.teams?.includes(`tenant:${tenant}`) ? a : null;
      }
      if (a.kind !== "user") return null;
      const { db, t } = control.orm;
      const [m] = await db.select({ role: t.memberships.role, data: t.memberships.data }).from(t.memberships).where(and(eq(t.memberships.tenant, tenant), eq(t.memberships.user_id, a.id)));
      if (!m || !(ROLES as readonly string[]).includes(m.role) || isSuspended(m.data)) return null;
      const role = m.role as Role;
      const scope = await teamScope(control, tenant, a.id, role);
      // Teams in name order (their policy layers apply in that order), grants and budgets: src/auth/grants.ts.
      return { ...a, role, perms: [...ROLE_PERMS[role]] as Perm[], repos: scope.repos, ...(await memberGrants(control, tenant, a.id, role)) };
    },
  };
}

/** Org ids this user belongs to. */
export async function userTenants(control: ControlStore, userId: string): Promise<string[]> {
  // A suspended membership is hidden too (inTenant already refuses it).
  const { db, t } = control.orm;
  const rows = await db.select({ tenant: t.memberships.tenant, data: t.memberships.data }).from(t.memberships).where(eq(t.memberships.user_id, userId)).orderBy(asc(t.memberships.tenant));
  return rows.filter((r) => !isSuspended(r.data)).map((r) => r.tenant);
}

export const ALL_PERMS: readonly Perm[] = PERMS;
