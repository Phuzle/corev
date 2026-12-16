import type { Context, Hono } from "hono";
import type { EnterpriseAuth } from "../enterprise/auth";
import type { Perm } from "../auth/rbac";
import type { ControlStore } from "../store/control";
import type { Vault } from "../vault";
import type { Supervisor } from "../worker/supervisor";
import { registerChatMain } from "./chat/main";
import { registerMcp } from "./mcp/http";

// Main-process routes of M7, in both editions: chat account linking, inbound chat app
// webhooks (under /hooks/chat/…, exempt from the page guards like git webhooks), and
// corev's MCP server (/mcp, OAuth under /oauth/ and /.well-known/). server.ts calls these
// after the /api guards.

export interface IntegrationDeps {
  control: ControlStore;
  vault: Vault;
  sup: Supervisor;
  /** Enterprise sign-in and sessions; null in Personal. */
  auth: EnterpriseAuth | null;
  audit(c: Context, action: string, target?: string, detail?: unknown, tenant?: string): void;
  /** Throws 403 unless the request's member has `perm` in the route's workspace (`:ws`). */
  need(c: Context, perm: Perm): Promise<void>;
}

export type IntegrationRoutes = (app: Hono, deps: IntegrationDeps) => void;

export const INTEGRATION_ROUTES: IntegrationRoutes[] = [registerChatMain, registerMcp];

/**
 * Paths for machines (chat apps, MCP clients) rather than the corev page: no X-Corev
 * header (they authenticate with signatures or bearer tokens, never cookies alone).
 * /hooks/* is also exempt from the Host check, as git webhooks are.
 */
export const MACHINE_PATHS = ["/mcp", "/oauth/", "/.well-known/oauth-"];
