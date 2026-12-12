import type { ApiArea } from "../../api/types";
import type { MethodRule } from "../../auth/methods-types";

// Worker methods and /api routes behind corev's MCP server (Settings → Integrations → MCP,
// the call log). Filled in by M7's MCP part.
export const mcpArea: ApiArea = { routes() {}, handlers: () => ({}) };

/** What calling each MCP method takes (merged into src/auth/methods.ts). */
export const MCP_PERMS: Record<string, MethodRule> = {};
