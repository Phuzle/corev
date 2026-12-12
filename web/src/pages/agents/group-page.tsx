import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowLeft, Bot, Calculator, Copy, Gauge, Layers, MousePointerClick, Plus, RotateCcw, Save, Split, Trash2, TriangleAlert, Workflow, X } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useCrumb } from "@/app/crumbs";
import { Kv, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { type AgentDef, api, type Effort, type Estimate, fmtMs, fmtTokens, fmtUsd, type GroupDef, type GroupNode, type Task, useWsMutation, wsPath } from "@/lib/client";
import { downstreamOf, EFFORTS, freeNodeId, kindOf, plural, slugify, stagesOf, TASKS, taskMeta, useAgents, useAgentStats, useDeleteGroup, useSaveGroup, useWs } from "./lib";
import { LoadError, TaskBadge } from "./parts";
import { Need } from "@/lib/can-gate";

type Box = { x: number; y: number; w: number; h: number };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const XL = "(min-width: 1280px)";

/** What the editor can tell before saving; the server checks again and has the last word. */
function problemsOf(g: GroupDef, agents: Map<string, AgentDef>, broken: Set<string>): string[] {
  const out: string[] = [];
  if (!g.nodes.length) out.push("A group needs at least one node.");
  for (const n of g.nodes) {
    if (n.task !== "router" && !n.agent) out.push(`Node "${n.id}" needs an agent.`);
    if (n.agent && !agents.has(n.agent)) out.push(`Node "${n.id}" uses an unknown agent "${n.agent}".`);
    if (n.agent && agents.get(n.agent)?.enabled === false) out.push(`Node "${n.id}" uses ${agents.get(n.agent)!.name}, which is turned off: runs skip it.`);
  }
  if (g.nodes.filter((n) => n.task === "summarize").length > 1) out.push("A group can have at most one summarize node.");
  if (broken.size) out.push(`These nodes wait for each other in a cycle: ${[...broken].join(", ")}.`);
  return out;
}

export default function GroupPage() {
  const ws = useWs();
  const { id } = useParams({ from: "/w/$ws/groups/$id" });
  const q = useAgents(ws);
  const stats = useAgentStats(ws);
  const group = q.data?.groups.find((g) => g.id === id);
  useCrumb(group?.name ?? id);

  if (q.error) return <LoadError what="the group" error={q.error} />;
  if (q.isLoading)
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  if (!group)
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Workflow />
          </EmptyMedia>
          <EmptyTitle>No group "{id}"</EmptyTitle>
          <EmptyDescription>It may have been deleted, or the link is wrong.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button asChild variant="outline">
            <Link to="/w/$ws/groups" params={{ ws }}>
              <ArrowLeft /> All groups
            </Link>
          </Button>
        </EmptyContent>
      </Empty>
    );
  return <GroupEditor key={group.id} group={group} groups={q.data!.groups} agents={q.data!.agents} edited={stats.data?.edited.groups.includes(group.id) ?? false} />;
}

