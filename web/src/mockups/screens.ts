import { type ComponentType, lazy, type LazyExoticComponent } from "react";
import type { Edition } from "./data";

export interface ScreenDef {
  id: string;
  title: string;
  group: string;
  description: string;
  /** Only exists in this edition. */
  edition?: Edition;
  /** "app" renders inside the shell; "bare" is full-page (sign-in, site, brand). */
  chrome: "app" | "bare";
  /** Breadcrumb trail inside the app (the tenant is added in front). */
  crumbs?: { label: string; to?: string; params?: Record<string, string> }[];
  /** Sidebar item to highlight. */
  nav?: string;
  Component: LazyExoticComponent<ComponentType>;
}

const s = (def: Omit<ScreenDef, "Component">, load: () => Promise<{ default: ComponentType }>): ScreenDef => ({ ...def, Component: lazy(load) });

export const screens: ScreenDef[] = [
  s({ id: "brand", title: "Brand", group: "Brand & site", description: "The final mark, logo D in Ember: sizes, colours, app icon, favicon, OG image, README header and how to use it.", chrome: "bare" }, () => import("./screens/brand")),
  s({ id: "site", title: "corev.phuzle.com", group: "Brand & site", description: "Home page: landing, features, editions, install (coming soon).", chrome: "bare" }, () => import("./screens/site")),

  s({ id: "site-skills", title: "corev.phuzle.com/skills", group: "Brand & site", description: "Skill marketplace on the website: search, filters and a grid of skills.", chrome: "bare" }, () => import("./screens/site-skills")),
  s({ id: "site-skill", title: "corev.phuzle.com/skills/webhook-delivery", group: "Brand & site", description: "One skill: rendered SKILL.md, versions, evals, Install in corev and the CLI command.", chrome: "bare" }, () => import("./screens/site-skill")),
  s({ id: "site-publish", title: "Publish a skill", group: "Brand & site", description: "How to publish by pull request to phuzle/corev-skills.", chrome: "bare" }, () => import("./screens/site-publish")),

  s({ id: "signin", title: "Sign in", group: "Sign-in", description: "GitHub, GitLab, Slack, OIDC and email link, plus the link-sent state.", edition: "enterprise", chrome: "bare" }, () => import("./screens/signin")),
  s({ id: "unlock", title: "Unlock", group: "Sign-in", description: "Passphrase unlock after a restart or auto-lock.", edition: "personal", chrome: "bare" }, () => import("./screens/unlock")),

  s({ id: "queue", title: "Queue", group: "Reviews", description: "PRs waiting across every host, live per-agent lanes, recent results.", chrome: "app", crumbs: [{ label: "Queue" }], nav: "queue" }, () => import("./screens/queue")),
  s({ id: "new-review", title: "New review dialog", group: "Reviews", description: "Agents, effort, model, files, mode and budget, with policy-locked options.", chrome: "app", crumbs: [{ label: "Queue", to: "queue" }, { label: "New review" }], nav: "queue" }, () => import("./screens/new-review")),
  s({ id: "review", title: "Review", group: "Reviews", description: "Cost header, agent timeline, findings, files with inline findings, summary, agent log, post panel.", chrome: "app", crumbs: [{ label: "Queue", to: "queue" }, { label: "acme/payments#482" }], nav: "review" }, () => import("./screens/review")),
  s({ id: "review-followup", title: "Follow-up review", group: "Reviews", description: "One thread per PR with run history: new-commits banner, earlier findings fixed, still present or outdated, rejected findings remembered.", chrome: "app", crumbs: [{ label: "Queue", to: "queue" }, { label: "acme/payments#482", to: "review" }, { label: "Run 3" }], nav: "review" }, () => import("./screens/review-followup")),
  s({ id: "rerun", title: "Rerun with edits", group: "Reviews", description: "The run dialog prefilled from a past run, with changed-option badges and notes; rerun one agent, selected files, or re-check a finding.", chrome: "app", crumbs: [{ label: "Queue", to: "queue" }, { label: "acme/payments#482", to: "review" }, { label: "Rerun" }], nav: "review" }, () => import("./screens/rerun")),
  s({ id: "pr-description", title: "PR description suggestion", group: "Reviews", description: "Summary tab: current vs suggested title and description as an editable diff, mismatch callouts, post or apply.", chrome: "app", crumbs: [{ label: "Queue", to: "queue" }, { label: "acme/payments#482", to: "review" }, { label: "Summary" }], nav: "review" }, () => import("./screens/pr-description")),

  s({ id: "agents", title: "Agents", group: "Review engine", description: "Built-in, language and custom agents.", chrome: "app", crumbs: [{ label: "Agents" }], nav: "agents" }, () => import("./screens/agents")),
  s({ id: "agent-editor", title: "Agent editor", group: "Review engine", description: "Prompt, model, routing, skills, tools, fan-out, try on a PR.", chrome: "app", crumbs: [{ label: "Agents", to: "agents" }, { label: "Security" }], nav: "agents" }, () => import("./screens/agent-editor")),
  s({ id: "groups", title: "Agent groups", group: "Review engine", description: "Flow editor: stages as columns, language router, verify and summarize nodes.", chrome: "app", crumbs: [{ label: "Agent groups" }], nav: "groups" }, () => import("./screens/groups")),
  s({ id: "agent-history", title: "Agent run history", group: "Review engine", description: "Tokens, duration, cost, findings kept and failures over time, with filters and model or prompt change markers.", chrome: "app", crumbs: [{ label: "Agents", to: "agents" }, { label: "Security", to: "agent-editor" }, { label: "History" }], nav: "agents" }, () => import("./screens/agent-history")),
  s({ id: "group-history", title: "Group run history", group: "Review engine", description: "The same history for a whole agent group, run by run.", chrome: "app", crumbs: [{ label: "Agent groups", to: "groups" }, { label: "Group history" }], nav: "groups" }, () => import("./screens/agent-history")),
  s({ id: "skills", title: "Skills", group: "Review engine", description: "Built-in library, your skills and repo skills.", chrome: "app", crumbs: [{ label: "Skills" }], nav: "skills" }, () => import("./screens/skills")),
  s({ id: "skill-editor", title: "Skill editor", group: "Review engine", description: "SKILL.md editor with markdown preview.", chrome: "app", crumbs: [{ label: "Skills", to: "skills" }, { label: "statechart" }], nav: "skills" }, () => import("./screens/skill-editor")),
  s({ id: "memory", title: "Memory", group: "Review engine", description: "Notes every review starts with, per workspace or org, team and repo, in tabs people name; size meter and stale flags.", chrome: "app", crumbs: [{ label: "Memory" }], nav: "memory" }, () => import("./screens/memory")),
  s({ id: "memory-proposals", title: "Memory proposals", group: "Review engine", description: "Entries corev suggests from rejected findings, the repo profile or Cori, with Approve, Edit or Dismiss.", chrome: "app", crumbs: [{ label: "Memory", to: "memory" }, { label: "Proposals" }], nav: "memory" }, () => import("./screens/memory")),
  s({ id: "memory-empty", title: "Memory: empty scope", group: "Review engine", description: "A scope with no tabs or entries yet.", chrome: "app", crumbs: [{ label: "Memory" }], nav: "memory" }, () => import("./screens/memory")),
  s({ id: "memory-viewonly", title: "Memory: view only", group: "Review engine", description: "Enterprise permission states: a member who can view but not edit, and one who can edit but not approve proposals.", edition: "enterprise", chrome: "app", crumbs: [{ label: "Memory" }], nav: "memory" }, () => import("./screens/memory")),

  s({ id: "skill-market", title: "Skill marketplace", group: "Skills", description: "Browse and search the registry: author, version, licence, languages, installs, verified badge.", chrome: "app", crumbs: [{ label: "Skills", to: "skills" }, { label: "Marketplace" }], nav: "skills" }, () => import("./screens/skills")),
  s({ id: "market-skill", title: "Marketplace skill", group: "Skills", description: "SKILL.md preview, versions, changelog, evals; install and pin a version.", chrome: "app", crumbs: [{ label: "Skills", to: "skills" }, { label: "Marketplace", to: "skill-market" }, { label: "webhook-delivery" }], nav: "skills" }, () => import("./screens/market-skill")),
  s({ id: "skill-update", title: "Update with diff", group: "Skills", description: "Update an installed skill after reading what changed, file by file.", chrome: "app", crumbs: [{ label: "Skills", to: "skills" }, { label: "Marketplace", to: "skill-market" }, { label: "webhook-delivery" }], nav: "skills" }, () => import("./screens/market-skill")),
  s({ id: "skill-registries", title: "Skill registries", group: "Skills", description: "Public and private git registries, and the approved-registries-only lock.", chrome: "app", crumbs: [{ label: "Skills", to: "skills" }, { label: "Marketplace", to: "skill-market" }, { label: "Registries" }], nav: "skills" }, () => import("./screens/skills")),
  s({ id: "skill-import", title: "Import skills", group: "Skills", description: "From a git URL, a zip or folder, or a pasted SKILL.md; each ends in a preview.", chrome: "app", crumbs: [{ label: "Skills", to: "skills" }, { label: "Import" }], nav: "skills" }, () => import("./screens/skill-import")),
  s({ id: "skill-convert", title: "Convert rules to skills", group: "Skills", description: "Cursor rules, AGENTS.md, CLAUDE.md, Copilot, Windsurf and Cline, with the inferred frontmatter to edit.", chrome: "app", crumbs: [{ label: "Skills", to: "skills" }, { label: "Import" }], nav: "skills" }, () => import("./screens/skill-import")),
  s({ id: "skill-drop", title: "Drop to import", group: "Skills", description: "Full-page drop zone while dragging a folder, zip or .md over the Skills page.", chrome: "app", crumbs: [{ label: "Skills" }], nav: "skills" }, () => import("./screens/skills")),
  s({ id: "new-review-drop", title: "Skill dropped on a run", group: "Skills", description: "The New review dialog with a dropped skill attached to this run only.", chrome: "app", crumbs: [{ label: "Queue", to: "queue" }, { label: "New review" }], nav: "queue" }, () => import("./screens/new-review-drop")),
  s({ id: "skill-install", title: "Install review", group: "Skills", description: "corev's security and unslop agents check an imported skill before it can be enabled.", chrome: "app", crumbs: [{ label: "Skills", to: "skills" }, { label: "Install review" }], nav: "skills" }, () => import("./screens/skill-install-review")),
  s({ id: "skill-transfer", title: "Export & transfer", group: "Skills", description: "Select skills, export a zip, or copy them to another workspace through the browser.", chrome: "app", crumbs: [{ label: "Skills", to: "skills" }, { label: "Export" }], nav: "skills" }, () => import("./screens/skill-transfer")),
  s({ id: "skill-publish", title: "Publish a skill", group: "Skills", description: "From a library skill: checks, version, licence, category, changelog, eval fixtures, then a PR to phuzle/corev-skills.", chrome: "app", crumbs: [{ label: "Skills", to: "skills" }, { label: "acme-money", to: "skill-editor", params: { skill: "acme-money" } }, { label: "Publish" }], nav: "skills" }, () => import("./screens/skill-publish")),
  s({ id: "skill-publish-blocked", title: "Publish blocked by admin", group: "Skills", description: "Enterprise: publishing to a public registry is turned off by an org policy.", edition: "enterprise", chrome: "app", crumbs: [{ label: "Skills", to: "skills" }, { label: "acme-money", to: "skill-editor", params: { skill: "acme-money" } }, { label: "Publish" }], nav: "skills" }, () => import("./screens/skill-publish")),

  s({ id: "connectors", title: "Connectors", group: "Connections", description: "Models and git hosts, capability badges, test buttons.", chrome: "app", crumbs: [{ label: "Connectors" }], nav: "connectors" }, () => import("./screens/connectors")),
  s({ id: "repos", title: "Repositories", group: "Connections", description: "Per-repo defaults, triggers and exclusions.", chrome: "app", crumbs: [{ label: "Repositories" }], nav: "repos" }, () => import("./screens/repos")),
  s({ id: "repo-setup", title: "Repo setup", group: "Connections", description: "Stack recognition when corev first sees a repo: detected stack with brand marks, and an editable proposed setup.", chrome: "app", crumbs: [{ label: "Repositories", to: "repos" }, { label: "acme/web" }, { label: "Setup" }], nav: "repos" }, () => import("./screens/repo-setup")),
  s({ id: "repo-setup-update", title: "Repo setup: new since last time", group: "Connections", description: "A later change (Prisma added in packages/api) arrives as a suggestion card; locked policies win.", chrome: "app", crumbs: [{ label: "Repositories", to: "repos" }, { label: "acme/web" }, { label: "Setup" }], nav: "repos" }, () => import("./screens/repo-setup")),
  s({ id: "integrations", title: "Integrations", group: "Connections", description: "Chat, issue trackers, SMTP, webhooks, CI and MCP.", chrome: "app", crumbs: [{ label: "Integrations" }], nav: "integrations" }, () => import("./screens/integrations")),

  s({ id: "policies", title: "Policies", group: "Governance", description: "Layers, defaults and locks, and where each value came from.", chrome: "app", crumbs: [{ label: "Policies" }], nav: "policies" }, () => import("./screens/policies")),
  s({ id: "limits", title: "Limits & guardrails", group: "Governance", description: "Budget meters, limits, redaction, never-send paths, posting rules.", chrome: "app", crumbs: [{ label: "Limits & guardrails" }], nav: "limits" }, () => import("./screens/limits")),
  s({ id: "alerts", title: "Alerts", group: "Governance", description: "Subscriptions by event and channel, and the delivery log.", chrome: "app", crumbs: [{ label: "Alerts" }], nav: "alerts" }, () => import("./screens/alerts")),
  s({ id: "usage", title: "Usage", group: "Governance", description: "Cost, tokens and reviews over time, by model, agent and repo.", chrome: "app", crumbs: [{ label: "Usage" }], nav: "usage" }, () => import("./screens/usage")),
  s({ id: "settings", title: "Settings", group: "Governance", description: "Workspace or instance settings, security, data, about.", chrome: "app", crumbs: [{ label: "Settings" }], nav: "settings" }, () => import("./screens/settings")),

  s({ id: "drop-anywhere", title: "Drop or paste anywhere", group: "Across the app", description: "A full-page overlay that names what it recognised (PR links, a skill, a patch, a repo, a corev export) and what will happen.", chrome: "app", crumbs: [{ label: "Queue" }], nav: "queue" }, () => import("./screens/drop-anywhere")),
  s({ id: "cori", title: "Cori, the in-app helper", group: "Across the app", description: "⌘J side panel: updates since last visit, action cards that open a prefilled run or a skill draft, a question, a refusal.", chrome: "app", crumbs: [{ label: "Queue" }], nav: "queue" }, () => import("./screens/cori")),
  s({ id: "cori-off", title: "Cori not set up", group: "Across the app", description: "The panel when Cori is off or has no model: an empty state that links to setting it up.", chrome: "app", crumbs: [{ label: "Queue" }], nav: "queue" }, () => import("./screens/cori")),
  s({ id: "cori-settings", title: "Cori settings", group: "Across the app", description: "Name, avatar, model and on/off for the in-app helper.", chrome: "app", crumbs: [{ label: "Settings", to: "settings" }, { label: "Cori" }], nav: "settings" }, () => import("./screens/cori-settings")),

  s({ id: "members", title: "Members", group: "Enterprise admin", description: "People, roles, teams and identities.", edition: "enterprise", chrome: "app", crumbs: [{ label: "Organization" }, { label: "Members" }], nav: "members" }, () => import("./screens/enterprise/members")),
  s({ id: "teams", title: "Teams", group: "Enterprise admin", description: "Repo scopes, allowed groups and connectors, budgets.", edition: "enterprise", chrome: "app", crumbs: [{ label: "Organization" }, { label: "Teams" }], nav: "teams" }, () => import("./screens/enterprise/teams")),
  s({ id: "roles", title: "Roles", group: "Enterprise admin", description: "Permission matrix for the five org roles.", edition: "enterprise", chrome: "app", crumbs: [{ label: "Organization" }, { label: "Roles" }], nav: "roles" }, () => import("./screens/enterprise/roles")),
  s({ id: "invites", title: "Invites", group: "Enterprise admin", description: "Email invites and invite links with a role.", edition: "enterprise", chrome: "app", crumbs: [{ label: "Organization" }, { label: "Invites" }], nav: "invites" }, () => import("./screens/enterprise/invites")),
  s({ id: "signin-providers", title: "Sign-in providers", group: "Enterprise admin", description: "GitHub, GitLab, Slack, OIDC and email link; org policy.", edition: "enterprise", chrome: "app", crumbs: [{ label: "Organization" }, { label: "Sign-in" }], nav: "signin-providers" }, () => import("./screens/enterprise/signin-providers")),
  s({ id: "tokens", title: "API tokens", group: "Enterprise admin", description: "Scoped tokens for CI, the CLI and MCP.", edition: "enterprise", chrome: "app", crumbs: [{ label: "Organization" }, { label: "API tokens" }], nav: "tokens" }, () => import("./screens/enterprise/tokens")),
  s({ id: "audit", title: "Audit log", group: "Enterprise admin", description: "Append-only log of sign-ins, roles, connectors, runs and posts.", edition: "enterprise", chrome: "app", crumbs: [{ label: "Organization" }, { label: "Audit log" }], nav: "audit" }, () => import("./screens/enterprise/audit")),
];

export const screenById = Object.fromEntries(screens.map((x) => [x.id, x])) as Record<string, ScreenDef>;

export const screenGroups = [...new Set(screens.map((x) => x.group))];
