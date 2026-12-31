import type { Effort, Usage } from "../connectors";
import type { Anchor, Side } from "../diff";
import type { LanguageId } from "./languages";

// Shared shapes for the review engine: agents, groups (DAGs of tasks), run
// options, findings and the events a run streams.

export const SEVERITIES = ["critical", "major", "minor", "nit"] as const;
export const CATEGORIES = ["bug", "security", "performance", "reliability", "maintainability", "tests", "docs", "style"] as const;
export type Severity = (typeof SEVERITIES)[number];
export type Category = (typeof CATEGORIES)[number];

export const TOOL_NAMES = ["list_changed_files", "get_diff", "read_file", "search", "read_skill"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export interface AgentDef {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  /** Bumped when a built-in's prompt changes, so an edited copy can be offered the update. */
  version: number;
  /** The agent's role: what it looks for and how it judges. */
  instructions: string;
  /** "connector/model"; empty means the workspace default. */
  model: string;
  /** Empty means the run's effort. */
  effort: Effort | "";
  /** Categories it reports. Empty: any. */
  focus: Category[];
  /** Only these languages' files are routed to it. Empty: any. */
  languages: LanguageId[];
  /** Only files matching these globs are routed to it. Empty: any. */
  paths: string[];
  /** Skill names attached to every run of this agent (on top of auto-attached ones). */
  skills: string[];
  tools: ToolName[];
  /** single: one copy sees all its files. chunk: one copy per chunk of files, at most `max`. */
  fanout: { mode: "single" } | { mode: "chunk"; max: number };
  enabled: boolean;
}

export const TASKS = ["plan", "review", "router", "verify", "summarize", "ci"] as const;
export type Task = (typeof TASKS)[number];

export interface GroupNode {
  id: string;
  task: Task;
  /** The agent that does the task. Routers have none: they spawn language agents. */
  agent?: string;
  /** Nodes whose output this one needs. */
  after: string[];
}

export interface GroupDef {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  version: number;
  /** Effort used when neither the run nor the agent sets one. */
  effort?: Effort;
  nodes: GroupNode[];
}

/** Options picked in the run dialog, before policies are applied. */
export interface RunOptions {
  group?: string;
  /** Run exactly these agents (a custom set) instead of the group's review agents. */
  agents?: string[];
  effort?: Effort;
  /** "connector/model" for every agent that doesn't name its own. */
  model?: string;
  include?: string[];
  exclude?: string[];
  mode?: "review" | "approve" | "autopost";
  budget_tokens?: number;
  /** Free text for this run only, e.g. "focus on the migration". */
  notes?: string;
  /** Skill names attached for this run only. */
  skills?: string[];
  /** Ignore earlier runs on the same PR. */
  fresh?: boolean;
  /** Suggest a better PR title and description. Default: on for groups with a plan step. */
  describe?: boolean;
  /** Wait for the head commit's CI before reviewing (the run dialog's box). Unset: policy ci.wait for triggered runs, no wait for manual ones. */
  ci_wait?: boolean;
  /** What started the run when it wasn't a person: poll, webhook, comment, label. */
  trigger?: string;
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
  snippet: Anchor["snippet"];
  line_pair?: Anchor["line_pair"];
  /** Agents that reported it (several after merging duplicates). */
  agents: string[];
  /** Verifier notes, when a verifier changed or questioned it. */
  verified?: { by: string[]; note?: string };
  /** Memory entries the agent said it relied on. */
  memory?: string[];
  /** Set by a person: rejected findings (with the reason) aren't raised again on this PR. */
  state?: "open" | "accepted" | "rejected" | "posted";
  reason?: string;
  /** From an earlier run of this PR: what happened to it at this head. */
  carried?: { from: string; status: "still_present" | "unknown" };
}

export type NodeState = "queued" | "running" | "done" | "failed" | "skipped";

export interface AgentRun {
  /** Node id, plus `#n` for fan-out copies and `lang-<id>` for router children. */
  node: string;
  agent: string;
  task: Task;
  state: NodeState;
  model: string;
  started?: number;
  finished?: number;
  usage: Usage;
  /** USD, fixed when its review finished, at the prices of that day. */
  cost_usd?: number | null;
  tool_calls: number;
  findings: number;
  files: number;
  /** Changed lines in its files. */
  lines: number;
  languages: string[];
  effort: string;
  error?: string;
  /** Why it was skipped, or what it was told (plan focus). */
  note?: string;
}

export type RunEvent =
  | { type: "node"; review: string; run: AgentRun }
  | { type: "tool"; review: string; node: string; tool: string; input: string; ms?: number; error?: boolean }
  | { type: "usage"; review: string; tokens: number; budget: number | null };
