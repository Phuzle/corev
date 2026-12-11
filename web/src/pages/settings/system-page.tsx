// System: where this corev runs and how it's doing (instance-level, not per workspace).
// Built from the mockup's screens/system.tsx and system/host.tsx (BinaryTab).
import type { InstanceAuditRow, InstanceCapacity, InstanceInfo } from "@shared/connections";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import {
  Activity,
  CircleAlert,
  Clock,
  Container,
  Copy,
  Cpu,
  Gauge,
  HardDrive,
  History,
  ListOrdered,
  MemoryStick,
  Monitor,
  Play,
  RotateCcw,
  RotateCw,
  Save,
  Search,
  Server,
  Wrench,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { BrandIcon } from "@/components/brand-icon";
import { Kv, Locked, Monogram, PageHeader, StatusDot } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ago, api } from "@/lib/client";
import { fmtBytes, fmtDuration } from "./system/format";
import { Section, Stepper } from "./system/parts";

type TabId = "overview" | "machine" | "audit";
type Kind = "workers" | "concurrency" | "sandboxes";

const capacityKey = ["instance", "capacity"];
const infoKey = ["instance", "info"];

const useCapacity = () => useQuery({ queryKey: capacityKey, queryFn: ({ signal }) => api<InstanceCapacity>("/api/instance/capacity", { signal }), refetchInterval: 5000 });
const useInfo = () => useQuery({ queryKey: infoKey, queryFn: ({ signal }) => api<InstanceInfo>("/api/instance/info", { signal }), refetchInterval: 5000 });

export default function SystemPage() {
  const [tab, setTab] = useState<TabId>("overview");
  return (
    <>
      <PageHeader title="System" description="This install: processes, memory, the data folder, capacity and the instance audit log." />
      <Tabs value={tab} onValueChange={(v) => setTab(v as TabId)} className="gap-4">
        <TabsList className="no-scrollbar w-full justify-start overflow-x-auto overflow-y-hidden sm:w-fit">
          <TabsTrigger value="overview" className="flex-none">
            <Activity /> Overview
          </TabsTrigger>
          <TabsTrigger value="machine" className="flex-none">
            <Monitor /> This machine
          </TabsTrigger>
          <TabsTrigger value="audit" className="flex-none">
            <History /> Audit log
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <Overview onMachine={() => setTab("machine")} />
        </TabsContent>
        <TabsContent value="machine">
          <MachineTab />
        </TabsContent>
        <TabsContent value="audit">
          <AuditTab />
        </TabsContent>
      </Tabs>
    </>
  );
}

function LoadError({ error, what }: { error: Error; what: string }) {
  return (
    <Alert variant="destructive">
      <CircleAlert />
      <AlertTitle>Couldn't load {what}</AlertTitle>
      <AlertDescription>{error.message}</AlertDescription>
    </Alert>
  );
}

// ───────────────────────── Overview ─────────────────────────

function Stat({ icon, label, value, detail, tone }: { icon: ReactNode; label: string; value: ReactNode; detail: ReactNode; tone?: "ok" | "warn" }) {
  return (
    <Card size="sm" className="min-w-0">
      <CardHeader className="gap-1">
        <CardDescription className="flex items-center gap-1.5 [&_svg]:size-3.5">
          {icon} {label}
        </CardDescription>
        <CardTitle className="flex items-center gap-1.5 truncate text-base tabular-nums">
          {tone && <span className={cn("size-2 shrink-0 rounded-full", tone === "ok" ? "bg-emerald-500" : "bg-amber-500")} aria-hidden />}
          {value}
        </CardTitle>
      </CardHeader>
      <CardContent className="truncate text-xs text-muted-foreground">{detail}</CardContent>
    </Card>
  );
}

