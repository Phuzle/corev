// The HTTP API's payload types, shared by the server and the web app.
//
// This file must stay self-contained: no imports, no runtime code, so the web
// build can include it without pulling in server modules. test/shared/api.test.ts
// checks at compile time that the server's own types still match these.

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type Severity = "critical" | "major" | "minor" | "nit";
export type Category = "bug" | "security" | "performance" | "reliability" | "maintainability" | "tests" | "docs" | "style";
export type Side = "RIGHT" | "LEFT";
export type ProviderId = "github" | "gitlab" | "gitea" | "bitbucket" | "azure" | "local";
export type ToolName = "list_changed_files" | "get_diff" | "read_file" | "search" | "read_skill";
export type Task = "plan" | "review" | "router" | "verify" | "summarize" | "ci";
export type NodeState = "queued" | "running" | "done" | "failed" | "skipped";
export type ReviewState = "queued" | "fetching" | "waiting_ci" | "reviewing" | "done" | "error" | "cancelled";

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
}

// ---------------------------------------------------------------- agents and groups

export interface AgentDef {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  version: number;
  instructions: string;
  /** "connector/model"; empty means the workspace default. */
  model: string;
  effort: Effort | "";
  focus: Category[];
  languages: string[];
  paths: string[];
  skills: string[];
  tools: ToolName[];
  fanout: { mode: "single" } | { mode: "chunk"; max: number };
  enabled: boolean;
}

export interface GroupNode {
  id: string;
  task: Task;
  agent?: string;
  after: string[];
}

export interface GroupDef {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  version: number;
  effort?: Effort;
  nodes: GroupNode[];
}

export interface AgentsResponse {
  agents: AgentDef[];
  groups: GroupDef[];
}

export interface HistoryRow {
  id: number;
  review_id: string;
  at: number;
  node: string;
  agent: string;
  agent_version: number;
  task: string;
  state: string;
  model: string;
  effort: string;
  repo: string;
  languages: string[];
  files: number;
  lines: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  ms: number;
  tool_calls: number;
  findings: number;
  kept: number;
  /** USD, fixed when it finished; null when no price was known then. */
  cost_usd: number | null;
}

// ---------------------------------------------------------------- reviews

export interface RunOptions {
  group?: string;
  agents?: string[];
  effort?: Effort;
  model?: string;
  include?: string[];
  exclude?: string[];
  mode?: "review" | "approve" | "autopost";
  budget_tokens?: number;
  notes?: string;
  skills?: string[];
  fresh?: boolean;
  describe?: boolean;
  ci_wait?: boolean;
  trigger?: string;
  /** Asked for when a review starts (Enterprise): only the person who starts it sees it. */
  private?: boolean;
}

export interface SnippetLine {
  tag: "+" | "-" | " ";
  old: number | null;
  new: number | null;
  text: string;
  hit: boolean;
}

export interface Finding {
  id: string;
  change: number;
  path: string;
  old_path: string;
  side: Side;
  line: number;
  start_line: number;
  severity: Severity;
  category: Category;
  title: string;
  body: string;
  suggestion: string;
  inline: boolean;
  snippet: SnippetLine[];
  line_pair?: { old: number | null; new: number | null };
  agents: string[];
  verified?: { by: string[]; note?: string };
  memory?: string[];
  state?: "open" | "accepted" | "rejected" | "posted";
  reason?: string;
  carried?: { from: string; status: "still_present" | "unknown" };
}

export interface AgentRun {
  node: string;
  agent: string;
  task: Task;
  state: NodeState;
  model: string;
  started?: number;
  finished?: number;
  usage: Usage;
  tool_calls: number;
  findings: number;
  files: number;
  lines: number;
  languages: string[];
  effort: string;
  error?: string;
  note?: string;
}

export interface ChangedFile {
  path: string;
  old_path: string;
  status: "added" | "deleted" | "modified" | "renamed";
  additions: number;
  deletions: number;
  binary: boolean;
}

export interface Mismatch {
  claim: string;
  actual: string;
  path: string | null;
  line: number | null;
}

export interface DescriptionSuggestion {
  current_ok: boolean;
  title: string;
  description: string;
  sections: Record<"summary" | "testing" | "risks" | "breaking" | "issues" | "checklist", string>;
  mismatches: Mismatch[];
  confidence: "high" | "medium" | "low";
  model: string;
  posted?: { url: string | null; at: number; by: string };
  applied?: { at: number; by: string };
}

