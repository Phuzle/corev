// System → Kubernetes: corev's pods and Deployments, scaling, drain and restart (src/system/kubernetes.ts).
// Built from the mockup's system/kubernetes.tsx.
import type { InstanceInfo } from "@shared/connections";
import type { KubeDeployment, KubePod, KubernetesState } from "@shared/kubernetes";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { Activity, ArrowDownToLine, CircleAlert, CircleCheck, CircleX, Container, Gauge, Globe, Hourglass, Layers, MoreHorizontal, RotateCw, Scale, ServerCog, ShieldCheck, Undo2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { type Column, DataTable } from "@/components/data/data-table";
import { MultiSelectFilter } from "@/components/data/multi-select-filter";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Code, StatusDot } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ago, api } from "@/lib/client";
import { fmtBytes } from "./format";
import { Section, Stepper } from "./parts";
import { kubernetesKey, useKubernetes } from "./queries";

type On = Extract<KubernetesState, { state: "on" }>;
type How = "drain" | "restart";

const pods = (n: number) => `${n} pod${n === 1 ? "" : "s"}`;
const toneIcon: Record<KubePod["tone"], ReactNode> = {
  ok: <CircleCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />,
  busy: <Hourglass className="size-3.5 text-amber-600 dark:text-amber-400" />,
  bad: <CircleX className="size-3.5 text-destructive" />,
};
const roleIcon = { web: <Globe className="size-3.5" />, worker: <ServerCog className="size-3.5" /> };