function Overview({ onMachine }: { onMachine: () => void }) {
  const cap = useCapacity();
  const info = useInfo();
  const c = cap.data;
  const i = info.data;
  const waiting = c ? c.usage.model.waiting + c.usage.sandbox.waiting : 0;

  return (
    <div className="flex flex-col gap-4">
      {(cap.error || info.error) && <LoadError error={(cap.error ?? info.error)!} what="the instance status" />}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {!c || !i ? (
          Array.from({ length: 4 }, (_, n) => <Skeleton key={n} className="h-24 rounded-xl" />)
        ) : (
          <>
            <Stat icon={<Server />} label="Version" value={i.version} detail={`${i.edition === "personal" ? "Personal" : "Enterprise"} · ${i.runtime}`} />
            <Stat icon={<Clock />} label="Uptime" value={fmtDuration(i.uptime_s)} detail={`since ${new Date(i.started_at).toLocaleString()}`} tone="ok" />
            <Stat icon={<Cpu />} label="Workers alive" value={`${c.workers_alive.length} of ${c.workers.value}`} detail={`${c.workers_alive.reduce((n, w) => n + w.jobs, 0)} reviews running`} />
            <Stat
              icon={<ListOrdered />}
              label="Queue"
              value={waiting ? `${waiting} waiting` : "Empty"}
              detail={`${c.usage.model.used} model call${c.usage.model.used === 1 ? "" : "s"} · ${c.usage.sandbox.used} sandbox${c.usage.sandbox.used === 1 ? "" : "es"} running`}
              tone={waiting ? "warn" : "ok"}
            />
          </>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section
          title="Capacity use"
          icon={<Gauge />}
          description="Right now, against the limits below."
          action={
            <Button variant="ghost" size="sm" onClick={onMachine}>
              <Monitor data-icon="inline-start" /> Processes
            </Button>
          }
        >
          {!c ? (
            <div className="space-y-4">
              {[0, 1, 2].map((n) => (
                <Skeleton key={n} className="h-8" />
              ))}
            </div>
          ) : (
            <ul className="space-y-4">
              {[
                { label: "Workers", used: c.workers_alive.length, max: c.workers.value, waiting: 0 },
                { label: "Model calls", used: c.usage.model.used, max: c.usage.model.size, waiting: c.usage.model.waiting },
                { label: "Sandboxes", used: c.usage.sandbox.used, max: c.usage.sandbox.size, waiting: c.usage.sandbox.waiting },
              ].map((u) => (
                <li key={u.label} className="space-y-1.5">
                  <div className="flex justify-between gap-2 text-sm">
                    <span>{u.label}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {u.used} of {u.max}
                      {u.waiting ? ` · ${u.waiting} waiting` : ""}
                    </span>
                  </div>
                  <Progress value={u.max ? Math.min(100, (u.used / u.max) * 100) : 0} aria-label={`${u.label} in use`} />
                </li>
              ))}
            </ul>
          )}
        </Section>

        <CapacityForm />
      </div>

      <ComingSoon />
    </div>
  );
}

const CAPACITY: { kind: Kind; label: string; hint: string; max: number }[] = [
  { kind: "workers", label: "Workers", hint: "Workspace processes alive at once. Idle ones stop to make room; more wait their turn.", max: 1000 },
  { kind: "concurrency", label: "Model calls at once", hint: "Across all workspaces. Agents mostly wait on the model, so this is the main throughput limit.", max: 10_000 },
  { kind: "sandboxes", label: "Sandboxes at once", hint: "git, gh and glab subprocesses across all workspaces.", max: 10_000 },
];

const sourceLabel = { flag: "flag", env: "environment", dashboard: "set here", default: "default" } as const;

function CapacityForm() {
  const qc = useQueryClient();
  const cap = useCapacity();
  const [draft, setDraft] = useState<Partial<Record<Kind, number>>>({});
  const c = cap.data;
  const changed = c ? (Object.keys(draft) as Kind[]).filter((k) => draft[k] !== c[k].value) : [];
  const save = useMutation({
    mutationFn: () => api("/api/instance/capacity", { method: "PATCH", body: Object.fromEntries(changed.map((k) => [k, draft[k]])) }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: capacityKey });
      setDraft({});
      toast.success("Capacity saved", { description: "It applies now." });
    },
    onError: (e) => toast.error("Couldn't save capacity", { description: e.message }),
  });

  return (
    <Section
      title="Capacity"
      icon={<Gauge />}
      description="Applies live. A value set by a flag or environment variable wins and shows as locked here."
      footer={
        <>
          <Button size="sm" disabled={!changed.length || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? <Spinner data-icon="inline-start" /> : <Save data-icon="inline-start" />} Save capacity
          </Button>
          <Button size="sm" variant="ghost" disabled={!changed.length || save.isPending} onClick={() => setDraft({})}>
            <RotateCcw data-icon="inline-start" /> Reset
          </Button>
        </>
      }
    >
      {!c ? (
        cap.error ? (
          <p className="text-sm text-destructive">{cap.error.message}</p>
        ) : (
          <div className="space-y-4">
            {[0, 1, 2].map((n) => (
              <Skeleton key={n} className="h-12" />
            ))}
          </div>
        )
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (changed.length) save.mutate();
          }}
        >
          <FieldGroup>
            {CAPACITY.map(({ kind, label, hint, max }) => {
              const v = c[kind];
              return (
                <Field key={kind} orientation="responsive">
                  <FieldContent>
                    <FieldLabel htmlFor={`cap-${kind}`}>
                      {label}
                      <Badge variant="outline" className="font-normal text-muted-foreground">
                        {sourceLabel[v.source]}
                      </Badge>
                    </FieldLabel>
                    <FieldDescription>{hint}</FieldDescription>
                  </FieldContent>
                  {v.locked_by ? (
                    <Locked layer={v.source === "flag" ? "the command line" : "an environment variable"} by={v.locked_by}>
                      <Stepper id={`cap-${kind}`} label={label} value={v.value} min={1} max={max} onChange={() => {}} disabled />
                    </Locked>
                  ) : (
                    <Stepper id={`cap-${kind}`} label={label} value={draft[kind] ?? v.value} min={1} max={max} onChange={(n) => setDraft((d) => ({ ...d, [kind]: n }))} />
                  )}
                </Field>
              );
            })}
          </FieldGroup>
        </form>
      )}
    </Section>
  );
}

