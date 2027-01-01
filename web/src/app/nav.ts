import { Bell, BookOpen, Bot, Brain, Building2, ChartColumn, FileClock, FolderGit2, GitBranch, GitPullRequest, Inbox, LayoutDashboard, Layers, KeyRound, LogIn, type LucideIcon, Blocks, Mail, Plug, Server, Settings, ShieldCheck, SlidersHorizontal, UserCheck, UserCog, UserRound, Users, UsersRound, Workflow } from "lucide-react";

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Path under /w/$ws. */
  to: string;
  keywords?: string;
  /** Enterprise: shown only to members with this permission. */
  perm?: string;
}

export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Pull requests",
    items: [
      { id: "prs-overview", label: "Overview", icon: LayoutDashboard, to: "/w/$ws/prs/overview", keywords: "pull requests needs you dashboard" },
      { id: "prs", label: "Pull requests", icon: GitPullRequest, to: "/w/$ws/prs", keywords: "pr mr merge requests ci next step" },
      { id: "pr-groups", label: "PR groups", icon: Layers, to: "/w/$ws/pr-groups", keywords: "pull request groups change across repos progress" },
    ],
  },
  {
    label: "Review engine",
    items: [
      { id: "agents", label: "Agents", icon: Bot, to: "/w/$ws/agents" },
      { id: "groups", label: "Agent groups", icon: Workflow, to: "/w/$ws/groups", keywords: "flow dag" },
      { id: "skills", label: "Skills", icon: BookOpen, to: "/w/$ws/skills", keywords: "marketplace import" },
      { id: "memory", label: "Memory", icon: Brain, to: "/w/$ws/memory", keywords: "notes proposals" },
    ],
  },
  {
    label: "Connections",
    items: [
      { id: "connectors", label: "Models", icon: Plug, to: "/w/$ws/connectors", keywords: "connectors anthropic openai ollama" },
      { id: "git-hosts", label: "Git hosts", icon: GitBranch, to: "/w/$ws/git-hosts", keywords: "github gitlab app token" },
      { id: "repos", label: "Repositories", icon: FolderGit2, to: "/w/$ws/repos", keywords: "setup stack local" },
      { id: "integrations", label: "Integrations", icon: Blocks, to: "/w/$ws/integrations", keywords: "email smtp slack webhook mcp" },
    ],
  },
  {
    label: "Governance",
    items: [
      { id: "policies", label: "Policies", icon: SlidersHorizontal, to: "/w/$ws/policies", keywords: "defaults locks" },
      { id: "limits", label: "Limits & guardrails", icon: ShieldCheck, to: "/w/$ws/limits", keywords: "budget redaction never send" },
      { id: "alerts", label: "Alerts", icon: Bell, to: "/w/$ws/alerts", keywords: "notifications subscriptions" },
      { id: "usage", label: "Usage", icon: ChartColumn, to: "/w/$ws/usage", keywords: "cost tokens" },
    ],
  },
];

export const FOOTER_NAV: NavItem[] = [
  { id: "system", label: "System", icon: Server, to: "/w/$ws/system", keywords: "capacity workers" },
  { id: "settings", label: "Settings", icon: Settings, to: "/w/$ws/settings", keywords: "workspace theme accent passphrase" },
];

/** Enterprise: the organization. Entries with `perm` show only to members who have it. */
export const ORG_NAV: NavItem[] = [
  { id: "members", label: "Members", icon: Users, to: "/w/$ws/members", keywords: "people roles suspend" },
  { id: "teams", label: "Teams", icon: UsersRound, to: "/w/$ws/teams", keywords: "repos grants budgets" },
  { id: "roles", label: "Roles", icon: UserCog, to: "/w/$ws/roles", keywords: "permissions matrix" },
  { id: "invites", label: "Invites", icon: Mail, to: "/w/$ws/invites", perm: "members.manage", keywords: "invite link" },
  { id: "approvals", label: "Approval rules", icon: UserCheck, to: "/w/$ws/approvals", keywords: "approve merge required ruleset enforce" },
  { id: "tokens", label: "API tokens", icon: KeyRound, to: "/w/$ws/tokens", keywords: "ci cli automation" },
  { id: "audit", label: "Audit log", icon: FileClock, to: "/w/$ws/audit", perm: "audit.view", keywords: "history who" },
  { id: "signin", label: "Sign-in", icon: LogIn, to: "/w/$ws/signin", perm: "org.manage", keywords: "sso required provider domains" },
];

/** Enterprise: the instance, for instance admins only. */
export const INSTANCE_NAV: NavItem[] = [
  { id: "orgs", label: "Organizations", icon: Building2, to: "/w/$ws/instance/orgs", keywords: "tenants" },
  { id: "instance-users", label: "Users", icon: UserRound, to: "/w/$ws/instance/users", keywords: "accounts people admins turn off disable" },
  { id: "instance-signin", label: "Sign-in providers", icon: LogIn, to: "/w/$ws/instance/signin", keywords: "oauth oidc github gitlab slack email smtp" },
  { id: "instance-email", label: "Instance email", icon: Mail, to: "/w/$ws/instance/email", keywords: "smtp email instance" },
];

export const QUEUE: NavItem = { id: "queue", label: "Queue", icon: Inbox, to: "/w/$ws" };

export const ALL_NAV = [QUEUE, ...NAV_GROUPS.flatMap((g) => g.items), ...FOOTER_NAV];