export function KubernetesSection({ info }: { info: InstanceInfo }) {
  const q = useKubernetes();
  if (q.isPending) return <Skeleton className="h-64 rounded-xl" />;
  if (!q.data) {
    return (
      <Alert variant="destructive">
        <CircleAlert />
        <AlertTitle>Couldn't read corev's pods</AlertTitle>
        <AlertDescription>
          {q.error?.message}
          <Button variant="outline" size="sm" className="mt-2" onClick={() => void q.refetch()} disabled={q.isFetching}>
            {q.isFetching ? <Spinner data-icon="inline-start" /> : <RotateCw data-icon="inline-start" />} Try again
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  return q.data.state === "on" ? <Cluster s={q.data} stale={q.error} /> : <Off info={info} />;
}

function Off({ info }: { info: InstanceInfo }) {
  const on = info.deploy.kind === "kubernetes";
  return (
    <Section title="Kubernetes" icon={<BrandIcon brand="kubernetes" />} description="Pods by role, replicas, autoscaling, drain and restart.">
      <Empty className="border border-dashed py-8">
        <EmptyHeader>
          <EmptyMedia variant="icon">{on ? <Gauge /> : <Container />}</EmptyMedia>
          <EmptyTitle>{on ? "corev has no access to the cluster" : "Not running on Kubernetes"}</EmptyTitle>
          <EmptyDescription>
            {on ? (
              <>
                To see and scale its pods here, run it as web and worker pods with the Helm chart and set <Code>system.kubernetes: true</Code> in the chart's values.
              </>
            ) : (
              <>corev runs {info.deploy.kind === "docker" ? "in a Docker container" : info.replicas.length ? "on servers of your own" : "as a single process on this machine"}. Install it with the Helm chart to manage pods and replicas here.</>
            )}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    </Section>
  );
}

function Cluster({ s, stale }: { s: On; stale: Error | null }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span className="flex items-center gap-2">
          <BrandIcon brand="kubernetes" /> Kubernetes
        </span>
        <span className="text-muted-foreground">
          namespace <Code>{s.namespace}</Code>
        </span>
        {s.chart && (
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <BrandIcon brand="helm" tone="mono" /> chart <Code>{s.chart}</Code>
          </span>
        )}
        <span className="flex items-center gap-1.5 text-muted-foreground">
          {s.metrics_server ? <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" /> : <CircleX className="size-4" />} {s.metrics_server ? "metrics-server" : "no metrics-server"}
        </span>
      </div>
      {stale && (
        <Alert>
          <CircleAlert />
          <AlertTitle>This is a little old</AlertTitle>
          <AlertDescription>The last refresh failed: {stale.message}</AlertDescription>
        </Alert>
      )}
      <Alert>
        <ShieldCheck />
        <AlertTitle>What corev may do here</AlertTitle>
        <AlertDescription>
          <p>
            In <Code>{s.namespace}</Code> only: read and scale its two Deployments, and list and delete pods. It deletes only its own. Turn this off with <Code>system.kubernetes: false</Code> in the chart's values.
          </p>
        </AlertDescription>
      </Alert>
      <div className="grid gap-4 lg:grid-cols-2">
        {s.deployments.map((d) => (
          <DeploymentCard key={d.name} d={d} />
        ))}
      </div>
      <Pods s={s} />
    </div>
  );
}

function DeploymentCard({ d }: { d: KubeDeployment }) {
  const qc = useQueryClient();
  // What the person picked; until then the field follows the cluster.
  const [want, setWant] = useState<number | null>(null);
  const value = want ?? d.replicas;
  const changed = value !== d.replicas;
  const scale = useMutation({
    mutationFn: (replicas: number) => api<{ name: string; from: number; to: number }>("/api/instance/kubernetes/scale", { method: "POST", body: { role: d.role, replicas } }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: kubernetesKey });
      setWant(null);
      toast.success(`${r.name}: ${r.from} to ${pods(r.to)}`, { description: r.to > r.from ? "New pods take a moment to start." : d.role === "worker" ? "Pods that go finish their running reviews first." : undefined });
    },
    onError: (e) => toast.error(`Couldn't scale ${d.name}`, { description: e.message }),
  });

  return (
    <Section
      title={
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-sm">{d.name}</span>
          <Badge variant="secondary">
            {roleIcon[d.role]} {d.role}
          </Badge>
        </span>
      }
      icon={<Layers />}
      description={
        <span className="flex flex-wrap items-center gap-x-1.5">
          <StatusDot status={d.ready >= d.replicas ? "ok" : "warn"} />
          <span>
            {d.ready} of {d.replicas} ready
          </span>
          <span className="font-mono text-xs break-all">{d.image}</span>
        </span>
      }
      footer={
        d.autoscale ? undefined : (
          <>
            <Button size="sm" disabled={!changed || scale.isPending} onClick={() => scale.mutate(value)}>
              {scale.isPending ? <Spinner data-icon="inline-start" /> : <Scale data-icon="inline-start" />} Scale
            </Button>
            {changed && !scale.isPending && (
              <Button variant="ghost" size="sm" onClick={() => setWant(null)}>
                <Undo2 data-icon="inline-start" /> Reset
              </Button>
            )}
            <span className="text-xs text-muted-foreground sm:ml-auto">Set it in the chart's values too: a Helm upgrade goes by those.</span>
          </>
        )
      }
    >
      {d.autoscale ? (
        <div className="space-y-3 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">
              <Gauge /> Autoscaled
            </Badge>
            {d.autoscale.desired === null ? "" : `wants ${pods(d.autoscale.desired)}, `}between {d.autoscale.min} and {d.autoscale.max}{d.autoscale.desired === null ? " pods" : ""}
          </p>
          <ul className="divide-y rounded-lg border">
            {d.autoscale.metrics.map((m) => (
              <li key={m.label} className="flex items-baseline justify-between gap-3 px-3 py-2">
                <span>{m.label}</span>
                <span className="text-muted-foreground tabular-nums">
                  {m.now ?? "no reading yet"} · target {m.target}
                </span>
              </li>
            ))}
          </ul>
          {d.autoscale.problem && (
            <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0" /> {d.autoscale.problem}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Change it with <Code>{d.role}.autoscaling</Code> in the chart's values.
          </p>
        </div>
      ) : (
        <Field orientation="horizontal" className="items-center justify-between">
          <FieldContent>
            <FieldLabel htmlFor={`rep-${d.role}`}>Pods</FieldLabel>
            <FieldDescription>
              Between {d.min} and {d.max}, the limits in the chart's values.
            </FieldDescription>
          </FieldContent>
          <Stepper id={`rep-${d.role}`} label={`${d.role} pods`} value={value} min={d.min} max={d.max} onChange={setWant} disabled={scale.isPending} />
        </Field>
      )}
    </Section>
  );
}

const memoryPct = (p: KubePod) => (p.memory_bytes !== null && p.memory_limit_bytes ? Math.min(100, (p.memory_bytes / p.memory_limit_bytes) * 100) : null);

function Memory({ p }: { p: KubePod }) {
  const pct = memoryPct(p);
  if (p.memory_bytes === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex w-36 items-center gap-2">
      {pct !== null && <Progress value={pct} className={cn("h-1.5", pct > 80 && "[&>[data-slot=progress-indicator]]:bg-amber-500")} aria-label={`${p.name}: memory, share of its limit`} />}
      <span className="shrink-0 font-mono text-xs">{fmtBytes(p.memory_bytes)}</span>
    </span>
  );
}

function PodStatus({ p }: { p: KubePod }) {
  return (
    <span className="flex items-center gap-1.5 text-xs whitespace-nowrap">
      {toneIcon[p.tone]} {p.status}
    </span>
  );
}

function PodName({ p }: { p: KubePod }) {
  return (
    <span className="min-w-0">
      <span className="block truncate font-mono text-xs" title={p.name}>
        {p.name}
      </span>
      <span className="block truncate text-xs text-muted-foreground">
        {p.started_at ? `started ${ago(p.started_at)}` : "not started yet"}
        {p.self && " · shows you this page"}
      </span>
    </span>
  );
}

function Pods({ s }: { s: On }) {
  const qc = useQueryClient();
  const [view, setView] = useViewMode("system-pods", "table");
  const [roles, setRoles] = useState<string[]>([]);
  const [states, setStates] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<{ how: How; pods: KubePod[] } | null>(null);
  const rows = s.pods.filter((p) => (!roles.length || roles.includes(p.role)) && (!states.length || states.includes(p.status)));
  const picked = s.pods.filter((p) => selected.has(p.uid));
  const drainable = (p: KubePod) => p.role === "worker" && p.status !== "Draining";

  const act = useMutation({
    mutationFn: async (a: { how: How; pods: KubePod[] }) => {
      const failed: string[] = [];
      // One after the other, so an error in one doesn't hide the rest.
      for (const p of a.pods) await api(`/api/instance/kubernetes/${a.how}`, { method: "POST", body: { pod: p.name, uid: p.uid } }).catch((e: Error) => failed.push(`${p.name}: ${e.message}`));
      return { ...a, failed };
    },
    onSuccess: async ({ how, pods: ps, failed }) => {
      setConfirm(null);
      setSelected(new Set());
      await qc.invalidateQueries({ queryKey: kubernetesKey });
      const ok = ps.length - failed.length;
      if (ok) toast.success(how === "drain" ? `Draining ${pods(ok)}` : `Restarting ${pods(ok)}`, { description: "Kubernetes starts new ones in their place." });
      if (failed.length) toast.error(`Couldn't ${how} ${pods(failed.length)}`, { description: failed.join("; ") });
    },
  });

  const menu = (p: KubePod) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${p.name}`}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="truncate font-mono text-xs">{p.name}</DropdownMenuLabel>
        {p.role === "worker" && (
          <DropdownMenuItem disabled={!drainable(p)} onSelect={() => setConfirm({ how: "drain", pods: [p] })}>
            <ArrowDownToLine /> Drain
          </DropdownMenuItem>
        )}
        <DropdownMenuItem variant="destructive" onSelect={() => setConfirm({ how: "restart", pods: [p] })}>
          <RotateCw /> Restart now
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const columns: Column<KubePod>[] = [
    { id: "name", header: "Pod", sortValue: (p) => p.name, cell: (p) => <PodName p={p} /> },
    {
      id: "role",
      header: "Role",
      sortValue: (p) => p.role,
      cell: (p) => (
        <Badge variant={p.role === "web" ? "outline" : "secondary"}>
          {roleIcon[p.role]} {p.role}
        </Badge>
      ),
      hideBelow: "@xl",
    },
    { id: "status", header: "Status", sortValue: (p) => p.status, cell: (p) => <PodStatus p={p} /> },
    { id: "node", header: "Node", sortValue: (p) => p.node, cell: (p) => <span className="font-mono text-xs text-muted-foreground">{p.node ?? "—"}</span>, hideBelow: "@2xl" },
    { id: "restarts", header: "Restarts", align: "right", sortValue: (p) => p.restarts, cell: (p) => <span className={cn("tabular-nums", p.restarts && "text-amber-700 dark:text-amber-400")}>{p.restarts}</span>, hideBelow: "@2xl" },
    ...(s.metrics_server
      ? ([
          { id: "cpu", header: "CPU", align: "right", sortValue: (p) => p.cpu_millis, cell: (p) => <span className="font-mono text-xs">{p.cpu_millis === null ? "—" : `${p.cpu_millis}m`}</span>, hideBelow: "@3xl" },
          { id: "memory", header: "Memory", sortValue: (p) => p.memory_bytes, cell: (p) => <Memory p={p} />, hideBelow: "@3xl" },
        ] satisfies Column<KubePod>[])
      : []),
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: menu, className: "w-0" },
  ];
  const empty = s.pods.length ? "No pods match the filters." : "No pods. Look at the Deployments' events with kubectl.";
  const statuses = [...new Map(s.pods.map((p) => [p.status, p.tone]))];
  const drains = confirm?.how === "drain";
  // Whether no pod of this role that works now is left: one that still starts doesn't count.
  const lastOnes = (role: KubePod["role"]) => !!confirm?.pods.some((p) => p.role === role && p.tone === "ok") && !s.pods.some((p) => p.role === role && p.tone === "ok" && !confirm.pods.some((x) => x.uid === p.uid));
  const many = (confirm?.pods.length ?? 0) > 1;

  return (
    <Section
      title="Pods"
      icon={<Container />}
      description={s.metrics_server ? "CPU and memory from metrics-server. The bar shows memory against the pod's limit." : "Install metrics-server in the cluster to see CPU and memory."}
      action={<ViewToggle value={view} onChange={setView} />}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <MultiSelectFilter label="Role" icon={Layers} options={(["web", "worker"] as const).map((r) => ({ value: r, label: r, icon: roleIcon[r], count: s.pods.filter((p) => p.role === r).length }))} value={roles} onChange={setRoles} />
          <MultiSelectFilter label="Status" icon={Activity} options={statuses.map(([v, tone]) => ({ value: v, label: v, icon: toneIcon[tone], count: s.pods.filter((p) => p.status === v).length }))} value={states} onChange={setStates} />
        </div>
        {view === "table" ? (
          <div className="-mx-4 overflow-x-auto sm:mx-0 sm:rounded-lg sm:border">
            <DataTable label="Pods" rows={rows} columns={columns} rowId={(p) => p.uid} selected={selected} onSelectedChange={setSelected} defaultSort={{ id: "role", dir: "asc" }} empty={empty} />
          </div>
        ) : !rows.length ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          <CardGrid>
            {rows.map((p) => (
              <Card key={p.uid} size="sm" className="min-w-0" data-state={selected.has(p.uid) ? "selected" : undefined}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2">
                    <Checkbox
                      checked={selected.has(p.uid)}
                      onCheckedChange={(v) => {
                        const next = new Set(selected);
                        if (v === true) next.add(p.uid);
                        else next.delete(p.uid);
                        setSelected(next);
                      }}
                      aria-label={`Select ${p.name}`}
                    />
                    <PodName p={p} />
                  </CardTitle>
                  <CardDescription>
                    <Badge variant={p.role === "web" ? "outline" : "secondary"}>
                      {roleIcon[p.role]} {p.role}
                    </Badge>
                  </CardDescription>
                  <CardAction>{menu(p)}</CardAction>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <PodStatus p={p} />
                  <span>{p.node ?? "no node yet"}</span>
                  <span>
                    {p.restarts} restart{p.restarts === 1 ? "" : "s"}
                  </span>
                  {p.cpu_millis !== null && <span className="font-mono">{p.cpu_millis}m</span>}
                  <Memory p={p} />
                </CardContent>
              </Card>
            ))}
          </CardGrid>
        )}
      </div>

      <BulkBar count={picked.length} onClear={() => setSelected(new Set())} noun={picked.length === 1 ? "pod" : "pods"}>
        <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={act.isPending || !picked.some(drainable)} onClick={() => setConfirm({ how: "drain", pods: picked.filter(drainable) })}>
          <ArrowDownToLine data-icon="inline-start" /> Drain workers
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={act.isPending} onClick={() => setConfirm({ how: "restart", pods: picked })}>
          <RotateCw data-icon="inline-start" /> Restart now
        </Button>
      </BulkBar>

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && !act.isPending && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {drains ? "Drain" : "Restart"} {many ? pods(confirm!.pods.length) : "this pod"}
              {drains ? "" : " now"}?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p className="font-mono text-xs break-all">{confirm?.pods.map((p) => p.name).join(", ")}</p>
                {drains ? (
                  <p>{many ? "They take" : "It takes"} no new work, {many ? "finish" : "finishes"} the running reviews, then {many ? "stop" : "stops"}. Reviews that wait go to the other workers, and Kubernetes starts a new pod right away.</p>
                ) : (
                  <p>
                    {many ? "They stop" : "It stops"} within seconds and Kubernetes starts a new pod.
                    {confirm?.pods.some((p) => p.role === "worker") && " Reviews running on a worker start again from the beginning on another one: drain it instead to let them finish."}
                    {confirm?.pods.some((p) => p.role === "web") && " Open pages reconnect to another web pod."}
                  </p>
                )}
                {lastOnes("web") && <p className="font-medium text-foreground">No other web pod is ready: nobody can open corev until a new one is up.</p>}
                {lastOnes("worker") && <p className="font-medium text-foreground">No other worker pod is ready: new reviews wait until a new one is up.</p>}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={act.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant={drains ? "default" : "destructive"}
              disabled={act.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (confirm) act.mutate(confirm);
              }}
            >
              {act.isPending ? <Spinner /> : drains ? <ArrowDownToLine /> : <RotateCw />} {drains ? "Drain" : "Restart now"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}
