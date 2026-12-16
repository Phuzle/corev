// PR groups: one change across repositories and hosts, followed until every part has merged.
// Suggestions, in progress and archived, as cards or a table. Mockup: mockups/screens/pr-groups.tsx.
import type { PrGroupSuggestion, PrGroupSummary, PrHost } from "@shared/prs";
import { Link, useNavigate } from "@tanstack/react-router";
import { Archive, ArchiveRestore, CircleCheck, ClipboardCopy, EyeOff, FolderPlus, GitBranch, Layers, Lightbulb, Plus, Tag, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data/data-table";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, ViewToggle } from "@/components/data/view-toggle";
import { HostIcon, PageHeader } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { NewGroupDialog } from "./dialogs";
import { copyChecklists, deleteWhy, GroupMenu, useDeleteGroups } from "./group-parts";
import { ago, hiddenText, hostForRef, plural, prRef, shortPrRef, useGroupActions, usePrGroups, useSuggestions, useWs } from "./lib";
import { Disabled, Help, LoadError, NextBadge, Progress, useWriteWhy } from "./parts";

const hostsOf = (g: PrGroupSummary) => [...new Set(g.repos.map((k) => k.split(":")[0] as PrHost))];
/** The PRs of a group this member can see (merged, open and closed). */
const shownCount = (g: PrGroupSummary) => g.progress.total + g.progress.closed;

function columns(ws: string): Column<PrGroupSummary>[] {
  return [
    {
      id: "name",
      header: "Group",
      cell: (g) => (
        <div className="min-w-0">
          <Link to="/w/$ws/pr-groups/$id" params={{ ws, id: g.id }} className="font-medium hover:underline">
            {g.name}
          </Link>
          {g.description && <div className="truncate text-xs text-muted-foreground">{g.description}</div>}
          {g.hidden > 0 && (
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <EyeOff className="size-3" /> {hiddenText(g.hidden, "list")}
            </div>
          )}
        </div>
      ),
      sortValue: (g) => g.name,
      className: "max-w-0 w-full",
    },
    {
      id: "progress",
      header: "Progress",
      cell: (g) => (
        <div className="flex w-28 items-center gap-2 @xl:w-36">
          <Progress merged={g.progress.merged} total={g.progress.total} />
          <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
            {g.progress.merged}/{g.progress.total}
          </span>
        </div>
      ),
      sortValue: (g) => (g.progress.total ? g.progress.merged / g.progress.total : 0),
    },
    {
      id: "left",
      header: "What's left",
      cell: (g) =>
        g.left.length ? (
          <div className="flex flex-wrap gap-1">
            {g.left.map((l) => (
              <NextBadge key={l.ref} step={l.next} short />
            ))}
          </div>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground">
            <CircleCheck className="size-3.5" /> {g.progress.merged ? "All merged" : "Nothing open"}
          </span>
        ),
      sortValue: (g) => g.left.length,
      hideBelow: "@3xl",
    },
    {
      id: "hosts",
      header: "Hosts",
      cell: (g) => (
        <span className="flex gap-1">
          {hostsOf(g).map((h) => (
            <HostIcon key={h} host={h} className="size-3.5" />
          ))}
        </span>
      ),
      hideBelow: "@2xl",
    },
    { id: "prs", header: "PRs", cell: (g) => <span className="tabular-nums">{shownCount(g)}</span>, sortValue: shownCount, align: "right", hideBelow: "@xl" },
    { id: "created", header: "Created", cell: (g) => <span className="text-xs whitespace-nowrap text-muted-foreground">{ago(g.created_at)}</span>, sortValue: (g) => -g.created_at, hideBelow: "@xl" },
    { id: "menu", header: <span className="sr-only">Actions</span>, cell: (g) => <GroupMenu ws={ws} g={g} /> },
  ];
}

function GroupCard({ ws, g, selected, onSelect }: { ws: string; g: PrGroupSummary; selected: boolean; onSelect: (v: boolean) => void }) {
  const p = g.progress;
  return (
    <Card className={selected ? "gap-4 border-primary ring-1 ring-primary/30" : "gap-4"}>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          <Checkbox checked={selected} onCheckedChange={(v) => onSelect(v === true)} aria-label={`Select ${g.name}`} />
          <Link to="/w/$ws/pr-groups/$id" params={{ ws, id: g.id }} className="min-w-0 truncate hover:underline">
            {g.name}
          </Link>
        </CardTitle>
        {g.description && <CardDescription>{g.description}</CardDescription>}
        <CardAction>
          <GroupMenu ws={ws} g={g} />
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="tabular-nums">
              {p.merged} of {p.total} merged
            </span>
            {p.closed > 0 && <span className="text-xs text-muted-foreground">{p.closed} closed, not counted</span>}
          </div>
          <Progress merged={p.merged} total={p.total} />
        </div>
        {g.left.length > 0 ? (
          <ul className="space-y-1.5">
            {g.left.map((l) => (
              <li key={l.ref} className="flex items-center gap-2 text-sm">
                <HostIcon host={hostForRef(l.ref, g.repos)} />
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">{shortPrRef(l.ref)}</span>
                <NextBadge step={l.next} short />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{shownCount(g) ? (p.merged ? "Everything in it has merged." : "Nothing in it is open.") : "No pull requests in it yet."}</p>
        )}
        {g.hidden > 0 && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <EyeOff className="size-3.5 shrink-0" /> {hiddenText(g.hidden, "list")}
          </p>
        )}
      </CardContent>
      <CardFooter className="mt-auto justify-between gap-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          {hostsOf(g).map((h) => (
            <HostIcon key={h} host={h} className="size-3.5" />
          ))}
          <Layers className="ml-1 size-3.5" /> {plural(shownCount(g), "PR")}
        </span>
        <span>created {ago(g.created_at)}</span>
      </CardFooter>
    </Card>
  );
}

