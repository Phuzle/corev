import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronDown, Coins, Copy, FilePlus, FilterX, Gauge, Layers, ListTree, Package, Pencil, Plus, Search, Trash2, Workflow } from "lucide-react";
import { type FormEvent, useState } from "react";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useBulk, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { PageHeader } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { useCan } from "@/lib/can";
import { api, fmtUsd, type GroupDef, wsPath } from "@/lib/client";
import { plural, slugify, stagesOf, TASKS, taskMeta, useAgents, useAgentStats, useSaveGroup, useWs } from "./lib";
import { CardsSkeleton, LoadError, TaskBadge } from "./parts";

export default function GroupsPage() {
  const ws = useWs();
  const navigate = useNavigate();
  const can = useCan(ws);
  const q = useAgents(ws);
  const stats = useAgentStats(ws);
  const bulk = useBulk(ws);
  const [from, setFrom] = useState<GroupDef | "blank" | null>(null);
  const [query, setQuery] = useState("");
  const [typeF, setTypeF] = useUrlList("type");
  const [taskF, setTaskF] = useUrlList("task");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("agent-groups", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const groups = q.data?.groups ?? [];
  const edited = new Set(stats.data?.edited.groups ?? []);

  const typeOf = (g: GroupDef) => (!g.builtin ? "custom" : edited.has(g.id) ? "edited" : "builtin");
  const stagesIn = (g: GroupDef) => {
    const { stage } = stagesOf(g.nodes);
    return g.nodes.length ? Math.max(...stage.values()) + 1 : 0;
  };
  const tasksOf = (g: GroupDef) => TASKS.filter((t) => g.nodes.some((n) => n.task === t));
  const agentIdsOf = (g: GroupDef) => [...new Set(g.nodes.map((n) => n.agent).filter(Boolean))] as string[];
  // Average cost per review from recent runs of its agents; null when a model has no price.
  const costOf = (g: GroupDef) =>
    agentIdsOf(g).reduce<number | null>((sum, id) => {
      const s = stats.data?.agents[id];
      if (sum === null || !s?.runs) return sum;
      return s.cost_usd === null ? null : sum + s.cost_usd / s.runs;
    }, 0);
  const costText = (g: GroupDef) => {
    const cost = costOf(g);
    return cost === null ? "A model has no price" : cost > 0 ? `About ${fmtUsd(cost)} per review` : `${plural(agentIdsOf(g).length, "agent")}, no priced runs yet`;
  };

  const needle = query.trim().toLowerCase();
  const visible = groups.filter(
    (g) => (!typeF.length || typeF.includes(typeOf(g))) && (!taskF.length || tasksOf(g).some((t) => taskF.includes(t))) && (!needle || g.name.toLowerCase().includes(needle) || g.description.toLowerCase().includes(needle) || g.id.includes(needle)),
  );
  const { selected, setSelected, toggle, clear } = useSelection(visible.map((g) => g.id));
  const picked = visible.filter((g) => selected.has(g.id));
  const filtered = !!(needle || typeF.length || taskF.length);
  const resetFilters = () => {
    setQuery("");
    clearUrl(["type", "task"]);
  };

  const typeCount = countBy(groups, typeOf);
  const typeOpts: FilterOption[] = [
    { value: "builtin", label: "Built-in", icon: <Package />, count: typeCount.get("builtin") ?? 0 },
    { value: "edited", label: "Edited built-in", icon: <Pencil />, count: typeCount.get("edited") ?? 0 },
    { value: "custom", label: "Custom", icon: <Workflow />, count: typeCount.get("custom") ?? 0 },
  ];
  const taskCount = countBy(groups, tasksOf);
  const taskOpts: FilterOption[] = TASKS.map((t) => {
    const M = taskMeta[t].icon;
    return { value: t, label: taskMeta[t].label, hint: taskMeta[t].hint, icon: <M />, count: taskCount.get(t) ?? 0 };
  });

  // Built-in groups can't be deleted (the same call resets an edited one), so the bulk delete takes custom groups only.
  const deletable = picked.filter((g) => !g.builtin);
  const deleteAll = () =>
    void bulk
      .run(deletable, (g) => api(wsPath(ws, `/groups/${encodeURIComponent(g.id)}`), { method: "DELETE" }), { done: (n) => `Deleted ${countOf(n, "group")}`, invalidate: [["agents"]], name: (g) => g.name })
      .then(clear);

  const typeBadge = (g: GroupDef) => (
    <>
      <Badge variant={g.builtin ? "secondary" : "outline"}>{g.builtin ? "Built-in" : "Custom"}</Badge>
      {edited.has(g.id) && <Badge variant="outline">Edited</Badge>}
    </>
  );

  const columns: Column<GroupDef>[] = [
    {
      id: "name",
      header: "Group",
      sortValue: (g) => g.name,
      className: "w-full max-w-0",
      cell: (g) => (
        <div className="flex min-w-0 items-center gap-2">
          <Workflow className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <div className="truncate font-medium">{g.name}</div>
            <div className="truncate text-xs text-muted-foreground">{g.description || "No description."}</div>
          </div>
        </div>
      ),
    },
    { id: "type", header: "Type", hideBelow: "@2xl", sortValue: (g) => ["builtin", "edited", "custom"].indexOf(typeOf(g)), cell: (g) => <div className="flex gap-1">{typeBadge(g)}</div> },
    { id: "stages", header: "Stages", align: "right", hideBelow: "@3xl", sortValue: stagesIn, className: "tabular-nums", cell: stagesIn },
    { id: "nodes", header: "Nodes", align: "right", hideBelow: "@xl", sortValue: (g) => g.nodes.length, className: "tabular-nums", cell: (g) => g.nodes.length },
    { id: "effort", header: "Effort", hideBelow: "@4xl", sortValue: (g) => g.effort ?? null, className: "capitalize text-muted-foreground", cell: (g) => g.effort ?? "Run's" },
    {
      id: "tasks",
      header: "Tasks",
      hideBelow: "@6xl",
      cell: (g) => (
        <div className="flex flex-wrap gap-1">
          {tasksOf(g).map((t) => (
            <TaskBadge key={t} task={t} />
          ))}
        </div>
      ),
    },
    { id: "cost", header: "Cost", hideBelow: "@5xl", sortValue: costOf, className: "whitespace-nowrap text-xs text-muted-foreground", cell: costText },
  ];

  return (
    <div className="pb-28">
      <PageHeader
        title="Agent groups"
        description="A group is a flow of agents in stages. Nodes in a stage run in parallel once the nodes they wait for are done; lines carry findings forward."
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button disabled={!q.data}>
                <Plus /> New group <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Start from</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => setFrom("blank")}>
                <FilePlus /> Blank
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {groups.map((g) => (
                <DropdownMenuItem key={g.id} onSelect={() => setFrom(g)}>
                  <Copy /> Copy of {g.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search groups" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search groups" />
        </InputGroup>
        <MultiSelectFilter label="Type" icon={Package} options={typeOpts} value={typeF} onChange={setTypeF} />
        <MultiSelectFilter label="Task" icon={ListTree} options={taskOpts} value={taskF} onChange={setTaskF} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          {q.data && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {visible.length} of {groups.length}
            </span>
          )}
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {q.error && <LoadError what="agent groups" error={q.error} />}
      {q.isLoading && <CardsSkeleton n={3} />}
      {q.data && visible.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Search />
            </EmptyMedia>
            <EmptyTitle>No groups match</EmptyTitle>
            <EmptyDescription>Try another filter or search term.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" size="sm" onClick={resetFilters}>
              <FilterX data-icon="inline-start" /> Clear filters
            </Button>
          </EmptyContent>
        </Empty>
      ) : q.data && view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable
            label="Agent groups"
            rows={visible}
            columns={columns}
            rowId={(g) => g.id}
            rowLabel={(g) => g.name}
            selected={selected}
            onSelectedChange={setSelected}
            sort={sort}
            onSortChange={setSort}
            onRowClick={(g) => void navigate({ to: "/w/$ws/groups/$id", params: { ws, id: g.id } })}
          />
        </Card>
      ) : (
        q.data && (
          <CardGrid>
            {sortRows(visible, columns, sort).map((g) => {
              const on = selected.has(g.id);
              return (
                <Card key={g.id} className={cn("relative transition-colors hover:bg-muted/40", on && "border-primary ring-1 ring-primary/30")}>
                  <CardHeader>
                    <CardTitle className="flex min-w-0 flex-wrap items-center gap-2">
                      <CardCheck checked={on} onChange={(v) => toggle(g.id, v)} label={g.name} className="relative z-10" />
                      <Workflow className="size-4 shrink-0 text-muted-foreground" />
                      <Link to="/w/$ws/groups/$id" params={{ ws, id: g.id }} className="truncate outline-none after:absolute after:inset-0 after:content-[''] focus-visible:underline">
                        {g.name}
                      </Link>
                      {typeBadge(g)}
                    </CardTitle>
                    <CardDescription className="line-clamp-2">{g.description || "No description."}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col gap-3">
                    <dl className="grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <dt className="flex items-center gap-1 text-muted-foreground">
                          <Layers className="size-3.5" /> Stages
                        </dt>
                        <dd className="font-medium tabular-nums">{stagesIn(g)}</dd>
                      </div>
                      <div>
                        <dt className="flex items-center gap-1 text-muted-foreground">
                          <Workflow className="size-3.5" /> Nodes
                        </dt>
                        <dd className="font-medium tabular-nums">{g.nodes.length}</dd>
                      </div>
                      <div>
                        <dt className="flex items-center gap-1 text-muted-foreground">
                          <Gauge className="size-3.5" /> Effort
                        </dt>
                        <dd className="font-medium capitalize">{g.effort ?? "Run's"}</dd>
                      </div>
                    </dl>
                    <div className="mt-auto flex flex-wrap gap-1">
                      {tasksOf(g).map((t) => (
                        <TaskBadge key={t} task={t} />
                      ))}
                    </div>
                  </CardContent>
                  <CardFooter className="gap-1.5 text-xs text-muted-foreground">
                    <Coins className="size-3.5 shrink-0" />
                    {costText(g)}
                    {costOf(g) ? ", from recent runs" : ""}
                  </CardFooter>
                </Card>
              );
            })}
          </CardGrid>
        )
      )}

      <BulkBar count={picked.length} onClear={clear}>
        {can("agents.manage") && (
          <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!deletable.length || bulk.pending} onClick={() => setConfirmDelete(true)}>
            {bulk.pending ? <Spinner /> : <Trash2 />} Delete{deletable.length < picked.length ? ` (${deletable.length})` : ""}
          </Button>
        )}
      </BulkBar>
      <ConfirmBulk open={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete ${countOf(deletable.length, "group")}?`} confirm="Delete" onConfirm={deleteAll}>
        Repos and reviews that pick {deletable.length === 1 ? "this group" : "these groups"} fall back to the default group. Past reviews keep their results.
        {deletable.length < picked.length ? " Built-in groups in the selection aren't affected." : ""}
      </ConfirmBulk>

      {from && q.data && <NewGroupDialog from={from} groups={groups} onClose={() => setFrom(null)} />}
    </div>
  );
}

function NewGroupDialog({ from, groups, onClose }: { from: GroupDef | "blank"; groups: GroupDef[]; onClose: () => void }) {
  const ws = useWs();
  const navigate = useNavigate();
  const save = useSaveGroup(ws);
  const [name, setName] = useState(from === "blank" ? "" : `${from.name} (copy)`);
  const id = slugify(name);
  const taken = new Set(groups.map((g) => g.id));
  const error = !name.trim() ? null : !id ? "Use letters or digits in the name." : taken.has(id) ? `A group with the id "${id}" exists. Pick another name.` : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!id || error) return;
    // A blank group starts as one reviewer and a summary, so it's valid and runnable.
    const group: GroupDef =
      from === "blank"
        ? { id, name: name.trim(), description: "", builtin: false, version: 1, nodes: [{ id: "review", task: "review", agent: "general", after: [] }, { id: "summary", task: "summarize", agent: "general", after: ["review"] }] }
        : { ...from, id, name: name.trim(), builtin: false, version: 1 };
    save.mutate(group, {
      onSuccess: () => {
        onClose();
        void navigate({ to: "/w/$ws/groups/$id", params: { ws, id } });
      },
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{from === "blank" ? "New group" : `Copy ${from.name}`}</DialogTitle>
            <DialogDescription>{from === "blank" ? "Starts with one reviewer and a summary. Add stages and nodes in the editor." : "The copy is yours to edit. The original stays as it is."}</DialogDescription>
          </DialogHeader>
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="group-name">Name</FieldLabel>
            <Input id="group-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Payments strict" aria-invalid={!!error} autoFocus />
            {error ? <FieldError>{error}</FieldError> : id && <FieldDescription>Id: <span className="font-mono">{id}</span></FieldDescription>}
          </Field>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!id || !!error || save.isPending}>
              {save.isPending ? <Spinner /> : <Plus />} Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
