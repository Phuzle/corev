import type { Context, Hono } from "hono";
import type { Perm } from "../auth/rbac";
import type { ControlStore } from "../store/control";
import type { Vault } from "../vault";
import type { Supervisor } from "../worker/supervisor";
import type { EnterpriseAuth } from "./auth";
import { registerInstance } from "./instance/routes";
import { registerOrgs } from "./org-routes";
import { registerSignIn } from "./signin/routes";

// Main-process routes that exist only in Enterprise. Each area adds its register function
// to ENTERPRISE_ROUTES; server.ts calls them after the /api guards, so every route already
// has `requestActor(c)` (or is under the open /api/auth/* prefix) and `/api/w/:ws/*` routes
// already have `tenantActor(c)` with the member's role. Use `need(c, perm)` on org routes.

export interface EnterpriseDeps {
  control: ControlStore;
  vault: Vault;
  sup: Supervisor;
  auth: EnterpriseAuth;
  audit(c: Context, action: string, target?: string, detail?: unknown, tenant?: string): void;
  /** Throws 403 unless the request's member has `perm` in the route's org (`:ws`). */
  need(c: Context, perm: Perm): Promise<void>;
}

export type EnterpriseRoutes = (app: Hono, deps: EnterpriseDeps) => void;

export const ENTERPRISE_ROUTES: EnterpriseRoutes[] = [registerSignIn, registerInstance, registerOrgs];
