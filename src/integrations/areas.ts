import type { ApiArea } from "../api/types";
import type { MethodRule } from "../auth/methods-types";
import { CI_CLI_PERMS, ciCliArea } from "../cli/ci-area";
import { integrationsCore } from "./api";
import { CHAT_PERMS, chatArea } from "./chat/area";
import { ISSUES_PERMS, issuesArea } from "./issues/area";
import { MCP_PERMS, mcpArea } from "./mcp/area";

// Every M7 API area, and what calling each of their worker methods takes. Each part of
// M7 edits only its own area file; this list and src/auth/methods.ts stay as they are.

export const INTEGRATION_AREAS: ApiArea[] = [integrationsCore, chatArea, issuesArea, mcpArea, ciCliArea];

export const INTEGRATION_PERMS: Record<string, MethodRule> = {
  ...Object.fromEntries(["integrations.items.list", "integrations.items.create", "integrations.items.update", "integrations.items.remove", "integrations.items.test"].map((n) => [n, "integrations.manage" as const])),
  ...CHAT_PERMS,
  ...ISSUES_PERMS,
  ...MCP_PERMS,
  ...CI_CLI_PERMS,
};