export interface ReviewChange {
  ref: string;
  provider: ProviderId;
  repo: string;
  number: number | null;
  title: string;
  url: string | null;
  author: string;
  base_label: string;
  head_label: string;
  head_sha: string;
  base_sha: string;
  start_sha?: string;
  can_post: boolean;
  files: ChangedFile[];
  summary: string;
  body?: string;
  posted?: { url: string | null; at: number; inline: number; failed: number; by: string };
  description?: DescriptionSuggestion;
  /** CI on the head commit and the CI doctor's suggestions (types in ./ci.ts, also import-free). */
  ci?: import("./ci").CiReport;
}

export interface Review {
  id: string;
  ws: string;
  title: string;
  state: ReviewState;
  created: number;
  finished?: number;
  progress: number;
  model: string;
  models?: string[];
  usage?: Usage | { input_tokens: number; output_tokens: number };
  prompt_chars?: number;
  notes: string[];
  error: string | null;
  changes: ReviewChange[];
  summary: string;
  findings: Finding[];
  dropped?: { finding: Finding; reason: string; by: string }[];
  group?: string;
  effort?: Effort;
  options?: RunOptions;
  runs?: AgentRun[];
  stopped?: "budget" | "cancelled";
  thread?: string | null;
  rejected?: Finding[];
  followup?: {
    from: string;
    mode: "incremental" | "full";
    reason?: string;
    files: number;
    resolved: { finding: Finding; status: "fixed" | "outdated"; why: string }[];
    suppressed: number;
    duplicates: number;
  };
  memory_used?: { id: string; scope: string; tab_name: string }[];
  /** Only this member sees it: you, if you are reading this. */
  private_to?: string;
}

export interface ReviewSummary {
  id: string;
  title: string;
  state: ReviewState;
  created: number;
  model: string;
  group: string | null;
  findings: number;
  refs: string[];
  /** One per ref: which host each change is on. */
  providers?: ProviderId[];
  posted: number;
  tokens: number;
  /** Only the person looking sees it, until they post it. */
  private?: boolean;
}

export interface Estimate {
  tokens: { low: number; high: number };
  cost: { low: number; high: number } | null;
  ms: { low: number; high: number };
  basis: "history" | "mixed" | "static";
  runs: { node: string; agent: string; tokens: { low: number; high: number }; samples: number }[];
  group: string;
  effort: Effort;
  files: number;
  lines: number;
  agents: number;
}

export interface PostRequest {
  change: number;
  summary: string;
  findings: { id: string; body: string; suggestion?: string }[];
}

/** Server-sent events on /api/w/:ws/events. */
export type ServerEvent =
  | { event: "review"; data: ReviewSummary }
  | { event: "review.run"; data: RunEvent }
  | { event: "description"; data: { ref: string; state: string; updated_at: number; repos: string[] } }
  | { event: "limit.warning"; data: { key: string; used: number; limit: number; scope?: "team" | "member"; id?: string } }
  | { event: "ping"; data: Record<string, never> };

export type RunEvent =
  | { type: "node"; review: string; run: AgentRun }
  | { type: "tool"; review: string; node: string; tool: string; input: string; ms?: number; error?: boolean }
  | { type: "usage"; review: string; tokens: number; budget: number | null };

// ---------------------------------------------------------------- connectors and usage

export interface Capabilities {
  tools: boolean;
  json_schema: boolean;
  vision?: boolean;
  local: boolean;
}

export interface ConnectorItem {
  id: string;
  type: string;
  name: string;
  base_url?: string;
  has_key: boolean;
  extra?: Record<string, unknown>;
}

export interface Price {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

export interface UsageNow {
  tokens_today: { used: number; limit: number | null };
  reviews_today: { used: number; limit: number | null };
  cost_month_usd: { used: number; limit: number | null; unpriced: string[] };
  by_model: { model: string; input: number; output: number; cache_read: number; cache_write: number; runs: number; reviews: number; cost_usd: number | null }[];
}

// ---------------------------------------------------------------- memory

export interface MemoryTab {
  id: string;
  scope: string;
  name: string;
  position: number;
}

export interface MemoryEntry {
  id: string;
  tab: string;
  tab_name: string;
  scope: string;
  body: string;
  paths: string[];
  languages: string[];
  tags: string[];
  author: string | null;
  source: string;
  created: number;
  updated: number;
  last_used: number | null;
  use_count: number;
  review_by: number | null;
}

export interface MemoryProposal {
  id: string;
  scope: string;
  tab_name: string;
  body: string;
  paths: string[];
  languages: string[];
  tags: string[];
  source: string;
  evidence: { text: string; links: string[] };
  proposer: string;
  key: string | null;
  state: "pending" | "approved" | "dismissed";
  created: number;
  decided: number | null;
  decided_by: string | null;
  entry: string | null;
}
