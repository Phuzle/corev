import { EDITION } from "../edition";
import type { LayerName } from "./resolve";

// Every setting a policy can hold. The engine reads them through `resolve`, the
// run dialog shows them (disabled when locked), and the Policies page lists them.

export interface SettingDef {
  key: string;
  label: string;
  help: string;
  type: "boolean" | "number" | "string" | "enum" | "string[]";
  default: unknown;
  /**
   * How a lower layer's value combines with a higher one's:
   * override: lower wins · union: lists add up · append: text adds up ·
   * min: the smallest wins (a team can't raise an org's cap) ·
   * max: the largest wins (a repo can't lower an org's floor).
   */
  merge: "override" | "union" | "append" | "min" | "max";
  layers: LayerName[];
  options?: string[];
  min?: number;
  max?: number;
  integer?: boolean;
  nullable?: boolean;
  enterprise?: boolean;
  group: "review" | "memory" | "models" | "posting" | "limits" | "guardrails" | "data" | "capacity";
}

const ALL: LayerName[] = ["instance", "tenant", "team", "repo", "run"];
const ADMIN: LayerName[] = ["instance", "tenant", "team", "repo"];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

const defs: SettingDef[] = [
  // ---- review
  { key: "review.group", group: "review", label: "Agent group", help: "Which agent group runs.", type: "string", default: "standard", merge: "override", layers: ALL },
  { key: "review.agents.required", group: "review", label: "Agents that always run", help: "Added to every run, whatever group is picked.", type: "string[]", default: [], merge: "union", layers: ADMIN },
  { key: "review.agents.blocked", group: "review", label: "Agents that never run", help: "Removed from every run.", type: "string[]", default: [], merge: "union", layers: ADMIN },
  { key: "review.effort", group: "review", label: "Effort", help: "How hard agents think by default.", type: "enum", options: EFFORTS, default: "high", merge: "override", layers: ALL },
  { key: "review.effort.min", group: "review", label: "Lowest effort allowed", help: "A run can't go below this.", type: "enum", options: EFFORTS, default: "low", merge: "max", layers: ADMIN },
  { key: "review.effort.max", group: "review", label: "Highest effort allowed", help: "A run can't go above this.", type: "enum", options: EFFORTS, default: "max", merge: "min", layers: ADMIN },
  { key: "review.mode", group: "review", label: "Mode", help: "Review only, post after approval, or post automatically.", type: "enum", options: ["review", "approve", "autopost"], default: "review", merge: "override", layers: ALL },
  { key: "review.exclude_paths", group: "review", label: "Files to skip", help: "Globs left out of every review.", type: "string[]", default: [], merge: "union", layers: ALL },
  { key: "review.followup", group: "review", label: "Follow-up reviews", help: "After new commits, review only what changed since the last run (incremental) or the whole PR again (full). Earlier findings are re-checked either way.", type: "enum", options: ["incremental", "full"], default: "incremental", merge: "override", layers: ALL },
  { key: "review.reply_when_fixed", group: "review", label: "Reply when fixed", help: "Reply \"Looks fixed\" under corev's own earlier comment when a later run finds it fixed.", type: "boolean", default: false, merge: "override", layers: ADMIN },
  { key: "review.describe", group: "review", label: "Suggest PR descriptions", help: "Check the PR title and description against the code and suggest better ones.", type: "boolean", default: true, merge: "override", layers: ALL },
  { key: "review.edit_description", group: "review", label: "Allow Apply to PR", help: "Let corev change a PR's description: a suggestion someone applies, or its own part of the text. The only edit corev makes to a PR.", type: "boolean", default: false, merge: "override", layers: ADMIN },
  { key: "review.auto_description", group: "review", label: "Allow automatic PR descriptions", help: "Let a repo's setting write corev's part of a PR description with nobody approving it. Needs Allow Apply to PR too.", type: "boolean", default: false, merge: "override", layers: ADMIN },
  { key: "review.act_as_self", group: "review", label: "Review as yourself", help: "Let people approve, request changes, comment, reply and resolve threads from corev, with their own GitHub account. corev's agents never do.", type: "boolean", default: true, merge: "override", layers: ADMIN },
  { key: "repos.auto_setup", group: "review", label: "Set up new repos", help: "When corev first sees a repo, detect its stack and apply (or suggest) agents and skills.", type: "enum", options: ["apply", "suggest", "off"], default: EDITION === "personal" ? "apply" : "suggest", merge: "override", layers: ADMIN },
  { key: "review.instructions", group: "review", label: "Extra instructions", help: "Added to every agent's instructions; each layer's text adds to the one above.", type: "string", default: "", merge: "append", layers: ADMIN },

  // ---- CI-aware reviews (§4a)
  { key: "ci.wait", group: "review", label: "Wait for CI", help: "Start triggered reviews when the head commit's checks finish. Manual runs wait only when the run dialog's box is ticked.", type: "enum", options: ["off", "wait"], default: "wait", merge: "override", layers: ALL },
  { key: "ci.wait_timeout_min", group: "review", label: "Wait for CI at most (minutes)", help: "Then the review starts with the checks that finished.", type: "number", min: 1, max: 240, integer: true, default: 30, merge: "min", layers: ALL },
  { key: "ci.known_failing_after", group: "review", label: "Known failing after (base runs)", help: "A check that failed on this many of the base branch's latest commits is known failing.", type: "number", min: 1, max: 20, integer: true, default: 3, merge: "override", layers: ADMIN },
  { key: "ci.skip_known_failing", group: "review", label: "Skip known-failing checks", help: "Don't wait for checks that already fail on the base branch, and don't blame the PR for them.", type: "boolean", default: true, merge: "override", layers: ADMIN },
  { key: "ci.fail_jobs", group: "review", label: "Let CI fail jobs on findings", help: "Off until you turn it on. On: `corev review --fail-on` exits 1 on findings at or over that severity, which fails the CI job. Off: the review still runs and prints its findings, and the job passes.", type: "boolean", default: false, merge: "override", layers: ADMIN },
  { key: "ci.post_suggestions", group: "review", label: "Post CI suggestions", help: "The CI doctor's suggestions go in their own PR comment: with the review, only from the CI tab, or never.", type: "enum", options: ["with_review", "manual", "off"], default: "with_review", merge: "override", layers: ADMIN },

  // ---- memory
  { key: "memory.enabled", group: "memory", label: "Use memory", help: "Give agents the workspace and repo notes that match the changed files.", type: "boolean", default: true, merge: "override", layers: ALL },
  { key: "memory.budget_tokens", group: "memory", label: "Memory per scope (tokens)", help: "How much of each scope's notes a run may use.", type: "number", min: 0, max: 20000, integer: true, default: 1500, merge: "min", layers: ADMIN },
  { key: "memory.auto_accept", group: "memory", label: "Accept proposals automatically", help: "Save notes corev proposes without waiting for approval.", type: "boolean", default: false, merge: "override", layers: ["instance", "tenant"] },

  // ---- models
  { key: "models.local_only", group: "models", label: "Local models only", help: "Code never leaves the machine: only connectors marked local may run.", type: "boolean", default: false, merge: "override", layers: ADMIN },
  { key: "models.allowed_connectors", group: "models", label: "Allowed connectors", help: "Empty: any connector.", type: "string[]", default: [], merge: "override", layers: ADMIN },
  { key: "models.openrouter_prices", group: "models", label: "Prices from OpenRouter", help: "Fill in model prices from openrouter.ai's public list, asked about once a day. The request says nothing about this corev or its models. Off: only prices you type, and the few corev knows.", type: "boolean", default: true, merge: "override", layers: ["instance"] },
  { key: "models.default", group: "models", label: "Default model", help: "connector/model used when an agent doesn't name one.", type: "string", default: "", merge: "override", layers: ["instance", "tenant", "team", "repo"] },

  // ---- posting
  { key: "posting.enabled", group: "posting", label: "Posting allowed", help: "Whether reviews may be posted to the PR at all.", type: "boolean", default: true, merge: "override", layers: ADMIN },
  { key: "posting.autopost_allowed", group: "posting", label: "Auto-post allowed", help: "Whether a run may post without a human approving it.", type: "boolean", default: false, merge: "override", layers: ADMIN },
  { key: "posting.min_severity", group: "posting", label: "Lowest severity to post", help: "Findings below this stay in corev.", type: "enum", options: ["nit", "minor", "major", "critical"], default: "nit", merge: "max", layers: ALL },
  { key: "mcp.post_review", group: "posting", label: "MCP clients may post reviews", help: "Lists corev's post_review tool to MCP clients (Claude Code, Cursor…). The member still needs review.post, and the client asks before each call.", type: "boolean", default: false, merge: "override", layers: ["instance", "tenant", "team"] },
  { key: "mcp.apply_description", group: "posting", label: "MCP clients may change PR descriptions", help: "Lists corev's apply_description tool to MCP clients. The member still needs review.edit_description, and the review.edit_description policy must be on.", type: "boolean", default: false, merge: "override", layers: ["instance", "tenant", "team"] },
  { key: "posting.max_comments", group: "posting", label: "Most comments per PR", help: "Extra findings go into the summary.", type: "number", min: 1, max: 500, integer: true, default: 50, merge: "min", layers: ALL },

  // ---- limits (null: no limit)
  { key: "limits.daily_tokens", group: "limits", label: "Tokens per day", help: "Runs stop when reached; a warning at 80%.", type: "number", min: 0, integer: true, nullable: true, default: null, merge: "min", layers: ["instance", "tenant", "team"] },
  { key: "limits.monthly_cost_usd", group: "limits", label: "Cost per month (USD)", help: "Estimated from model prices.", type: "number", min: 0, nullable: true, default: null, merge: "min", layers: ["instance", "tenant", "team"] },
  { key: "limits.reviews_per_day", group: "limits", label: "Reviews per day", help: "", type: "number", min: 0, integer: true, nullable: true, default: null, merge: "min", layers: ["instance", "tenant", "team"] },
  { key: "limits.run_budget_tokens", group: "limits", label: "Token budget per run", help: "A run stops at this many tokens.", type: "number", min: 1000, integer: true, nullable: true, default: null, merge: "min", layers: ALL },
  { key: "limits.max_files", group: "limits", label: "Largest PR (files)", help: "", type: "number", min: 1, integer: true, default: 2000, merge: "min", layers: ADMIN },
  { key: "limits.max_bundle", group: "limits", label: "Changes per bundle", help: "", type: "number", min: 1, max: 20, integer: true, default: 6, merge: "min", layers: ADMIN },
  { key: "limits.max_agents", group: "limits", label: "Agents per run", help: "Including fan-out copies.", type: "number", min: 1, max: 200, integer: true, default: 24, merge: "min", layers: ADMIN },
  { key: "limits.concurrent_reviews", group: "limits", label: "Reviews at once", help: "Per tenant; more wait in the queue.", type: "number", min: 1, max: 100, integer: true, default: 2, merge: "min", layers: ["instance", "tenant"] },
  { key: "limits.concurrent_model_calls", group: "limits", label: "Model calls at once", help: "Per tenant, within the instance's concurrency.", type: "number", min: 1, max: 1000, integer: true, default: 8, merge: "min", layers: ["instance", "tenant"] },
  { key: "limits.concurrent_sandboxes", group: "limits", label: "Sandboxes at once", help: "Per tenant: git, gh and other subprocesses.", type: "number", min: 1, max: 1000, integer: true, default: 4, merge: "min", layers: ["instance", "tenant"] },

  // ---- guardrails
  { key: "guardrails.redact_secrets", group: "guardrails", label: "Redact secrets", help: "Mask keys, tokens and private keys before anything reaches a model.", type: "boolean", default: true, merge: "override", layers: ADMIN },
  { key: "guardrails.redact_emails", group: "guardrails", label: "Redact email addresses", help: "", type: "boolean", default: false, merge: "override", layers: ADMIN },
  { key: "guardrails.redact_patterns", group: "guardrails", label: "Also redact", help: "Regexes for your own secret formats, masked like built-in ones.", type: "string[]", default: [], merge: "union", layers: ADMIN },
  { key: "guardrails.never_send_paths", group: "guardrails", label: "Never send these files", help: "Globs never read or sent to a model, on top of the built-in list (.env files, keys, certificates, credential files).", type: "string[]", default: [], merge: "union", layers: ADMIN },
  { key: "guardrails.forbidden_suggestions", group: "guardrails", label: "Forbidden suggestions", help: "Regexes; findings whose suggestion matches are dropped.", type: "string[]", default: [], merge: "union", layers: ADMIN },
  { key: "guardrails.outbound_allow_private", group: "guardrails", label: "Allow private addresses", help: "Let connectors, git hosts and webhooks reach loopback and private networks (a local Ollama, a self-hosted Gitea). Cloud metadata addresses are always refused.", type: "boolean", default: EDITION === "personal", merge: "override", layers: ["instance"] },
  { key: "guardrails.outbound_private_ranges", group: "guardrails", label: "Private ranges allowed", help: "CIDRs to allow when private addresses are otherwise refused, e.g. 10.20.0.0/16.", type: "string[]", default: [], merge: "override", layers: ["instance"] },
  { key: "guardrails.outbound_allow_http", group: "guardrails", label: "Allow plain http", help: "Let connectors, git hosts and webhooks use http:// URLs.", type: "boolean", default: EDITION === "personal", merge: "override", layers: ["instance"] },
  { key: "repos.local_paths", group: "guardrails", label: "Local repo folders", help: "Folders on the server (absolute paths) under which organizations may add and review local git repos. Empty: local repos are off.", type: "string[]", default: [], merge: "override", layers: ["instance"], enterprise: true },
  { key: "skills.sources", group: "guardrails", label: "Skill sources", help: EDITION === "personal" ? "Where third-party skills can come from: any git repo, private server or import, or the marketplace only." : "Where third-party skills can come from: any git repo, private server or import; only sources an admin approved; or the marketplace only.", type: "enum", options: EDITION === "personal" ? ["any", "marketplace"] : ["any", "approved", "marketplace"], default: EDITION === "personal" ? "any" : "approved", merge: "override", layers: ["instance", "tenant"] },
  { key: "skills.require_approval", group: "guardrails", label: "Admins turn on third-party skills", help: "A new third-party skill, and each update to one, stays off until an admin approves it.", type: "boolean", default: true, merge: "override", layers: ["instance", "tenant"], enterprise: true },
  { key: "skills.publish_public", group: "guardrails", label: "Publish skills to public registries", help: "Let people open a pull request that publishes one of this workspace's skills to corev-skills, from their own GitHub account. Anyone can read a published skill.", type: "boolean", default: EDITION === "personal", merge: "override", layers: ["instance", "tenant"] },
  { key: "guardrails.repo_scope", group: "guardrails", label: "Repositories allowed", help: "Owners or owner/repo patterns; empty: any.", type: "string[]", default: [], merge: "override", layers: ["instance", "tenant", "team"] },

  // ---- data
  { key: "data.retention_days", group: "data", label: "Keep reviews for (days)", help: "Once a day, corev deletes older reviews with their diffs, findings and agent runs. Usage totals stay. It keeps a review that isn't finished, waits for your approval to post, is in a PR group or has a linked issue. Empty: keep everything.", type: "number", min: 1, integer: true, nullable: true, default: null, merge: "min", layers: ["instance", "tenant"] },
  { key: "data.audit_retention_days", group: "data", label: "Keep audit logs for (days)", help: "Once a day, corev deletes older audit log entries. At least 90. Empty: keep everything.", type: "number", min: 90, integer: true, nullable: true, default: null, merge: "min", layers: ["instance", "tenant"] },
  { key: "data.store_code", group: "data", label: "Store code with reviews", help: "Off: keep findings only, without diffs or file contents.", type: "boolean", default: true, merge: "override", layers: ["instance", "tenant"] },

  // ---- capacity (instance only; also settable by flags and env)
  { key: "capacity.workers", group: "capacity", label: "Workers", help: "Tenant worker processes alive at once.", type: "number", min: 1, max: 1000, integer: true, default: 8, merge: "override", layers: ["instance"] },
  { key: "capacity.concurrency", group: "capacity", label: "Model calls at once", help: "Across the whole instance.", type: "number", min: 1, max: 10_000, integer: true, default: 16, merge: "override", layers: ["instance"] },
  { key: "capacity.sandboxes", group: "capacity", label: "Sandboxes at once", help: "Subprocesses (git, gh, glab, clones) across the instance.", type: "number", min: 1, max: 10_000, integer: true, default: 8, merge: "override", layers: ["instance"] },
];

export const SETTINGS: Record<string, SettingDef> = Object.fromEntries(defs.map((d) => [d.key, d as SettingDef]));
