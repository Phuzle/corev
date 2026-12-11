import type { RepoListItem, ReposResponse, WorkspaceSettings } from "@shared/connections";
import type { TriggersResponse } from "@shared/triggers";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { AlertTriangle, Building2, ChevronRight, FilterX, FolderGit2, FolderPlus, GitPullRequestArrow, History, Layers, MessageSquare, Plus, RotateCcw, Search, SearchX, Tag, X, Zap } from "lucide-react";
import { type FormEvent, useState } from "react";
import { HostIcon, HostTile, hostMeta, type HostId, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
function TriggerIcons({ config, local }: { config: TriggersResponse["repos"][number]["config"] | undefined; local: boolean }) {
  const on = [
    config?.comment && { icon: MessageSquare, label: "@corev comment" },
    config?.label && { icon: Tag, label: `Label ${config.label}` },
    (config?.on_open || config?.on_push) && { icon: GitPullRequestArrow, label: config.on_open && config.on_push ? "On open and new commits" : config.on_open ? "When a PR opens" : "On new commits" },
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

// ───────────────────────── page ─────────────────────────

export default function ReposPage() {
  const ws = useWs();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { repo?: string };
  const settings = useWsQuery<WorkspaceSettings>(ws, "", { key: ["settings"] });
  const list = useWsQuery<ReposResponse>(ws, "/repos", { key: ["repos"] });
  const triggers = useTriggers(ws);
  const agents = useWsQuery<AgentsResponse>(ws, "/agents", { key: ["agents"], staleTime: 60_000 });
  const groupName = Object.fromEntries((agents.data?.groups ?? []).map((g) => [g.id, g.name]));
  const save = useSaveSettings(ws);
  const [query, setQuery] = useState("");
  const [host, setHost] = useState<"all" | HostId>("all");
  const [adding, setAdding] = useState(false);
  const [addingHosted, setAddingHosted] = useState(false);

  // Hosted repos with triggers but no review yet join the list.
  const listed = list.data?.repos ?? [];
  const all: RepoListItem[] = [
    ...listed,
    ...(triggers.data?.repos ?? [])
      .filter((t) => !listed.some((r) => r.key === t.key))
      .map((t) => ({ key: t.key, provider: t.provider, name: t.repo, path: null, ref: null, listed: false, state: null })),
  ];
  const triggerOf = new Map((triggers.data?.repos ?? []).map((t) => [t.key, t.config]));
  const hostsPresent = [...new Set(all.map(hostOf))];
  const q = query.trim().toLowerCase();
  const shown = all.filter((r) => (host === "all" || hostOf(r) === host) && (r.name.toLowerCase().includes(q) || (r.path ?? "").toLowerCase().includes(q)));
  // ?repo=<key> opens that repo's sheet, so a link can point at one repo.
  const selected = all.find((r) => r.key === search.repo) ?? null;
  const open = (r: RepoListItem | null) => void navigate({ to: ".", search: (s: Record<string, unknown>) => ({ ...s, repo: r?.key }), replace: !r } as never);

  const removeLocal = (r: RepoListItem) => {
    if (!settings.data || !r.path) return;
    save.mutate({ local_repos: settings.data.local_repos.filter((p) => p !== r.path) }, { onSuccess: () => open(null) });
  };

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
        <InputGroup className="w-full sm:w-72">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search repositories" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search repositories" />
        </InputGroup>
        <Select value={host} onValueChange={(v) => setHost(v as "all" | HostId)}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Filter by host">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">
              <Layers /> All hosts
            </SelectItem>
            {hostsPresent.map((h) => (
              <SelectItem key={h} value={h}>
                <HostIcon host={h} /> {hostMeta[h].name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {list.data && (
          <span className="text-xs text-muted-foreground sm:ml-auto">
            {shown.length} of {all.length}
          </span>
        )}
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
      ) : (
        <Card className="py-0">
          {shown.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SearchX />
                </EmptyMedia>
                <EmptyTitle>No repositories match</EmptyTitle>
                <EmptyDescription>Try another name or host.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setQuery("");
                    setHost("all");
                  }}
                >
                  <FilterX data-icon="inline-start" /> Clear filters
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">Repository</TableHead>
                  <TableHead className="hidden lg:table-cell">Stack</TableHead>
                  <TableHead className="hidden md:table-cell">Group</TableHead>
                  <TableHead className="hidden md:table-cell">Triggers</TableHead>
                  <TableHead className="hidden sm:table-cell">Detected</TableHead>
                  <TableHead className="text-right">Setup</TableHead>
                  <TableHead className="w-8 pr-4" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((r) => {
                  const tech = r.state?.profile.tech ?? [];
                  return (
                    <TableRow
                      key={r.key}
                      tabIndex={0}
                      className="cursor-pointer"
                      aria-label={`Open ${r.name}`}
                      onClick={() => open(r)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          open(r);
                        }
                      }}
                    >
                      <TableCell className="w-full max-w-0 pl-4">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <HostTile host={hostOf(r)} size="sm" />
                          <div className="min-w-0">
                            <div className="truncate font-medium">{r.name}</div>
                            {r.path && <div className="truncate font-mono text-xs text-muted-foreground">{r.path}</div>}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden whitespace-normal lg:table-cell">
                        {tech.length ? (
                          <div className="flex w-72 flex-wrap gap-1">
                            {tech.slice(0, 3).map((t) => (
                              <TechChip key={t.id} tech={t} />
                            ))}
                            {tech.length > 3 && <Badge variant="secondary">+{tech.length - 3}</Badge>}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground md:table-cell">{r.state?.setup.group ? (groupName[r.state.setup.group] ?? r.state.setup.group) : "Default"}</TableCell>
                      <TableCell className="hidden md:table-cell">
                        <TriggerIcons config={triggerOf.get(r.key)} local={r.provider === "local"} />
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground sm:table-cell">{r.state ? ago(r.state.detected_at) : "—"}</TableCell>
                      <TableCell className="text-right">
                        <SetupBadge state={r.state} />
                      </TableCell>
                      <TableCell className="pr-4">
                        <ChevronRight className="size-4 text-muted-foreground" />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Card>
      )}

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

      <Sheet open={!!selected} onOpenChange={(o) => !o && open(null)}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          {selected && <RepoSheet key={selected.key} ws={ws} repo={selected} onClose={() => open(null)} onRemove={selected.listed ? () => removeLocal(selected) : undefined} />}
        </SheetContent>
      </Sheet>

      <AddRepoDialog ws={ws} open={adding} onOpenChange={setAdding} />
      <AddHostedRepoDialog ws={ws} open={addingHosted} onOpenChange={setAddingHosted} onAdded={(key) => void navigate({ to: ".", search: (x: Record<string, unknown>) => ({ ...x, repo: key }) } as never)} />
    </>
  );
}
