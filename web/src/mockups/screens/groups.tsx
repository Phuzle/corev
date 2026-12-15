import { cn } from "cn";
import {
  Bot,
  CheckCheck,
  ChevronDown,
  Code,
  Coins,
  Copy,
  Database,
  FilePlus,
  FilterX,
  FileText,
  FolderGit2,
  Gauge,
  History,
  Layers,
  ListTree,
  type LucideIcon,
  MousePointerClick,
  Package,
  Play,
  Plus,
  Save,
  ScanSearch,
  Search,
  Server,
  ShieldCheck,
  Split,
  Timer,
  Trash2,
  Workflow,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldSet, FieldLegend } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type AgentGroup, agentGroups, agents, dryRun, type FlowNode, languageNames, modelOptions, tasks, type TaskType, taskMeta } from "../data";
import { Kv, PageHeader } from "../kit";
import { useNav } from "../lib/nav";

type GNode = FlowNode & { languages?: string[]; paths?: string };
type GStage = { name: string; nodes: GNode[] };
type Box = { x: number; y: number; w: number; h: number };

const taskStyle: Record<TaskType, { icon: LucideIcon; className: string }> = {
  plan: { icon: ListTree, className: "bg-violet-500/15 text-violet-700 dark:text-violet-300" },
  review: { icon: ScanSearch, className: "bg-sky-500/15 text-sky-700 dark:text-sky-400" },
  router: { icon: Split, className: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  verify: { icon: ShieldCheck, className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
  summarize: { icon: FileText, className: "bg-muted text-muted-foreground" },
};

/** Data uses "+11" / "all 16 languages" as display shorthands; the editor keeps full lists. */
function normalizeRoutes(r?: string[]) {
  if (!r) return r;
  return r.some((x) => x.startsWith("+") || x.startsWith("all")) ? [...languageNames] : r;
}

function initialGraphs(): Record<string, GStage[]> {
  return Object.fromEntries(
    agentGroups.map((g) => [g.id, g.stages.map((s) => ({ name: s.name, nodes: s.nodes.map((n) => ({ ...n, inputs: [...n.inputs], routes: normalizeRoutes(n.routes) })) }))]),
  );
}

function defaultNode(stages: GStage[]) {
  const all = stages.flatMap((s) => s.nodes);
  return (all.find((n) => n.task === "router") ?? all[0])?.id ?? null;
}

function copiesOf(fanout?: string) {
  return Number(fanout?.match(/×(\d+)/)?.[1] ?? 0);
}

function modelLabel(value: string) {
  const label = modelOptions.find((o) => o.value === value)?.label ?? value;
  return label.split("/").pop() ?? label;
}

function TaskBadge({ task }: { task: TaskType }) {
  const { icon: Icon, className } = taskStyle[task];
  return (
    <Badge className={className}>
      <Icon /> {taskMeta[task].label}
    </Badge>
  );
}

function LangMark({ lang, tone }: { lang: string; tone?: "mono" }) {
  return <BrandIcon brand={guessBrand(lang)} fallback={/sql/i.test(lang) ? Database : Code} tone={tone} />;
}

export default function GroupsScreen() {
  const { params, href } = useNav();
  const [groupId, setGroupId] = useState(() => (agentGroups.some((g) => g.id === params.group) ? params.group : "standard"));
  const [graphs, setGraphs] = useState(initialGraphs);
  const [selected, setSelected] = useState<string | null>(() => defaultNode(graphs[groupId]));
  const [sheetOpen, setSheetOpen] = useState(false);
  const [validating, setValidating] = useState(false);

  // The inline panel takes over from the sheet at xl.
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1280px)");
    const on = () => mq.matches && setSheetOpen(false);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const group = agentGroups.find((g) => g.id === groupId)!;
  const stages = graphs[groupId];
  const allNodes = stages.flatMap((s) => s.nodes);
  const node = allNodes.find((n) => n.id === selected) ?? null;

  const pickGroup = (id: string) => {
    setGroupId(id);
    setSelected(defaultNode(graphs[id]));
    setSheetOpen(false);
  };

  const select = (id: string) => {
    setSelected(id);
    if (!window.matchMedia("(min-width: 1280px)").matches) setSheetOpen(true);
  };

  const updateStages = (fn: (s: GStage[]) => GStage[]) => setGraphs((g) => ({ ...g, [groupId]: fn(g[groupId]) }));

  const updateNode = (id: string, patch: Partial<GNode>) =>
    updateStages((st) => st.map((s) => ({ ...s, nodes: s.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) })));

  const removeNode = (id: string) => {
    updateStages((st) => st.map((s) => ({ ...s, nodes: s.nodes.filter((n) => n.id !== id).map((n) => ({ ...n, inputs: n.inputs.filter((i) => i !== id) })) })));
    setSelected(null);
    setSheetOpen(false);
    toast.info("Node removed");
  };

  const addNode = (si: number) => {
    const id = `n${Math.random().toString(36).slice(2, 7)}`;
    const peers = stages[si].nodes;
    const task: TaskType = peers[0]?.task === "router" ? "review" : (peers[0]?.task ?? "review");
    const inputs = si > 0 ? stages[si - 1].nodes.map((n) => n.id) : [];
    const agent = task === "verify" ? "Verify" : task === "plan" || task === "summarize" ? "Lead" : "API & contracts";
    updateStages((st) => st.map((s, i) => (i === si ? { ...s, nodes: [...s.nodes, { id, agent, task, inputs }] } : s)));
    select(id);
  };

  const addStage = () => {
    updateStages((st) => [...st, { name: `Stage ${st.length + 1}`, nodes: [] }]);
    toast.success(`Added stage ${stages.length + 1}`);
  };

  const validate = () => {
    setValidating(true);
    setTimeout(() => {
      setValidating(false);
      toast.info(`DAG ok · ${stages.length} stages · ${allNodes.length} nodes · no cycles`);
    }, 700);
  };

  const settings = node && (
    <NodeSettings key={node.id} node={node} stages={stages} onChange={(p) => updateNode(node.id, p)} onRemove={() => removeNode(node.id)} />
  );

  return (
    <>
      <PageHeader
        title="Agent groups"
        description="A group is a flow of agents in stages. Nodes in a stage run in parallel once their inputs are ready; lines carry findings forward."
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button>
                <Plus /> New group <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Start from</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => toast.success("Created Untitled group")}>
                <FilePlus /> Blank
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {agentGroups.map((g) => (
                <DropdownMenuItem key={g.id} onSelect={() => toast.success(`Created ${g.name} (copy)`)}>
                  <Copy /> Copy of {g.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      {/* The groups as a collection, like the real groups page; picking one opens it in the editor below. */}
      <GroupList groupId={groupId} graphs={graphs} onPick={pickGroup} />

      {/* Group header */}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
            <Workflow className="size-5 text-muted-foreground" />
            {group.name}
            {group.builtin ? <Badge variant="secondary">Built-in</Badge> : <Badge variant="outline">Custom</Badge>}
          </CardTitle>
          <CardDescription>{group.description}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
            <Stat icon={Gauge} label="Effort" value={<span className="capitalize">{group.effort}</span>} />
            <Stat icon={Coins} label="Avg cost" value={group.avgCost} />
            <Stat icon={Timer} label="Avg time" value={group.avgTime} />
            <Stat icon={FolderGit2} label="Used by" value={`${group.usedBy} repos`} />
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <a href={href("group-history", { group: group.id })}>
                <History /> History
              </a>
            </Button>
            {group.builtin && (
              <Button variant="outline" onClick={() => toast.success(`Created ${group.name} (copy)`, { description: "Built-in groups stay as they are. Edit the copy." })}>
                <Copy /> Duplicate to edit
              </Button>
            )}
            <Button variant="outline" onClick={validate} disabled={validating}>
              {validating ? <Spinner /> : <CheckCheck />} Validate
            </Button>
            <DryRunDialog />
            <Button onClick={() => toast.info(group.builtin ? `Saved as ${group.name} (copy)` : `Saved ${group.name}`, { description: "New runs use this flow." })}>
              <Save /> {group.builtin ? "Save as copy" : "Save"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Canvas + settings */}
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1 space-y-3">
          <FlowCanvas stages={stages} selected={selected} onSelect={select} onAddNode={addNode} onAddStage={addStage} />
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground xl:hidden">
            <MousePointerClick className="size-3.5" /> Tap a node to edit it. The canvas scrolls sideways.
          </p>
        </div>
        <Card size="sm" className="sticky top-20 hidden max-h-[calc(100svh-6rem)] w-80 shrink-0 overflow-y-auto xl:flex">
          {settings ?? (
            <Empty className="p-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <MousePointerClick />
                </EmptyMedia>
                <EmptyTitle>No node selected</EmptyTitle>
                <EmptyDescription>Pick a node on the canvas to edit it.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </Card>
      </div>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md xl:hidden">
          <SheetHeader>
            <SheetTitle>{node?.agent ?? "Node"}</SheetTitle>
            <SheetDescription>{node ? taskMeta[node.task].hint : ""}</SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-6">{settings}</div>
        </SheetContent>
      </Sheet>

      <Legend />
    </>
  );
}

function GroupList({ groupId, graphs, onPick }: { groupId: string; graphs: Record<string, GStage[]>; onPick: (id: string) => void }) {
  const { go, screen, params } = useNav();
  const [query, setQuery] = useState("");
  const [view, setView] = useViewMode("agent-groups", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Filters live in the address: ?type=custom&task=router
  const typeF = listParam(params, "type");
  const taskF = listParam(params, "task");
  const set = (k: string) => (v: string[]) => go(screen, { ...params, [k]: joinParam(v) });
  const typeOf = (g: AgentGroup) => (g.builtin ? "builtin" : "custom");
  const nodesOf = (g: AgentGroup) => graphs[g.id].flatMap((s) => s.nodes);
  const tasksOf = (g: AgentGroup) => tasks.filter((t) => nodesOf(g).some((n) => n.task === t));
  const needle = query.trim().toLowerCase();
  const visible = agentGroups.filter(
    (g) => (!typeF.length || typeF.includes(typeOf(g))) && (!taskF.length || tasksOf(g).some((t) => taskF.includes(t))) && (!needle || `${g.name} ${g.description}`.toLowerCase().includes(needle)),
  );
  const picked = visible.filter((g) => selected.has(g.id));
  const deletable = picked.filter((g) => !g.builtin);
  const pick = (id: string, on: boolean) => setSelected((s) => (on ? new Set(s).add(id) : new Set([...s].filter((x) => x !== id))));
  const filtered = !!(needle || typeF.length || taskF.length);
  const reset = () => {
    setQuery("");
    go(screen, { ...params, type: "", task: "" });
  };

  const typeCount = countBy(agentGroups, typeOf);
  const typeOpts: FilterOption[] = [
    { value: "builtin", label: "Built-in", icon: <Package />, count: typeCount.get("builtin") ?? 0 },
    { value: "custom", label: "Custom", icon: <Workflow />, count: typeCount.get("custom") ?? 0 },
  ];
  const taskCount = countBy(agentGroups, tasksOf);
  const taskOpts: FilterOption[] = tasks.map((t) => {
    const M = taskStyle[t].icon;
    return { value: t, label: taskMeta[t].label, hint: taskMeta[t].hint, icon: <M />, count: taskCount.get(t) ?? 0 };
  });
  const typeBadge = (g: AgentGroup) => (g.builtin ? <Badge variant="secondary">Built-in</Badge> : <Badge variant="outline">Custom</Badge>);

  const columns: Column<AgentGroup>[] = [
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
            <div className="truncate text-xs text-muted-foreground">{g.description}</div>
          </div>
        </div>
      ),
    },
    { id: "type", header: "Type", hideBelow: "@2xl", sortValue: typeOf, cell: typeBadge },
    { id: "stages", header: "Stages", align: "right", hideBelow: "@3xl", sortValue: (g) => graphs[g.id].length, className: "tabular-nums", cell: (g) => graphs[g.id].length },
    { id: "nodes", header: "Nodes", align: "right", hideBelow: "@xl", sortValue: (g) => nodesOf(g).length, className: "tabular-nums", cell: (g) => nodesOf(g).length },
    { id: "effort", header: "Effort", hideBelow: "@4xl", sortValue: (g) => g.effort, className: "capitalize text-muted-foreground", cell: (g) => g.effort },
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
    { id: "cost", header: "Avg cost", align: "right", hideBelow: "@5xl", sortValue: (g) => Number.parseFloat(g.avgCost.slice(1)), className: "font-mono text-xs", cell: (g) => g.avgCost },
    { id: "used", header: "Used by", align: "right", hideBelow: "@5xl", sortValue: (g) => g.usedBy, className: "tabular-nums text-muted-foreground", cell: (g) => `${g.usedBy} repos` },
  ];

  return (
    <section className="mb-4 space-y-3" aria-label="Agent groups">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search groups" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search groups" />
        </InputGroup>
        <MultiSelectFilter label="Type" icon={Package} options={typeOpts} value={typeF} onChange={set("type")} />
        <MultiSelectFilter label="Task" icon={ListTree} options={taskOpts} value={taskF} onChange={set("task")} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={reset}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          <span className="text-xs text-muted-foreground tabular-nums">
            {visible.length} of {agentGroups.length}
          </span>
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {visible.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Search />
            </EmptyMedia>
            <EmptyTitle>No groups match</EmptyTitle>
            <EmptyDescription>Try another filter or search term.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" size="sm" onClick={reset}>
              <FilterX data-icon="inline-start" /> Clear filters
            </Button>
          </EmptyContent>
        </Empty>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Agent groups" rows={visible} columns={columns} rowId={(g) => g.id} rowLabel={(g) => g.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} onRowClick={(g) => onPick(g.id)} />
        </Card>
      ) : (
        <CardGrid className="lg:grid-cols-3 2xl:grid-cols-4">
          {sortRows(visible, columns, sort).map((g) => {
            const on = selected.has(g.id);
            const active = g.id === groupId;
            return (
              <Card key={g.id} size="sm" className={cn("relative transition-colors hover:bg-muted/40", active && "border-primary bg-primary/5 dark:bg-primary/10", on && "ring-1 ring-primary/30")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2">
                    <CardCheck checked={on} onChange={(v) => pick(g.id, v)} label={g.name} className="relative z-10" />
                    <Workflow className="size-4 shrink-0 text-muted-foreground" />
                    <button type="button" onClick={() => onPick(g.id)} aria-pressed={active} className="min-w-0 truncate text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
                      {g.name}
                    </button>
                    {typeBadge(g)}
                  </CardTitle>
                  <CardDescription className="line-clamp-2 text-xs">{g.description}</CardDescription>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground">
                  {nodesOf(g).length} {nodesOf(g).length === 1 ? "node" : "nodes"} · {g.avgCost} · {g.avgTime}
                </CardContent>
              </Card>
            );
          })}
        </CardGrid>
      )}

      <BulkBar count={picked.length} onClear={() => setSelected(new Set())}>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!deletable.length} onClick={() => setConfirmDelete(true)}>
          <Trash2 /> Delete{deletable.length < picked.length ? ` (${deletable.length})` : ""}
        </Button>
      </BulkBar>
      <ConfirmBulk
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${countOf(deletable.length, "group")}?`}
        confirm="Delete"
        onConfirm={() => {
          toast.success(`Deleted ${countOf(deletable.length, "group")}`);
          setSelected(new Set());
        }}
      >
        Repos and reviews that pick {deletable.length === 1 ? "this group" : "these groups"} fall back to the default group. Past reviews keep their results.{deletable.length < picked.length ? " Built-in groups in the selection aren't affected." : ""}
      </ConfirmBulk>
    </section>
  );
}

function Stat({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5" /> {label}
      </dt>
      <dd className="truncate font-medium">{value}</dd>
    </div>
  );
}

// ───────────────────────── canvas ─────────────────────────

function FlowCanvas({
  stages,
  selected,
  onSelect,
  onAddNode,
  onAddStage,
}: {
  stages: GStage[];
  selected: string | null;
  onSelect: (id: string) => void;
  onAddNode: (stage: number) => void;
  onAddStage: () => void;
}) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const nodeEls = useRef(new Map<string, HTMLDivElement>());
  const [boxes, setBoxes] = useState<Record<string, Box>>({});

  const measure = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const c = canvas.getBoundingClientRect();
    const next: Record<string, Box> = {};
    nodeEls.current.forEach((el, id) => {
      const r = el.getBoundingClientRect();
      next[id] = { x: r.left - c.left, y: r.top - c.top, w: r.width, h: r.height };
    });
    setBoxes((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, []);

  useLayoutEffect(() => {
    measure();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(measure);
    ro.observe(canvas);
    nodeEls.current.forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [measure, stages]);

  const edges = stages.flatMap((s) =>
    s.nodes.flatMap((n) =>
      n.inputs.map((from) => ({ from, to: n.id, hi: from === selected || n.id === selected })),
    ),
  );
  // Draw highlighted edges last so they sit on top.
  edges.sort((a, b) => Number(a.hi) - Number(b.hi));

  return (
    <div className="overflow-x-auto rounded-xl border bg-muted/30 bg-[radial-gradient(var(--border)_1px,transparent_1px)] [background-size:16px_16px]">
      <div ref={canvasRef} className="relative flex w-max items-start gap-14 p-4">
        <svg className="pointer-events-none absolute inset-0 size-full overflow-visible text-muted-foreground" aria-hidden>
          {edges.map(({ from, to, hi }) => {
            const a = boxes[from];
            const b = boxes[to];
            if (!a || !b) return null;
            const x1 = a.x + a.w;
            const y1 = a.y + a.h / 2;
            const x2 = b.x;
            const y2 = b.y + b.h / 2;
            const dx = Math.max(24, Math.abs(x2 - x1) / 2);
            return (
              <g key={`${from}-${to}`} className={hi ? "text-primary" : undefined}>
                <path d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`} fill="none" stroke="currentColor" strokeOpacity={hi ? 1 : 0.4} strokeWidth={hi ? 2 : 1.25} />
                <circle cx={x1} cy={y1} r={3} className="fill-background" stroke="currentColor" strokeOpacity={hi ? 1 : 0.6} />
                <circle cx={x2} cy={y2} r={3} className="fill-background" stroke="currentColor" strokeOpacity={hi ? 1 : 0.6} />
              </g>
            );
          })}
        </svg>

        {stages.map((stage, si) => (
          <div key={si} className="relative flex w-[220px] shrink-0 flex-col gap-3">
            <div className="flex h-7 items-center justify-between gap-2 rounded-md bg-background/80 px-2 text-xs font-medium ring-1 ring-foreground/10">
              <span className="truncate">
                {si + 1} · {stage.name}
              </span>
              <span className="text-muted-foreground tabular-nums">{stage.nodes.length}</span>
            </div>
            {stage.nodes.map((n) => (
              <NodeCard
                key={n.id}
                node={n}
                selected={n.id === selected}
                onSelect={() => onSelect(n.id)}
                elRef={(el) => {
                  if (el) nodeEls.current.set(n.id, el);
                  else nodeEls.current.delete(n.id);
                }}
              />
            ))}
            <Button variant="ghost" size="sm" className="w-full border border-dashed bg-background/60 text-muted-foreground" onClick={() => onAddNode(si)}>
              <Plus /> Add node
            </Button>
          </div>
        ))}

        <div className="relative flex w-[220px] shrink-0 flex-col gap-3">
          <div className="h-7" />
          <Button variant="outline" className="h-24 w-full flex-col gap-1 border-dashed bg-background/60 text-muted-foreground" onClick={onAddStage}>
            <Plus /> Add stage
          </Button>
        </div>
      </div>
    </div>
  );
}

