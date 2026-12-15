// System → This machine / Docker / Kubernetes: processes, the container, the data folder and runtime.
// Built from the mockup's system/host.tsx (BinaryTab, DockerTab) and system/kubernetes.tsx.
import type { InstanceCapacity, InstanceInfo } from "@shared/connections";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Activity, Container, Copy, Cpu, Gauge, HardDrive, Hourglass, MemoryStick, Play, RotateCw, Server } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { BrandIcon } from "@/components/brand-icon";
import { type Column, DataTable } from "@/components/data/data-table";
import { MultiSelectFilter } from "@/components/data/multi-select-filter";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Code, Kv, Monogram, StatusDot } from "@/components/kit";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ago, api } from "@/lib/client";
import { fmtBytes, fmtDuration } from "./format";
import { Section } from "./parts";
import { capacityKey, infoKey, useCapacity, useInfo } from "./queries";

function copy(text: string, what: string) {
  void navigator.clipboard?.writeText(text).then(
    () => toast.success(`Copied the ${what}`),
    () => toast.error(`Couldn't copy the ${what}`),
  );
}

export function MachineTab({ onCapacity, error }: { onCapacity: () => void; error: (e: Error) => React.ReactNode }) {
  const cap = useCapacity();
  const info = useInfo();
  const meta = useMeta();
  const c = cap.data;
  const i = info.data;
  const enterprise = meta?.edition === "enterprise";

  if (cap.error || info.error) return error((cap.error ?? info.error)!);
  if (!c || !i) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-48 rounded-xl" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {i.deploy.kind === "docker" && <ContainerSection info={i} onCapacity={onCapacity} />}
      <Processes info={i} cap={c} />
      <DataFolder info={i} />
      {enterprise && <KubernetesSection info={i} />}
      <Section title="Runtime" icon={<Server />}>
        <div className="divide-y">
          <Kv k="Version">{i.version}</Kv>
          <Kv k="Edition">{i.edition === "personal" ? "Personal" : "Enterprise"}</Kv>
          <Kv k="Runtime">{i.runtime}</Kv>
          <Kv k="Operating system">
            {i.platform} {i.os_release} · {i.arch}
          </Kv>
          <Kv k="Started">{new Date(i.started_at).toLocaleString()}</Kv>
        </div>
      </Section>
    </div>
  );
}

function ContainerSection({ info, onCapacity }: { info: InstanceInfo; onCapacity: () => void }) {
  const k = info.deploy.container;
  const mem = k?.memory_used_bytes ?? null;
  const memMax = k?.memory_limit_bytes ?? null;
  return (
    <Section
      title="Container"
      icon={<BrandIcon brand="docker" />}
      description={k ? <span className="font-mono text-xs">{k.hostname}</span> : "Running in a container"}
      action={
        <Badge variant="outline">
          <StatusDot status="ok" /> running
        </Badge>
      }
      footer={
        <Button size="sm" variant="ghost" onClick={onCapacity}>
          <Cpu data-icon="inline-start" /> Worker processes in Capacity
        </Button>
      }
    >
      <div className="grid gap-6 md:grid-cols-2">
        <div className="divide-y">
          <Kv k="Data volume">
            <span className="font-mono text-xs break-all">{info.data.path}</span>
          </Kv>
          <Kv k="CPU limit">{k?.cpus ? `${Math.round(k.cpus * 100) / 100} cores` : "none"}</Kv>
          <Kv k="Memory limit">{memMax ? fmtBytes(memMax) : "none"}</Kv>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="flex items-center gap-2 text-muted-foreground">
              <MemoryStick className="size-4" /> Memory
            </span>
            <span className="tabular-nums">{mem === null ? "not measured" : memMax ? `${fmtBytes(mem)} of ${fmtBytes(memMax)}` : fmtBytes(mem)}</span>
          </div>
          {mem !== null && memMax ? <Progress value={(mem / memMax) * 100} aria-label="Container memory use" /> : null}
          <p className="pt-2 text-xs text-muted-foreground">Inside one container, more capacity means more worker processes: raise Workers in Capacity. Several containers need PostgreSQL, so they can share one database.</p>
        </div>
      </div>
    </Section>
  );
}

type WorkerRow = InstanceCapacity["workers_alive"][number] & { name: string; state: "running" | "idle" | "restarting"; uptime_s: number | null };

const STATES: { value: WorkerRow["state"]; label: string; icon: React.ReactNode }[] = [
  { value: "running", label: "Running", icon: <Play className="size-3.5 text-emerald-600 dark:text-emerald-400" /> },
  { value: "idle", label: "Idle", icon: <StatusDot status="untested" /> },
  { value: "restarting", label: "Restarts after its reviews", icon: <Hourglass className="size-3.5 text-amber-600 dark:text-amber-400" /> },
];
const stateOf = (v: WorkerRow["state"]) => STATES.find((x) => x.value === v)!;

