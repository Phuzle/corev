import type { AgentStats } from "@shared/engine";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { BookOpen, Bot, Code, Copy, Cpu, Database, FilePlus, FilterX, History, Languages, type LucideIcon, Pencil, Plus, Power, PowerOff, Search, ShieldCheck, Trash2, Wrench } from "lucide-react";
import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useBulk, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { PageHeader } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { useCan } from "@/lib/can";
import { type AgentDef, api, fmtTokens, fmtUsd, wsPath } from "@/lib/client";
import { type AgentKind, kindLabel, kindOf, slugify, useAgents, useAgentStats, useSaveAgent, useWs } from "./lib";
import { CardsSkeleton, LoadError, ModelText } from "./parts";

type KindFilter = "core" | "language" | "verify" | "custom";
const kinds: { id: KindFilter; label: string; icon: LucideIcon }[] = [
  { id: "core", label: "Core", icon: Bot },
  { id: "language", label: "Language", icon: Languages },
  { id: "verify", label: "Verify", icon: ShieldCheck },
  { id: "custom", label: "Custom", icon: Wrench },
];
const kindGroup = (a: AgentDef): KindFilter => {
  const k = kindOf(a);
  return k === "lead" || k === "specialist" ? "core" : k;
};
const KIND_ORDER: AgentKind[] = ["lead", "specialist", "verify", "language", "custom"];

const keptShare = (s?: AgentStats) => (s && s.findings > 0 ? Math.round((s.kept / s.findings) * 100) : undefined);

/** A language agent's mark, else the agent icon. */
function AgentIcon({ agent, className }: { agent: AgentDef; className?: string }) {
  if (kindOf(agent) !== "language") return <Bot className={cn("size-4 shrink-0 text-muted-foreground", className)} />;
  return <BrandIcon brand={guessBrand(agent.languages[0] ?? agent.name)} fallback={agent.languages[0] === "sql" ? Database : Code} tone="mono" className={className} />;
}

