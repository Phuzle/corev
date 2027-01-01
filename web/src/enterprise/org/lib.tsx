// Shared by the Enterprise org pages: data hooks, role icons and small helpers.
import type { MyAccess, OrgMember, OrgRole, OrgSettings, OrgTeam, RolesInfo } from "@shared/orgs";
import { useParams } from "@tanstack/react-router";
import { Blocks, BookOpen, Bot, Brain, Building2, Cable, CheckCheck, Crown, Eye, FileClock, FileText, FolderGit2, GitPullRequest, type LucideIcon, Mail, Pencil, PenLine, Play, Plug, Send, SendHorizontal, Settings2, ShieldCheck, SlidersHorizontal, Sparkles, Upload, UserCheck, UserCog, Users, Wrench } from "lucide-react";
import type { ReactElement } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useWsQuery } from "@/lib/client";

export const useWs = () => useParams({ from: "/w/$ws" }).ws;

export const useAccess = (ws: string) => useWsQuery<MyAccess>(ws, "/access", { key: ["org", "access"], staleTime: 30_000 });
export const useMembers = (ws: string) => useWsQuery<OrgMember[]>(ws, "/members", { key: ["org", "members"] });
export const useTeams = (ws: string) => useWsQuery<OrgTeam[]>(ws, "/teams", { key: ["org", "teams"] });
export const useRoles = (ws: string) => useWsQuery<RolesInfo>(ws, "/roles", { key: ["org", "roles"], staleTime: 60_000 });
export const useOrgSettings = (ws: string, enabled = true) => useWsQuery<OrgSettings>(ws, "/org/settings", { key: ["org", "settings"], enabled });

/** Does the caller have `perm` here? undefined while loading. */
export function useCan(ws: string, perm: string): boolean | undefined {
  const a = useAccess(ws).data;
  return a ? a.perms.includes(perm) : undefined;
}

export const ROLES: OrgRole[] = ["owner", "admin", "maintainer", "reviewer", "viewer"];
export const roleLabel: Record<OrgRole, string> = { owner: "Owner", admin: "Admin", maintainer: "Maintainer", reviewer: "Reviewer", viewer: "Viewer" };
export const roleDescription: Record<OrgRole, string> = {
  owner: "Everything, including org settings, sign-in rules and other Owners.",
  admin: "Members, teams, connectors, policies and integrations. Can't make Owners.",
  maintainer: "Repos, agents, skills and memory. Auto-post and PR descriptions.",
  reviewer: "Runs reviews, posts them and talks to Cori.",
  viewer: "Reads reviews and memory.",
};
const roleIcons: Record<OrgRole, LucideIcon> = { owner: Crown, admin: UserCog, maintainer: Wrench, reviewer: GitPullRequest, viewer: Eye };

export function RoleIcon({ role, className }: { role: OrgRole; className?: string }) {
  const Icon = roleIcons[role];
  return <Icon className={className} />;
}

export function RoleText({ role }: { role: OrgRole }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <RoleIcon role={role} className="size-4 text-muted-foreground" /> {roleLabel[role]}
    </span>
  );
}

/** Roles whose permissions the caller holds (only Owners give Owner). */
export function grantable(access: MyAccess | undefined, roles: RolesInfo | undefined): OrgRole[] {
  if (!access || !roles) return [];
  return ROLES.filter((r) => (r === "owner" ? access.role === "owner" : roles.matrix[r].every((p) => access.perms.includes(p))));
}

/** Sign-in identity → brand. Email links and generic OIDC aren't products: lucide Mail. */
export function identityMeta(provider: string): { brand?: BrandId; name: string } {
  const p = provider.split(":")[0]!.toLowerCase();
  const map: Record<string, { brand?: BrandId; name: string }> = {
    github: { brand: "github", name: "GitHub" },
    gitlab: { brand: "gitlab", name: "GitLab" },
    slack: { brand: "slack", name: "Slack" },
    google: { brand: "google", name: "Google" },
    okta: { brand: "okta", name: "Okta" },
    email: { name: "Email link" },
  };
  return map[p] ?? { name: provider };
}

export function IdentityIcon({ provider }: { provider: string }) {
  const m = identityMeta(provider);
  return <BrandIcon brand={m.brand} tone="mono" fallback={Mail} />;
}

export function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function copy(text: string, what: string) {
  void navigator.clipboard?.writeText(text).catch(() => undefined);
  toast.info(`${what} copied`);
}

