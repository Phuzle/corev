import type { Hono } from "hono";
import { inviteRoutes } from "./invites";
import { memberRoutes } from "./members";
import { auditRoutes } from "./org-audit";
import { orgRoutes } from "./orgs";
import type { EnterpriseDeps } from "./routes";
import { teamRoutes } from "./teams";
import { tokenRoutes } from "./tokens";

/** Organizations, members, teams, invites, API tokens and the org audit log (Enterprise). */
export function registerOrgs(app: Hono, d: EnterpriseDeps) {
  orgRoutes(app, d);
  memberRoutes(app, d);
  teamRoutes(app, d);
  inviteRoutes(app, d);
  tokenRoutes(app, d);
  auditRoutes(app, d);
}
