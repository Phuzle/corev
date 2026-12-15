import { cn } from "cn";
import { BookOpen, Bot, CircleArrowUp, Code, Copy, Cpu, Database, FilePlus, FilterX, History, Languages, type LucideIcon, Plus, Power, PowerOff, Search, Server, ShieldCheck, Trash2, Upload, Wrench } from "lucide-react";
import { type ReactNode, useState } from "react";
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
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { type Agent, type AgentKind, agents, type Edition, kindLabel, modelOptions, personalScale, runLocks, TENANT_DEFAULT, TENANT_DEFAULT_MODEL } from "../data";
import { Locked, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { agentKeptShare, securityHistory } from "../data";

type KindFilter = "core" | "language" | "verify" | "custom";
const kinds: { id: KindFilter; label: string; icon: LucideIcon }[] = [
  { id: "core", label: "Core", icon: Bot },
  { id: "language", label: "Language", icon: Languages },
  { id: "verify", label: "Verify", icon: ShieldCheck },
  { id: "custom", label: "Custom", icon: Wrench },
];
const kindGroup = (a: Agent): KindFilter => (a.kind === "lead" || a.kind === "specialist" || a.kind === "style" ? "core" : a.kind);
const KIND_ORDER: AgentKind[] = ["lead", "specialist", "style", "verify", "language", "custom"];

function AgentIcon({ agent }: { agent: Agent }) {
  if (agent.kind !== "language") return <Bot className="size-4 shrink-0 text-muted-foreground" />;
  return <BrandIcon brand={guessBrand(agent.name)} fallback={agent.languages[0] === "SQL" ? Database : Code} tone="mono" />;
}


function modelOf(value: string) {
  if (value === "default") return { label: TENANT_DEFAULT_MODEL, isDefault: true, local: false };
  const o = modelOptions.find((m) => m.value === value);
  return { label: o?.label ?? value, isDefault: false, local: o?.local ?? false };
}

/** Runs in the last 30 days. Personal is one person's workspace, scaled down as on the usage screen. */
function runsOf(a: Agent, edition: Edition) {
  if (a.id === "security") return securityHistory[edition].runs;
  return edition === "personal" ? Math.round(a.runs30d * personalScale.count) : a.runs30d;
}

function keptOf(a: Agent, edition: Edition) {
  return a.id === "security" ? securityHistory[edition].kept : agentKeptShare[a.id];
}

function ModelText({ value }: { value: string }) {
  const m = modelOf(value);
  if (m.isDefault)
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <BrandIcon brand={guessBrand(TENANT_DEFAULT)} tone="mono" />
        <span className="truncate">
          Default <span className="text-muted-foreground">· {m.label}</span>
        </span>
      </span>
    );
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <BrandIcon brand={guessBrand(value)} fallback={Server} tone="mono" />
      <span className="truncate">{m.label}</span>
      {m.local && (
        <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
          local
        </Badge>
      )}
    </span>
  );
}