function NodeCard({ node, selected, onSelect, elRef }: { node: GNode; selected: boolean; onSelect: () => void; elRef: (el: HTMLDivElement | null) => void }) {
  const copies = copiesOf(node.fanout);
  const routes = node.routes ?? [];
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect();
    }
  };
  return (
    <Card
      ref={elRef}
      size="sm"
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onSelect}
      onKeyDown={onKey}
      className={cn(
        "cursor-pointer gap-2 outline-none transition-shadow hover:ring-foreground/25 focus-visible:ring-2 focus-visible:ring-ring",
        selected && "ring-2 ring-primary hover:ring-primary",
      )}
    >
      <CardHeader className="gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <TaskBadge task={node.task} />
          {copies > 0 && (
            <Badge variant="outline" title={node.fanout}>
              <Layers /> ×{copies}
            </Badge>
          )}
        </div>
        <CardTitle className="truncate">{node.agent}</CardTitle>
      </CardHeader>
      {(node.model || node.task === "router" || node.note || copies > 0) && (
        <CardContent className="space-y-2 text-xs text-muted-foreground">
          {copies > 0 && <p>Per chunk, up to {copies} copies</p>}
          {node.task === "router" && (
            <>
              <p>Spawns one language agent per language present</p>
              <div className="flex flex-wrap gap-1">
                {routes.slice(0, 4).map((r) => (
                  <Badge key={r} variant="outline" className="font-normal">
                    <LangMark lang={r} tone="mono" />
                    {r}
                  </Badge>
                ))}
                {routes.length > 4 && (
                  <Badge variant="ghost" className="text-muted-foreground">
                    +{routes.length - 4}
                  </Badge>
                )}
              </div>
            </>
          )}
          {node.note && <p className="italic">{node.note}</p>}
          {node.model && (
            <Badge variant="secondary" className="max-w-full font-normal">
              <BrandIcon brand={guessBrand(node.model)} fallback={Server} tone="mono" /> <span className="truncate">{modelLabel(node.model)}</span>
            </Badge>
          )}
        </CardContent>
      )}
    </Card>
  );
}