export const personInitials = (name: string, email: string) =>
  (name || email)
    .split(/[\s.@_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

/** A member's picture from their sign-in identity, or their initials. */
export function MemberAvatar({ name, email, src, className }: { name: string; email: string; src?: string | null; className?: string }) {
  return (
    <Avatar className={cn("size-7", className)}>
      {src && <AvatarImage src={src} alt="" />}
      <AvatarFallback className="text-[10px] font-medium">{personInitials(name, email)}</AvatarFallback>
    </Avatar>
  );
}

/** A person as a filter option: their picture or initials, and their email under the name. */
export const personOption = (p: { id: string; name: string; email: string; avatar?: string | null }, count?: number) => ({
  value: p.id,
  label: p.name || p.email,
  hint: p.name ? p.email : undefined,
  avatar: { src: p.avatar ?? undefined, initials: personInitials(p.name, p.email) },
  count,
});

export const fmtDate = (t: number | null | undefined) => (t ? new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "never");

/** "in 3 days", "2 days ago". */
export function relDays(t: number | null | undefined): string {
  if (!t) return "never";
  const d = Math.round((t - Date.now()) / 86_400_000);
  if (d === 0) return t > Date.now() ? "today" : "today";
  return d > 0 ? `in ${d} ${d === 1 ? "day" : "days"}` : `${-d} ${d === -1 ? "day" : "days"} ago`;
}

/** What each permission (and API token scope) is called, grouped as the Roles page shows them. */
export const PERM_META: Record<string, { label: string; group: "Organization" | "Configuration" | "Reviews" | "Memory" | "Assistants" }> = {
  "org.manage": { label: "Org settings, sign-in rules and Owners", group: "Organization" },
  "members.manage": { label: "Invite and manage members and teams", group: "Organization" },
  "policy.manage": { label: "Policies, limits and guardrails", group: "Organization" },
  "approvals.manage": { label: "Approval rules, and enforcing them on GitHub", group: "Organization" },
  "audit.view": { label: "Read the audit log", group: "Organization" },
  "connectors.manage": { label: "Model connectors and git hosts", group: "Configuration" },
  "integrations.manage": { label: "Alerts, email and chat", group: "Configuration" },
  "repos.manage": { label: "Repo setup and triggers", group: "Configuration" },
  "agents.manage": { label: "Agents and agent groups", group: "Configuration" },
  "skills.manage": { label: "Skills", group: "Configuration" },
  "skills.publish": { label: "Publish skills from their own GitHub account", group: "Configuration" },
  "review.view": { label: "See reviews", group: "Reviews" },
  "review.run": { label: "Run reviews", group: "Reviews" },
  "review.post": { label: "Post reviews to the PR", group: "Reviews" },
  "review.act": { label: "Review and reply with their own GitHub account", group: "Reviews" },
  "review.autopost": { label: "Post without a person approving", group: "Reviews" },
  "review.edit_description": { label: "Change PR descriptions", group: "Reviews" },
  "memory.view": { label: "Read memory", group: "Memory" },
  "memory.manage": { label: "Edit memory", group: "Memory" },
  "memory.approve": { label: "Approve memory proposals", group: "Memory" },
  "mcp.use": { label: "Use corev's MCP server", group: "Assistants" },
};
export const PERM_GROUPS = ["Organization", "Configuration", "Reviews", "Memory", "Assistants"] as const;

const permIcons: Record<string, LucideIcon> = {
  "org.manage": Building2,
  "members.manage": Users,
  "policy.manage": SlidersHorizontal,
  "approvals.manage": UserCheck,
  "audit.view": FileClock,
  "connectors.manage": Plug,
  "integrations.manage": Blocks,
  "repos.manage": FolderGit2,
  "agents.manage": Bot,
  "skills.manage": BookOpen,
  "skills.publish": Upload,
  "review.view": Eye,
  "review.run": Play,
  "review.post": Send,
  "review.act": PenLine,
  "review.autopost": SendHorizontal,
  "review.edit_description": FileText,
  "memory.view": Brain,
  "memory.manage": Pencil,
  "memory.approve": CheckCheck,
  "mcp.use": Cable,
};
const groupIcons: Record<string, LucideIcon> = { Organization: Building2, Configuration: Settings2, Reviews: GitPullRequest, Memory: Brain, Assistants: Sparkles };

/** What a permission is about. mcp.use names a product, so it gets its mark. */
export function PermIcon({ id, className }: { id: string; className?: string }) {
  if (id === "mcp.use") return <BrandIcon brand="mcp" tone="mono" className={className ?? "size-4"} />;
  const Icon = permIcons[id] ?? ShieldCheck;
  return <Icon className={className} />;
}

export function GroupIcon({ group, className }: { group: string; className?: string }) {
  const Icon = groupIcons[group] ?? ShieldCheck;
  return <Icon className={className} />;
}