function Suggestions({ ws }: { ws: string }) {
  const q = useSuggestions(ws);
  const actions = useGroupActions(ws);
  const writeWhy = useWriteWhy(ws);
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const create = async (s: PrGroupSuggestion) => {
    setBusy(s.key);
    try {
      const g = await actions.create({ name: s.name, prs: s.prs.map((p) => p.ref) });
      toast.success(`Created the ${g.name} group`, { action: { label: "Open", onClick: () => void navigate({ to: "/w/$ws/pr-groups/$id", params: { ws, id: g.id } }) } });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const list = q.data?.suggestions ?? [];
  return (
    <section className="mb-8 space-y-3" aria-labelledby="suggested">
      <h2 id="suggested" className="flex items-center gap-1.5 text-sm font-medium">
        <Lightbulb className="size-4 text-amber-500" /> Suggested
        <Help>Open PRs in different repositories that share a branch name or a ticket key like ABC-123, and aren't in a group yet.</Help>
      </h2>
      {q.isPending ? (
        <div className="grid gap-3 lg:grid-cols-2">
          <Skeleton className="h-28 rounded-xl" />
          <Skeleton className="hidden h-28 rounded-xl lg:block" />
        </div>
      ) : q.isError ? (
        <p className="text-sm text-destructive">Couldn't load suggestions: {q.error.message}</p>
      ) : list.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing to suggest: no open PRs in different repositories share a branch name or ticket key outside a group.</p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {list.map((s) => (
            <Card key={s.key} className="gap-3 border-dashed py-4">
              <CardHeader className="px-4">
                <CardTitle className="flex min-w-0 items-center gap-1.5 text-sm">
                  {s.why === "ticket" ? <Tag className="size-4 shrink-0 text-muted-foreground" /> : <GitBranch className="size-4 shrink-0 text-muted-foreground" />}
                  <span className="truncate font-mono">{s.name}</span>
                </CardTitle>
                <CardDescription>
                  {plural(s.prs.length, "open PR")} share this {s.why === "ticket" ? "ticket key" : "branch name"}.
                </CardDescription>
                <CardAction className="flex gap-1">
                  <Disabled why={writeWhy}>
                    <Button size="sm" disabled={!!writeWhy || busy === s.key} onClick={() => void create(s)}>
                      {busy === s.key ? <Spinner /> : <FolderPlus />} <span className="hidden sm:inline">Create group</span>
                      <span className="sm:hidden">Create</span>
                    </Button>
                  </Disabled>
                  {!writeWhy && (
                    <Button size="icon" variant="ghost" className="size-8" aria-label={`Don't suggest ${s.name} again`} onClick={() => void actions.dismiss(s.key, s.name)}>
                      <X />
                    </Button>
                  )}
                </CardAction>
              </CardHeader>
              <CardContent className="space-y-1 px-4">
                {s.prs.map((p) => (
                  <div key={p.ref} className="flex items-center gap-2 text-sm">
                    <HostIcon host={p.host} className="shrink-0" />
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">{prRef(p)}</span>
                    <span className="min-w-0 flex-1 truncate">{p.title}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}

export default function GroupsPage() {
  const ws = useWs();
  const q = usePrGroups(ws);
  const actions = useGroupActions(ws);
  const writeWhy = useWriteWhy(ws);
  const [tab, setTab] = useState<"active" | "archived">("active");
  const [creating, setCreating] = useState(false);
  const [view, setView] = useViewMode("pr-groups", "cards");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const all = useMemo(() => q.data?.groups ?? [], [q.data]);
  const list = all.filter((g) => (tab === "archived" ? g.archived : !g.archived));
  const picked = list.filter((g) => selected.has(g.id));
  const cols = useMemo(() => columns(ws), [ws]);
  const clear = () => setSelected(new Set());
  const del = useDeleteGroups(ws, clear);
  const noDelete = picked.find((g) => deleteWhy(g));

  return (
    <>
      <PageHeader
        title="PR groups"
        description="Follow one change across repositories and hosts, like an API PR, the web PR that uses it and the docs PR, until every part has merged."
        actions={
          <Disabled why={writeWhy}>
            <Button disabled={!!writeWhy} onClick={() => setCreating(true)}>
              <Plus /> New group
            </Button>
          </Disabled>
        }
      />

      <Suggestions ws={ws} />

      <div className="mb-3 flex items-center justify-between gap-2">
        <Tabs
          value={tab}
          onValueChange={(v) => {
            setTab(v as "active" | "archived");
            clear();
          }}
        >
          <TabsList>
            <TabsTrigger value="active">In progress{q.data ? ` · ${all.filter((g) => !g.archived).length}` : ""}</TabsTrigger>
            <TabsTrigger value="archived">Archived{q.data ? ` · ${all.filter((g) => g.archived).length}` : ""}</TabsTrigger>
          </TabsList>
        </Tabs>
        <ViewToggle value={view} onChange={setView} />
      </div>

      {q.isPending ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {[0, 1].map((i) => (
            <Card key={i} className="gap-3 px-6">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-3 w-64" />
              <Skeleton className="h-2 w-full" />
              <Skeleton className="h-4 w-40" />
            </Card>
          ))}
        </div>
      ) : q.isError ? (
        <LoadError what="the PR groups" error={q.error} retry={() => void q.refetch()} />
      ) : list.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">{tab === "archived" ? <Archive /> : <Layers />}</EmptyMedia>
            <EmptyTitle>{tab === "archived" ? "No archived groups" : "No groups in progress"}</EmptyTitle>
            <EmptyDescription>
              {tab === "archived"
                ? "Archive a group when its change has shipped; it keeps its PRs and can come back."
                : "Group the PRs of one change from the Pull requests list, take a suggestion above, or start one here."}
            </EmptyDescription>
          </EmptyHeader>
          {tab === "active" && !writeWhy && (
            <EmptyContent>
              <Button onClick={() => setCreating(true)}>
                <Plus /> New group
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="PR groups" rows={list} columns={cols} rowId={(g) => g.id} selected={selected} onSelectedChange={setSelected} defaultSort={{ id: "progress", dir: "asc" }} />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {list.map((g) => (
            <GroupCard
              key={g.id}
              ws={ws}
              g={g}
              selected={selected.has(g.id)}
              onSelect={(v) =>
                setSelected((s) => {
                  const n = new Set(s);
                  if (v) n.add(g.id);
                  else n.delete(g.id);
                  return n;
                })
              }
            />
          ))}
        </div>
      )}

      <BulkBar count={picked.length} onClear={clear} noun={picked.length === 1 ? "group" : "groups"}>
        <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => void copyChecklists(ws, picked)}>
          <ClipboardCopy /> Copy checklists
        </Button>
        <Disabled why={writeWhy}>
          {tab === "archived" ? (
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!!writeWhy} onClick={() => void actions.unarchive(picked).then(clear)}>
              <ArchiveRestore /> Bring back
            </Button>
          ) : (
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!!writeWhy} onClick={() => void actions.archive(picked).then(clear)}>
              <Archive /> Archive
            </Button>
          )}
        </Disabled>
        <Disabled why={writeWhy ?? (noDelete ? `${noDelete.name}: ${deleteWhy(noDelete)}` : null)}>
          <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!!writeWhy || !!noDelete} onClick={() => del.ask(picked)}>
            <Trash2 /> Delete…
          </Button>
        </Disabled>
      </BulkBar>

      {del.dialog}
      <NewGroupDialog ws={ws} prs={creating ? [] : null} onOpenChange={setCreating} />
    </>
  );
}
