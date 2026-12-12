import { runEnterprise } from "../enterprise/orgs-helpers";

// The Enterprise cases of corev's MCP server run in a child `bun test` with
// COREV_BUILD_EDITION=enterprise (see test/enterprise/orgs-helpers.ts).

runEnterprise("../integrations/mcp.ent.ts");