export default function AgentsScreen() {
  const { edition, go, screen, params } = useNav();
  const [query, setQuery] = useState("");
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => Object.fromEntries(agents.map((a) => [a.id, a.enabled])));
  const [view, setView] = useViewMode("agents", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "kind", dir: "asc" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const securityLock = runLocks[edition].security;
  // Filters live in the address: ?kind=core,custom&status=off
  const kindF = listParam(params, "kind");
  const statusF = listParam(params, "status");
  const modelF = listParam(params, "model");
  const set = (k: string) => (v: string[]) => go(screen, { ...params, [k]: joinParam(v) });
  const statusOf = (a: Agent) => (enabled[a.id] ? "on" : "off");

  const q = query.trim().toLowerCase();
  const visible = agents.filter(
    (a) =>
      (!kindF.length || kindF.includes(kindGroup(a))) &&
      (!statusF.length || statusF.includes(statusOf(a))) &&
      (!modelF.length || modelF.includes(a.model)) &&
      (!q || a.name.toLowerCase().includes(q) || a.description.toLowerCase().includes(q) || a.skills.some((s) => s.includes(q))),
  );
  const picked = visible.filter((a) => selected.has(a.id));
  const pick = (id: string, on: boolean) => setSelected((s) => (on ? new Set(s).add(id) : new Set([...s].filter((x) => x !== id))));
  const filtered = !!(q || kindF.length || statusF.length || modelF.length);
  const reset = () => {
    setQuery("");
    go(screen, { ...params, kind: "", status: "", model: "" });
  };

  const kindCount = countBy(agents, kindGroup);
  const kindOpts: FilterOption[] = kinds.map((k) => ({ value: k.id, label: k.label, icon: <k.icon />, count: kindCount.get(k.id) ?? 0 }));
  const statusCount = countBy(agents, statusOf);
  const statusOpts: FilterOption[] = [
    { value: "on", label: "On", icon: <Power className="text-emerald-600 dark:text-emerald-400" />, count: statusCount.get("on") ?? 0 },
    { value: "off", label: "Off", icon: <PowerOff />, count: statusCount.get("off") ?? 0 },
  ];
  const modelOpts: FilterOption[] = [...countBy(agents, (a) => a.model)].map(([m, n]) => ({
    value: m,
    label: m === "default" ? `Default · ${TENANT_DEFAULT_MODEL}` : modelOf(m).label,
    icon: <BrandIcon brand={guessBrand(m === "default" ? TENANT_DEFAULT : m)} fallback={Cpu} tone="mono" />,
    count: n,
  }));

  const toggle = (a: Agent, on: boolean) => {
    setEnabled((e) => ({ ...e, [a.id]: on }));
    toast.info(`${a.name} ${on ? "turned on" : "turned off"}`, { description: on ? "Groups that include it will run it again." : "Groups skip it until you turn it back on." });
  };

  const enabledSwitch = (a: Agent) =>
    a.id === "security" ? (
      <Locked layer={securityLock.layer} by={securityLock.by}>
        <Switch checked disabled aria-label="Security agent is always on" />
      </Locked>
    ) : (
      <Switch checked={enabled[a.id]} onCheckedChange={(v) => toggle(a, v)} aria-label={`${a.name} enabled`} />
    );

  // Bulk: the locked Security agent stays on; only custom agents can be deleted (built-ins reset in the editor).
  const turnOn = picked.filter((a) => !enabled[a.id]);
  const turnOff = picked.filter((a) => enabled[a.id] && a.id !== "security");
  const deletable = picked.filter((a) => !a.builtin);
  const setMany = (list: Agent[], on: boolean) => {
    setEnabled((e) => ({ ...e, ...Object.fromEntries(list.map((a) => [a.id, on])) }));
    toast.success(`Turned ${on ? "on" : "off"} ${countOf(list.length, "agent")}`);
    setSelected(new Set());
  };

  const columns: Column<Agent>[] = [
    {
      id: "name",
      header: "Agent",
      sortValue: (a) => a.name,
      className: "w-full max-w-0",
      cell: (a) => (
        <div className={cn("flex min-w-0 items-center gap-2", !enabled[a.id] && "text-muted-foreground")}>
          <AgentIcon agent={a} />
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium">{a.name}</span>
              {a.update && (
                <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-400">
                  <CircleArrowUp /> Update {a.update}
                </Badge>
              )}
            </div>
            <div className="truncate text-xs text-muted-foreground">{a.description}</div>
          </div>
        </div>
      ),
    },
    { id: "kind", header: "Kind", hideBelow: "@2xl", sortValue: (a) => KIND_ORDER.indexOf(a.kind), cell: (a) => <Badge variant={a.kind === "custom" ? "outline" : "secondary"}>{kindLabel[a.kind]}</Badge> },
    { id: "model", header: "Model", hideBelow: "@3xl", sortValue: (a) => modelOf(a.model).label, className: "max-w-56", cell: (a) => <ModelText value={a.model} /> },
    {
      id: "skills",
      header: "Skills",
      hideBelow: "@5xl",
      sortValue: (a) => a.skills.length,
      cell: (a) => (
        <span className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
          <BookOpen className="size-3.5 shrink-0" /> {a.skills[0]}
          {a.skills.length > 1 && <span>+{a.skills.length - 1}</span>}
        </span>
      ),
    },
    { id: "runs", header: "Runs · 30 d", align: "right", hideBelow: "@xl", sortValue: (a) => runsOf(a, edition), className: "tabular-nums", cell: (a) => runsOf(a, edition) },
    {
      id: "kept",
      header: "Kept",
      align: "right",
      hideBelow: "@2xl",
      sortValue: (a) => keptOf(a, edition) ?? null,
      className: "text-muted-foreground tabular-nums",
      cell: (a) => (keptOf(a, edition) !== undefined && runsOf(a, edition) > 0 ? `${keptOf(a, edition)}%` : "—"),
    },
    // The switch stops the click so it doesn't open the row.
    { id: "enabled", header: <span className="sr-only">Enabled</span>, align: "right", cell: (a) => <span onClick={(e) => e.stopPropagation()}>{enabledSwitch(a)}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Agents"
        description="Each agent reviews one aspect of a change. Built-in agents are editable copies; when a new version ships, corev offers the update and keeps your edits."
        actions={
          <>
            <Button variant="outline" onClick={() => toast.info("Import an agent", { description: "Pick an exported agent (.json). corev shows a preview before saving it." })}>
              <Upload /> Import
            </Button>
            <NewAgentDialog onCreate={() => go("agent-editor")} />
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search agents or skills" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search agents" />
        </InputGroup>
        <MultiSelectFilter label="Kind" icon={Bot} options={kindOpts} value={kindF} onChange={set("kind")} />
        <MultiSelectFilter label="Status" icon={Power} options={statusOpts} value={statusF} onChange={set("status")} />
        <MultiSelectFilter label="Model" icon={Cpu} options={modelOpts} value={modelF} onChange={set("model")} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={reset}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          <span className="text-xs text-muted-foreground tabular-nums">
            {visible.length} of {agents.length}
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
            <EmptyTitle>No agents match</EmptyTitle>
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
          <DataTable label="Agents" rows={visible} columns={columns} rowId={(a) => a.id} rowLabel={(a) => a.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} onRowClick={() => go("agent-editor")} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(visible, columns, sort).map((a) => (
            <AgentCard key={a.id} agent={a} on={enabled[a.id]} control={enabledSwitch(a)} runs={runsOf(a, edition)} kept={keptOf(a, edition)} selected={selected.has(a.id)} onSelect={(v) => pick(a.id, v)} />
          ))}
        </CardGrid>
      )}

      <BulkBar count={picked.length} onClear={() => setSelected(new Set())}>
        <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!turnOn.length} onClick={() => setMany(turnOn, true)}>
          <Power /> Turn on{turnOn.length < picked.length ? ` (${turnOn.length})` : ""}
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!turnOff.length} onClick={() => setMany(turnOff, false)}>
          <PowerOff /> Turn off{turnOff.length < picked.length ? ` (${turnOff.length})` : ""}
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!deletable.length} onClick={() => setConfirmDelete(true)}>
          <Trash2 /> Delete{deletable.length < picked.length ? ` (${deletable.length})` : ""}
        </Button>
      </BulkBar>
      <ConfirmBulk
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${countOf(deletable.length, "custom agent")}?`}
        confirm="Delete"
        onConfirm={() => {
          toast.success(`Deleted ${countOf(deletable.length, "agent")}`);
          setSelected(new Set());
        }}
      >
        {deletable.length === 1 ? "The agent is" : "The agents are"} removed from this workspace. Run history stays.{deletable.length < picked.length ? " Built-in agents in the selection aren't affected." : ""}
      </ConfirmBulk>
    </>
  );
}

function AgentCard({ agent, on, control, runs, kept, selected, onSelect }: { agent: Agent; on: boolean; control: ReactNode; runs: number; kept?: number; selected: boolean; onSelect: (on: boolean) => void }) {
  const { href } = useNav();
  const extra = agent.skills.length - 3;
  return (
    <Card className={cn("relative transition-colors hover:bg-muted/40", !on && "opacity-70", selected && "border-primary ring-1 ring-primary/30")}>
      <CardHeader>
        <CardTitle className="flex min-w-0 flex-wrap items-center gap-2">
          <CardCheck checked={selected} onChange={onSelect} label={agent.name} className="relative z-10" />
          <AgentIcon agent={agent} />
          <a href={href("agent-editor")} className="truncate outline-none after:absolute after:inset-0 after:content-[''] focus-visible:underline">
            {agent.name}
          </a>
          <Badge variant={agent.kind === "custom" ? "outline" : "secondary"}>{kindLabel[agent.kind]}</Badge>
          {agent.update && (
            <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-400">
              <CircleArrowUp /> Update {agent.update}
            </Badge>
          )}
        </CardTitle>
        <CardAction className="relative z-10">{control}</CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <p className="line-clamp-2 text-muted-foreground">{agent.description}</p>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 text-xs">
          <dt className="text-muted-foreground">Model</dt>
          <dt className="text-muted-foreground">Effort</dt>
          <dd className="flex min-w-0 font-medium">
            <ModelText value={agent.model} />
          </dd>
          <dd className="font-medium capitalize">{agent.effort}</dd>
        </dl>
        <div className="mt-auto flex flex-wrap gap-1">
          {agent.skills.slice(0, 3).map((s) => (
            <Badge key={s} variant="outline" className="font-mono text-[11px] font-normal">
              <BookOpen /> {s}
            </Badge>
          ))}
          {extra > 0 && (
            <Badge variant="ghost" className="text-muted-foreground">
              +{extra}
            </Badge>
          )}
        </div>
      </CardContent>
      <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1.5">
          <History className="size-3.5 shrink-0" />
          {runs === 0 ? (
            "No runs in 30 days"
          ) : (
            <span className="truncate">
              <span className="font-medium text-foreground tabular-nums">{runs}</span> runs in 30 days
              {kept !== undefined && (
                <>
                  {" "}
                  · <span className="font-medium text-foreground tabular-nums">{kept}%</span> kept
                </>
              )}{" "}
              · {agent.avgCost} avg
            </span>
          )}
        </span>
        <span className="truncate">{agent.builtin ? `v${agent.version}` : "Custom"}</span>
      </CardFooter>
    </Card>
  );
}

function NewAgentDialog({ onCreate }: { onCreate: () => void }) {
  const [name, setName] = useState("");
  const [from, setFrom] = useState("blank");
  const builtins = agents.filter((a) => a.builtin && a.kind !== "language");
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button>
          <Plus /> New agent
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New agent</DialogTitle>
          <DialogDescription>Start blank or from a copy of a built-in agent. You can add it to groups after saving.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="agent-name">Name</FieldLabel>
            <Input id="agent-name" placeholder="Payments invariants" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel>Start from</FieldLabel>
            <Select value={from} onValueChange={setFrom}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="blank">
                  <FilePlus className="text-muted-foreground" /> Blank agent
                </SelectItem>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>Copy of a built-in</SelectLabel>
                  {builtins.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      <Copy className="text-muted-foreground" /> {a.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <FieldDescription>A copy keeps the instructions, skills and tools, and doesn't get built-in updates.</FieldDescription>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button
            onClick={() => {
              toast.success(`Created ${name.trim() || "Untitled agent"}`);
              onCreate();
            }}
          >
            <Plus /> Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