function ComingSoon() {
  const items = [
    { icon: <BrandIcon brand="docker" />, title: "Docker", body: "Container limits, health and restarts when corev runs in Docker." },
    { icon: <BrandIcon brand="kubernetes" />, title: "Kubernetes", body: "Deployments, pods, autoscaling and rolling restarts." },
    { icon: <Wrench />, title: "Maintenance", body: "Backups, cache cleanup, database checks and support bundles." },
    { icon: <RotateCw />, title: "Updates", body: "New versions, release notes and one-click updates." },
  ];
  return (
    <section aria-labelledby="system-next" className="space-y-3">
      <h2 id="system-next" className="text-sm font-medium text-muted-foreground">
        Coming in M8
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((x) => (
          <Card key={x.title} size="sm" className="min-w-0 border-dashed bg-muted/30 shadow-none">
            <CardHeader className="gap-1">
              <CardTitle className="flex items-center gap-2 text-sm [&_svg]:size-4 [&_svg]:text-muted-foreground">
                {x.icon} {x.title}
                <Badge variant="outline" className="ml-auto font-normal text-muted-foreground">
                  M8
                </Badge>
              </CardTitle>
              <CardDescription className="text-xs">{x.body}</CardDescription>
            </CardHeader>
          </Card>
        ))}
      </div>
    </section>
  );
}

// ───────────────────────── This machine ─────────────────────────

function copy(text: string, what: string) {
  void navigator.clipboard?.writeText(text).then(
    () => toast.success(`Copied the ${what}`),
    () => toast.error(`Couldn't copy the ${what}`),
  );
}

