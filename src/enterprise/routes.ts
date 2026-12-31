import type { EnterpriseDeps, EnterpriseRoutes } from "../edition-ext";
import { registerInstance } from "./instance/routes";
import { registerInstanceSkillSources } from "./instance/skill-sources";
import { registerInstanceUsers } from "./instance/users";
import { registerOrgs } from "./org-routes";
import { registerSignIn } from "./signin/routes";

// Main-process routes that exist only in Enterprise. Each area adds its register function
// to ENTERPRISE_ROUTES; server.ts calls them after the /api guards, so every route already
// has `requestActor(c)` (or is under the open /api/auth/* prefix) and `/api/w/:ws/*` routes
// already have `tenantActor(c)` with the member's role. Use `need(c, perm)` on org routes.

export type { EnterpriseDeps, EnterpriseRoutes };

export const ENTERPRISE_ROUTES: EnterpriseRoutes[] = [registerSignIn, registerInstance, registerInstanceSkillSources, registerInstanceUsers, registerOrgs];
