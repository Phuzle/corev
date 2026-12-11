import { Bell, BookOpen, Bot, Brain, ChartColumn, FolderGit2, GitBranch, Inbox, type LucideIcon, Blocks, Plug, Server, Settings, ShieldCheck, SlidersHorizontal, Workflow } from "lucide-react";

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Path under /w/$ws. */
  to: string;
  keywords?: string;
}

export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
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

export const QUEUE: NavItem = { id: "queue", label: "Queue", icon: Inbox, to: "/w/$ws" };

export const ALL_NAV = [QUEUE, ...NAV_GROUPS.flatMap((g) => g.items), ...FOOTER_NAV];
