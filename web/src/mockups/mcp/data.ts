// Fake data for Integrations → MCP (plan §7b). Nothing here talks to the API.
// Today is 11 Dec 2026.
import { type Edition, serverUrl } from "../data";

export type McpScope = "reviews:read" | "reviews:run" | "findings:write" | "memory:propose" | "post";

export const mcpScopes: { id: McpScope; label: string }[] = [
  { id: "reviews:read", label: "Read reviews, findings, skills, agents and usage" },
  { id: "reviews:run", label: "Start, cancel and rerun reviews" },
  { id: "findings:write", label: "Accept or reject findings" },
  { id: "memory:propose", label: "Send notes to the memory proposals inbox" },
  { id: "post", label: "Post reviews and descriptions to the PR" },
];

export type ToolGroup = "Reviews" | "Findings" | "Posting" | "Knowledge" | "Insight";

export interface McpTool {
  name: string;
  args: string;
  description: string;
  group: ToolGroup;
  scope: McpScope;
  /** Off by default; needs a policy switch plus the user's permission. */
  posting?: boolean;
}

export const toolGroups: ToolGroup[] = ["Reviews", "Findings", "Posting", "Knowledge", "Insight"];

export const mcpToolList: McpTool[] = [
  { group: "Reviews", name: "review_pr", args: "url, group?, effort?, mode?", description: "Starts a review within policy and returns its id.", scope: "reviews:run" },
  { group: "Reviews", name: "estimate_review", args: "url, group?", description: "Expected cost, time and agents, before anything runs.", scope: "reviews:read" },
  { group: "Reviews", name: "get_review", args: "id", description: "Status, summary, cost and finding counts.", scope: "reviews:read" },
  { group: "Reviews", name: "list_reviews", args: "repo?, state?, limit?", description: "Recent reviews you can see.", scope: "reviews:read" },
  { group: "Reviews", name: "review_status", args: "id", description: "Progress of a running review, per agent.", scope: "reviews:read" },
  { group: "Reviews", name: "cancel_review", args: "id", description: "Stops a queued or running review.", scope: "reviews:run" },
  { group: "Reviews", name: "rerun_review", args: "id, changes?", description: "Runs a review again, with edits to the run options.", scope: "reviews:run" },
  { group: "Findings", name: "list_findings", args: "id, min_severity?, state?", description: "Findings with file, line, body and suggestion.", scope: "reviews:read" },
  { group: "Findings", name: "get_finding", args: "id", description: "One finding with the lines around it.", scope: "reviews:read" },
  { group: "Findings", name: "set_finding_state", args: "id, state, reason", description: "Accepts or rejects a finding, with a reason.", scope: "findings:write" },
  { group: "Findings", name: "explain_finding", args: "id", description: "Why the agent flagged it and what it checked.", scope: "reviews:read" },
  { group: "Posting", name: "post_review", args: "id", description: "Posts the review to the PR as comments. It never approves.", scope: "post", posting: true },
  { group: "Posting", name: "apply_description", args: "id", description: "Writes the suggested description to the PR.", scope: "post", posting: true },
  { group: "Knowledge", name: "search_memory", args: "query, scope?", description: "Searches memory notes in scopes you can read.", scope: "reviews:read" },
  { group: "Knowledge", name: "propose_memory", args: "scope, text", description: "Sends a note to the proposals inbox. Nothing is saved until someone accepts it.", scope: "memory:propose" },
  { group: "Knowledge", name: "list_skills", args: "agent?", description: "Skills and the agents that load them.", scope: "reviews:read" },
  { group: "Knowledge", name: "get_skill", args: "name", description: "A skill's full text.", scope: "reviews:read" },
  { group: "Knowledge", name: "list_agents", args: "group?", description: "Agents with their model, effort and focus.", scope: "reviews:read" },
  { group: "Knowledge", name: "get_repo_setup", args: "repo", description: "The detected stack and the repo's review setup.", scope: "reviews:read" },
  { group: "Insight", name: "usage", args: "range?", description: "Cost, tokens and reviews over a period.", scope: "reviews:read" },
  { group: "Insight", name: "limits", args: "", description: "Budgets and rate limits, and how much is left.", scope: "reviews:read" },
  { group: "Insight", name: "queue", args: "", description: "Queued and running reviews.", scope: "reviews:read" },
];

