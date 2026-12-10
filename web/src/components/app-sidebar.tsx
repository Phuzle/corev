import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Check, ChevronsUpDown, CircleDot, FolderGit2, GitMerge, GitPullRequest, History, Inbox, Loader2, Moon, Plus, Settings, Sun, TriangleAlert } from "lucide-react";
import { useTheme } from "next-themes";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import { api, type JobSummary, type ListInfo, type Meta, providerName, ws } from "@/lib/api";
import { href, useApp } from "@/lib/state";

const providerIcon = { github: GitPullRequest, gitlab: GitMerge, local: FolderGit2 } as const;

export function AppSidebar() {
  const { route, wsId, workspace, identity } = useApp();
  const { resolvedTheme, setTheme } = useTheme();
  const lists = useQuery({ queryKey: ["lists", wsId, workspace?.github.actor, workspace?.gitlab.actor], queryFn: () => api<ListInfo[]>(`${ws(wsId)}/lists`), enabled: !!workspace });
  const jobs = useQuery({ queryKey: ["jobs", wsId], queryFn: () => api<JobSummary[]>(`${ws(wsId)}/reviews`), refetchInterval: (q) => (q.state.data?.some((j) => j.state !== "done" && j.state !== "error") ? 2000 : 15000) });

  // Hide providers that aren't signed in (local git is always there).
  const shown = (lists.data ?? []).filter((l) => l.provider === "local" || identity?.[l.provider as "github" | "gitlab"]);
  const groups = (["github", "gitlab", "local"] as const).map((p) => ({ p, items: shown.filter((l) => l.provider === p) })).filter((g) => g.items.length);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <WorkspaceSwitcher />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={route.name === "home"} tooltip="Inbox">
                <a href={href({ name: "home" })}>
                  <Inbox />
                  <span>Inbox</span>
                </a>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
        {groups.map(({ p, items }) => {
          const Icon = providerIcon[p];
          return (
            <SidebarGroup key={p}>
              <SidebarGroupLabel>
                {providerName[p]}
                {p !== "local" && identity?.[p] && <span className="ml-auto truncate font-normal text-muted-foreground">{identity[p]!.login}</span>}
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {items.map((l) => (
                    <SidebarMenuItem key={l.id}>
                      <SidebarMenuButton asChild isActive={route.name === "list" && route.provider === p && route.list === l.id} tooltip={`${providerName[p]}: ${l.label}`}>
                        <a href={href({ name: "list", provider: p, list: l.id })}>
                          <Icon />
                          <span>{l.label}</span>
                        </a>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          );
        })}
        <SidebarGroup className="group-data-[collapsible=icon]:hidden">
          <SidebarGroupLabel>
            <History className="mr-1" /> Reviews
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {(jobs.data ?? []).slice(0, 25).map((j) => (
                <SidebarMenuItem key={j.id}>
                  <SidebarMenuButton asChild size="sm" isActive={route.name === "review" && route.id === j.id}>
                    <a href={href({ name: "review", id: j.id })} title={j.title}>
                      {j.state === "error" ? (
                        <TriangleAlert className="text-destructive" />
                      ) : j.state !== "done" ? (
                        <Loader2 className="animate-spin" />
                      ) : j.posted ? (
                        <Check className="text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <CircleDot className="text-muted-foreground" />
                      )}
                      <span>{j.title}</span>
                    </a>
                  </SidebarMenuButton>
                  {j.state === "done" && j.findings > 0 && <SidebarMenuBadge>{j.findings}</SidebarMenuBadge>}
                </SidebarMenuItem>
              ))}
              {jobs.data?.length === 0 && <p className="px-2 py-1 text-xs text-muted-foreground">No reviews yet.</p>}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild isActive={route.name === "settings"} tooltip="Settings">
              <a href={href({ name: "settings", tab: "model" })}>
                <Settings />
                <span>Settings</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton tooltip="Theme" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
              {resolvedTheme === "dark" ? <Sun /> : <Moon />}
              <span>{resolvedTheme === "dark" ? "Light" : "Dark"} theme</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function WorkspaceSwitcher() {
  const { meta, wsId, setWs, workspace } = useApp();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: (n: string) => api<{ id: string }>("/api/workspaces", { body: { name: n } }),
    onSuccess: async (w) => {
      await qc.invalidateQueries({ queryKey: ["meta"] });
      setCreating(false);
      setName("");
      setWs(w.id);
      location.hash = "#/settings/workspace";
      toast.success("Workspace created", { description: "Give it its own keys, GitHub actor and allowed orgs." });
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <>
      <SidebarMenu>
        <SidebarMenuItem>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
                <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary font-mono text-sm font-bold text-primary-foreground">cr</div>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">{workspace?.name ?? "corev"}</span>
                  <span className="truncate text-xs text-muted-foreground">{workspace?.orgs.length ? workspace.orgs.join(", ") : "all orgs"}</span>
                </div>
                <ChevronsUpDown className="ml-auto" />
              </SidebarMenuButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="min-w-56" align="start">
              <DropdownMenuLabel className="text-xs text-muted-foreground">Workspaces</DropdownMenuLabel>
              {(meta as Meta | undefined)?.workspaces.map((w) => (
                <DropdownMenuItem key={w.id} onClick={() => setWs(w.id)}>
                  <Building2 />
                  <span className="flex-1">{w.name}</span>
                  {w.id === wsId && <Check />}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setCreating(true)}>
                <Plus /> New workspace
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New workspace</DialogTitle>
            <DialogDescription>A workspace keeps one org's API keys, GitHub actor, allowed orgs and review history apart from the others.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) create.mutate(name.trim());
            }}
          >
            <Input autoFocus placeholder="e.g. Lyzr" value={name} onChange={(e) => setName(e.target.value)} />
            <DialogFooter className="mt-4">
              <Button type="submit" disabled={!name.trim() || create.isPending}>
                {create.isPending && <Loader2 className="animate-spin" />} Create
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
