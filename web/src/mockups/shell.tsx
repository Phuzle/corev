import {
  Ban,
  Bell,
  Blocks,
  BookOpen,
  Bot,
  Brain,
  ChartColumn,
  Check,
  ChevronsUpDown,
  CircleCheck,
  CircleX,
  Eye,
  FileClock,
  FolderGit2,
  GitBranch,
  Inbox,
  GitPullRequest,
  LayoutDashboard,
  Layers,
  KeyRound,
  Loader,
  Lock,
  LogIn,
  LogOut,
  Mail,
  Moon,
  Plug,
  Plus,
  Search,
  Send,
  Server,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  UserCheck,
  UserCog,
  UserRound,
  Users,
  UsersRound,
  Workflow,
} from "lucide-react";
import { useTheme } from "next-themes";
import { Fragment, type ReactNode, useState } from "react";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { currentLogo, LogoMark } from "./brand/logos";
import { CommandPalette } from "./command-palette";
import { CoriPanel, CoriTrigger } from "./cori";
import { DropAnywhere } from "./drop/anywhere";
import { currentUser, orgs, recent, running, workspaces } from "./data";
import { HostIcon, Monogram, PersonAvatar } from "./kit";
import { useNav } from "./lib/nav";
import type { ScreenDef } from "./screens";

interface NavItem {
  id: string;
  label: string;
  icon: typeof Inbox;
  badge?: string;
}

const pulls: NavItem[] = [
  { id: "prs-overview", label: "Overview", icon: LayoutDashboard },
  { id: "prs", label: "Pull requests", icon: GitPullRequest },
  { id: "pr-groups", label: "PR groups", icon: Layers },
];
const engine: NavItem[] = [
  { id: "agents", label: "Agents", icon: Bot },
  { id: "groups", label: "Agent groups", icon: Workflow },
  { id: "skills", label: "Skills", icon: BookOpen },
  { id: "memory", label: "Memory", icon: Brain },
];
const connect: NavItem[] = [
  { id: "connectors", label: "Models", icon: Plug },
  { id: "git-hosts", label: "Git hosts", icon: GitBranch },
  { id: "repos", label: "Repositories", icon: FolderGit2 },
  { id: "integrations", label: "Integrations", icon: Blocks },
];
const approvals: NavItem = { id: "approval-rules", label: "Approval rules", icon: UserCheck };
const govern: NavItem[] = [
  { id: "policies", label: "Policies", icon: SlidersHorizontal },
  { id: "limits", label: "Limits & guardrails", icon: ShieldCheck },
  { id: "alerts", label: "Alerts", icon: Bell },
  { id: "usage", label: "Usage", icon: ChartColumn },
];
const organization: NavItem[] = [
  { id: "members", label: "Members", icon: Users },
  { id: "teams", label: "Teams", icon: UsersRound },
  { id: "roles", label: "Roles", icon: UserCog },
  { id: "invites", label: "Invites", icon: Mail },
  { id: "signin-providers", label: "Sign-in providers", icon: LogIn },
  { id: "tokens", label: "API tokens", icon: KeyRound },
  { id: "audit", label: "Audit log", icon: FileClock },
];

const instance: NavItem[] = [{ id: "users", label: "Users", icon: UserRound }];