function GroupEditor({ group, groups, agents, edited }: { group: GroupDef; groups: GroupDef[]; agents: AgentDef[]; edited: boolean }) {
  const ws = useWs();
  const navigate = useNavigate();
  const save = useSaveGroup(ws, { silentError: true });
  const remove = useDeleteGroup(ws);
  const [draft, setDraft] = useState(group);
  const [base, setBase] = useState(group);
  if (!same(base, group)) {
    setBase(group);
    if (same(draft, base)) setDraft(group);
  }
  const [selected, setSelected] = useState<string | null>(() => group.nodes.find((n) => n.task === "router")?.id ?? group.nodes[0]?.id ?? null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia(XL);
    const on = () => mq.matches && setSheetOpen(false);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const dirty = !same(draft, group);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);

  const agentMap = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const { stage, broken } = useMemo(() => stagesOf(draft.nodes), [draft.nodes]);
  const columns = useMemo(() => {
    const n = draft.nodes.length ? Math.max(...stage.values()) + 1 : 0;
    return Array.from({ length: n }, (_, i) => draft.nodes.filter((x) => stage.get(x.id) === i));
  }, [draft.nodes, stage]);
  const problems = problemsOf(draft, agentMap, broken);
  const node = draft.nodes.find((n) => n.id === selected) ?? null;

  const setNodes = (fn: (nodes: GroupNode[]) => GroupNode[]) => {
    setServerError(null);
    setDraft((d) => ({ ...d, nodes: fn(d.nodes) }));
  };
  const updateNode = (id: string, patch: Partial<GroupNode>) =>
    setNodes((ns) =>
      ns.map((n) => {
        if (n.id !== id) return n;
        const next = { ...n, ...patch };
        if (next.task === "router") delete next.agent;
        return next;
      }),
    );
  const removeNode = (id: string) => {
    setNodes((ns) => ns.filter((n) => n.id !== id).map((n) => ({ ...n, after: n.after.filter((a) => a !== id) })));
    setSelected(null);
    setSheetOpen(false);
  };
  const select = (id: string) => {
    setSelected(id);
    if (!window.matchMedia(XL).matches) setSheetOpen(true);
  };
  /** A reviewer in stage `si`, waiting for every node of the stage before it. */
  const addNode = (si: number) => {
    const prev = si > 0 ? (columns[si - 1] ?? []).map((n) => n.id) : [];
    const peer = columns[si]?.[0];
    const task: Task = peer && peer.task !== "router" ? peer.task : "review";
    const agent = task === "verify" ? "verifier" : task === "plan" || task === "summarize" ? "lead" : task === "ci" ? "ci-doctor" : "correctness";
    const id = freeNodeId(agent, draft.nodes);
    setNodes((ns) => [...ns, { id, task, agent, after: prev }]);
    select(id);
  };

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (group.builtin) {
      setCopyOpen(true);
      return;
    }
    save.mutate(draft, { onSuccess: () => setServerError(null), onError: (err) => setServerError(err.message) });
  };

  const settings = node && (
    <NodeSettings
      key={node.id}
      node={node}
      nodes={draft.nodes}
      stage={stage.get(node.id) ?? 0}
      agents={agents}
      onChange={(p) => updateNode(node.id, p)}
      onRemove={() => removeNode(node.id)}
    />
  );

  return (
    <div className="pb-28">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {group.name}
            <Badge variant={group.builtin ? "secondary" : "outline"}>{group.builtin ? "Built-in" : "Custom"}</Badge>
            {edited && <Badge variant="outline">Edited</Badge>}
          </span>
        }
        description="Nodes in a stage run in parallel once the nodes they wait for are done. A node's stage is the longest chain of waits before it."
      />

      <form onSubmit={submit}>
        <Card className="mb-4">
          <CardContent className="flex flex-col gap-4">
            {group.builtin ? (
              <p className="text-sm text-muted-foreground">{group.description} Built-in groups stay as shipped: your changes are saved as a copy.</p>
            ) : (
              <FieldGroup className="md:flex-row">
                <Field className="md:max-w-xs">
                  <FieldLabel htmlFor="g-name">Name</FieldLabel>
                  <Input id="g-name" value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} required />
                </Field>
                <Field>
                  <FieldLabel htmlFor="g-desc">Description</FieldLabel>
                  <Textarea id="g-desc" value={draft.description} onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))} className="min-h-9" rows={1} />
                </Field>
              </FieldGroup>
            )}
            <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
              <div className="flex flex-wrap items-end gap-x-6 gap-y-3 text-sm">
                <Field className="w-44">
                  <FieldLabel htmlFor="g-effort" className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Gauge className="size-3.5" /> Effort
                  </FieldLabel>
                  <Select value={draft.effort ?? "run"} onValueChange={(v) => setDraft((d) => {
                      const next = { ...d };
                      if (v === "run") delete next.effort;
                      else next.effort = v as Effort;
                      return next;
                    })}>
                    <SelectTrigger id="g-effort" size="sm" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="run">Run's choice</SelectItem>
                      <SelectSeparator />
                      {EFFORTS.map((e) => (
                        <SelectItem key={e} value={e}>
                          {e[0].toUpperCase() + e.slice(1)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Stat icon={Layers} label="Stages" value={String(columns.length)} />
                <Stat icon={Workflow} label="Nodes" value={String(draft.nodes.length)} />
                <Stat icon={Bot} label="Agents" value={String(new Set(draft.nodes.map((n) => n.agent).filter(Boolean)).size)} />
              </div>
              <div className="flex flex-wrap gap-2">
                {dirty && (
                  <Button type="button" variant="ghost" onClick={() => (setDraft(group), setServerError(null))}>
                    <X /> Discard
                  </Button>
                )}
                {group.builtin && edited && <ResetGroup group={group} pending={remove.isPending} onReset={() => (setDraft(group), remove.mutate(group.id))} />}
                {!group.builtin && <DeleteGroup group={group} pending={remove.isPending} onDelete={() => remove.mutate(group.id, { onSuccess: () => void navigate({ to: "/w/$ws/groups", params: { ws } }) })} />}
                <EstimateDialog group={group} dirty={dirty} />
                {!group.builtin && (
                  <Button type="button" variant="outline" onClick={() => setCopyOpen(true)}>
                    <Copy /> Duplicate
                  </Button>
                )}
                <Need ws={ws} perm="agents.manage">
                  <Button type="submit" disabled={(!dirty && !group.builtin) || save.isPending || problems.some((p) => !p.includes("turned off"))}>
                    {save.isPending ? <Spinner /> : <Save />} {group.builtin ? "Save as copy" : "Save"}
                  </Button>
                </Need>
              </div>
            </div>
          </CardContent>
        </Card>
      </form>

      {serverError && (
        <Alert variant="destructive" className="mb-4">
          <TriangleAlert />
          <AlertTitle>Couldn't save the group</AlertTitle>
          <AlertDescription>{serverError}</AlertDescription>
        </Alert>
      )}
      {problems.length > 0 && (
        <Alert className="mb-4">
          <TriangleAlert />
          <AlertTitle>{plural(problems.length, "problem")} to fix</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1 space-y-3">
          <FlowCanvas columns={columns} agents={agentMap} broken={broken} selected={selected} onSelect={select} onAddNode={addNode} />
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
            <SheetTitle>{node ? (node.agent ? (agentMap.get(node.agent)?.name ?? node.agent) : taskMeta[node.task].label) : "Node"}</SheetTitle>
            <SheetDescription>{node ? taskMeta[node.task].hint : ""}</SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-6">{settings}</div>
        </SheetContent>
      </Sheet>

      <Legend />

      {copyOpen && (
        <SaveCopyDialog
          group={draft}
          groups={groups}
          onClose={() => setCopyOpen(false)}
          onSaved={(id) => {
            setDraft(group);
            void navigate({ to: "/w/$ws/groups/$id", params: { ws, id } });
          }}
        />
      )}
    </div>
  );
}

function Stat({ icon: Icon, label, value }: { icon: typeof Layers; label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5" /> {label}
      </dt>
      <dd className="truncate font-medium tabular-nums">{value}</dd>
    </div>
  );
}

// ───────────────────────── canvas ─────────────────────────

function FlowCanvas({ columns, agents, broken, selected, onSelect, onAddNode }: { columns: GroupNode[][]; agents: Map<string, AgentDef>; broken: Set<string>; selected: string | null; onSelect: (id: string) => void; onAddNode: (stage: number) => void }) {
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
    setBoxes((prev) => (same(prev, next) ? prev : next));
  }, []);

  useLayoutEffect(() => {
    measure();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(measure);
    ro.observe(canvas);
    nodeEls.current.forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [measure, columns]);

  const edges = columns.flat().flatMap((n) => n.after.map((from) => ({ from, to: n.id, hi: from === selected || n.id === selected })));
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
        {columns.map((col, si) => (
          <section key={si} aria-label={`Stage ${si + 1}`} className="relative flex w-[220px] shrink-0 flex-col gap-3">
            <div className="flex h-7 items-center justify-between gap-2 rounded-md bg-background/80 px-2 text-xs font-medium ring-1 ring-foreground/10">
              <span className="truncate">Stage {si + 1}</span>
              <span className="text-muted-foreground tabular-nums">{col.length}</span>
            </div>
            {col.map((n) => (
              <NodeCard
                key={n.id}
                node={n}
                agent={n.agent ? agents.get(n.agent) : undefined}
                broken={broken.has(n.id)}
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
          </section>
        ))}
        <div className="relative flex w-[220px] shrink-0 flex-col gap-3">
          <div className="h-7" />
          <Button variant="outline" className="h-24 w-full flex-col gap-1 border-dashed bg-background/60 text-muted-foreground" onClick={() => onAddNode(columns.length)}>
            <Plus /> Add stage
            <span className="text-xs font-normal">A node after stage {columns.length || 1}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}

function NodeCard({ node, agent, broken, selected, onSelect, elRef }: { node: GroupNode; agent?: AgentDef; broken: boolean; selected: boolean; onSelect: () => void; elRef: (el: HTMLDivElement | null) => void }) {
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect();
    }
  };
  const copies = agent?.fanout.mode === "chunk" ? agent.fanout.max : 0;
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
        broken && "ring-2 ring-destructive/60",
      )}
    >
      <CardHeader className="gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <TaskBadge task={node.task} />
          {copies > 0 && (
            <Badge variant="outline" title={`Per chunk, up to ${copies} copies`}>
              <Layers /> ×{copies}
            </Badge>
          )}
        </div>
        <CardTitle className="truncate">{node.task === "router" ? "Language router" : (agent?.name ?? node.agent ?? "No agent")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-xs text-muted-foreground">
        <p className="truncate font-mono">{node.id}</p>
        {node.task === "router" && <p>Runs one language agent per language in the change</p>}
        {agent && !agent.enabled && <p className="text-destructive">Agent is turned off</p>}
        {broken && <p className="text-destructive">Part of a cycle</p>}
      </CardContent>
    </Card>
  );
}

// ───────────────────────── node settings ─────────────────────────

function NodeSettings({ node, nodes, stage, agents, onChange, onRemove }: { node: GroupNode; nodes: GroupNode[]; stage: number; agents: AgentDef[]; onChange: (p: Partial<GroupNode>) => void; onRemove: () => void }) {
  const ws = useWs();
  const [id, setId] = useState(node.id);
  const below = downstreamOf(nodes, node.id);
  const candidates = nodes.filter((n) => n.id !== node.id && !below.has(n.id));
  const core = agents.filter((a) => kindOf(a) !== "language");
  const langs = agents.filter((a) => kindOf(a) === "language");
  const idError = id === node.id ? null : !/^[a-z0-9][a-z0-9-]*$/.test(id) ? "Lowercase letters, digits and dashes." : nodes.some((n) => n.id === id) ? "Another node has this id." : null;
  const rename = () => {
    if (id === node.id || idError) return;
    onChange({ id });
  };
  const isRouter = node.task === "router";

  return (
    <div className="flex w-full flex-col gap-5">
      <div className="hidden items-start justify-between gap-2 px-3 xl:flex">
        <div className="min-w-0">
          <div className="truncate font-heading font-medium">{isRouter ? "Language router" : (agents.find((a) => a.id === node.agent)?.name ?? node.agent)}</div>
          <div className="text-xs text-muted-foreground">Stage {stage + 1}</div>
        </div>
        <TaskBadge task={node.task} />
      </div>
      <Separator className="hidden xl:block" />
      <FieldGroup className="gap-4 xl:px-3">
        <Field>
          <FieldLabel htmlFor={`task-${node.id}`}>Task</FieldLabel>
          <Select value={node.task} onValueChange={(t) => onChange(t === "router" ? { task: "router" } : { task: t as Task, agent: node.agent ?? (t === "verify" ? "verifier" : t === "review" ? "correctness" : "lead") })}>
            <SelectTrigger id={`task-${node.id}`} className="w-full">
              <SelectValue>{taskMeta[node.task].label}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {TASKS.map((t) => {
                const Icon = taskMeta[t].icon;
                return (
                  <SelectItem key={t} value={t}>
                    <Icon className="text-muted-foreground" />
                    <span className="flex flex-col">
                      <span>{taskMeta[t].label}</span>
                      <span className="text-xs text-muted-foreground">{taskMeta[t].hint}</span>
                    </span>
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </Field>
        {isRouter ? (
          <FieldDescription className="text-xs">
            <Split className="mr-1 inline size-3.5" />
            Runs the enabled language agents for the languages in the change; each gets only its own files.
          </FieldDescription>
        ) : (
          <Field>
            <FieldLabel htmlFor={`agent-${node.id}`}>Agent</FieldLabel>
            <Select value={node.agent ?? ""} onValueChange={(agent) => onChange({ agent })}>
              <SelectTrigger id={`agent-${node.id}`} className="w-full">
                <SelectValue placeholder="Pick an agent" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel>Agents</SelectLabel>
                  {core.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      <Bot className="text-muted-foreground" />
                      {a.name}
                      {!a.enabled && <span className="text-xs text-muted-foreground">off</span>}
                    </SelectItem>
                  ))}
                </SelectGroup>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>Language agents</SelectLabel>
                  {langs.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      <Bot className="text-muted-foreground" />
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            {node.agent && (
              <FieldDescription className="text-xs">
                Model, effort, files and fan-out come from the agent.{" "}
                <Link to="/w/$ws/agents/$id" params={{ ws, id: node.agent }} className="underline underline-offset-4">
                  Edit the agent
                </Link>
              </FieldDescription>
            )}
          </Field>
        )}
        <Field data-invalid={!!idError}>
          <FieldLabel htmlFor={`id-${node.id}`}>Node id</FieldLabel>
          <Input id={`id-${node.id}`} className="font-mono text-xs" value={id} onChange={(e) => setId(e.target.value.toLowerCase())} onBlur={rename} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), rename())} aria-invalid={!!idError} />
          {idError ? <FieldError>{idError}</FieldError> : <FieldDescription className="text-xs">Other nodes name it in their waits.</FieldDescription>}
        </Field>
        <FieldSet className="gap-3">
          <FieldLegend variant="label">Waits for</FieldLegend>
          {candidates.length === 0 ? (
            <FieldDescription className="text-xs">No other node can come before it.</FieldDescription>
          ) : (
            <div className="flex flex-col gap-2">
              {candidates.map((u) => (
                <Field key={u.id} orientation="horizontal">
                  <Checkbox id={`in-${node.id}-${u.id}`} checked={node.after.includes(u.id)} onCheckedChange={(c) => onChange({ after: c ? [...node.after, u.id] : node.after.filter((i) => i !== u.id) })} />
                  <FieldContent>
                    <FieldLabel htmlFor={`in-${node.id}-${u.id}`} className="font-normal">
                      <span className="truncate font-mono text-xs">{u.id}</span>
                      <span className="text-xs text-muted-foreground">{taskMeta[u.task].label}</span>
                    </FieldLabel>
                  </FieldContent>
                </Field>
              ))}
            </div>
          )}
          <FieldDescription className="text-xs">{node.after.length === 0 ? "Waits for nothing: starts with the change itself." : "Nodes after this one aren't listed: that would make a cycle."}</FieldDescription>
        </FieldSet>
        <Button type="button" variant="ghost" className="w-fit text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={onRemove}>
          <Trash2 /> Remove node
        </Button>
      </FieldGroup>
    </div>
  );
}

// ───────────────────────── dialogs ─────────────────────────

function SaveCopyDialog({ group, groups, onClose, onSaved }: { group: GroupDef; groups: GroupDef[]; onClose: () => void; onSaved: (id: string) => void }) {
  const ws = useWs();
  const save = useSaveGroup(ws, { success: "Saved the copy" });
  const [name, setName] = useState(`${group.name} (copy)`);
  const id = slugify(name);
  const taken = new Set(groups.map((g) => g.id));
  const error = !name.trim() ? null : !id ? "Use letters or digits in the name." : taken.has(id) ? `A group with the id "${id}" exists. Pick another name.` : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!id || error) return;
    save.mutate({ ...group, id, name: name.trim(), builtin: false, version: 1 }, { onSuccess: () => onSaved(id) });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>Save as a copy</DialogTitle>
            <DialogDescription>The copy has your changes and is yours to edit. {group.builtin ? "The built-in group stays as shipped." : ""}</DialogDescription>
          </DialogHeader>
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="copy-name">Name</FieldLabel>
            <Input id="copy-name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!error} autoFocus />
            {error ? <FieldError>{error}</FieldError> : id && <FieldDescription>Id: <span className="font-mono">{id}</span></FieldDescription>}
          </Field>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!id || !!error || save.isPending}>
              {save.isPending ? <Spinner /> : <Copy />} Save copy
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ResetGroup({ group, pending, onReset }: { group: GroupDef; pending: boolean; onReset: () => void }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="ghost">
          <RotateCcw /> Reset<span className="hidden sm:inline"> to built-in</span>
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Reset {group.name} to built-in?</AlertDialogTitle>
          <AlertDialogDescription>This workspace's saved changes to {group.name} are replaced with the shipped flow. This can't be undone.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={pending} onClick={onReset}>
            <RotateCcw /> Reset
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DeleteGroup({ group, pending, onDelete }: { group: GroupDef; pending: boolean; onDelete: () => void }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive">
          <Trash2 /> Delete
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {group.name}?</AlertDialogTitle>
          <AlertDialogDescription>Repos and reviews that pick this group fall back to the default group. Past reviews keep their results.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={(e) => {
              e.preventDefault();
              onDelete();
            }}
          >
            {pending ? <Spinner /> : <Trash2 />} Delete group
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** What a review with the saved group would cost on one change, from history or static guesses. Nothing runs. */
function EstimateDialog({ group, dirty }: { group: GroupDef; dirty: boolean }) {
  const ws = useWs();
  const [ref, setRef] = useState("");
  const est = useWsMutation(ws, (r: string) => api<Estimate>(wsPath(ws, "/reviews/estimate"), { body: { refs: [r], options: { group: group.id } } }), { silentError: true });
  return (
    <Dialog onOpenChange={(o) => !o && est.reset()}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <Calculator /> Estimate
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            if (ref.trim()) est.mutate(ref.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>Estimate on a change</DialogTitle>
            <DialogDescription>Plans which agents the saved {group.name} group would run on a change, with tokens, cost and time. No model is called and nothing is posted.</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="est-ref">Pull request link or local ref</FieldLabel>
            <Input id="est-ref" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="https://github.com/acme/shop/pull/12" />
            {dirty && <FieldDescription>Uses the saved group, not your unsaved changes.</FieldDescription>}
          </Field>
          {est.error && (
            <Alert variant="destructive">
              <AlertTitle>Couldn't estimate</AlertTitle>
              <AlertDescription>{est.error.message}</AlertDescription>
            </Alert>
          )}
          {est.data && (
            <div className="divide-y rounded-lg border px-3" aria-live="polite">
              <Kv k="Change">
                {plural(est.data.files, "file")} · {plural(est.data.lines, "line")}
              </Kv>
              <Kv k="Agents">{plural(est.data.agents, "agent run")}</Kv>
              <Kv k="Tokens">
                {fmtTokens(est.data.tokens.low)}–{fmtTokens(est.data.tokens.high)}
              </Kv>
              <Kv k="Cost">{est.data.cost ? `${fmtUsd(est.data.cost.low)}–${fmtUsd(est.data.cost.high)}` : "A model has no price"}</Kv>
              <Kv k="Time">
                {fmtMs(est.data.ms.low)}–{fmtMs(est.data.ms.high)}
              </Kv>
              <Kv k="Based on">{est.data.basis === "history" ? "Past runs" : est.data.basis === "mixed" ? "Past runs and guesses" : "Guesses (no runs yet)"}</Kv>
            </div>
          )}
          <DialogFooter>
            <Button type="submit" disabled={!ref.trim() || est.isPending}>
              {est.isPending ? <Spinner /> : <Calculator />} Estimate
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const legend: { task: Task; text: string }[] = [
  { task: "plan", text: "Splits the change into chunks and picks specialists by language and path." },
  { task: "router", text: "Groups changed files by language and runs one language agent per language present, in parallel with the specialists." },
  { task: "verify", text: "Re-checks upstream findings against the code: drops false positives, merges duplicates, fixes anchors." },
  { task: "summarize", text: "Writes the review summary from the verified findings." },
  { task: "ci", text: "Reads failed CI checks and suggests fixes. Shown on the CI tab and posted as its own comment, never as findings." },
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
