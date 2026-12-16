import type { Context } from "hono";
import { type Actor, type Perm, PERMS, ROLE_PERMS, type Role, ROLES } from "../auth/rbac";
import type { ControlStore } from "../store/control";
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
      if (net && orgBlock(control, tenant, a.kind === "user" ? (sessionMethod(a) ?? "") : undefined, net.ip)) return null;
      if (a.kind === "token") {
        // A token belongs to one org and carries its own scopes (set by tokenActor).
        return a.teams?.includes(`tenant:${tenant}`) ? a : null;
      }
      if (a.kind !== "user") return null;
      const m = control.db.query("SELECT role, data FROM memberships WHERE tenant = ? AND user_id = ?").get(tenant, a.id) as { role: string; data: string } | null;
      if (!m || !(ROLES as readonly string[]).includes(m.role) || isSuspended(m.data)) return null;
      const role = m.role as Role;
      const scope = teamScope(control, tenant, a.id, role);
      // Teams in name order (their policy layers apply in that order), grants and budgets: src/auth/grants.ts.
      return { ...a, role, perms: [...ROLE_PERMS[role]] as Perm[], repos: scope.repos, ...memberGrants(control, tenant, a.id, role) };
    },
  };
}

/** Org ids this user belongs to. */
export function userTenants(control: ControlStore, userId: string): string[] {
  // A suspended membership is hidden too (inTenant already refuses it).
  return (control.db.query("SELECT tenant FROM memberships WHERE user_id = ? AND COALESCE(json_extract(data, '$.suspended'), 0) != 1").all(userId) as { tenant: string }[]).map((r) => r.tenant);
}

export const ALL_PERMS: readonly Perm[] = PERMS;
