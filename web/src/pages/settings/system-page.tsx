// System: where this corev runs and how it's doing (instance-level, not per workspace).
// Built from the mockup's screens/system.tsx and system/host.tsx (BinaryTab).
import type { InstanceAuditRow, InstanceInfo } from "@shared/connections";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import {
  Activity,
  Building2,
  CircleAlert,
  CirclePause,
  Clock,
  Cpu,
  Database,
  Download,
  Gauge,
  History,
  Inbox,
  ListFilter,
  ListOrdered,
  Monitor,
  RotateCcw,
  RotateCw,
  Save,
  Search,
  Server,
  ShieldAlert,
  UserRound,
  Wrench,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { BrandIcon } from "@/components/brand-icon";
import { type Column, DataTable } from "@/components/data/data-table";
import { MultiSelectFilter } from "@/components/data/multi-select-filter";
import { BulkBar } from "@/components/data/view-toggle";
import { Locked, Monogram, PageHeader } from "@/components/kit";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ago, api } from "@/lib/client";
import { DatabaseTab } from "./system/database";
import { fmtDuration } from "./system/format";
import { MachineTab } from "./system/machine";
import { MaintenanceTab } from "./system/maintenance";
import { Section, Stepper } from "./system/parts";
import { capacityKey, deployLabel, useCapacity, useDatabase, useInfo } from "./system/queries";

type TabId = "overview" | "machine" | "database" | "maintenance" | "audit";
type Kind = "workers" | "concurrency" | "sandboxes";

const deployIcon = (kind: InstanceInfo["deploy"]["kind"] | undefined) => (kind === "docker" ? <BrandIcon brand="docker" /> : kind === "kubernetes" ? <BrandIcon brand="kubernetes" /> : <Monitor />);