function MachineTab() {
  const cap = useCapacity();
  const info = useInfo();
  const meta = useMeta();
  const c = cap.data;
  const i = info.data;
  const names = new Map(meta?.workspaces.map((w) => [w.id, w.name]) ?? []);

  if (cap.error || info.error) return <LoadError error={(cap.error ?? info.error)!} what="this machine's details" />;
  if (!c || !i) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-48 rounded-xl" />
      </div>
    );
  }

  const data = i.data;
  // The server's clock at the last refresh, so ages tick with the poll.
  const now = i.started_at + i.uptime_s * 1000;

  return (
    <div className="flex flex-col gap-4">
      <Section title="Processes" icon={<Server />} description="The server and one worker per workspace. Idle workers stop by themselves and start again on the next review.">
        <div className="-mx-4 overflow-x-auto sm:mx-0 sm:rounded-lg sm:border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Process</TableHead>
                <TableHead className="hidden sm:table-cell">PID</TableHead>
                <TableHead>State</TableHead>
                <TableHead className="text-right">Memory</TableHead>
                <TableHead className="hidden pr-4 md:table-cell">Uptime</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="pl-4">
                  <span className="flex items-center gap-2">
                    <Server className="size-4 shrink-0 text-muted-foreground" />
                    <span className="font-mono text-xs">corev serve</span>
                  </span>
                </TableCell>
                <TableCell className="hidden font-mono text-xs sm:table-cell">{i.pid}</TableCell>
                <TableCell>
                  <span className="flex items-center gap-1.5 text-xs">
                    <StatusDot status="ok" /> running
                  </span>
                </TableCell>
                <TableCell className="text-right font-mono text-xs">{fmtBytes(i.rss_bytes)}</TableCell>
                <TableCell className="hidden pr-4 text-muted-foreground md:table-cell">{fmtDuration(i.uptime_s)}</TableCell>
              </TableRow>
              {c.workers_alive.map((w) => {
                const name = names.get(w.tenant) ?? w.tenant;
                const busy = w.jobs > 0 || w.inflight > 0;
                return (
                  <TableRow key={w.tenant}>
                    <TableCell className="max-w-0 pl-4 sm:max-w-none">
                      <span className="flex min-w-0 items-center gap-2">
                        <Monogram text={name.slice(0, 2).toUpperCase()} size="sm" />
                        <span className="min-w-0">
                          <span className="block truncate">{name}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {w.jobs ? `${w.jobs} review${w.jobs === 1 ? "" : "s"} running` : w.last_used ? `last used ${ago(w.last_used)}` : "worker"}
                          </span>
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs sm:table-cell">{w.pid}</TableCell>
                    <TableCell>
                      <span className="flex items-center gap-1.5 text-xs">
                        {busy ? <Play className="size-3.5 text-emerald-600 dark:text-emerald-400" /> : <StatusDot status="untested" />}
                        {busy ? "running" : "idle"}
                      </span>
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs text-muted-foreground">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span tabIndex={0}>—</span>
                        </TooltipTrigger>
                        <TooltipContent>Worker memory isn't measured yet</TooltipContent>
                      </Tooltip>
                    </TableCell>
                    <TableCell className="hidden pr-4 text-muted-foreground md:table-cell">{w.started ? fmtDuration((now - w.started) / 1000) : "—"}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        {!c.workers_alive.length && <p className="mt-3 text-sm text-muted-foreground">No workers running. One starts when a workspace is opened or a review runs.</p>}
        <div className="mt-4 space-y-1.5">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="flex items-center gap-2">
              <MemoryStick className="size-4 text-muted-foreground" /> Server memory
            </span>
            <span className="text-muted-foreground tabular-nums">
              {fmtBytes(i.rss_bytes)} of {fmtBytes(i.total_memory_bytes)}
            </span>
          </div>
          <Progress value={(i.rss_bytes / i.total_memory_bytes) * 100} className="h-1.5" aria-label="Server memory, share of this machine's memory" />
        </div>
      </Section>

      <Section
        title="Data folder"
        icon={<HardDrive />}
        description={
          <span className="break-all">
            <span className="font-mono text-xs">{data.path}</span> · {fmtBytes(data.total_bytes)} used{data.free_bytes !== null ? ` · ${fmtBytes(data.free_bytes)} free on the disk` : ""}
          </span>
        }
        footer={
          <Button size="sm" variant="outline" onClick={() => copy(data.path, "folder path")}>
            <Copy data-icon="inline-start" /> Copy path
          </Button>
        }
      >
        <ul className="space-y-3">
          {data.parts.map((x) => (
            <li key={x.label} className="space-y-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0">
                  {x.label} {x.path && <span className="hidden font-mono text-xs text-muted-foreground sm:inline">{x.path}</span>}
                  {x.note && <span className="block text-xs text-muted-foreground">{x.note}</span>}
                </span>
                <span className="shrink-0 tabular-nums">{fmtBytes(x.bytes)}</span>
              </div>
              <Progress value={data.total_bytes ? (x.bytes / data.total_bytes) * 100 : 0} className="h-1.5" aria-label={`${x.label}, share of the data folder`} />
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Runtime" icon={<Container />}>
        <div className="divide-y">
          <Kv k="Version">{i.version}</Kv>
          <Kv k="Edition">{i.edition === "personal" ? "Personal" : "Enterprise"}</Kv>
          <Kv k="Runtime">{i.runtime}</Kv>
          <Kv k="Platform">
            {i.platform} · {i.arch}
          </Kv>
          <Kv k="Started">{new Date(i.started_at).toLocaleString()}</Kv>
        </div>
      </Section>
    </div>
  );
}

// ───────────────────────── Audit log ─────────────────────────

function AuditTab() {
  const [limit, setLimit] = useState("200");
  const [q, setQ] = useState("");
  const meta = useMeta();
  const names = useMemo(() => new Map(meta?.workspaces.map((w) => [w.id, w.name]) ?? []), [meta]);
  const audit = useQuery({ queryKey: ["instance", "audit", limit], queryFn: ({ signal }) => api<InstanceAuditRow[]>(`/api/instance/audit?limit=${limit}`, { signal }), refetchInterval: 15_000 });
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const all = audit.data ?? [];
    if (!needle) return all;
    return all.filter((r) => [r.action, r.target, r.actor, r.tenant, r.tenant ? names.get(r.tenant) : ""].some((v) => v?.toLowerCase().includes(needle)));
  }, [audit.data, q, names]);

  return (
    <Card className="min-w-0 gap-0 pb-0">
      <CardHeader className="gap-3 border-b">
        <CardTitle className="flex items-center gap-2">
          <History className="size-4 text-muted-foreground" /> Instance audit log
        </CardTitle>
        <CardDescription>Unlocks, passphrase and capacity changes, workspaces created and deleted. Each workspace keeps its own log too.</CardDescription>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field className="sm:max-w-xs">
            <FieldLabel htmlFor="audit-q" className="sr-only">
              Filter
            </FieldLabel>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input id="audit-q" type="search" placeholder="Filter by action, workspace or target" value={q} onChange={(e) => setQ(e.target.value)} className="pl-8" />
            </div>
          </Field>
          <Field orientation="horizontal" className="w-fit">
            <FieldLabel htmlFor="audit-limit" className="shrink-0 font-normal text-muted-foreground">
              Show
            </FieldLabel>
            <Select value={limit} onValueChange={setLimit}>
              <SelectTrigger id="audit-limit" className="w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["50", "200", "1000"].map((n) => (
                  <SelectItem key={n} value={n}>
                    Last {n}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
      </CardHeader>
      {audit.error ? (
        <div className="p-4">
          <LoadError error={audit.error} what="the audit log" />
        </div>
      ) : !audit.data ? (
        <div className="space-y-2 p-4">
          {[0, 1, 2, 3].map((n) => (
            <Skeleton key={n} className="h-8" />
          ))}
        </div>
      ) : !rows.length ? (
        <Empty className="border-0">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <History />
            </EmptyMedia>
            <EmptyTitle>{q ? "Nothing matches" : "Nothing logged yet"}</EmptyTitle>
            <EmptyDescription>{q ? "Try another filter." : "Instance-level changes show up here as they happen."}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">When</TableHead>
                <TableHead>Action</TableHead>
                <TableHead className="hidden sm:table-cell">Workspace</TableHead>
                <TableHead className="hidden md:table-cell">Actor</TableHead>
                <TableHead className="hidden pr-4 lg:table-cell">Detail</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const detail = r.detail === null || r.detail === undefined ? "" : JSON.stringify(r.detail);
                return (
                  <TableRow key={r.id}>
                    <TableCell className="pl-4 whitespace-nowrap text-muted-foreground">
                      <time dateTime={new Date(r.at).toISOString()} title={new Date(r.at).toLocaleString()}>
                        {ago(r.at)}
                      </time>
                    </TableCell>
                    <TableCell className="max-w-48">
                      <span className="block truncate font-mono text-xs">{r.action}</span>
                      {r.target && <span className="block truncate text-xs text-muted-foreground">{r.target}</span>}
                      {detail && <span className="block truncate font-mono text-xs text-muted-foreground lg:hidden">{detail}</span>}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">{r.tenant ? (names.get(r.tenant) ?? r.tenant) : <span className="text-muted-foreground">Instance</span>}</TableCell>
                    <TableCell className="hidden md:table-cell">
                      {r.actor}
                      {r.ip && <span className="block font-mono text-xs text-muted-foreground">{r.ip}</span>}
                    </TableCell>
                    <TableCell className="hidden max-w-72 pr-4 lg:table-cell">
                      <span className="block truncate font-mono text-xs text-muted-foreground" title={detail}>
                        {detail || "—"}
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  );
}