// ───────────────────────── node settings ─────────────────────────

function NodeSettings({ node, stages, onChange, onRemove }: { node: GNode; stages: GStage[]; onChange: (p: Partial<GNode>) => void; onRemove: () => void }) {
  const si = stages.findIndex((s) => s.nodes.some((n) => n.id === node.id));
  const upstream = stages.slice(0, si).flatMap((s, i) => s.nodes.map((n) => ({ ...n, stage: i + 1 })));
  const copies = copiesOf(node.fanout);
  const coreAgents = agents.filter((a) => a.kind !== "language").map((a) => a.name);
  const langAgents = agents.filter((a) => a.kind === "language").map((a) => a.name);
  const agentOptions = [...new Set([node.agent, "Language router", ...coreAgents])].filter((a) => !langAgents.includes(a));
  const connectors = [...new Set(modelOptions.map((o) => o.connector))];
  const isRouter = node.task === "router";

  return (
    <div className="flex w-full flex-col gap-5">
      <div className="hidden items-start justify-between gap-2 px-3 xl:flex">
        <div className="min-w-0">
          <div className="truncate font-heading font-medium">{node.agent}</div>
          <div className="text-xs text-muted-foreground">
            Stage {si + 1} · {stages[si]?.name}
          </div>
        </div>
        <TaskBadge task={node.task} />
      </div>
      <Separator className="hidden xl:block" />

      <FieldGroup className="gap-4 xl:px-3">
        <Field>
          <FieldLabel>Agent</FieldLabel>
          <Select value={node.agent} onValueChange={(agent) => onChange({ agent, task: agent === "Language router" ? "router" : node.task })}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>Agents</SelectLabel>
                {agentOptions.map((a) => (
                  <SelectItem key={a} value={a}>
                    {a === "Language router" ? <Split className="text-muted-foreground" /> : <Bot className="text-muted-foreground" />}
                    {a}
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>Language agents</SelectLabel>
                {langAgents.map((a) => (
                  <SelectItem key={a} value={a}>
                    <LangMark lang={a} />
                    {a}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>

        <Field>
          <FieldLabel>Task</FieldLabel>
          <Select value={node.task} onValueChange={(t) => onChange({ task: t as TaskType })}>
            <SelectTrigger className="w-full">
              <SelectValue>{taskMeta[node.task].label}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {tasks.map((t) => {
                const TaskIcon = taskStyle[t].icon;
                return (
                  <SelectItem key={t} value={t}>
                    <TaskIcon className="text-muted-foreground" />
                    <span className="flex flex-col">
                      <span>{taskMeta[t].label}</span>
                      <span className="text-xs text-muted-foreground">{taskMeta[t].hint}</span>
                    </span>
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
          <FieldDescription className="text-xs">{taskMeta[node.task].hint}.</FieldDescription>
        </Field>

        {!isRouter && (
          <FieldSet className="gap-3">
            <FieldLegend variant="label">Fan-out</FieldLegend>
            <RadioGroup value={copies > 0 ? "chunk" : "single"} onValueChange={(v) => onChange({ fanout: v === "chunk" ? `per chunk ×${copies || 3}` : undefined })} className="gap-2">
              <Field orientation="horizontal">
                <RadioGroupItem value="single" id={`fo-single-${node.id}`} />
                <FieldLabel htmlFor={`fo-single-${node.id}`} className="font-normal">
                  Single
                </FieldLabel>
              </Field>
              <Field orientation="horizontal">
                <RadioGroupItem value="chunk" id={`fo-chunk-${node.id}`} />
                <FieldLabel htmlFor={`fo-chunk-${node.id}`} className="font-normal">
                  Per chunk, up to
                </FieldLabel>
                <Input
                  type="number"
                  min={2}
                  max={6}
                  value={copies || 3}
                  disabled={copies === 0}
                  onChange={(e) => onChange({ fanout: `per chunk ×${Math.min(6, Math.max(2, Number(e.target.value) || 2))}` })}
                  className="h-7 w-16"
                  aria-label="Max copies"
                />
              </Field>
            </RadioGroup>
          </FieldSet>
        )}

        <Field>
          <FieldLabel>Model override</FieldLabel>
          <Select value={node.model ?? "inherit"} onValueChange={(v) => onChange({ model: v === "inherit" ? undefined : v })}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="inherit">
                <Bot className="text-muted-foreground" />
                Agent's own model
              </SelectItem>
              {connectors.map((c) => (
                <SelectGroup key={c}>
                  <SelectSeparator />
                  <SelectLabel className="flex items-center gap-1.5">
                    <BrandIcon brand={guessBrand(c)} fallback={Server} tone="mono" className="size-3.5" />
                    {c}
                  </SelectLabel>
                  {modelOptions
                    .filter((o) => o.connector === c)
                    .map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        <BrandIcon brand={guessBrand(o.value)} fallback={Server} />
                        {o.label}
                      </SelectItem>
                    ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <Field>
          <FieldLabel>{isRouter ? "Languages it may spawn" : "Languages"}</FieldLabel>
          <ToggleGroup
            type="multiple"
            size="sm"
            variant="outline"
            spacing={1}
            value={isRouter ? (node.routes ?? []) : (node.languages ?? [])}
            onValueChange={(v) => onChange(isRouter ? { routes: v } : { languages: v })}
            className="flex-wrap"
            aria-label="Languages"
          >
            {languageNames.map((l) => (
              <ToggleGroupItem key={l} value={l} className="h-6 px-2 text-xs data-[state=on]:border-primary/40 data-[state=on]:bg-primary/10">
                <LangMark lang={l} />
                {l}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <FieldDescription className="text-xs">
            {isRouter ? "Only languages present in the change get an agent." : (node.languages?.length ?? 0) === 0 ? "None picked: every language." : `Only ${node.languages!.join(", ")} files.`}
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor={`paths-${node.id}`}>Paths</FieldLabel>
          <Input id={`paths-${node.id}`} placeholder="src/**, !**/*.snap" className="font-mono text-xs" value={node.paths ?? ""} onChange={(e) => onChange({ paths: e.target.value })} />
          <FieldDescription className="text-xs">Comma-separated globs. Empty means every routed file.</FieldDescription>
        </Field>

        <FieldSet className="gap-3">
          <FieldLegend variant="label">Inputs</FieldLegend>
          {upstream.length === 0 ? (
            <FieldDescription className="text-xs">First stage: takes the PR itself.</FieldDescription>
          ) : (
            <div className="flex flex-col gap-2">
              {upstream.map((u) => (
                <Field key={u.id} orientation="horizontal">
                  <Checkbox
                    id={`in-${node.id}-${u.id}`}
                    checked={node.inputs.includes(u.id)}
                    onCheckedChange={(c) => onChange({ inputs: c ? [...node.inputs, u.id] : node.inputs.filter((i) => i !== u.id) })}
                  />
                  <FieldContent>
                    <FieldLabel htmlFor={`in-${node.id}-${u.id}`} className="font-normal">
                      <span className="truncate">{u.agent}</span>
                      <span className="text-xs text-muted-foreground">
                        {u.stage} · {taskMeta[u.task].label}
                      </span>
                    </FieldLabel>
                  </FieldContent>
                </Field>
              ))}
            </div>
          )}
        </FieldSet>

        <Button variant="ghost" className="w-fit text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={onRemove}>
          <Trash2 /> Remove node
        </Button>
      </FieldGroup>
    </div>
  );
}

// ───────────────────────── dry run + legend ─────────────────────────

function DryRunDialog() {
  const [url, setUrl] = useState("https://github.com/acme/payments/pull/482");
  const [state, setState] = useState<"idle" | "running" | "done">("idle");
  return (
    <Dialog onOpenChange={(o) => !o && setState("idle")}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Play /> Dry run on a PR
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Dry run</DialogTitle>
          <DialogDescription>Runs the plan and the language router only, then shows which agents would run and the estimate. Reviewers don't run and nothing is posted.</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="dry-url">PR link</FieldLabel>
          <Input id="dry-url" value={url} onChange={(e) => setUrl(e.target.value)} />
        </Field>
        {state === "done" && (
          <div className="divide-y rounded-lg border px-3">
            <Kv k="Plan">{dryRun.chunks} chunks</Kv>
            <Kv k="Router">{dryRun.routed}</Kv>
            <Kv k="Agents">9 would run</Kv>
            <Kv k="Estimate">
              {dryRun.tokens} tokens · {dryRun.cost}
            </Kv>
            <Kv k="Time">{dryRun.time}</Kv>
          </div>
        )}
        <DialogFooter>
          <Button
            disabled={state === "running" || !url.trim()}
            onClick={() => {
              setState("running");
              setTimeout(() => setState("done"), 1200);
            }}
          >
            {state === "running" ? <Spinner /> : <Play />} {state === "done" ? "Run again" : "Run"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const legend: { task: TaskType; text: string }[] = [
  { task: "plan", text: "Splits the change into chunks and picks specialists by language and path." },
  { task: "router", text: "Groups changed files by language and spawns one language agent per language present, in parallel with the specialists." },
  { task: "verify", text: "Re-checks upstream findings against the code: drops false positives, merges duplicates, fixes anchors." },
  { task: "summarize", text: "Writes the review summary from the verified findings." },
];

function Legend() {
  return (
    <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {legend.map((l) => (
        <div key={l.task} className="space-y-1.5">
          <TaskBadge task={l.task} />
          <p className="text-xs text-muted-foreground">{l.text}</p>
        </div>
      ))}
    </div>
  );
}
