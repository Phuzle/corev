// corev's MCP server (plan §7b) as the API and the web app see it. Server side: src/integrations/mcp/.

/** Switches for the tools that write to a git host. Both off until someone with policy.manage turns them on. */
export interface McpSettings {
  /** `post_review`: posts a finished review's findings as PR comments (also needs review.post). */
  post_review: boolean;
  /** `apply_description`: writes the suggested title and description to the PR (also needs review.edit_description). */
  apply_description: boolean;
  updated_at?: number;
  updated_by?: string;
}

export const MCP_DEFAULT_SETTINGS: McpSettings = { post_review: false, apply_description: false };

/** One MCP request in the log: who, which client, which tool, how it went. Never the arguments. */
export interface McpCall {
  id: number;
  at: number;
  actor: string;
  client: string | null;
  /** "tools/call:review_pr", "resources/read", "prompts/get:fix_findings". */
  tool: string;
  ok: boolean;
  ms: number;
  detail: { error?: string; via?: "http" | "stdio" | "oauth" } | null;
}

export interface McpCallLog {
  calls: McpCall[];
  today: number;
  failed_today: number;
}

/** What the card and the page show. */
export interface McpStatus {
  settings: McpSettings;
  calls_today: number;
  failed_today: number;
  last: { at: number; client: string | null; tool: string; ok: boolean } | null;
}

/** How to connect, from the server's own point of view (main process). */
export interface McpInfo {
  edition: "personal" | "enterprise";
  /** The Streamable HTTP endpoint, as this request reached corev. */
  endpoint: string;
  /** Enterprise: OAuth 2.1 sign-in through the browser. */
  oauth: boolean;
  /** OAuth scopes a client may ask for (corev permissions). */
  scopes: string[];
  /** Personal without a passphrase: /mcp answers only on this computer. */
  loopback_only: boolean;
  tools: { name: string; title: string; perm: string; writes: boolean; switch?: keyof Omit<McpSettings, "updated_at" | "updated_by"> }[];
}

/** Personal edition: a token for one workspace, made on the MCP page. Only its hash is kept. */
export interface McpTokenRow {
  id: string;
  name: string;
  prefix: string;
  workspace: string;
  created_at: number;
  last_used: number | null;
}

export interface McpTokenCreated extends McpTokenRow {
  token: string;
}

/** Enterprise: an app a member allowed through OAuth (one refresh-token family). */
export interface McpGrantRow {
  id: string;
  client_name: string;
  scopes: string[];
  created_at: number;
  last_used: number | null;
  expires_at: number;
}
