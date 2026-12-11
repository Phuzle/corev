import { useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useMatches, useNavigate, useParams } from "@tanstack/react-router";
import { Ban, Check, ChevronsUpDown, CircleCheck, CircleX, Eye, Loader, Lock, LockOpen, Moon, Plus, Search, Send, Sun, WifiOff } from "lucide-react";
import { useTheme } from "next-themes";
import { Fragment, type FormEvent, Suspense, useEffect, useState } from "react";
import { toast } from "sonner";
import { HostIcon, Monogram } from "@/components/kit";
import { LogoMark } from "@/components/logo";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, type ReviewSummary, shortRef, useWsQuery } from "@/lib/client";
import { useEventStream } from "@/lib/events";
import { hostOf, isRunning } from "@/lib/refs";
import { CommandPalette } from "./command-palette";
import { usePageCrumb } from "./crumbs";
import { initials, type Meta, rememberWorkspace, useMeta } from "./meta";
import { FOOTER_NAV, NAV_GROUPS, type NavItem, QUEUE } from "./nav";
import { NewReviewProvider } from "./new-review";
import { useNewReview } from "./new-review-context";

function NavLink({ item, active, ws }: { item: NavItem; active?: string; ws: string }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active === item.id} tooltip={item.label}>
        <Link to={item.to} params={{ ws }}>
          <item.icon />
          <span>{item.label}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function NewWorkspaceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const navigate = useNavigate();
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const w = await api<{ id: string }>("/api/workspaces", { body: { name } });
      await qc.invalidateQueries({ queryKey: ["meta"] });
      onOpenChange(false);
      setName("");
      await navigate({ to: "/w/$ws", params: { ws: w.id } });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>New workspace</DialogTitle>
            <DialogDescription>A workspace keeps its own keys, repos, agents and reviews, fully apart from the others.</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="ws-name">Name</FieldLabel>
            <Input id="ws-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Work" autoFocus />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || busy}>
              {busy ? <Spinner /> : <Plus />} Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function WorkspaceSwitcher({ meta, ws }: { meta: Meta; ws: string }) {
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const current = meta.workspaces.find((w) => w.id === ws);
  const noun = meta.edition === "enterprise" ? "Organization" : "Workspace";

  // ⌘1…⌘9 switch workspaces.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const n = Number(e.key);
      const w = n >= 1 && n <= 9 ? meta.workspaces[n - 1] : undefined;
      if (w) {
        e.preventDefault();
        void navigate({ to: "/w/$ws", params: { ws: w.id } });
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [meta.workspaces, navigate]);

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent" tooltip={`${noun}: ${current?.name ?? ws}`}>
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary font-semibold text-sidebar-primary-foreground">{initials(current?.name ?? ws)}</span>
              <span className="grid flex-1 text-left leading-tight">
                <span className="truncate font-medium">{current?.name ?? ws}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {noun}
                  {current?.host_credentials ? " · uses this machine's logins" : ""}
                </span>
              </span>
              <ChevronsUpDown className="ml-auto" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-(--radix-dropdown-menu-trigger-width) min-w-64" align="start">
            <DropdownMenuLabel className="text-xs text-muted-foreground">{noun}s · each one fully isolated</DropdownMenuLabel>
            {meta.workspaces.map((w, i) => (
              <DropdownMenuItem key={w.id} onSelect={() => void navigate({ to: "/w/$ws", params: { ws: w.id } })}>
                <Monogram text={initials(w.name)} size="sm" />
                <span className="flex-1 truncate">{w.name}</span>
                {w.id === ws && <Check />}
                {i < 9 && <DropdownMenuShortcut>⌘{i + 1}</DropdownMenuShortcut>}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setCreating(true)}>
              <Plus /> New {noun.toLowerCase()}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <NewWorkspaceDialog open={creating} onOpenChange={setCreating} />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function VaultButton({ meta }: { meta: Meta }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const host = location.host;
  if (!meta.vault.passphrase) {
    return (
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton size="lg" tooltip="No passphrase set" onClick={() => void navigate({ to: "/w/$ws/settings", params: (p) => ({ ws: p.ws ?? "" }) })}>
            <span className="flex size-8 items-center justify-center rounded-lg border bg-background">
              <LockOpen className="size-4" />
            </span>
            <span className="grid flex-1 text-left leading-tight">
              <span className="truncate font-medium">Local · {host}</span>
              <span className="truncate text-xs text-muted-foreground">No passphrase · set one in Settings</span>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    );
  }
  const lock = async () => {
    try {
      await api("/api/vault/lock", { body: {} });
    } catch {
      // Locking answers 423 on later calls anyway; the gate takes over.
    }
    await qc.invalidateQueries({ queryKey: ["meta"] });
  };
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton size="lg" tooltip="Lock corev now" onClick={() => void lock()}>
          <span className="flex size-8 items-center justify-center rounded-lg border bg-background">
            <Lock className="size-4" />
          </span>
          <span className="grid flex-1 text-left leading-tight">
            <span className="truncate font-medium">Local · {host}</span>
            <span className="truncate text-xs text-muted-foreground">Passphrase on · click to lock</span>
          </span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function StatusIcon({ r }: { r: ReviewSummary }) {
  if (isRunning(r)) return <Loader className="size-3.5 animate-spin text-amber-600 [animation-duration:2.5s] dark:text-amber-400" aria-label="Running" />;
  if (r.state === "error") return <CircleX className="size-3.5 text-destructive" aria-label="Failed" />;
  if (r.state === "cancelled") return <Ban className="size-3.5 text-muted-foreground" aria-label="Cancelled" />;
  if (r.posted > 0) return <CircleCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-label="Posted" />;
  if (r.refs.some((x) => !x.startsWith("local:"))) return <Send className="size-3.5 text-muted-foreground" aria-label="Ready to post" />;
  return <Eye className="size-3.5 text-muted-foreground" aria-label="Review only" />;
}

function AppSidebar({ meta, ws, active, activeReview }: { meta: Meta; ws: string; active?: string; activeReview?: string }) {
  const reviews = useWsQuery<ReviewSummary[]>(ws, "/reviews");
  const open = useNewReview();
  const running = reviews.data?.filter(isRunning).length ?? 0;
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <Link to="/w/$ws" params={{ ws }} className="flex h-8 items-center gap-2 px-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0" aria-label="corev home">
          <LogoMark size={20} />
          <span className="text-[15px] font-semibold tracking-tight group-data-[collapsible=icon]:hidden" style={{ letterSpacing: "-0.03em" }}>
            corev
          </span>
          <span className="ml-auto rounded border px-1.5 py-px text-[10px] font-medium text-muted-foreground group-data-[collapsible=icon]:hidden">{meta.edition === "enterprise" ? "Enterprise" : "Personal"}</span>
        </Link>
        <WorkspaceSwitcher meta={meta} ws={ws} />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={active === QUEUE.id} tooltip="Queue">
                  <Link to="/w/$ws" params={{ ws }}>
                    <QUEUE.icon />
                    <span>Queue</span>
                  </Link>
                </SidebarMenuButton>
                {running > 0 && <SidebarMenuBadge>{running} running</SidebarMenuBadge>}
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton tooltip="New review" onClick={() => open()}>
                  <Plus />
                  <span>New review</span>
                </SidebarMenuButton>
                <SidebarMenuBadge>N</SidebarMenuBadge>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        {!!reviews.data?.length && (
          <SidebarGroup className="group-data-[collapsible=icon]:hidden">
            <SidebarGroupLabel>Recent</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {reviews.data.slice(0, 5).map((r) => (
                  <SidebarMenuItem key={r.id}>
                    <SidebarMenuButton asChild size="sm" isActive={activeReview === r.id}>
                      <Link to="/w/$ws/reviews/$id" params={{ ws, id: r.id }} title={r.title}>
                        <HostIcon host={r.providers?.[0] ?? hostOf(r.refs[0] ?? "")} />
                        <span className="flex-1 truncate">{r.refs.length > 1 ? `${shortRef(r.refs[0]!)} +${r.refs.length - 1}` : shortRef(r.refs[0] ?? r.title)}</span>
                        <StatusIcon r={r} />
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {NAV_GROUPS.map((g) => (
          <SidebarGroup key={g.label}>
            <SidebarGroupLabel>{g.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {g.items.map((it) => (
                  <NavLink key={it.id} item={it} active={active} ws={ws} />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          {FOOTER_NAV.map((it) => (
            <NavLink key={it.id} item={it} active={active} ws={ws} />
          ))}
        </SidebarMenu>
        <VaultButton meta={meta} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

export function ThemeButton() {
  const { resolvedTheme, setTheme } = useTheme();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")} aria-label="Toggle theme">
          {resolvedTheme === "dark" ? <Sun /> : <Moon />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>Toggle theme</TooltipContent>
    </Tooltip>
  );
}

function Crumbs({ meta, ws }: { meta: Meta; ws: string }) {
  const matches = useMatches();
  const leaf = matches[matches.length - 1];
  const page = usePageCrumb();
  const sd = leaf?.staticData ?? {};
  const tenant = meta.workspaces.find((w) => w.id === ws)?.name ?? ws;
  const trail: { label: string; to?: string }[] = [];
  if (sd.parent) trail.push(sd.parent);
  if (sd.crumb && !(sd.nav === "queue" && !sd.parent)) trail.push({ label: page ?? sd.crumb });
  else if (sd.nav === "queue") trail.push({ label: "Queue" });
  return (
    <Breadcrumb className="min-w-0 flex-1">
      <BreadcrumbList className="flex-nowrap">
        <BreadcrumbItem className="hidden md:inline-flex">
          <BreadcrumbLink asChild>
            <Link to="/w/$ws" params={{ ws }}>
              {tenant}
            </Link>
          </BreadcrumbLink>
        </BreadcrumbItem>
        {trail.map((c, i) => (
          <Fragment key={i}>
            <BreadcrumbSeparator className={i === 0 ? "hidden md:block" : "hidden sm:block"} />
            <BreadcrumbItem className={i < trail.length - 1 ? "hidden sm:inline-flex" : "min-w-0"}>
              {i === trail.length - 1 ? (
                <BreadcrumbPage className="truncate">{c.label}</BreadcrumbPage>
              ) : c.to ? (
                <BreadcrumbLink asChild>
                  <Link to={c.to} params={{ ws }}>
                    {c.label}
                  </Link>
                </BreadcrumbLink>
              ) : (
                <span>{c.label}</span>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

function Header({ meta, ws }: { meta: Meta; ws: string }) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const open = useNewReview();
  const stream = useEventStream(ws);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      } else if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "n" && !document.querySelector("[role=dialog]")) {
        e.preventDefault();
        open();
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [open]);

  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur sm:px-4">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
      <Crumbs meta={meta} ws={ws} />
      {stream === "retrying" && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="flex items-center gap-1 text-xs text-muted-foreground" role="status">
              <WifiOff className="size-4" /> <span className="hidden sm:inline">Reconnecting…</span>
            </span>
          </TooltipTrigger>
          <TooltipContent>Live updates are paused; corev retries on its own.</TooltipContent>
        </Tooltip>
      )}
      <Button variant="outline" className="hidden w-56 justify-start text-muted-foreground lg:flex" onClick={() => setPaletteOpen(true)}>
        <Search />
        <span className="flex-1 text-left">Search or paste a link…</span>
        <Kbd>⌘K</Kbd>
      </Button>
      <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Search" onClick={() => setPaletteOpen(true)}>
        <Search />
      </Button>
      <ThemeButton />
      <Button className="hidden sm:inline-flex" onClick={() => open()}>
        <Plus /> New review
      </Button>
      <CommandPalette ws={ws} meta={meta} open={paletteOpen} onOpenChange={setPaletteOpen} />
    </header>
  );
}

function PageFallback() {
  return (
    <div className="grid gap-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-4 w-96 max-w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

export function AppShell() {
  const { ws } = useParams({ from: "/w/$ws" });
  const meta = useMeta();
  const matches = useMatches();
  const leaf = matches[matches.length - 1];
  const active = leaf?.staticData?.nav;
  const activeReview = (leaf?.params as { id?: string } | undefined)?.id;

  useEffect(() => rememberWorkspace(ws), [ws]);
  useEffect(() => {
    // Focus the page's heading after navigation, for screen readers and keyboard users.
    document.querySelector<HTMLElement>("#content h1")?.focus({ preventScroll: true });
  }, [leaf?.id]);

  if (!meta) return null;
  return (
    <NewReviewProvider ws={ws}>
      <SidebarProvider>
        <AppSidebar meta={meta} ws={ws} active={active} activeReview={active === "review" ? activeReview : undefined} />
        <SidebarInset className="min-w-0">
          <Header meta={meta} ws={ws} />
          <div id="content" className="mx-auto w-full max-w-7xl flex-1 p-4 pb-24 md:p-6 md:pb-24">
            <Suspense fallback={<PageFallback />}>
              <Outlet />
            </Suspense>
          </div>
        </SidebarInset>
      </SidebarProvider>
    </NewReviewProvider>
  );
}
