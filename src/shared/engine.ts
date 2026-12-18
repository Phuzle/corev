// Payload types for the review engine area (agents, groups, skills), shared by
// the server and the web app. Like api.ts: no imports, no runtime code.

// ---------------------------------------------------------------- agents

/** Per agent, over the last `days` days of runs. */
export interface AgentStats {
  runs: number;
  failed: number;
  findings: number;
  kept: number;
  tokens: number;
  ms: number;
  /** USD, or null when one of the models used has no known price. */
  cost_usd: number | null;
  last: number | null;
}

export interface ModelPrice {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

export interface AgentStatsResponse {
  days: number;
  agents: Record<string, AgentStats>;
  /** Price per million tokens for every model seen in the runs; null when unknown. */
  prices: Record<string, ModelPrice | null>;
  /** Built-in agents and groups this workspace has edited (DELETE resets them). */
  edited: { agents: string[]; groups: string[] };
}

// ---------------------------------------------------------------- skills

export type SkillKindId = "review" | "language";
export type SkillDefaultMode = "on" | "off" | "auto";

/** A skill's state in the marketplace (corev-skills index.json). */
export interface SkillMarketState {
  publisher_name: string;
  verified: boolean;
  author: string;
  licence: string;
  checksum: string;
  preinstalled: boolean;
  default_on: boolean;
  status: "active" | "deprecated" | "revoked";
  /** Why it is deprecated or revoked. */
  reason: string | null;
}

export interface SkillItem {
  name: string;
  description: string;
  kind: SkillKindId;
  languages: string[];
  paths: string[];
  agents: string[];
  default: SkillDefaultMode;
  version: number;
  /** "tenant" when this workspace wrote or imported it (including an edited copy of a built-in). */
  source: "builtin" | "tenant";
  /** The library name: `name` for Phuzle's and the workspace's own skills, `publisher/name` for others. */
  ref: string;
  /** The marketplace publisher (`phuzle` for built-ins); null for the workspace's own. */
  publisher: string | null;
  /** The marketplace's state, the same for everyone; null for the workspace's own skills and forks. */
  market: SkillMarketState | null;
  /** A tenant skill saved on purpose as a fork of the built-in of its name: it replaces that built-in; deleting it restores the built-in. */
  forks_builtin: boolean;
  /** A tenant skill with a built-in's name that isn't a fork: reviews keep the built-in until it is renamed or saved as a fork. */
  clashes_builtin: boolean;
  /** Off means reviews in this workspace never attach it. */
  enabled: boolean;
  /** What decided `enabled`: a revoked skill, a locked policy, the workspace's choice, or the default. */
  enabled_because: "revoked" | "locked" | "workspace" | "default";
  /** The version this workspace pinned, if any. */
  pinned_version: number | null;
  /** Other files of the skill (built-ins only), e.g. references/owasp.md. */
  files: string[];
  /** Where a tenant skill came from: written here, or the format it was imported from. */
  origin: SkillOrigin | null;
  updated: number | null;
  updated_by: string | null;
}

export type SkillOrigin = "editor" | "skill" | "cursor" | "agents" | "claude" | "rules";

export interface SkillsResponse {
  skills: SkillItem[];
}

export interface SkillDetail extends SkillItem {
  /** The whole SKILL.md: frontmatter and body. */
  text: string;
  body: string;
  /** Frontmatter keys corev doesn't use, kept as written. */
  extra: Record<string, unknown>;
  /** The shipped SKILL.md when this tenant skill replaces a built-in. */
  builtin_text: string | null;
}

/** What an import would save. Nothing is stored until the SKILL.md is saved with PUT skills/:name. */
export interface SkillImportPreview {
  /** The format the text was read as. */
  format: SkillOrigin;
  /** The SKILL.md that would be saved (converted for rules files). */
  text: string;
  /** Parsed frontmatter, or null when `problems` is not empty. */
  skill: Pick<SkillItem, "name" | "description" | "kind" | "languages" | "paths" | "agents" | "default" | "version"> | null;
  problems: string[];
  /** Notes on the conversion, e.g. "alwaysApply: true became default: on". */
  notes: string[];
  /** A skill with this name already exists here: "tenant" (would be replaced) or "builtin" (would be customised). */
  exists: "builtin" | "tenant" | null;
}

export interface SkillRouteResult {
  skills: { name: string; reason: "picked" | "on" | "path" | "language" | "untriggered"; files: string[] }[];
}