function StateLabel({ state }: { state: WorkerRow["state"] }) {
  const s = stateOf(state);
  return (
    <span className="flex items-center gap-1.5 text-xs whitespace-nowrap">
      {s.icon} {state === "restarting" ? "restarting" : state}
    </span>
  );
}

function Processes({ info: i, cap: c }: { info: InstanceInfo; cap: InstanceCapacity }) {
  const qc = useQueryClient();
  const meta = useMeta();
  const word = meta?.tenant_word ?? "workspace";
  const names = new Map(meta?.workspaces.map((w) => [w.id, w.name]) ?? []);
  const [view, setView] = useViewMode("system-workers", "table");
  const [states, setStates] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<{ tenants?: string[]; label: string } | null>(null);
  // The server's clock at the last refresh, so ages tick with the poll.
  const now = i.started_at + i.uptime_s * 1000;
  const all: WorkerRow[] = c.workers_alive.map((w) => ({
    ...w,
    name: names.get(w.tenant) ?? w.tenant,
    state: w.restart_pending ? "restarting" : w.jobs > 0 || w.inflight > 0 ? "running" : "idle",
    uptime_s: w.started ? (now - w.started) / 1000 : null,
  }));
  const rows = states.length ? all.filter((w) => states.includes(w.state)) : all;
  const live = new Set(all.map((w) => w.tenant));
  const picked = [...selected].filter((t) => live.has(t));

  const restart = useMutation({
    mutationFn: (tenants?: string[]) => api<{ stopped: string[]; waiting: string[] }>("/api/instance/system/restart-workers", { method: "POST", body: { tenants } }),
    onSuccess: async (r) => {
      setSelected(new Set());
      await qc.invalidateQueries({ queryKey: capacityKey });
      await qc.invalidateQueries({ queryKey: infoKey });
      const n = (x: string[]) => `${x.length} worker${x.length === 1 ? "" : "s"}`;
      toast.success(r.stopped.length || r.waiting.length ? "Restarting workers" : "No workers were running", {
        description: [r.stopped.length ? `${n(r.stopped)} stopped; they start again when needed.` : "", r.waiting.length ? `${n(r.waiting)} restart once their reviews finish.` : ""].filter(Boolean).join(" ") || undefined,
      });
    },
    onError: (e) => toast.error("Couldn't restart workers", { description: e.message }),
  });

  const restartButton = (w: WorkerRow) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Restart ${w.name}'s worker`} disabled={restart.isPending || w.state === "restarting"} onClick={() => setConfirm({ tenants: [w.tenant], label: `${w.name}'s worker` })}>
          <RotateCw />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Restart this worker</TooltipContent>
    </Tooltip>
  );
  const note = (w: WorkerRow) => (w.jobs ? `${w.jobs} review${w.jobs === 1 ? "" : "s"} running` : w.background?.length ? `kept running: ${w.background.join(", ")}` : w.last_used ? `last used ${ago(w.last_used)}` : "worker");

  const columns: Column<WorkerRow>[] = [
    {
      id: "name",
      header: word[0]!.toUpperCase() + word.slice(1),
      sortValue: (w) => w.name,
      cell: (w) => (
        <span className="flex min-w-0 items-center gap-2">
          <Monogram text={w.name.slice(0, 2).toUpperCase()} size="sm" />
          <span className="min-w-0">
            <span className="block truncate">{w.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{note(w)}</span>
          </span>
        </span>
      ),
    },
    { id: "state", header: "State", sortValue: (w) => w.state, cell: (w) => <StateLabel state={w.state} /> },
    { id: "jobs", header: "Reviews", align: "right", sortValue: (w) => w.jobs, cell: (w) => <span className="tabular-nums">{w.jobs}</span>, hideBelow: "@xl" },
    { id: "pid", header: "PID", sortValue: (w) => w.pid, cell: (w) => <span className="font-mono text-xs">{w.pid}</span>, hideBelow: "@2xl" },
    { id: "uptime", header: "Uptime", sortValue: (w) => w.uptime_s, cell: (w) => <span className="text-muted-foreground">{w.uptime_s === null ? "—" : fmtDuration(w.uptime_s)}</span>, hideBelow: "@2xl" },
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: restartButton, className: "w-0" },
  ];

  return (
    <Section
      title="Processes"
      icon={<Server />}
      description={`The server and one worker per ${word}. Idle workers stop by themselves and start again on the next review.`}
      action={<ViewToggle value={view} onChange={setView} />}
      footer={
        <Button size="sm" variant="outline" disabled={!all.length || restart.isPending} onClick={() => setConfirm({ label: "all workers" })}>
          {restart.isPending ? <Spinner data-icon="inline-start" /> : <RotateCw data-icon="inline-start" />} Restart all workers
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-lg border px-3 py-2 text-sm">
          <span className="flex items-center gap-2">
            <Server className="size-4 text-muted-foreground" />
            <span className="font-mono text-xs">corev serve</span>
            <StatusDot status="ok" /> <span className="text-xs">running</span>
          </span>
          <span className="text-xs text-muted-foreground">
            PID <span className="font-mono">{i.pid}</span> · {fmtBytes(i.rss_bytes)} · up {fmtDuration(i.uptime_s)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <MultiSelectFilter
            label="State"
            icon={Activity}
            options={STATES.map((x) => ({ value: x.value, label: x.label, icon: x.icon, count: all.filter((w) => w.state === x.value).length }))}
            value={states}
            onChange={setStates}
          />
          <span className="text-xs text-muted-foreground">
            {all.length} of {c.workers.value} worker{c.workers.value === 1 ? "" : "s"} alive
          </span>
        </div>

        {view === "table" ? (
          <div className="-mx-4 overflow-x-auto sm:mx-0 sm:rounded-lg sm:border">
            <DataTable
              label="Workers"
              rows={rows}
              columns={columns}
              rowId={(w) => w.tenant}
              selected={selected}
              onSelectedChange={setSelected}
              defaultSort={{ id: "name", dir: "asc" }}
              empty={all.length ? "No workers in this state." : `No workers running. One starts when a ${word} is opened or a review runs.`}
            />
          </div>
        ) : !rows.length ? (
          <p className="text-sm text-muted-foreground">{all.length ? "No workers in this state." : `No workers running. One starts when a ${word} is opened or a review runs.`}</p>
        ) : (
          <CardGrid>
            {rows.map((w) => (
              <Card key={w.tenant} size="sm" className="min-w-0" data-state={selected.has(w.tenant) ? "selected" : undefined}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2">
                    <Checkbox
                      checked={selected.has(w.tenant)}
                      onCheckedChange={(v) => {
                        const next = new Set(selected);
                        if (v === true) next.add(w.tenant);
                        else next.delete(w.tenant);
                        setSelected(next);
                      }}
                      aria-label={`Select ${w.name}`}
                    />
                    <Monogram text={w.name.slice(0, 2).toUpperCase()} size="sm" />
                    <span className="truncate">{w.name}</span>
                  </CardTitle>
                  <CardDescription className="truncate">{note(w)}</CardDescription>
                  <CardAction>{restartButton(w)}</CardAction>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <StateLabel state={w.state} />
                  <span>
                    PID <span className="font-mono">{w.pid}</span>
                  </span>
                  <span>up {w.uptime_s === null ? "—" : fmtDuration(w.uptime_s)}</span>
                </CardContent>
              </Card>
            ))}
          </CardGrid>
        )}

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="flex items-center gap-2">
              <MemoryStick className="size-4 text-muted-foreground" /> Server memory
            </span>
            <span className="text-muted-foreground tabular-nums">
              {fmtBytes(i.rss_bytes)} of {fmtBytes(i.total_memory_bytes)}
            </span>
          </div>
          <Progress value={(i.rss_bytes / i.total_memory_bytes) * 100} className="h-1.5" aria-label="Server memory, share of this machine's memory" />
          <p className="text-xs text-muted-foreground">Worker memory isn't measured yet.</p>
        </div>
      </div>

      <BulkBar count={picked.length} onClear={() => setSelected(new Set())} noun={picked.length === 1 ? "worker" : "workers"}>
        <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={restart.isPending} onClick={() => setConfirm({ tenants: picked, label: `${picked.length} worker${picked.length === 1 ? "" : "s"}` })}>
          <RotateCw data-icon="inline-start" /> Restart
        </Button>
      </BulkBar>

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restart {confirm?.label}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>Idle workers stop now. Busy ones finish their reviews first, then stop. Each starts again on its next review, or right away when it runs triggers or a chat bot.</p>
                <p>Nothing is lost. Use this after changing the environment or when a worker misbehaves.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => restart.mutate(confirm?.tenants)}>
              <RotateCw /> Restart
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}

function DataFolder({ info }: { info: InstanceInfo }) {
  const data = info.data;
  return (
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
  );
}

/** Enterprise: the Helm chart's pods and replicas (T-04). Until then, whether corev runs there at all. */
function KubernetesSection({ info }: { info: InstanceInfo }) {
  const on = info.deploy.kind === "kubernetes";
  return (
    <Section title="Kubernetes" icon={<BrandIcon brand="kubernetes" />} description="Pods by role, replicas, autoscaling on queue depth, rolling restarts and drain.">
      <Empty className="border border-dashed py-8">
        <EmptyHeader>
          <EmptyMedia variant="icon">{on ? <Gauge /> : <Container />}</EmptyMedia>
          <EmptyTitle>{on ? "Running on Kubernetes" : "Not running on Kubernetes"}</EmptyTitle>
          <EmptyDescription>
            {on ? (
              <>
                corev found a cluster. Pods, replicas and autoscaling show here once it's installed with the Helm chart. Meanwhile <Code>/metrics</Code> serves the queue depth for an autoscaler.
              </>
            ) : (
              <>corev runs {info.deploy.kind === "docker" ? "in a Docker container" : "as a single process on this machine"}. Install it with the Helm chart to manage pods and replicas here.</>
            )}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    </Section>
  );
}
