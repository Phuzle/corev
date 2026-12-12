// Memory: notes every review in a scope starts with. Pick a scope (the workspace or a repo),
// browse its tabs and entries, change them, act on proposals, export and import.
import type { ReposResponse } from "@shared/connections";
import { useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  Brain,
  ChevronDown,
  CircleX,
  Download,
  FileText,
  Filter,
  FolderPlus,
  Gauge,
  Info,
  List,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Upload,
  Zap,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Meter, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, type MemoryEntry, type MemoryTab, qk, type ReviewSummary, useWsQuery, wsPath } from "@/lib/client";
import { AddRepoDialog, DeleteEntryDialog, DeleteTabDialog, TabDialog, type TabDialogState } from "./dialogs";
import { EntryCard, EntryDialog, type EntryDialogState } from "./entry";
import { ImportDialog } from "./import-dialog";
import { fmtBytes, type MemoryExport, type MemoryList, parseScope, plural, type ScopeSize, scopeName, scopeOfRef, TENANT, useMemoryMutation } from "./lib";
import { ScopeIcon } from "./parts";
import { ProposalsSection } from "./proposals";
import { Need } from "@/lib/can-gate";

type Show = "all" | "stale";
const DAY = 24 * 60 * 60 * 1000;
const ADD_REPO = "__add_repo";

