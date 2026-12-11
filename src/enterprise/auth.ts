import type { Context } from "hono";
import { type Actor, type Perm, PERMS, ROLE_PERMS, type Role, ROLES } from "../auth/rbac";
import type { ControlStore } from "../store/control";
import { sessionActor } from "./signin/session";
import { teamScope } from "./teams";
import { tokenActor } from "./tokens";

// Enterprise authentication: who a request is from (a session cookie, or an API token),
// and what they may do in one organization. Personal never calls this.

export interface EnterpriseAuth {
  /** The signed-in person or API token behind a request; null when nobody. */
  actorOf(c: Context): Actor | null;
  /** That actor's role, permissions and repo scope in one org; null when not a member. */
  inTenant(a: Actor, tenant: string): Actor | null;
}

export function enterpriseAuth(control: ControlStore): EnterpriseAuth {
  return {
    actorOf: (c) => sessionActor(c, control) ?? tokenActor(c, control),
    inTenant(a, tenant) {
      if (a.kind === "token") {
        // A token belongs to one org and carries its own scopes (set by tokenActor).
        return a.teams?.includes(`tenant:${tenant}`) ? a : null;
      }
      if (a.kind !== "user") return null;
      const m = control.db.query("SELECT role FROM memberships WHERE tenant = ? AND user_id = ?").get(tenant, a.id) as { role: string } | null;
      if (!m || !(ROLES as readonly string[]).includes(m.role)) return null;
      const role = m.role as Role;
      const scope = teamScope(control, tenant, a.id, role);
      return { ...a, role, perms: [...ROLE_PERMS[role]] as Perm[], repos: scope.repos, teams: scope.teams };
    },
  };
}

/** Org ids this user belongs to. */
export function userTenants(control: ControlStore, userId: string): string[] {
  return (control.db.query("SELECT tenant FROM memberships WHERE user_id = ?").all(userId) as { tenant: string }[]).map((r) => r.tenant);
}

export const ALL_PERMS: readonly Perm[] = PERMS;
