import type { IntegrationRoutes } from "../main-routes";

// corev's MCP server over Streamable HTTP at /mcp, and OAuth 2.1 (PKCE, dynamic client
// registration, /.well-known metadata) for clients that sign in through the browser.
// Filled in by M7's MCP part.
export const registerMcp: IntegrationRoutes = () => {};