function NavGroup({ label, items, active }: { label: string; items: NavItem[]; active?: string }) {
  const { href } = useNav();
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map((it) => (
            <SidebarMenuItem key={it.id}>
              <SidebarMenuButton asChild isActive={active === it.id} tooltip={it.label}>
                <a href={href(it.id)}>
                  <it.icon />
                  <span>{it.label}</span>
                </a>
              </SidebarMenuButton>
              {it.badge && <SidebarMenuBadge>{it.badge}</SidebarMenuBadge>}
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function TenantSwitcher() {
  const { edition } = useNav();
  const list = edition === "enterprise" ? orgs : workspaces;
  const [selected, setSelected] = useState(0);
  const t = list[selected] ?? list[0];
  const noun = edition === "enterprise" ? "Organization" : "Workspace";
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent" tooltip={`${noun}: ${t.name}`}>
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary font-semibold text-sidebar-primary-foreground">{t.initials}</span>
              <span className="grid flex-1 text-left leading-tight">
                <span className="truncate font-medium">{t.name}</span>
                <span className="truncate text-xs text-muted-foreground">{noun} · {t.detail}</span>
              </span>
              <ChevronsUpDown className="ml-auto" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width) min-w-64" align="start">
            <DropdownMenuLabel className="text-xs text-muted-foreground">{noun}s · each one fully isolated</DropdownMenuLabel>
            {list.map((x, i) => (
              <DropdownMenuItem key={x.id} onSelect={() => setSelected(i)}>
                <Monogram text={x.initials} size="sm" />
                <span className="flex-1">{x.name}</span>
                {i === selected && <Check />}
                <DropdownMenuShortcut>⌘{i + 1}</DropdownMenuShortcut>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem>
              <Plus /> New {noun.toLowerCase()}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function UserMenu() {
  const { edition, go } = useNav();
  if (edition === "personal") {
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton size="lg" tooltip="Lock (passphrase set)" onClick={() => go("unlock")}>
            <span className="flex size-8 items-center justify-center rounded-lg border bg-background">
              <Lock className="size-4" />
            </span>
            <span className="grid flex-1 text-left leading-tight">
              <span className="truncate font-medium">Local · 127.0.0.1:4985</span>
              <span className="truncate text-xs text-muted-foreground">Passphrase on · locks after 8 h</span>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  }
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" tooltip={currentUser.name}>
              <PersonAvatar initials={currentUser.initials} className="size-8 rounded-lg" />
              <span className="grid flex-1 text-left leading-tight">
                <span className="truncate font-medium">{currentUser.name}</span>
                <span className="truncate text-xs text-muted-foreground">{currentUser.role} · {currentUser.email}</span>
              </span>
              <ChevronsUpDown className="ml-auto" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="min-w-56" side="top" align="start">
            <DropdownMenuLabel>{currentUser.email}</DropdownMenuLabel>
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={() => go("alerts")}>
                <Bell /> My alerts
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => go("tokens")}>
                <KeyRound /> My API tokens
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => go("git-accounts")}>
                <GitBranch /> My git accounts
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => go("signin")}>
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function AppSidebar({ active }: { active?: string }) {
  const { edition, href } = useNav();
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <a href={href("index")} className="flex h-8 items-center gap-2 px-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0" title="corev">
          <LogoMark id={currentLogo} size={20} />
          <span className="text-[15px] font-semibold tracking-tight group-data-[collapsible=icon]:hidden" style={{ letterSpacing: "-0.03em" }}>corev</span>
          <span className="ml-auto rounded border px-1.5 py-px text-[10px] font-medium text-muted-foreground group-data-[collapsible=icon]:hidden">{edition === "enterprise" ? "Enterprise" : "Personal"}</span>
        </a>
        <TenantSwitcher />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={active === "queue"} tooltip="Queue">
                  <a href={href("queue")}>
                    <Inbox />
                    <span>Queue</span>
                  </a>
                </SidebarMenuButton>
                <SidebarMenuBadge>{running.length} running</SidebarMenuBadge>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton asChild tooltip="New review">
                  <a href={href("new-review")}>
                    <Plus />
                    <span>New review</span>
                  </a>
                </SidebarMenuButton>
                <SidebarMenuBadge>N</SidebarMenuBadge>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup className="group-data-[collapsible=icon]:hidden">
          <SidebarGroupLabel>Recent</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={active === "review"} size="sm">
                  <a href={href("review")}>
                    <HostIcon host="github" />
                    <span className="flex-1 truncate">acme/payments#482</span>
                    <Loader className="size-3.5 animate-spin text-amber-600 [animation-duration:2.5s] dark:text-amber-400" aria-label="Running" />
                  </a>
                </SidebarMenuButton>
              </SidebarMenuItem>
              {recent.slice(0, 3).map((r) => (
                <SidebarMenuItem key={r.id}>
                  <SidebarMenuButton asChild size="sm">
                    <a href={href("review")}>
                      <HostIcon host={r.host} />
                      <span className="flex-1 truncate">{r.repo}{r.ref}</span>
                      {r.status === "posted" ? (
                        <CircleCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-label="Posted" />
                      ) : r.status === "post blocked" ? (
                        <Ban className="size-3.5 text-destructive" aria-label="Post blocked" />
                      ) : r.status === "failed" ? (
                        <CircleX className="size-3.5 text-destructive" aria-label="Failed" />
                      ) : r.status === "ready to post" ? (
                        <Send className="size-3.5 text-muted-foreground" aria-label="Ready to post" />
                      ) : (
                        <Eye className="size-3.5 text-muted-foreground" aria-label="Review only" />
                      )}
                    </a>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <NavGroup label="Pull requests" items={pulls} active={active} />
        <NavGroup label="Review engine" items={engine} active={active} />
        <NavGroup label="Connections" items={connect} active={active} />
        <NavGroup label="Governance" items={edition === "enterprise" ? [govern[0]!, approvals, ...govern.slice(1)] : govern} active={active} />
        {edition === "enterprise" && <NavGroup label="Organization" items={organization} active={active} />}
        {edition === "enterprise" && <NavGroup label="Instance" items={instance} active={active} />}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={active === "system"} tooltip="System">
              <a href={href("system")}>
                <Server />
                <span>System</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={active === "settings"} tooltip="Settings">
              <a href={href("settings")}>
                <Settings />
                <span>Settings</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <UserMenu />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

export function ThemeButton() {
  const { resolvedTheme } = useTheme();
  const { toggleTheme } = useNav();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label="Toggle theme">
          {resolvedTheme === "dark" ? <Sun /> : <Moon />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>Toggle theme</TooltipContent>
    </Tooltip>
  );
}

export function AppShell({ screen, children }: { screen: ScreenDef; children: ReactNode }) {
  const { edition, href, go } = useNav();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const tenant = edition === "enterprise" ? orgs[0].name : workspaces[0].name;
  const crumbs = screen.crumbs ?? [{ label: screen.title }];

  return (
    <SidebarProvider>
      <AppSidebar active={screen.nav} />
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur sm:px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
          <Breadcrumb className="min-w-0 flex-1">
            <BreadcrumbList className="flex-nowrap">
              <BreadcrumbItem className="hidden md:inline-flex">
                <BreadcrumbLink href={href("queue")}>{tenant}</BreadcrumbLink>
              </BreadcrumbItem>
              {crumbs.map((c, i) => (
                <Fragment key={i}>
                  <BreadcrumbSeparator className={i === 0 ? "hidden md:block" : "hidden sm:block"} />
                  <BreadcrumbItem className={i < crumbs.length - 1 ? "hidden sm:inline-flex" : "min-w-0"}>
                    {i === crumbs.length - 1 ? (
                      <BreadcrumbPage className="truncate">{c.label}</BreadcrumbPage>
                    ) : c.to ? (
                      <BreadcrumbLink href={href(c.to, c.params)}>{c.label}</BreadcrumbLink>
                    ) : (
                      <span>{c.label}</span>
                    )}
                  </BreadcrumbItem>
                </Fragment>
              ))}
            </BreadcrumbList>
          </Breadcrumb>
          <Button variant="outline" className="hidden w-56 justify-start text-muted-foreground lg:flex" onClick={() => setPaletteOpen(true)}>
            <Search />
            <span className="flex-1 text-left">Search or paste a link…</span>
            <Kbd>⌘K</Kbd>
          </Button>
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Search" onClick={() => setPaletteOpen(true)}>
            <Search />
          </Button>
          <CoriTrigger />
          <ThemeButton />
          <Button className="hidden sm:inline-flex" onClick={() => go("new-review")}>
            <Plus /> New review
          </Button>
        </header>
        <div className="mx-auto w-full max-w-7xl flex-1 p-4 pb-24 md:p-6 md:pb-24">{children}</div>
      </SidebarInset>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <CoriPanel />
      <DropAnywhere />
    </SidebarProvider>
  );
}