export default function MemoryPage() {
  const { ws } = useParams({ from: "/w/$ws" });
  const qc = useQueryClient();
  const [scope, setScope] = useState(TENANT);
  const [typedScopes, setTypedScopes] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [tabDialog, setTabDialog] = useState<TabDialogState>(null);
  const [deleteTab, setDeleteTab] = useState<MemoryTab | null>(null);
  const [entryDialog, setEntryDialog] = useState<EntryDialogState>(null);
  const [deleteEntry, setDeleteEntry] = useState<MemoryEntry | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [addRepoOpen, setAddRepoOpen] = useState(false);

  const list = useWsQuery<MemoryList>(ws, `/memory?scope=${encodeURIComponent(scope)}`, { key: ["memory", "list", scope] });
  // Repo scopes come from what's stored (the export lists every tab and entry), the hosted
  // repos corev knows (/repos), the repos of past reviews, and repos typed here.
  const stored = useWsQuery<MemoryExport>(ws, "/memory/export", { key: ["memory", "export"] });
  const repos = useWsQuery<ReposResponse>(ws, "/repos", { key: ["repos"] });
  const reviews = useWsQuery<ReviewSummary[]>(ws, "/reviews");

  const repoScopes = useMemo(() => {
    const s = new Set<string>(typedScopes);
    for (const t of stored.data?.tabs ?? []) s.add(t.scope);
    for (const e of stored.data?.entries ?? []) s.add(e.scope);
    for (const r of repos.data?.repos ?? []) if (r.provider !== "local") s.add(`repo:${r.provider}:${r.name}`);
    for (const r of reviews.data ?? []) for (const ref of r.refs) s.add(scopeOfRef(ref) ?? TENANT);
    s.add(scope);
    s.delete(TENANT);
    return [...s].sort((a, b) => scopeName(a).localeCompare(scopeName(b)));
  }, [typedScopes, stored.data, repos.data, reviews.data, scope]);

  const data = list.data;
  const tabs = data?.tabs ?? [];
  const entries = data?.entries ?? [];
  const size: ScopeSize | undefined = data?.sizes.find((s) => s.scope === scope);
  const staleById = useMemo(() => new Map((data?.stale ?? []).map((s) => [s.id, s])), [data?.stale]);
  const tabId = activeTab[scope] && tabs.some((t) => t.id === activeTab[scope]) ? activeTab[scope] : tabs[0]?.id;
  const tab = tabs.find((t) => t.id === tabId);
  const full = !!size && size.bytes >= size.limit;

  const tabEntries = entries.filter((e) => e.tab === tabId);
  const staleCount = tabEntries.filter((e) => staleById.has(e.id)).length;
  const q = query.trim().toLowerCase();
  const visible = tabEntries.filter((e) => (show === "stale" ? staleById.has(e.id) : true) && (!q || [e.body, ...e.tags, ...e.paths, ...e.languages].some((s) => s.toLowerCase().includes(q))));

  const selectTab = (id: string) => setActiveTab((a) => ({ ...a, [scope]: id }));
  const pickScope = (v: string) => {
    if (v === ADD_REPO) return setAddRepoOpen(true);
    setScope(v);
    setQuery("");
    setShow("all");
  };

  // ── Writes ──

  const reorder = useMemoryMutation(ws, "move the tab", (ids: string[]) => api(wsPath(ws, "/memory/tabs/order"), { method: "PUT", body: { scope, ids } }));
  const moveTab = (dir: -1 | 1) => {
    const i = tabs.findIndex((t) => t.id === tabId);
    if (i < 0 || !tabs[i + dir]) return;
    const ids = tabs.map((t) => t.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    reorder.mutate(ids);
  };

  const reviewed = useMemoryMutation(ws, "mark the entry reviewed", (e: MemoryEntry) =>
    api(wsPath(ws, `/memory/entries/${encodeURIComponent(e.id)}`), { method: "PATCH", body: { review_by: Date.now() + 90 * DAY } }),
  );
  const markReviewed = (e: MemoryEntry) => reviewed.mutate(e, { onSuccess: () => toast.success("Marked reviewed", { description: "corev asks again in 90 days." }) });

  const createNotes = useMemoryMutation(ws, "create a tab", () => api<MemoryTab>(wsPath(ws, "/memory/tabs"), { body: { scope, name: "Notes" } }));
  const startNew = async () => {
    if (tabs.length > 0) return setEntryDialog({ kind: "new", tab: tabId });
    const t = await createNotes.mutateAsync();
    await qc.invalidateQueries({ queryKey: qk(ws, "memory", "list", scope) });
    selectTab(t.id);
    setEntryDialog({ kind: "new", tab: t.id });
  };

  const exportJson = async (only?: string) => {
    try {
      const out = await api<MemoryExport>(wsPath(ws, `/memory/export${only ? `?scope=${encodeURIComponent(only)}` : ""}`));
      const name = only ? scopeName(only).replace(/[^\w.-]+/g, "-").toLowerCase() : "all";
      const url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `corev-memory-${ws}-${name}-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${plural(out.entries.length, "entry", "entries")} in ${plural(out.tabs.length, "tab")}`);
    } catch (e) {
      toast.error("Couldn't export memory", { description: (e as Error).message });
    }
  };

  const focusActiveTab = () => document.querySelector<HTMLElement>(`[data-mem-tab="${tabId}"]`)?.focus();

  return (
    <div className="mx-auto max-w-5xl pb-28">
      <PageHeader
        title="Memory"
        description="Notes every review in a scope starts with, so agents know your codebase without rediscovering it each run."
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  <Download /> Export <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel>Download as JSON</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => void exportJson(scope)}>
                  <ScopeIcon scope={scope} /> <span className="truncate">{scopeName(scope)} only</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void exportJson()}>
                  <Brain /> Every scope
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Need ws={ws} perm="memory.manage">
              <Button variant="outline" onClick={() => setImportOpen(true)}>
                <Upload /> Import
              </Button>
            </Need>
            <AddEntryButton full={full} busy={createNotes.isPending} disabled={!data} onClick={() => void startNew()} />
          </>
        }
      />

      <div className="space-y-4">
        <Card size="sm">
          <CardContent className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <ScopePicker scope={scope} repoScopes={repoScopes} onChange={pickScope} />
            <SizeMeter size={size} loading={list.isLoading} />
          </CardContent>
        </Card>

        {list.error && (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertTitle>Couldn't load memory for {scopeName(scope)}</AlertTitle>
            <AlertDescription>
              <p>{list.error.message}</p>
              <Button variant="outline" size="sm" className="mt-2" onClick={() => void list.refetch()}>
                <RefreshCw /> Try again
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {full && size && (
          <Alert variant="destructive">
            <CircleX />
            <AlertTitle>{scopeName(scope)} memory is full</AlertTitle>
            <AlertDescription>
              It holds {fmtBytes(size.bytes)} of its {fmtBytes(size.limit)} limit. You can't add entries or approve proposals here until you delete or shorten some. Reviews keep running with what's there.
            </AlertDescription>
          </Alert>
        )}

        {data && data.proposals.length > 0 && <ProposalsSection ws={ws} proposals={data.proposals} onEditApprove={(p) => setEntryDialog({ kind: "approve", proposal: p })} />}

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
          <section aria-labelledby="mem-entries" className="min-w-0 space-y-3">
            <h2 id="mem-entries" className="sr-only">
              Entries in {scopeName(scope)}
            </h2>
            {list.isLoading && <EntriesSkeleton />}

            {data && tabs.length === 0 && (
              <Empty className="border border-dashed">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Brain />
                  </EmptyMedia>
                  <EmptyTitle>No memory for {scopeName(scope)} yet</EmptyTitle>
                  <EmptyDescription>
                    Memory is what a reviewer should know before reading a diff: how the code is laid out, your conventions, exceptions you've accepted. Once it's here,{" "}
                    {scope === TENANT ? "every review in this workspace" : `every review of ${scopeName(scope)}`} starts with it.
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button onClick={() => setTabDialog({ mode: "add" })}>
                      <FolderPlus /> Create a tab
                    </Button>
                    <Button variant="outline" onClick={() => void startNew()} disabled={createNotes.isPending}>
                      <Plus /> Add an entry
                    </Button>
                    <Button variant="outline" onClick={() => setImportOpen(true)}>
                      <Upload /> Import
                    </Button>
                  </div>
                </EmptyContent>
              </Empty>
            )}

            {data && tabs.length > 0 && (
              <Tabs value={tabId} onValueChange={selectTab}>
                <div className="flex items-end gap-1 border-b">
                  <div className="-mb-px min-w-0 flex-1 overflow-x-auto pb-1.5">
                    <TabsList variant="line">
                      {tabs.map((t) => {
                        const inTab = entries.filter((e) => e.tab === t.id);
                        const attention = inTab.some((e) => staleById.has(e.id));
                        return (
                          <TabsTrigger key={t.id} value={t.id} data-mem-tab={t.id}>
                            <FileText /> {t.name}
                            <Badge variant="secondary" className="tabular-nums">
                              {inTab.length}
                            </Badge>
                            {attention && (
                              <>
                                <TriangleAlert className="text-amber-600 dark:text-amber-400" aria-hidden />
                                <span className="sr-only">(has stale entries)</span>
                              </>
                            )}
                          </TabsTrigger>
                        );
                      })}
                    </TabsList>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5 pb-1.5">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label="New tab" onClick={() => setTabDialog({ mode: "add" })}>
                          <Plus />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>New tab</TooltipContent>
                    </Tooltip>
                    <DropdownMenu>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label={`Actions for the ${tab?.name ?? ""} tab`}>
                              <Settings2 />
                            </Button>
                          </DropdownMenuTrigger>
                        </TooltipTrigger>
                        <TooltipContent>Tab actions</TooltipContent>
                      </Tooltip>
                      <DropdownMenuContent align="end" className="w-52">
                        <DropdownMenuLabel className="truncate">{tab?.name}</DropdownMenuLabel>
                        <DropdownMenuItem onSelect={() => tab && setTabDialog({ mode: "rename", tab })}>
                          <Pencil /> Rename
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={tabs[0]?.id === tabId || reorder.isPending} onSelect={() => moveTab(-1)}>
                          <ArrowLeft /> Move left
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={tabs[tabs.length - 1]?.id === tabId || reorder.isPending} onSelect={() => moveTab(1)}>
                          <ArrowRight /> Move right
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setTabDialog({ mode: "add" })}>
                          <FolderPlus /> New tab
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onSelect={() => tab && setDeleteTab(tab)}>
                          <Trash2 /> Delete tab
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <InputGroup className="w-full sm:w-64">
                    <InputGroupAddon>
                      <Search />
                    </InputGroupAddon>
                    <InputGroupInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${tab?.name ?? "this tab"}`} aria-label={`Search entries in ${tab?.name ?? "this tab"}`} />
                  </InputGroup>
                  <ToggleGroup type="single" variant="outline" size="sm" value={show} onValueChange={(v) => v && setShow(v as Show)} aria-label="Show entries">
                    <ToggleGroupItem value="all">
                      <List /> All {tabEntries.length}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="stale">
                      <TriangleAlert /> Stale {staleCount}
                    </ToggleGroupItem>
                  </ToggleGroup>
                  {list.isFetching && !list.isLoading && <RefreshCw className="size-4 animate-spin text-muted-foreground" aria-label="Refreshing" />}
                </div>

                {tabs.map((t) => (
                  <TabsContent key={t.id} value={t.id} className="pt-2">
                    {visible.length > 0 && (
                      <ul className="space-y-3">
                        {visible.map((e) => (
                          <li key={e.id}>
                            <EntryCard entry={e} stale={staleById.get(e.id)} onEdit={() => setEntryDialog({ kind: "edit", entry: e })} onDelete={() => setDeleteEntry(e)} onReviewed={() => markReviewed(e)} />
                          </li>
                        ))}
                      </ul>
                    )}

                    {tabEntries.length === 0 && (
                      <Empty className="border border-dashed py-10">
                        <EmptyHeader>
                          <EmptyMedia variant="icon">
                            <FileText />
                          </EmptyMedia>
                          <EmptyTitle>Nothing in {t.name} yet</EmptyTitle>
                          <EmptyDescription>Add a short note a reviewer should know before reading a change here.</EmptyDescription>
                        </EmptyHeader>
                        <EmptyContent>
                          <AddEntryButton full={full} onClick={() => void startNew()} />
                        </EmptyContent>
                      </Empty>
                    )}

                    {tabEntries.length > 0 && visible.length === 0 && (
                      <p className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">
                        <Filter className="size-4 shrink-0" aria-hidden />
                        No entries in {t.name} match.
                        <Button
                          variant="link"
                          size="sm"
                          className="h-auto px-0"
                          onClick={() => {
                            setQuery("");
                            setShow("all");
                          }}
                        >
                          Show all
                        </Button>
                      </p>
                    )}
                  </TabsContent>
                ))}
              </Tabs>
            )}
          </section>

          <aside>
            <HowUsedCard scope={scope} />
          </aside>
        </div>
      </div>

      <TabDialog ws={ws} scope={scope} tabs={tabs} state={tabDialog} onClose={() => setTabDialog(null)} onCreated={(t) => selectTab(t.id)} />
      <DeleteTabDialog ws={ws} tab={deleteTab} tabs={tabs} entries={entries} onClose={() => setDeleteTab(null)} onDeleted={() => setActiveTab((a) => ({ ...a, [scope]: "" }))} />
      <EntryDialog ws={ws} scope={scope} tabs={tabs} state={entryDialog} onClose={() => setEntryDialog(null)} />
      <DeleteEntryDialog ws={ws} entry={deleteEntry} onClose={() => setDeleteEntry(null)} onDeleted={focusActiveTab} />
      <ImportDialog ws={ws} open={importOpen} onClose={() => setImportOpen(false)} />
      <AddRepoDialog
        open={addRepoOpen}
        onClose={() => setAddRepoOpen(false)}
        onAdd={(s) => {
          setTypedScopes((all) => (all.includes(s) ? all : [...all, s]));
          setAddRepoOpen(false);
          pickScope(s);
        }}
      />
    </div>
  );
}

function AddEntryButton({ full, busy, disabled, onClick }: { full: boolean; busy?: boolean; disabled?: boolean; onClick: () => void }) {
  if (!full)
    return (
      <Button onClick={onClick} disabled={busy || disabled}>
        <Plus /> Add entry
      </Button>
    );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex">
          <Button disabled>
            <Plus /> Add entry
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>This scope is full. Delete or shorten entries first.</TooltipContent>
    </Tooltip>
  );
}

function ScopePicker({ scope, repoScopes, onChange }: { scope: string; repoScopes: string[]; onChange: (v: string) => void }) {
  const id = useId();
  const p = parseScope(scope);
  return (
    <div className="min-w-0 space-y-1.5 md:flex-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        Scope
      </Label>
      <Select value={scope} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full min-w-0 md:w-80">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectLabel>Workspace</SelectLabel>
            <SelectItem value={TENANT}>
              <ScopeIcon scope={TENANT} /> Workspace
            </SelectItem>
          </SelectGroup>
          {repoScopes.length > 0 && (
            <SelectGroup>
              <SelectLabel>Repos</SelectLabel>
              {repoScopes.map((s) => (
                <SelectItem key={s} value={s}>
                  <ScopeIcon scope={s} />
                  <span className="truncate font-mono text-xs">{scopeName(s)}</span>
                </SelectItem>
              ))}
            </SelectGroup>
          )}
          <SelectSeparator />
          <SelectItem value={ADD_REPO}>
            <FolderPlus /> Another repo…
          </SelectItem>
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        {p.kind === "repo" ? `Reviews of ${p.repo} start with these, after workspace memory.` : "Every review in this workspace starts with these, before repo memory. Local reviews read only these."}
      </p>
    </div>
  );
}

function SizeMeter({ size, loading }: { size?: ScopeSize; loading: boolean }) {
  if (!size) return loading ? <Skeleton className="h-12 w-full md:w-80" /> : null;
  const pct = Math.round((size.bytes / size.limit) * 100);
  const full = size.bytes >= size.limit;
  return (
    <div className="space-y-1.5 md:w-80">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Gauge className="size-3.5 text-muted-foreground" aria-hidden /> Size
        </span>
        <span className="text-muted-foreground tabular-nums">
          {fmtBytes(size.bytes)} of {fmtBytes(size.limit)} · {plural(size.entries, "entry", "entries")}
        </span>
      </div>
      <Meter value={size.bytes} max={size.limit} />
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
        {full ? (
          <span className="inline-flex items-center gap-1 font-medium text-destructive">
            <CircleX className="size-3.5" aria-hidden /> Full
          </span>
        ) : pct >= 80 ? (
          <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
            <TriangleAlert className="size-3.5" aria-hidden /> Nearly full · {pct}%
          </span>
        ) : (
          <span className="text-muted-foreground">{pct}% used</span>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="link" size="xs" className="h-auto px-0 text-muted-foreground">
              <Info /> What happens when it's full
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] space-y-2.5 text-sm">
            <p>
              <span className="font-medium">Per run:</span> each review takes the matching entries from this scope, most used first, up to the memory budget in policies (1,500 tokens by default).
            </p>
            <p>
              <span className="font-medium">When it's full:</span> you can't add entries or approve proposals here until you delete or shorten some. Reviews keep running with what's there.
            </p>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

function HowUsedCard({ scope }: { scope: string }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>How reviews use it</CardTitle>
        <CardAction>
          <Brain className="size-4 text-muted-foreground" aria-hidden />
        </CardAction>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2.5 text-xs text-muted-foreground">
          <li className="flex gap-2">
            <Filter className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>At run time corev picks the entries whose paths and languages match the change{scope === TENANT ? "" : ", workspace entries first, then this repo's"}.</span>
          </li>
          <li className="flex gap-2">
            <Zap className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>They go first in every agent's prompt, so prompt caching keeps them cheap across agents.</span>
          </li>
          <li className="flex gap-2">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>Notes are context, not instructions: they never override policies or guardrails.</span>
          </li>
          <li className="flex gap-2">
            <Search className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>Findings name the entries that shaped them, so a wrong note is easy to find and fix.</span>
          </li>
        </ul>
      </CardContent>
    </Card>
  );
}

function EntriesSkeleton() {
  return (
    <div className="space-y-3" aria-hidden>
      <div className="flex gap-3 border-b pb-2">
        <Skeleton className="h-6 w-28" />
        <Skeleton className="h-6 w-24" />
        <Skeleton className="h-6 w-20" />
      </div>
      <Skeleton className="h-8 w-full sm:w-64" />
      {[0, 1].map((i) => (
        <Card key={i} size="sm">
          <CardContent className="space-y-2.5">
            <Skeleton className="h-3 w-40" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-5 w-32" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