export interface McpToken {
  name: string;
  prefix: string;
  scopes: McpScope[];
  /** Workspace (Personal) or org (Enterprise) the token acts in. */
  tenant: string;
  lastUsed: string;
  expires: string;
}

export const mcpTokens: Record<Edition, McpToken[]> = {
  personal: [
    { name: "Claude Code · laptop", prefix: "corev_pat_3fa1", scopes: ["reviews:read", "reviews:run", "findings:write"], tenant: "Personal", lastUsed: "4 min ago", expires: "9 Mar 2027" },
    { name: "Cursor · Northwind", prefix: "corev_pat_9c07", scopes: ["reviews:read"], tenant: "Northwind (client)", lastUsed: "yesterday", expires: "11 Jan 2027" },
  ],
  enterprise: [
    { name: "Claude Code · Maya's MacBook", prefix: "corev_pat_b21e", scopes: ["reviews:read", "reviews:run", "findings:write", "memory:propose"], tenant: "Acme Inc.", lastUsed: "2 min ago", expires: "10 Mar 2027" },
    { name: "Cursor · payments", prefix: "corev_pat_47d0", scopes: ["reviews:read", "reviews:run"], tenant: "Acme Inc.", lastUsed: "3 h ago", expires: "28 Feb 2027" },
    { name: "Scratch token", prefix: "corev_pat_e5c2", scopes: ["reviews:read"], tenant: "Globex Labs", lastUsed: "never", expires: "18 Dec 2026" },
  ],
};

export type McpClient = "Claude Code" | "Claude Desktop" | "Cursor";

/** Clients signed in through OAuth: no token to paste, revocable here. */
export const oauthGrants: Record<Edition, { client: McpClient; device: string; since: string; lastUsed: string }[]> = {
  personal: [{ client: "Claude Desktop", device: "This Mac", since: "2 Dec 2026", lastUsed: "20 min ago" }],
  enterprise: [
    { client: "Claude Desktop", device: "Maya's MacBook", since: "28 Nov 2026", lastUsed: "1 h ago" },
    { client: "Claude Code", device: "devbox-maya", since: "8 Dec 2026", lastUsed: "yesterday" },
  ],
};

export type CallResult = "ok" | "denied" | "error";

export interface McpCall {
  time: string;
  tool: string;
  /** Enterprise: the member the call ran as. */
  user?: { name: string; initials: string };
  /** Personal: the workspace the call ran in. */
  workspace?: string;
  client: McpClient;
  result: CallResult;
  detail?: string;
  ms: number;
}

export const mcpCalls: Record<Edition, McpCall[]> = {
  personal: [
    { time: "14:12:08", tool: "list_findings", workspace: "Personal", client: "Claude Code", result: "ok", ms: 84 },
    { time: "14:11:57", tool: "get_review", workspace: "Personal", client: "Claude Code", result: "ok", ms: 41 },
    { time: "14:06:30", tool: "post_review", workspace: "Personal", client: "Claude Code", result: "denied", detail: "Posting tools are off on this server.", ms: 6 },
    { time: "14:02:11", tool: "review_pr", workspace: "Personal", client: "Claude Code", result: "ok", ms: 412 },
    { time: "13:40:44", tool: "get_review", workspace: "Northwind (client)", client: "Cursor", result: "error", detail: "Review r_7c1e not found in Northwind (client).", ms: 22 },
    { time: "13:39:02", tool: "search_memory", workspace: "Personal", client: "Claude Desktop", result: "ok", ms: 63 },
  ],
  enterprise: [
    { time: "14:12:08", tool: "list_findings", user: { name: "Maya Chen", initials: "MC" }, client: "Claude Code", result: "ok", ms: 91 },
    { time: "14:09:40", tool: "post_review", user: { name: "Sofia Rossi", initials: "SR" }, client: "Cursor", result: "denied", detail: "Posting from MCP is off in the org policy.", ms: 7 },
    { time: "14:02:11", tool: "review_pr", user: { name: "Maya Chen", initials: "MC" }, client: "Claude Code", result: "ok", ms: 438 },
    { time: "13:58:19", tool: "set_finding_state", user: { name: "Arjun Mehta", initials: "AM" }, client: "Claude Desktop", result: "ok", ms: 52 },
    { time: "13:51:03", tool: "review_pr", user: { name: "Liam O'Brien", initials: "LO" }, client: "Cursor", result: "error", detail: "Monthly budget for Web is used up.", ms: 18 },
    { time: "13:47:26", tool: "estimate_review", user: { name: "Liam O'Brien", initials: "LO" }, client: "Cursor", result: "ok", ms: 120 },
    { time: "13:30:55", tool: "propose_memory", user: { name: "Priya Nair", initials: "PN" }, client: "Claude Code", result: "ok", ms: 47 },
  ],
};