export default function SystemPage() {
  const [tab, setTab] = useState<TabId>("overview");
  const meta = useMeta();
  const info = useInfo();
  const enterprise = meta?.edition === "enterprise";
  const kind = info.data?.deploy.kind;
  const error = (e: Error) => <LoadError error={e} what="the system status" />;

  // Enterprise: instance admins only (the API refuses everyone else too).
  if (enterprise && meta && !meta.me?.instance_admin) {
    return (
      <>
        <PageHeader title="System" />
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldAlert />
            </EmptyMedia>
            <EmptyTitle>Only instance admins see System</EmptyTitle>
            <EmptyDescription>Ask an instance admin about capacity, workers or maintenance.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="System"
        description={
          enterprise
            ? "Where corev runs, how it's doing, and the controls for it. Instance admins only; every change goes in the instance audit log."
            : "This install: processes, memory, the data folder, the database and maintenance."
        }
      />
      {info.data?.drain && (
        <Alert className="mb-4">
          <CirclePause />
          <AlertTitle>corev is draining</AlertTitle>
          <AlertDescription>
            New reviews are refused. {info.data.drain.jobs ? `${info.data.drain.jobs} still queued or running.` : "Nothing is running."}{" "}
            <Button variant="link" className="h-auto p-0" onClick={() => setTab("maintenance")}>
              Open Maintenance
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <Tabs value={tab} onValueChange={(v) => setTab(v as TabId)} className="gap-4">
        <TabsList className="no-scrollbar w-full justify-start overflow-x-auto overflow-y-hidden sm:w-fit">
          <TabsTrigger value="overview" className="flex-none">
            <Activity /> Overview
          </TabsTrigger>
          <TabsTrigger value="machine" className="flex-none">
            {deployIcon(kind)} {kind ? deployLabel[kind] : "This machine"}
          </TabsTrigger>
          <TabsTrigger value="database" className="flex-none">
            <Database /> Database
          </TabsTrigger>
          <TabsTrigger value="maintenance" className="flex-none">
            <Wrench /> Maintenance
          </TabsTrigger>
          <TabsTrigger value="audit" className="flex-none">
            <History /> Audit log
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <Overview onTab={setTab} />
        </TabsContent>
        <TabsContent value="machine">
          <MachineTab onCapacity={() => setTab("overview")} error={error} />
        </TabsContent>
        <TabsContent value="database">
          <DatabaseTab error={error} />
        </TabsContent>
        <TabsContent value="maintenance">
          <MaintenanceTab onDatabase={() => setTab("database")} error={error} />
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

function Overview({ onTab }: { onTab: (t: TabId) => void }) {
  const cap = useCapacity();
  const info = useInfo();
  const db = useDatabase();
  const meta = useMeta();
  const c = cap.data;
  const i = info.data;
  const waiting = c ? c.usage.model.waiting + c.usage.sandbox.waiting : 0;
  const running = c ? c.workers_alive.reduce((n, w) => n + w.jobs, 0) : 0;
  const week = i ? i.restarts.filter((r) => r.action === "worker.exited" && i.started_at + i.uptime_s * 1000 - r.at < 7 * 86_400_000).length : 0;
  const names = new Map(meta?.workspaces.map((w) => [w.id, w.name]) ?? []);

  return (
    <div className="flex flex-col gap-4">
      {(cap.error || info.error) && <LoadError error={(cap.error ?? info.error)!} what="the instance status" />}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {!c || !i ? (
          Array.from({ length: 8 }, (_, n) => <Skeleton key={n} className="h-24 rounded-xl" />)
        ) : (
          <>
            <Stat icon={<Server />} label="Version" value={i.version} detail={`${i.edition === "personal" ? "Personal" : "Enterprise"} · ${i.runtime}`} />
            <Stat icon={<Clock />} label="Uptime" value={fmtDuration(i.uptime_s)} detail={`since ${new Date(i.started_at).toLocaleString()}`} tone="ok" />
            <Stat icon={deployIcon(i.deploy.kind)} label="Runs on" value={deployLabel[i.deploy.kind]} detail={`${i.platform} · ${i.arch}`} />
            <Stat icon={<Database />} label="Database" value={db.data?.version ?? "SQLite"} detail={!db.data ? "loading" : db.data.backend === "postgres" ? `${db.data.tenants.length + 1} schemas` : `journal ${db.data.journal_mode} · ${db.data.tenants.length + 1} files`} tone="ok" />
            <Stat icon={<Inbox />} label="Reviews" value={running ? `${running} running` : "None running"} detail={i.drain ? "draining: new ones refused" : "queued or running in workers"} tone={i.drain ? "warn" : undefined} />
            <Stat
              icon={<ListOrdered />}
              label="Queue"
              value={waiting ? `${waiting} waiting` : "Empty"}
              detail={`${c.usage.model.used} model call${c.usage.model.used === 1 ? "" : "s"} · ${c.usage.sandbox.used} sandbox${c.usage.sandbox.used === 1 ? "" : "es"} running`}
              tone={waiting ? "warn" : "ok"}
            />
            <Stat icon={<Cpu />} label="Workers alive" value={`${c.workers_alive.length} of ${c.workers.value}`} detail={`one per ${meta?.tenant_word ?? "workspace"} in use`} tone="ok" />
            <Stat icon={<RotateCw />} label="Restarts" value={week ? `${week} this week` : "None this week"} detail="workers that exited by themselves" tone={week ? "warn" : undefined} />
          </>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section
          title="Capacity use"
          icon={<Gauge />}
          description="Right now, against the limits in Capacity."
          action={
            <Button variant="ghost" size="sm" onClick={() => onTab("machine")}>
              {deployIcon(i?.deploy.kind)} Processes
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

        <Section title="Recent restarts" icon={<RotateCw />} description="Worker exits, restarts and drains, from the instance audit log.">
          {!i ? (
            <Skeleton className="h-24" />
          ) : !i.restarts.length ? (
            <p className="text-sm text-muted-foreground">Nothing restarted yet.</p>
          ) : (
            <ul className="divide-y">
              {i.restarts.map((r) => (
                <li key={`${r.at}-${r.action}-${r.tenant}`} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                  {r.action === "system.drain" ? <CirclePause className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : <RotateCw className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{restartText(r, names)}</p>
                    <p className="text-xs text-muted-foreground">{r.actor === "system" ? "corev" : r.actor}</p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">{ago(r.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <CapacityForm />
    </div>
  );
}

function restartText(r: InstanceInfo["restarts"][number], names: Map<string, string>) {
  const d = (r.detail ?? {}) as { code?: number; on?: boolean; stopped?: string[]; waiting?: string[] };
  const who = r.tenant ? (names.get(r.tenant) ?? r.tenant) : "";
  if (r.action === "worker.exited") return `${who} worker exited${d.code !== undefined ? ` (code ${d.code})` : ""}`;
  if (r.action === "system.drain") return d.on ? "Draining started" : "Draining stopped";
  const n = (d.stopped?.length ?? 0) + (d.waiting?.length ?? 0);
  return `Restarted ${n} worker${n === 1 ? "" : "s"}`;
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

// ───────────────────────── Audit log ─────────────────────────

const auditFamily = (action: string) => action.split(".")[0] ?? action;

function csvCell(v: unknown) {
  const t = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  // Defuse spreadsheet formulas, then quote.
  const safe = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
  return `"${safe.replace(/"/g, '""')}"`;
}

function downloadCsv(rows: InstanceAuditRow[], names: Map<string, string>) {
  const head = ["at", "action", "target", "workspace", "actor", "ip", "detail"];
  const lines = rows.map((r) => [new Date(r.at).toISOString(), r.action, r.target, r.tenant ? (names.get(r.tenant) ?? r.tenant) : "instance", r.actor, r.ip, r.detail].map(csvCell).join(","));
  const url = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\r\n")], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `corev-instance-audit-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function AuditTab() {
  const [limit, setLimit] = useState("200");
  const [q, setQ] = useState("");
  const [actions, setActions] = useState<string[]>([]);
  const [places, setPlaces] = useState<string[]>([]);
  const [actors, setActors] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const meta = useMeta();
  const word = meta?.tenant_word ?? "workspace";
  const names = useMemo(() => new Map(meta?.workspaces.map((w) => [w.id, w.name]) ?? []), [meta]);
  const audit = useQuery({ queryKey: ["instance", "audit", limit], queryFn: ({ signal }) => api<InstanceAuditRow[]>(`/api/instance/audit?limit=${limit}`, { signal }), refetchInterval: 15_000 });
  const all = useMemo(() => audit.data ?? [], [audit.data]);
  const placeOf = (r: InstanceAuditRow) => r.tenant ?? "";
  const count = (key: (r: InstanceAuditRow) => string) => {
    const m = new Map<string, number>();
    for (const r of all) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  };
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter(
      (r) =>
        (!actions.length || actions.includes(auditFamily(r.action))) &&
        (!places.length || places.includes(r.tenant ?? "")) &&
        (!actors.length || actors.includes(r.actor)) &&
        (!needle || [r.action, r.target, r.actor, r.tenant, r.tenant ? names.get(r.tenant) : "", r.detail ? JSON.stringify(r.detail) : ""].some((v) => v?.toLowerCase().includes(needle))),
    );
  }, [all, q, actions, places, actors, names]);
  const picked = all.filter((r) => selected.has(String(r.id)));
  const Word = word[0]!.toUpperCase() + word.slice(1);

  const columns: Column<InstanceAuditRow>[] = [
    {
      id: "at",
      header: "When",
      sortValue: (r) => r.at,
      className: "whitespace-nowrap",
      cell: (r) => (
        <time className="text-muted-foreground" dateTime={new Date(r.at).toISOString()} title={new Date(r.at).toLocaleString()}>
          {ago(r.at)}
        </time>
      ),
    },
    {
      id: "action",
      header: "Action",
      sortValue: (r) => r.action,
      className: "max-w-56",
      cell: (r) => (
        <>
          <span className="block truncate font-mono text-xs">{r.action}</span>
          {r.target && <span className="block truncate text-xs text-muted-foreground">{r.target}</span>}
        </>
      ),
    },
    { id: "place", header: Word, sortValue: (r) => (r.tenant ? (names.get(r.tenant) ?? r.tenant) : null), hideBelow: "@xl", cell: (r) => (r.tenant ? (names.get(r.tenant) ?? r.tenant) : <span className="text-muted-foreground">Instance</span>) },
    {
      id: "actor",
      header: "Actor",
      sortValue: (r) => r.actor,
      hideBelow: "@2xl",
      cell: (r) => (
        <>
          {r.actor}
          {r.ip && <span className="block font-mono text-xs text-muted-foreground">{r.ip}</span>}
        </>
      ),
    },
    {
      id: "detail",
      header: "Detail",
      hideBelow: "@4xl",
      className: "max-w-72",
      cell: (r) => {
        const detail = r.detail === null || r.detail === undefined ? "" : JSON.stringify(r.detail);
        return (
          <span className="block truncate font-mono text-xs text-muted-foreground" title={detail}>
            {detail || "—"}
          </span>
        );
      },
    },
  ];

  return (
    <Card className="min-w-0 gap-0 pb-0">
      <CardHeader className="gap-3 border-b">
        <CardTitle className="flex items-center gap-2">
          <History className="size-4 text-muted-foreground" /> Instance audit log
        </CardTitle>
        <CardDescription>Unlocks, passphrase and capacity changes, {word}s created and deleted, worker restarts, drains and maintenance. Each {word} keeps its own log too.</CardDescription>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
          <Field className="sm:max-w-xs">
            <FieldLabel htmlFor="audit-q" className="sr-only">
              Search
            </FieldLabel>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input id="audit-q" type="search" placeholder="Search actions, targets, details" value={q} onChange={(e) => setQ(e.target.value)} className="pl-8" />
            </div>
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <MultiSelectFilter label="Action" icon={ListFilter} options={count((r) => auditFamily(r.action)).map(([v, n]) => ({ value: v, label: v, count: n }))} value={actions} onChange={setActions} />
            <MultiSelectFilter
              label={Word}
              icon={Building2}
              options={count(placeOf).map(([v, n]) => ({ value: v, label: v ? (names.get(v) ?? v) : "Instance", icon: v ? <Monogram text={(names.get(v) ?? v).slice(0, 2).toUpperCase()} size="sm" /> : <Server className="size-4" />, count: n }))}
              value={places}
              onChange={setPlaces}
            />
            <MultiSelectFilter label="Actor" icon={UserRound} options={count((r) => r.actor).map(([v, n]) => ({ value: v, label: v === "system" ? "corev" : v, count: n }))} value={actors} onChange={setActors} />
            <Select value={limit} onValueChange={setLimit}>
              <SelectTrigger size="sm" className="w-32" aria-label="How many entries to load">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["50", "200", "1000"].map((n) => (
                  <SelectItem key={n} value={n}>
                    <History /> Last {n}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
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
      ) : !all.length ? (
        <Empty className="border-0">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <History />
            </EmptyMedia>
            <EmptyTitle>Nothing logged yet</EmptyTitle>
            <EmptyDescription>Instance-level changes show up here as they happen.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="overflow-x-auto px-2 pb-2">
          <DataTable label="Instance audit log" rows={rows} columns={columns} rowId={(r) => String(r.id)} selected={selected} onSelectedChange={setSelected} defaultSort={{ id: "at", dir: "desc" }} empty="Nothing matches. Try other filters." />
          <BulkBar count={picked.length} onClear={() => setSelected(new Set())} noun={picked.length === 1 ? "entry" : "entries"}>
            <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => downloadCsv(picked, names)}>
              <Download data-icon="inline-start" /> Download CSV
            </Button>
          </BulkBar>
        </div>
      )}
    </Card>
  );
}
