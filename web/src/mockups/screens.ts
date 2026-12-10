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
  crumbs?: { label: string; to?: string }[];
  /** Sidebar item to highlight. */
  nav?: string;
  Component: LazyExoticComponent<ComponentType>;
}

const s = (def: Omit<ScreenDef, "Component">, load: () => Promise<{ default: ComponentType }>): ScreenDef => ({ ...def, Component: lazy(load) });

export const screens: ScreenDef[] = [
  s({ id: "brand", title: "Logo options", group: "Brand & site", description: "Three marks in light and dark at 16, 32 and 512 px, with favicon, app icon and OG previews.", chrome: "bare" }, () => import("./screens/brand")),
  s({ id: "colors", title: "Logo colours", group: "Brand & site", description: "Logo D in four colour variants with icon, accent, primary, secondary and neutral tokens. Apply one to recolour every mockup.", chrome: "bare" }, () => import("./screens/colors")),
  s({ id: "site", title: "corev.phuzle.com", group: "Brand & site", description: "Home page: landing, features, editions, install (coming soon).", chrome: "bare" }, () => import("./screens/site")),

  s({ id: "site-skills", title: "corev.phuzle.com/skills", group: "Brand & site", description: "Skill marketplace on the website: search, filters and a grid of skills.", chrome: "bare" }, () => import("./screens/site-skills")),
  s({ id: "site-skill", title: "corev.phuzle.com/skills/webhook-delivery", group: "Brand & site", description: "One skill: rendered SKILL.md, versions, evals, Install in corev and the CLI command.", chrome: "bare" }, () => import("./screens/site-skill")),
  s({ id: "site-publish", title: "Publish a skill", group: "Brand & site", description: "How to publish by pull request to phuzle/corev-skills.", chrome: "bare" }, () => import("./screens/site-publish")),

  s({ id: "signin", title: "Sign in", group: "Sign-in", description: "GitHub, GitLab, Slack, OIDC and email link, plus the link-sent state.", edition: "enterprise", chrome: "bare" }, () => import("./screens/signin")),
  s({ id: "unlock", title: "Unlock", group: "Sign-in", description: "Passphrase unlock after a restart or auto-lock.", edition: "personal", chrome: "bare" }, () => import("./screens/unlock")),

  s({ id: "queue", title: "Queue", group: "Reviews", description: "PRs waiting across every host, live per-agent lanes, recent results.", chrome: "app", crumbs: [{ label: "Queue" }], nav: "queue" }, () => import("./screens/queue")),
  s({ id: "new-review", title: "New review dialog", group: "Reviews", description: "Agents, effort, model, files, mode and budget, with policy-locked options.", chrome: "app", crumbs: [{ label: "Queue", to: "queue" }, { label: "New review" }], nav: "queue" }, () => import("./screens/new-review")),
  s({ id: "review", title: "Review", group: "Reviews", description: "Cost header, agent timeline, findings, files with inline findings, summary, agent log, post panel.", chrome: "app", crumbs: [{ label: "Queue", to: "queue" }, { label: "acme/payments#482" }], nav: "review" }, () => import("./screens/review")),

  s({ id: "agents", title: "Agents", group: "Review engine", description: "Built-in, language and custom agents.", chrome: "app", crumbs: [{ label: "Agents" }], nav: "agents" }, () => import("./screens/agents")),
  s({ id: "agent-editor", title: "Agent editor", group: "Review engine", description: "Prompt, model, routing, skills, tools, fan-out, try on a PR.", chrome: "app", crumbs: [{ label: "Agents", to: "agents" }, { label: "Security" }], nav: "agents" }, () => import("./screens/agent-editor")),
  s({ id: "groups", title: "Agent groups", group: "Review engine", description: "Flow editor: stages as columns, language router, verify and summarize nodes.", chrome: "app", crumbs: [{ label: "Agent groups" }], nav: "groups" }, () => import("./screens/groups")),
  s({ id: "skills", title: "Skills", group: "Review engine", description: "Built-in library, your skills and repo skills.", chrome: "app", crumbs: [{ label: "Skills" }], nav: "skills" }, () => import("./screens/skills")),
  s({ id: "skill-editor", title: "Skill editor", group: "Review engine", description: "SKILL.md editor with markdown preview.", chrome: "app", crumbs: [{ label: "Skills", to: "skills" }, { label: "statechart" }], nav: "skills" }, () => import("./screens/skill-editor")),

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

  s({ id: "connectors", title: "Connectors", group: "Connections", description: "Models and git hosts, capability badges, test buttons.", chrome: "app", crumbs: [{ label: "Connectors" }], nav: "connectors" }, () => import("./screens/connectors")),
  s({ id: "repos", title: "Repositories", group: "Connections", description: "Per-repo defaults, triggers and exclusions.", chrome: "app", crumbs: [{ label: "Repositories" }], nav: "repos" }, () => import("./screens/repos")),
  s({ id: "integrations", title: "Integrations", group: "Connections", description: "Chat, issue trackers, SMTP, webhooks, CI and MCP.", chrome: "app", crumbs: [{ label: "Integrations" }], nav: "integrations" }, () => import("./screens/integrations")),

  s({ id: "policies", title: "Policies", group: "Governance", description: "Layers, defaults and locks, and where each value came from.", chrome: "app", crumbs: [{ label: "Policies" }], nav: "policies" }, () => import("./screens/policies")),
  s({ id: "limits", title: "Limits & guardrails", group: "Governance", description: "Budget meters, limits, redaction, never-send paths, posting rules.", chrome: "app", crumbs: [{ label: "Limits & guardrails" }], nav: "limits" }, () => import("./screens/limits")),
  s({ id: "alerts", title: "Alerts", group: "Governance", description: "Subscriptions by event and channel, and the delivery log.", chrome: "app", crumbs: [{ label: "Alerts" }], nav: "alerts" }, () => import("./screens/alerts")),
  s({ id: "usage", title: "Usage", group: "Governance", description: "Cost, tokens and reviews over time, by model, agent and repo.", chrome: "app", crumbs: [{ label: "Usage" }], nav: "usage" }, () => import("./screens/usage")),
  s({ id: "settings", title: "Settings", group: "Governance", description: "Workspace or instance settings, security, data, about.", chrome: "app", crumbs: [{ label: "Settings" }], nav: "settings" }, () => import("./screens/settings")),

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
