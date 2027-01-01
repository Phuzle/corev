import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { rootRoute, wsRoute } from "@/app/root";

// Enterprise org pages (members, teams, roles, approval rules, invites, tokens, audit, org settings), the
// instance admin's Organizations and Users pages, and the invite page people open from a link.

const page = <P extends string>(path: P, crumb: string, load: () => Promise<{ default: React.ComponentType }>, nav: string = path) =>
  createRoute({ getParentRoute: () => wsRoute, path, staticData: { crumb, nav }, component: lazyRouteComponent(load) });

export const routes = [
  page("members", "Members", () => import("./members-page")),
  page("teams", "Teams", () => import("./teams-page")),
  page("roles", "Roles", () => import("./roles-page")),
  page("approvals", "Approval rules", () => import("../approvals/rules-page")),
  page("approvals/enforce", "Enforce on GitHub", () => import("../approvals/enforce-page"), "approvals"),
  page("invites", "Invites", () => import("./invites-page")),
  page("tokens", "API tokens", () => import("./tokens-page")),
  page("audit", "Audit log", () => import("./audit-page")),
  // Nav ids as in src/app/nav.ts ORG_NAV / INSTANCE_NAV.
  page("signin", "Sign-in & access", () => import("./org-settings-page")),
  page("instance/orgs", "Organizations", () => import("./organizations-page"), "orgs"),
  page("instance/users", "Users", () => import("./users-page"), "instance-users"),
];

/** `/invite/<token>`: outside the workspace shell, since the person isn't a member yet. */
export const inviteRoute = createRoute({ getParentRoute: () => rootRoute, path: "invite/$token", component: lazyRouteComponent(() => import("./invite-page")) });