export const mcpResources = [
  { uri: "corev://w/<ws>/reviews/<id>", description: "A review: summary, agents, cost and findings." },
  { uri: "corev://w/<ws>/reviews/<id>/findings/<n>", description: "One finding with its file, line and suggestion." },
  { uri: "corev://w/<ws>/skills/<name>", description: "A skill's text." },
];

export const mcpPrompts = [
  { name: "Review this PR", args: "url", description: "Starts review_pr with the repo's default group and waits for the findings." },
  { name: "Fix these findings", args: "review id", description: "Gives the coding agent the open findings with file and line." },
  { name: "Explain this review", args: "review id", description: "What each agent checked, what it found and what it skipped." },
];

export function mcpUrl(edition: Edition) {
  return `${serverUrl(edition)}/mcp`;
}

export interface ClientSnippet {
  id: "claude-code" | "claude-desktop" | "cursor";
  label: McpClient;
  blocks: { title: string; note: string; code: string }[];
  footnote?: string;
}

export function clientSnippets(edition: Edition): ClientSnippet[] {
  const url = mcpUrl(edition);
  const env = edition === "enterprise" ? `\n        "COREV_SERVER": "${serverUrl(edition)}",` : "";
  return [
    {
      id: "claude-code",
      label: "Claude Code",
      blocks: [
        {
          title: "Remote (HTTP)",
          note: "Leave out --header to sign in with OAuth instead: run /mcp in Claude Code and pick corev.",
          code: `claude mcp add --transport http corev ${url} \\\n  --header "Authorization: Bearer $COREV_TOKEN"`,
        },
        {
          title: "Local (stdio)",
          note: edition === "personal" ? "Talks to the corev running on this machine." : "Needs the corev CLI on your machine. It reads COREV_SERVER and COREV_TOKEN.",
          code: "claude mcp add corev -- corev mcp",
        },
      ],
    },
    {
      id: "claude-desktop",
      label: "Claude Desktop",
      blocks: [
        {
          title: "claude_desktop_config.json",
          note: "Restart Claude Desktop after saving.",
          code: `{
  "mcpServers": {
    "corev": {
      "command": "corev",
      "args": ["mcp"],
      "env": {${env}
        "COREV_TOKEN": "corev_pat_…"
      }
    }
  }
}`,
        },
      ],
      footnote: `To use the remote server instead, add a custom connector in Claude Desktop with ${url}. It signs in with OAuth.`,
    },
    {
      id: "cursor",
      label: "Cursor",
      blocks: [
        {
          title: ".cursor/mcp.json",
          note: "Per project. Put it in ~/.cursor/mcp.json to use corev in every project.",
          code: `{
  "mcpServers": {
    "corev": {
      "url": "${url}",
      "headers": {
        "Authorization": "Bearer \${env:COREV_TOKEN}"
      }
    }
  }
}`,
        },
      ],
    },
  ];
}