export default function AgentsPage() {
  const ws = useWs();
  const navigate = useNavigate();
  const can = useCan(ws);
  const q = useAgents(ws);
  const stats = useAgentStats(ws);
  const save = useSaveAgent(ws);
  const bulk = useBulk(ws);
  const [query, setQuery] = useState("");
  const [kindF, setKindF] = useUrlList("kind");
  const [statusF, setStatusF] = useUrlList("status");
  const [modelF, setModelF] = useUrlList("model");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("agents", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "kind", dir: "asc" });
  const [confirmDelete, setConfirmDelete] = useState(false);

  const agents = useMemo(() => q.data?.agents ?? [], [q.data]);
  const groups = q.data?.groups ?? [];
  const edited = new Set(stats.data?.edited.agents ?? []);
  const days = stats.data?.days ?? 30;
  const needle = query.trim().toLowerCase();
  const statusOf = (a: AgentDef) => (a.enabled ? "on" : "off");
  const visible = agents.filter(
    (a) =>
      (!kindF.length || kindF.includes(kindGroup(a))) &&
      (!statusF.length || statusF.includes(statusOf(a))) &&
      (!modelF.length || modelF.includes(a.model)) &&
      (!needle || a.name.toLowerCase().includes(needle) || a.description.toLowerCase().includes(needle) || a.id.includes(needle) || a.skills.some((s) => s.includes(needle))),
  );
  const { selected, setSelected, toggle: pick, clear } = useSelection(visible.map((a) => a.id));
  const picked = visible.filter((a) => selected.has(a.id));
  const filtered = !!(needle || kindF.length || statusF.length || modelF.length);
  const resetFilters = () => {
    setQuery("");
    clearUrl(["kind", "status", "model"]);
  };

  const kindCount = countBy(agents, kindGroup);
  const kindOpts: FilterOption[] = kinds.map((k) => ({ value: k.id, label: k.label, icon: <k.icon />, count: kindCount.get(k.id) ?? 0 }));
  const statusCount = countBy(agents, statusOf);
  const statusOpts: FilterOption[] = [
    { value: "on", label: "On", icon: <Power className="text-emerald-600 dark:text-emerald-400" />, count: statusCount.get("on") ?? 0 },
    { value: "off", label: "Off", icon: <PowerOff />, count: statusCount.get("off") ?? 0 },
  ];
  const modelCount = countBy(agents, (a) => a.model);
  const modelOpts: FilterOption[] = [...modelCount].map(([m, n]) => ({
    value: m,
    label: m ? m.slice(m.indexOf("/") + 1) : "Workspace default",
    hint: m ? m.slice(0, Math.max(0, m.indexOf("/"))) || undefined : undefined,
    icon: m ? <BrandIcon brand={guessBrand(m)} fallback={Cpu} tone="mono" /> : <Cpu />,
    count: n,
  }));

  const toggle = (a: AgentDef, on: boolean) => save.mutate({ ...a, enabled: on });
  const enabledSwitch = (a: AgentDef) => (
    <Switch checked={a.enabled} disabled={save.isPending && save.variables?.id === a.id} onCheckedChange={(v) => toggle(a, v)} aria-label={`${a.name} enabled`} />
  );

  // Bulk: turn on or off (one save per agent), delete custom agents. Built-ins can't be deleted, only reset in the editor.
  const turnOn = picked.filter((a) => !a.enabled);
  const turnOff = picked.filter((a) => a.enabled);
  const deletable = picked.filter((a) => !a.builtin);
  const usedIn = groups.filter((g) => g.nodes.some((n) => deletable.some((a) => a.id === n.agent)));
  const setEnabled = (list: AgentDef[], on: boolean) =>
    void bulk
      .run(list, (a) => api(wsPath(ws, `/agents/${encodeURIComponent(a.id)}`), { method: "PUT", body: { ...a, enabled: on } }), { done: (n) => `Turned ${on ? "on" : "off"} ${countOf(n, "agent")}`, invalidate: [["agents"]], name: (a) => a.name })
      .then(clear);
  const deleteAll = () =>
    void bulk
      .run(deletable, (a) => api(wsPath(ws, `/agents/${encodeURIComponent(a.id)}`), { method: "DELETE" }), { done: (n) => `Deleted ${countOf(n, "agent")}`, invalidate: [["agents"]], name: (a) => a.name })
      .then(clear);

  const columns: Column<AgentDef>[] = [
    {
      id: "name",
      header: "Agent",
      sortValue: (a) => a.name,
      className: "w-full max-w-0",
      cell: (a) => (
        <div className={cn("flex min-w-0 items-center gap-2", !a.enabled && "text-muted-foreground")}>
          <AgentIcon agent={a} />
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium">{a.name}</span>
              {edited.has(a.id) && (
                <Badge variant="outline">
                  <Pencil /> Edited
                </Badge>
              )}
            </div>
            <div className="truncate text-xs text-muted-foreground">{a.description || "No description."}</div>
          </div>
        </div>
      ),
    },
    { id: "kind", header: "Kind", hideBelow: "@2xl", sortValue: (a) => KIND_ORDER.indexOf(kindOf(a)), cell: (a) => <Badge variant={kindOf(a) === "custom" ? "outline" : "secondary"}>{kindLabel[kindOf(a)]}</Badge> },
    { id: "model", header: "Model", hideBelow: "@3xl", sortValue: (a) => a.model || null, className: "max-w-56", cell: (a) => <ModelText value={a.model} /> },
    {
      id: "skills",
      header: "Skills",
      hideBelow: "@5xl",
      sortValue: (a) => a.skills.length,
      cell: (a) =>
        a.skills.length ? (
          <span className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
            <BookOpen className="size-3.5 shrink-0" /> {a.skills[0]}
            {a.skills.length > 1 && <span>+{a.skills.length - 1}</span>}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    { id: "runs", header: `Runs · ${days} d`, align: "right", hideBelow: "@xl", sortValue: (a) => stats.data?.agents[a.id]?.runs ?? 0, className: "tabular-nums", cell: (a) => stats.data?.agents[a.id]?.runs ?? 0 },
    {
      id: "kept",
      header: "Kept",
      align: "right",
      hideBelow: "@2xl",
      sortValue: (a) => keptShare(stats.data?.agents[a.id]) ?? null,
      className: "text-muted-foreground tabular-nums",
      cell: (a) => {
        const k = keptShare(stats.data?.agents[a.id]);
        return k === undefined ? "—" : `${k}%`;
      },
    },
    { id: "enabled", header: <span className="sr-only">Enabled</span>, align: "right", cell: (a) => <span onClick={(e) => e.stopPropagation()}>{enabledSwitch(a)}</span> },
  ];

  return (
    <div className="pb-28">
      <PageHeader
        title="Agents"
        description="Each agent reviews one aspect of a change. Edit a built-in agent to change it for this workspace; you can reset it to the shipped version any time."
        actions={<NewAgentDialog agents={agents} />}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search agents or skills" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search agents" />
        </InputGroup>
        <MultiSelectFilter label="Kind" icon={Bot} options={kindOpts} value={kindF} onChange={setKindF} />
        <MultiSelectFilter label="Status" icon={Power} options={statusOpts} value={statusF} onChange={setStatusF} />
        <MultiSelectFilter label="Model" icon={Cpu} options={modelOpts} value={modelF} onChange={setModelF} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          {q.data && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {visible.length} of {agents.length}
            </span>
          )}
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {q.error && <LoadError what="agents" error={q.error} />}
      {q.isLoading && <CardsSkeleton />}

      {q.data && visible.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Search />
            </EmptyMedia>
            <EmptyTitle>No agents match</EmptyTitle>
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
            label="Agents"
            rows={visible}
            columns={columns}
            rowId={(a) => a.id}
            rowLabel={(a) => a.name}
            selected={selected}
            onSelectedChange={setSelected}
            sort={sort}
            onSortChange={setSort}
            onRowClick={(a) => void navigate({ to: "/w/$ws/agents/$id", params: { ws, id: a.id } })}
          />
        </Card>
      ) : (
        q.data && (
          <CardGrid>
            {sortRows(visible, columns, sort).map((a) => (
              <AgentCard key={a.id} ws={ws} agent={a} edited={edited.has(a.id)} control={enabledSwitch(a)} stats={stats.data?.agents[a.id]} days={days} selected={selected.has(a.id)} onSelect={(v) => pick(a.id, v)} />
            ))}
          </CardGrid>
        )
      )}

      <BulkBar count={picked.length} onClear={clear}>
        {can("agents.manage") && (
          <>
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!turnOn.length || bulk.pending} onClick={() => setEnabled(turnOn, true)}>
              {bulk.pending ? <Spinner /> : <Power />} Turn on{turnOn.length < picked.length ? ` (${turnOn.length})` : ""}
            </Button>
            <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!turnOff.length || bulk.pending} onClick={() => setEnabled(turnOff, false)}>
              <PowerOff /> Turn off{turnOff.length < picked.length ? ` (${turnOff.length})` : ""}
            </Button>
            <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!deletable.length || bulk.pending} onClick={() => setConfirmDelete(true)}>
              <Trash2 /> Delete{deletable.length < picked.length ? ` (${deletable.length})` : ""}
            </Button>
          </>
        )}
      </BulkBar>
      <ConfirmBulk open={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete ${countOf(deletable.length, "custom agent")}?`} confirm="Delete" onConfirm={deleteAll}>
        {usedIn.length
          ? `${usedIn.map((g) => g.name).join(", ")} ${usedIn.length === 1 ? "uses" : "use"} ${deletable.length === 1 ? "it" : "some of them"}: remove them from ${usedIn.length === 1 ? "that group" : "those groups"} first, or their runs will fail.`
          : `${deletable.length === 1 ? "The agent is" : "The agents are"} removed from this workspace. Run history stays.`}
        {deletable.length < picked.length ? " Built-in agents in the selection aren't affected." : ""}
      </ConfirmBulk>
    </div>
  );
}

function AgentCard({ ws, agent, edited, control, stats, days, selected, onSelect }: { ws: string; agent: AgentDef; edited: boolean; control: ReactNode; stats?: AgentStats; days: number; selected: boolean; onSelect: (on: boolean) => void }) {
  const kind: AgentKind = kindOf(agent);
  const extra = agent.skills.length - 3;
  const kept = keptShare(stats);
  return (
    <Card className={cn("relative transition-colors hover:bg-muted/40", !agent.enabled && "opacity-70", selected && "border-primary ring-1 ring-primary/30")}>
      <CardHeader>
        <CardTitle className="flex min-w-0 flex-wrap items-center gap-2">
          <CardCheck checked={selected} onChange={onSelect} label={agent.name} className="relative z-10" />
          <AgentIcon agent={agent} />
          <Link to="/w/$ws/agents/$id" params={{ ws, id: agent.id }} className="truncate outline-none after:absolute after:inset-0 after:content-[''] focus-visible:underline">
            {agent.name}
          </Link>
          <Badge variant={kind === "custom" ? "outline" : "secondary"}>{kindLabel[kind]}</Badge>
          {edited && (
            <Badge variant="outline">
              <Pencil /> Edited
            </Badge>
          )}
        </CardTitle>
        <CardAction className="relative z-10">{control}</CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <p className="line-clamp-2 text-muted-foreground">{agent.description || "No description."}</p>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 text-xs">
          <dt className="text-muted-foreground">Model</dt>
          <dt className="text-muted-foreground">Effort</dt>
          <dd className="flex min-w-0 font-medium">
            <ModelText value={agent.model} />
          </dd>
          <dd className="font-medium capitalize">{agent.effort || "Group's"}</dd>
        </dl>
        {(agent.focus.length > 0 || agent.languages.length > 0) && (
          <p className="truncate text-xs text-muted-foreground">
            {[agent.focus.join(", "), agent.languages.length ? `${agent.languages.join(", ")} only` : ""].filter(Boolean).join(" · ")}
          </p>
        )}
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
          {!stats?.runs ? (
            `No runs in ${days} days`
          ) : (
            <span className="truncate">
              <span className="font-medium text-foreground tabular-nums">{stats.runs}</span> runs in {days} days
              {kept !== undefined && (
                <>
                  {" "}
                  · <span className="font-medium text-foreground tabular-nums">{kept}%</span> kept
                </>
              )}{" "}
              · {stats.cost_usd === null ? `${fmtTokens(Math.round(stats.tokens / stats.runs))} tokens` : fmtUsd(stats.cost_usd / stats.runs)} avg
            </span>
          )}
        </span>
        <span className="truncate">{agent.builtin ? `v${agent.version}` : "Custom"}</span>
      </CardFooter>
    </Card>
  );
}

/** A blank agent, or a copy of any agent; saved right away, then opened in the editor. */
function NewAgentDialog({ agents }: { agents: AgentDef[] }) {
  const ws = useWs();
  const navigate = useNavigate();
  const save = useSaveAgent(ws);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [from, setFrom] = useState("blank");
  const taken = new Set(agents.map((a) => a.id));
  const id = slugify(name);
  const error = !name.trim() ? null : !id ? "Use letters or digits in the name." : taken.has(id) ? `An agent with the id "${id}" exists. Pick another name.` : null;
  const builtins = agents.filter((a) => a.builtin);
  const custom = agents.filter((a) => !a.builtin);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!id || error) return;
    const base = agents.find((a) => a.id === from);
    const agent: AgentDef = base
      ? { ...base, id, name: name.trim(), builtin: false, version: 1 }
      : { id, name: name.trim(), description: "", builtin: false, version: 1, instructions: "", model: "", effort: "", focus: [], languages: [], paths: [], skills: [], tools: ["list_changed_files", "get_diff", "read_file", "search", "read_skill"], fanout: { mode: "single" }, enabled: true };
    save.mutate(agent, {
      onSuccess: () => {
        setOpen(false);
        void navigate({ to: "/w/$ws/agents/$id", params: { ws, id } });
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus /> New agent
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>New agent</DialogTitle>
            <DialogDescription>Start blank or from a copy of another agent. Add it to a group to run it in reviews.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={!!error}>
              <FieldLabel htmlFor="agent-name">Name</FieldLabel>
              <Input id="agent-name" placeholder="Payments invariants" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!error} autoFocus />
              {error ? <FieldError>{error}</FieldError> : id && <FieldDescription>Id: <span className="font-mono">{id}</span></FieldDescription>}
            </Field>
            <Field>
              <FieldLabel htmlFor="agent-from">Start from</FieldLabel>
              <Select value={from} onValueChange={setFrom}>
                <SelectTrigger id="agent-from" className="w-full">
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
                  {custom.length > 0 && (
                    <SelectGroup>
                      <SelectLabel>Copy of yours</SelectLabel>
                      {custom.map((a) => (
                        <SelectItem key={a.id} value={a.id}>
                          <Copy className="text-muted-foreground" /> {a.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                </SelectContent>
              </Select>
              <FieldDescription>A copy keeps the instructions, skills and tools as they are now.</FieldDescription>
            </Field>
          </FieldGroup>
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

