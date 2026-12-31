import type { RepoListItem, ReposResponse, WorkspaceSettings } from "@shared/connections";
import type { DescriptionListResponse } from "@shared/describe";
import type { TriggersResponse } from "@shared/triggers";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { FilePen, AlertTriangle, Building2, CircleCheck, CircleDot, FilterX, FolderGit2, FolderPlus, GitPullRequestArrow, History, Layers, type LucideIcon, MessageSquare, Plus, RotateCcw, ScanSearch, Search, SearchX, Tag, Trash2, Workflow, X, Zap } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { countBy, countOf, sortRows, useBulk, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { HostIcon, HostTile, hostMeta, type HostId, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useCan } from "@/lib/can";
import { type AgentsResponse, ago, api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { hostOf, useTriggers } from "./lib";
import { SetupBadge, TechChip, Tip } from "./parts";
import { RepoSheet } from "./repo-sheet";
import { AddHostedRepoDialog, TriggerLog } from "./triggers";

const useWs = () => useParams({ from: "/w/$ws" }).ws;

function useSaveSettings(ws: string) {
  return useWsMutation(ws, (patch: Partial<Pick<WorkspaceSettings, "orgs" | "local_repos">>) => api<WorkspaceSettings>(wsPath(ws), { method: "PATCH", body: patch }), {
    invalidate: [["settings"], ["repos"], ["lists"], ["list"]],
    success: "Saved",
  });
}

// ───────────────────────── add a local repo ─────────────────────────

function AddRepoDialog({ ws, open, onOpenChange }: { ws: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [path, setPath] = useState("");
  const add = useWsMutation(ws, (p: string) => api<WorkspaceSettings>(wsPath(ws, "/local"), { body: { path: p } }), {
    invalidate: [["settings"], ["repos"], ["lists"], ["list"]],
    success: "Repo added",
    silentError: true,
    onSuccess: () => close(false),
  });
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setPath("");
      add.reset();
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (path.trim()) add.mutate(path.trim());
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>Add a local repository</DialogTitle>
            <DialogDescription>Review uncommitted work, or a branch against its base, in any git repo on this computer. Local reviews can be copied as Markdown, not posted.</DialogDescription>
          </DialogHeader>
          <Field data-invalid={add.isError || undefined}>
            <FieldLabel htmlFor="repo-path">Folder</FieldLabel>
            <Input id="repo-path" autoFocus className="font-mono" placeholder="~/code/my-repo" value={path} onChange={(e) => setPath(e.target.value)} aria-invalid={add.isError} />
            {add.isError ? <FieldError>{add.error.message}</FieldError> : <FieldDescription>An absolute path, or one starting with ~/. Any folder inside the repo works.</FieldDescription>}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!path.trim() || add.isPending}>
              {add.isPending ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" />} Add repository
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── allowed orgs ─────────────────────────

function AllowedOrgs({ ws, settings }: { ws: string; settings: WorkspaceSettings | undefined }) {
  const save = useSaveSettings(ws);
  const [org, setOrg] = useState("");
  const orgs = settings?.orgs ?? [];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const o = org.trim().replace(/^@/, "");
    if (!o || orgs.some((x) => x.toLowerCase() === o.toLowerCase())) return setOrg("");
    save.mutate({ orgs: [...orgs, o] }, { onSuccess: () => setOrg("") });
  };
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Building2 className="size-4 text-muted-foreground" /> Allowed orgs and groups
        </CardTitle>
        <CardDescription>corev refuses to fetch, review or post anything outside these GitHub owners and GitLab groups. Empty: any.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!settings ? (
          <Skeleton className="h-6 w-40" />
        ) : orgs.length ? (
          <div className="flex flex-wrap gap-1.5">
            {orgs.map((o) => (
              <Badge key={o} variant="outline" className="gap-1 pr-1 font-mono">
                {o}
                <Tip label={`Remove ${o}`}>
                  <Button variant="ghost" size="icon-xs" className="size-4" aria-label={`Remove ${o}`} disabled={save.isPending} onClick={() => save.mutate({ orgs: orgs.filter((x) => x !== o) })}>
                    <X />
                  </Button>
                </Tip>
              </Badge>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Any owner is allowed.</p>
        )}
        <form className="flex gap-2" onSubmit={submit}>
          <Input className="font-mono" placeholder="my-org or my-group/sub" value={org} onChange={(e) => setOrg(e.target.value)} aria-label="Org or group to allow" disabled={!settings} />
          <Button type="submit" variant="outline" disabled={!org.trim() || save.isPending}>
            {save.isPending ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" />} Allow
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

// ───────────────────────── triggers column ─────────────────────────

/** The triggers that are on, as icons; "Manual" when none are. */
function TriggerIcons({ config, describe, local }: { config: TriggersResponse["repos"][number]["config"] | undefined; describe: DescriptionListResponse["repos"][number]["mode"] | undefined; local: boolean }) {
  const on = [
    config?.comment && { icon: MessageSquare, label: "@corev comment" },
    config?.label && { icon: Tag, label: `Label ${config.label}` },
    (config?.on_open || config?.on_push) && { icon: GitPullRequestArrow, label: config.on_open && config.on_push ? "On open and new commits" : config.on_open ? "When a PR opens" : "On new commits" },
    describe && { icon: FilePen, label: describe === "auto" ? "PR description: automatic" : "PR description: after approval" },
  ].filter((x): x is { icon: typeof Zap; label: string } => !!x);
  if (local || !on.length) return <span className="text-muted-foreground">Manual</span>;
  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      {on.map((t) => (
        <Tip key={t.label} label={t.label}>
          <t.icon tabIndex={0} aria-label={t.label} className="size-4 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </Tip>
      ))}
    </span>
  );
}

// ───────────────────────── stack and card ─────────────────────────

function Stack({ r, max = 3 }: { r: RepoListItem; max?: number }) {
  const tech = r.state?.profile.tech ?? [];
  if (!tech.length) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex max-w-72 flex-wrap gap-1">
      {tech.slice(0, max).map((t) => (
        <TechChip key={t.id} tech={t} />
      ))}
      {tech.length > max && <Badge variant="secondary">+{tech.length - max}</Badge>}
    </div>
  );
}

function RepoCard({ r, group, triggers, selected, onSelect, onOpen }: { r: RepoListItem; group: string; triggers: ReactNode; selected: boolean; onSelect: (v: boolean) => void; onOpen: () => void }) {
  return (
    <Card size="sm" className={cn("relative transition-colors hover:border-primary/40", selected && "border-primary ring-1 ring-primary/30")}>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2.5">
          <CardCheck checked={selected} onChange={onSelect} label={r.name} />
          <HostTile host={hostOf(r)} size="sm" />
          <button type="button" onClick={onOpen} className="min-w-0 truncate text-left after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
            {r.name}
          </button>
        </CardTitle>
        {r.path && <CardDescription className="truncate font-mono text-xs">{r.path}</CardDescription>}
        <CardAction className="relative">
          <SetupBadge state={r.state} />
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="relative">
          <Stack r={r} max={4} />
        </div>
        <div className="relative flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <Workflow className="size-3.5" /> {group}
          </span>
          <span className="flex items-center gap-1.5">
            <Zap className="size-3.5" /> {triggers}
          </span>
          <span className="ml-auto">{r.state ? `Detected ${ago(r.state.detected_at)}` : "Not detected"}</span>
        </div>
      </CardContent>
    </Card>
  );
}

// ───────────────────────── page ─────────────────────────

type SetupStatus = "ready" | "suggestions" | "none";
const setupStatus = (r: RepoListItem): SetupStatus => (!r.state ? "none" : r.state.pending.length ? "suggestions" : "ready");
const setupMeta: Record<SetupStatus, { label: string; icon: LucideIcon; tone: string }> = {
  ready: { label: "Set up", icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400" },
  suggestions: { label: "Suggestions waiting", icon: CircleDot, tone: "text-amber-600 dark:text-amber-400" },
  none: { label: "Not detected", icon: ScanSearch, tone: "text-muted-foreground" },
};

export default function ReposPage() {
  const ws = useWs();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { repo?: string };
  const can = useCan(ws);
  const settings = useWsQuery<WorkspaceSettings>(ws, "", { key: ["settings"] });
  const list = useWsQuery<ReposResponse>(ws, "/repos", { key: ["repos"] });
  const triggers = useTriggers(ws);
  const described = useWsQuery<DescriptionListResponse>(ws, "/descriptions");
  const agents = useWsQuery<AgentsResponse>(ws, "/agents", { key: ["agents"], staleTime: 60_000 });
  const groupName = Object.fromEntries((agents.data?.groups ?? []).map((g) => [g.id, g.name]));
  const save = useSaveSettings(ws);
  const bulk = useBulk(ws);
  const [query, setQuery] = useState("");
  const [hosts, setHosts] = useUrlList("host");
  const [statuses, setStatuses] = useUrlList("setup");
  const [groups, setGroups] = useUrlList("group");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("repos", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [adding, setAdding] = useState(false);
  const [addingHosted, setAddingHosted] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  // Hosted repos with triggers or PR descriptions but no review yet join the list.
  const listed = list.data?.repos ?? [];
  const known = new Set(listed.map((r) => r.key));
  const extra = new Set([...(triggers.data?.repos ?? []), ...(described.data?.repos ?? [])].map((r) => r.key).filter((k) => !known.has(k)));
  const all: RepoListItem[] = [
    ...listed,
    ...[...extra].map((key) => ({ key, provider: key.slice(0, key.indexOf(":")) as RepoListItem["provider"], name: key.slice(key.indexOf(":") + 1), path: null, ref: null, listed: false, state: null })),
  ];
  const describeOf = new Map((described.data?.repos ?? []).map((d) => [d.key, d.mode]));
  const triggerOf = new Map((triggers.data?.repos ?? []).map((t) => [t.key, t.config]));
  const groupOf = (r: RepoListItem) => r.state?.setup.group ?? "";
  const groupLabel = (id: string) => (id ? (groupName[id] ?? id) : "Default");
  const q = query.trim().toLowerCase();
  const shown = all.filter(
    (r) =>
      (!hosts.length || hosts.includes(hostOf(r))) &&
      (!statuses.length || statuses.includes(setupStatus(r))) &&
      (!groups.length || groups.includes(groupOf(r))) &&
      (r.name.toLowerCase().includes(q) || (r.path ?? "").toLowerCase().includes(q)),
  );
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((r) => r.key));
  const picked = shown.filter((r) => selected.has(r.key));
  const filtered = !!(q || hosts.length || statuses.length || groups.length);
  const resetFilters = () => {
    setQuery("");
    clearUrl(["host", "setup", "group"]);
  };

  const hostCount = countBy(all, hostOf);
  const hostOpts: FilterOption[] = [...hostCount].map(([h, n]) => ({ value: h, label: hostMeta[h as HostId].name, icon: <HostIcon host={h as HostId} />, count: n }));
  const statusCount = countBy(all, setupStatus);
  const statusOpts: FilterOption[] = (Object.keys(setupMeta) as SetupStatus[]).map((k) => {
    const M = setupMeta[k].icon;
    return { value: k, label: setupMeta[k].label, icon: <M className={setupMeta[k].tone} />, count: statusCount.get(k) ?? 0 };
  });
  const groupCount = countBy(all, groupOf);
  const groupOpts: FilterOption[] = [...groupCount].map(([g, n]) => ({ value: g, label: groupLabel(g), icon: <Workflow />, count: n }));

  // ?repo=<key> opens that repo's sheet, so a link can point at one repo.
  const current = all.find((r) => r.key === search.repo) ?? null;
  const open = (r: RepoListItem | null) => void navigate({ to: ".", search: (s: Record<string, unknown>) => ({ ...s, repo: r?.key }), replace: !r } as never);

  const removeLocal = (r: RepoListItem) => {
    if (!settings.data || !r.path) return;
    save.mutate({ local_repos: settings.data.local_repos.filter((p) => p !== r.path) }, { onSuccess: () => open(null) });
  };

  // Bulk: detect the stack again (one call per repo), and take local repos off the list (one settings write).
  const detectable = picked.filter((r) => r.ref);
  const removable = picked.filter((r) => r.listed && r.path);
  const detectAll = () =>
    void bulk
      .run(detectable, (r) => api(wsPath(ws, "/repos/setup/detect"), { body: { ref: r.ref } }), { done: (n) => `Detected ${countOf(n, "repository", "repositories")}`, invalidate: [["repos"]], name: (r) => r.name })
      .then(clear);
  const removeAll = () => {
    if (!settings.data) return;
    const paths = new Set(removable.map((r) => r.path));
    save.mutate({ local_repos: settings.data.local_repos.filter((p) => !paths.has(p)) }, { onSuccess: () => (clear(), setConfirmRemove(false)) });
  };

  const columns: Column<RepoListItem>[] = [
    {
      id: "name",
      header: "Repository",
      sortValue: (r) => r.name,
      className: "w-full max-w-0",
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <HostTile host={hostOf(r)} size="sm" />
          <div className="min-w-0">
            <div className="truncate font-medium">{r.name}</div>
            {r.path && <div className="truncate font-mono text-xs text-muted-foreground">{r.path}</div>}
          </div>
        </div>
      ),
    },
    {
      id: "stack",
      header: "Stack",
      hideBelow: "@5xl",
      sortValue: (r) => r.state?.profile.tech.length ?? null,
      className: "whitespace-normal",
      cell: (r) => <Stack r={r} />,
    },
    { id: "group", header: "Group", hideBelow: "@3xl", sortValue: (r) => groupLabel(groupOf(r)), className: "text-muted-foreground", cell: (r) => groupLabel(groupOf(r)) },
    { id: "triggers", header: "Triggers", hideBelow: "@3xl", cell: (r) => <TriggerIcons config={triggerOf.get(r.key)} describe={describeOf.get(r.key)} local={r.provider === "local"} /> },
    { id: "detected", header: "Detected", hideBelow: "@xl", sortValue: (r) => (r.state ? -r.state.detected_at : null), className: "text-muted-foreground", cell: (r) => (r.state ? ago(r.state.detected_at) : "—") },
    { id: "setup", header: "Setup", align: "right", sortValue: (r) => ["suggestions", "none", "ready"].indexOf(setupStatus(r)), cell: (r) => <SetupBadge state={r.state} /> },
  ];

  return (
    <>
      <PageHeader
        title="Repositories"
        description="Each repo's detected stack and the review setup corev keeps for it, within the workspace policies."
        actions={
          <>
            <Button variant="outline" onClick={() => setAddingHosted(true)}>
              <Plus data-icon="inline-start" /> Add hosted repo
            </Button>
            <Button onClick={() => setAdding(true)}>
              <FolderPlus data-icon="inline-start" /> Add local repo
            </Button>
          </>
        }
      />

      <div className="mb-6">
        <AllowedOrgs ws={ws} settings={settings.data} />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search repositories" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search repositories" />
        </InputGroup>
        <MultiSelectFilter label="Host" icon={Layers} options={hostOpts} value={hosts} onChange={setHosts} />
        <MultiSelectFilter label="Setup" icon={CircleCheck} options={statusOpts} value={statuses} onChange={setStatuses} />
        <MultiSelectFilter label="Group" icon={Workflow} options={groupOpts} value={groups} onChange={setGroups} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          {list.data && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {shown.length} of {all.length}
            </span>
          )}
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {list.isPending ? (
        <Card className="gap-0 py-0">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 border-b px-4 py-3 last:border-b-0">
              <Skeleton className="size-5" />
              <Skeleton className="h-4 w-48" />
              <Skeleton className="ml-auto h-5 w-24" />
            </div>
          ))}
        </Card>
      ) : list.isError ? (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>Couldn't load the repositories</AlertTitle>
          <AlertDescription>
            <p>{list.error.message}</p>
            <Button size="sm" variant="outline" className="mt-2" onClick={() => void list.refetch()}>
              <RotateCcw data-icon="inline-start" /> Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : all.length === 0 ? (
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FolderGit2 />
              </EmptyMedia>
              <EmptyTitle>No repositories yet</EmptyTitle>
              <EmptyDescription>Add a git repo on this computer to review its uncommitted work or branches. GitHub and GitLab repos show up here once corev has reviewed them.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => setAdding(true)}>
                <FolderPlus data-icon="inline-start" /> Add local repo
              </Button>
            </EmptyContent>
          </Empty>
        </Card>
      ) : shown.length === 0 ? (
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SearchX />
              </EmptyMedia>
              <EmptyTitle>No repositories match</EmptyTitle>
              <EmptyDescription>Try another name, host, setup or group.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" size="sm" onClick={resetFilters}>
                <FilterX data-icon="inline-start" /> Clear filters
              </Button>
            </EmptyContent>
          </Empty>
        </Card>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable
            label="Repositories"
            rows={shown}
            columns={columns}
            rowId={(r) => r.key}
            rowLabel={(r) => r.name}
            selected={selected}
            onSelectedChange={setSelected}
            sort={sort}
            onSortChange={setSort}
            onRowClick={open}
          />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((r) => (
            <RepoCard
              key={r.key}
              r={r}
              group={groupLabel(groupOf(r))}
              triggers={<TriggerIcons config={triggerOf.get(r.key)} describe={describeOf.get(r.key)} local={r.provider === "local"} />}
              selected={selected.has(r.key)}
              onSelect={(v) => toggle(r.key, v)}
              onOpen={() => open(r)}
            />
          ))}
        </CardGrid>
      )}

      <BulkBar count={picked.length} onClear={clear}>
        {can("repos.manage") && (
          <>
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!detectable.length || bulk.pending} onClick={detectAll}>
              {bulk.pending ? <Spinner /> : <ScanSearch />} Detect again{detectable.length < picked.length ? ` (${detectable.length})` : ""}
            </Button>
            <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!removable.length || save.isPending} onClick={() => setConfirmRemove(true)}>
              <Trash2 /> Remove{removable.length < picked.length ? ` (${removable.length})` : ""}
            </Button>
          </>
        )}
      </BulkBar>
      <ConfirmBulk open={confirmRemove} onOpenChange={setConfirmRemove} title={`Remove ${countOf(removable.length, "local repository", "local repositories")}?`} confirm="Remove" onConfirm={removeAll}>
        corev stops listing {removable.length === 1 ? "this folder" : "these folders"}. Nothing on disk changes, and past reviews stay. Hosted repos in the selection aren't affected.
      </ConfirmBulk>

      <Card size="sm" className="mt-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <History className="size-4 text-muted-foreground" /> Trigger log
          </CardTitle>
          <CardDescription>Every decision a trigger made, newest first: reviews started, skipped and why, and commands denied.</CardDescription>
        </CardHeader>
        <CardContent>
          <TriggerLog ws={ws} limit={30} />
        </CardContent>
      </Card>

      <Sheet open={!!current} onOpenChange={(o) => !o && open(null)}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          {current && <RepoSheet key={current.key} ws={ws} repo={current} onClose={() => open(null)} onRemove={current.listed ? () => removeLocal(current) : undefined} />}
        </SheetContent>
      </Sheet>

      <AddRepoDialog ws={ws} open={adding} onOpenChange={setAdding} />
      <AddHostedRepoDialog ws={ws} open={addingHosted} onOpenChange={setAddingHosted} onAdded={(key) => void navigate({ to: ".", search: (x: Record<string, unknown>) => ({ ...x, repo: key }) } as never)} />
    </>
  );
}
