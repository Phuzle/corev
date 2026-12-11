// System → Kubernetes: pods, Deployments, scaling, autoscaling, restart/roll/drain.
import { cn } from "cn";
import { ArrowDownToLine, Check, CircleCheck, Eye, FileText, Gauge, Layers, Lock, MoreHorizontal, RefreshCw, RotateCw, Scale, ShieldCheck, Undo2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Code, StatusDot } from "../kit";
import { autoscaleEngines, cluster, type Deployment, deployments, type Pod, pods } from "./data";
import { BusyButton, CodeBlock, ConfirmDialog, type ConfirmSpec, Section, Stepper, Tip } from "./parts";

export function KubernetesTab({ readOnly }: { readOnly: boolean }) {
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [draining, setDraining] = useState(() => new Set(pods.filter((p) => p.status === "Draining").map((p) => p.name)));
  const [autoscale, setAutoscale] = useState(!readOnly);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span className="flex items-center gap-2">
          <BrandIcon brand="kubernetes" /> Kubernetes
        </span>
        <span className="text-muted-foreground">
          namespace <Code>{cluster.namespace}</Code>
        </span>
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <BrandIcon brand="helm" tone="mono" /> chart <Code>{cluster.chart}</Code>
        </span>
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" /> metrics-server
        </span>
      </div>

      {readOnly ? (
        <Alert>
          <Eye />
          <AlertTitle>Read-only: corev can't change this cluster</AlertTitle>
          <AlertDescription className="min-w-0">
            <p>
              The chart was installed with <Code>system.kubernetes: false</Code>, so it created no ServiceAccount for corev. You can see pods and Deployments here; scale and restart with Helm or kubectl.
            </p>
            <CodeBlock code="helm upgrade corev phuzle/corev -n corev --reuse-values --set worker.replicas=6" label="helm command" />
          </AlertDescription>
        </Alert>
      ) : (
        <Alert>
          <ShieldCheck />
          <AlertTitle>Limited to corev's own namespace</AlertTitle>
          <AlertDescription className="min-w-0">
            The ServiceAccount <Code>{cluster.serviceAccount}</Code> can get and list corev's pods and Deployments in <Code>{cluster.namespace}</Code>, patch their scale and delete its pods. It has no cluster-wide rights. Turn it off with <Code>system.kubernetes: false</Code>.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {deployments.map((d) => (
          <DeploymentCard key={d.name} d={d} readOnly={readOnly} autoscaled={d.role === "worker" && autoscale} onRoll={setConfirm} />
        ))}
      </div>

      <AutoscaleCard readOnly={readOnly} on={autoscale} setOn={setAutoscale} />

      <Section
        title="Pods"
        icon={<Layers />}
        description="CPU and memory from metrics-server. Memory shows use against the pod's limit."
        action={
          <BusyButton variant="ghost" size="sm" icon={<RefreshCw data-icon="inline-start" />} onDone={() => toast.success("Pods refreshed")}>
            Refresh
          </BusyButton>
        }
      >
        <div className="-mx-4 overflow-x-auto sm:mx-0 sm:rounded-lg sm:border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Pod</TableHead>
                <TableHead className="hidden md:table-cell">Node</TableHead>
                <TableHead className="w-0 sm:w-auto">
                  <span className="max-sm:sr-only">Status</span>
                </TableHead>
                <TableHead className="hidden text-right sm:table-cell">Restarts</TableHead>
                <TableHead className="hidden text-right lg:table-cell">CPU</TableHead>
                <TableHead className="hidden sm:table-cell">Memory</TableHead>
                <TableHead className="w-10 pr-4">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pods.map((p) => (
                <PodRow key={p.name} p={p} readOnly={readOnly} draining={draining.has(p.name)} onConfirm={setConfirm} onDrain={() => setDraining(new Set(draining).add(p.name))} />
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>

      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

function DeploymentCard({ d, readOnly, autoscaled, onRoll }: { d: Deployment; readOnly: boolean; autoscaled: boolean; onRoll: (c: ConfirmSpec) => void }) {
  const [want, setWant] = useState(d.replicas);
  const [applied, setApplied] = useState(d.replicas);
  const changed = want !== applied;
  const locked = readOnly || autoscaled;

  return (
    <Section
      title={
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-sm">{d.name}</span>
          <Badge variant="secondary">{d.role}</Badge>
        </span>
      }
      icon={<Layers />}
      description={
        <span className="flex items-center gap-1.5">
          <StatusDot status="ok" /> {d.ready} of {applied} ready · <span className="truncate font-mono text-xs">{d.image}</span>
        </span>
      }
      footer={
        <>
          <BusyButton
            size="sm"
            disabled={!changed || locked}
            icon={<Scale data-icon="inline-start" />}
            ms={1100}
            onDone={() => {
              setApplied(want);
              toast.success(`${d.name} scaled to ${want}`, { description: want > applied ? "New pods start in about 20 s." : "Removed pods finish their running reviews first." });
            }}
          >
            Scale
          </BusyButton>
          {changed && (
            <Button variant="ghost" size="sm" onClick={() => setWant(applied)}>
              <Undo2 data-icon="inline-start" /> Reset
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            disabled={readOnly}
            onClick={() =>
              onRoll({
                title: `Roll ${d.name}?`,
                body: (
                  <>
                    <p>Kubernetes replaces the {applied} pods one at a time with the same image and settings.</p>
                    <p>{d.role === "worker" ? "Each old worker is drained first: it finishes its running reviews, then exits." : "Requests move to the other pods while one restarts."}</p>
                  </>
                ),
                action: "Roll deployment",
                icon: <RotateCw />,
                done: `Rolling ${d.name}`,
                doneDetail: `0 of ${applied} pods replaced`,
              })
            }
          >
            <RotateCw data-icon="inline-start" /> Roll
          </Button>
        </>
      }
    >
      <Field orientation="horizontal" className="items-center justify-between">
        <FieldContent>
          <FieldLabel htmlFor={`rep-${d.role}`}>Replicas</FieldLabel>
          <FieldDescription>
            {autoscaled ? "Autoscale sets this. Turn it off below to pick a fixed number." : `Between ${d.min} and ${d.max}, the limits from the chart values.`}
          </FieldDescription>
        </FieldContent>
        {locked && !readOnly ? (
          <Badge variant="outline">
            <Gauge /> {applied} now · auto
          </Badge>
        ) : (
          <Stepper id={`rep-${d.role}`} label={`${d.role} replicas`} value={want} min={d.min} max={d.max} onChange={setWant} disabled={locked} />
        )}
      </Field>
    </Section>
  );
}

function AutoscaleCard({ readOnly, on, setOn }: { readOnly: boolean; on: boolean; setOn: (v: boolean) => void }) {
  const [engine, setEngine] = useState<"keda" | "hpa">("keda");
  const [min, setMin] = useState(2);
  const [max, setMax] = useState(20);
  const [target, setTarget] = useState(3);

  return (
    <Section
      title="Autoscale workers"
      icon={<Gauge />}
      description={
        <span className="inline-flex flex-wrap items-center gap-1">
          Adds worker pods when the queue grows. corev serves <Code>/metrics</Code> for <BrandIcon brand="prometheus" className="size-3.5" /> Prometheus; the chart installs the scaler.
        </span>
      }
      action={<Switch checked={on} onCheckedChange={setOn} disabled={readOnly} aria-label="Autoscale workers" />}
      footer={
        <BusyButton size="sm" disabled={readOnly} icon={<Check data-icon="inline-start" />} onDone={() => toast.success(on ? `Autoscale on: ${min}–${max} workers` : "Autoscale off", { description: on ? `${engine === "keda" ? "KEDA ScaledObject" : "HorizontalPodAutoscaler"} corev-worker updated` : "corev-worker keeps its current replica count." })}>
          Save
        </BusyButton>
      }
    >
      <FieldGroup className={cn(!on && "opacity-60")}>
        <RadioGroup value={engine} onValueChange={(v) => setEngine(v as "keda" | "hpa")} className="grid gap-3 sm:grid-cols-2" disabled={!on || readOnly}>
          {autoscaleEngines.map((e) => (
            <FieldLabel key={e.id} htmlFor={`eng-${e.id}`}>
              <Field orientation="horizontal">
                <BrandIcon brand={e.brand} className="mt-0.5" />
                <FieldContent>
                  <FieldTitle>{e.label}</FieldTitle>
                  <FieldDescription>{e.hint}</FieldDescription>
                </FieldContent>
                <RadioGroupItem value={e.id} id={`eng-${e.id}`} />
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field>
            <FieldLabel htmlFor="as-min">Minimum</FieldLabel>
            <Stepper id="as-min" label="minimum workers" value={min} min={1} max={max} onChange={setMin} disabled={!on || readOnly} />
          </Field>
          <Field>
            <FieldLabel htmlFor="as-max">Maximum</FieldLabel>
            <Stepper id="as-max" label="maximum workers" value={max} min={min} max={20} onChange={setMax} disabled={!on || readOnly} />
            <FieldDescription>Chart limit: 20.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="as-target">Queued reviews per worker</FieldLabel>
            <Stepper id="as-target" label="queued reviews per worker" value={target} min={1} max={20} onChange={setTarget} disabled={!on || readOnly} />
          </Field>
        </div>
      </FieldGroup>
    </Section>
  );
}

function PodRow({ p, readOnly, draining, onConfirm, onDrain }: { p: Pod; readOnly: boolean; draining: boolean; onConfirm: (c: ConfirmSpec) => void; onDrain: () => void }) {
  const status = draining ? "Draining" : p.status;
  return (
    <TableRow>
      <TableCell className="max-w-0 pl-4 sm:max-w-none">
        <div className="flex min-w-0 items-center gap-2">
          <Badge variant={p.role === "web" ? "outline" : "secondary"} className="hidden w-14 justify-center sm:inline-flex">
            {p.role}
          </Badge>
          <div className="min-w-0">
            <div className="truncate font-mono text-xs" title={p.name}>
              {/* Phones show the role and the pod's unique suffix; the full name is in the menu. */}
              <span className="sm:hidden">
                {p.role} …{p.name.split("-").pop()}
              </span>
              <span className="hidden sm:inline">{p.name}</span>
            </div>
            {p.note && <div className="truncate text-xs text-muted-foreground">{draining && p.status !== "Draining" ? "finishing its reviews, then exits" : p.note}</div>}
          </div>
        </div>
      </TableCell>
      <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell">{p.node}</TableCell>
      <TableCell>
        <span className="flex items-center gap-1.5 text-xs whitespace-nowrap">
          <StatusDot status={status === "Running" ? (p.restarts ? "warn" : "ok") : "warn"} /> <span className="max-sm:sr-only">{status}</span>
        </span>
      </TableCell>
      <TableCell className={cn("hidden text-right tabular-nums sm:table-cell", p.restarts && "text-amber-700 dark:text-amber-400")}>{p.restarts}</TableCell>
      <TableCell className="hidden text-right font-mono text-xs lg:table-cell">{p.cpu}</TableCell>
      <TableCell className="hidden sm:table-cell">
        <div className="flex w-32 items-center gap-2">
          <Progress value={p.memPct} className={cn("h-1.5", p.memPct > 80 && "[&>[data-slot=progress-indicator]]:bg-amber-500")} aria-label={`${p.name} memory`} />
          <span className="shrink-0 font-mono text-xs">{p.memory}</span>
        </div>
      </TableCell>
      <TableCell className="pr-4">
        <DropdownMenu>
          <Tip label="Pod actions">
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${p.name}`}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
          </Tip>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel className="truncate font-mono text-xs">{p.name}</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => toast.info("Opens the last 500 log lines", { description: p.name })}>
              <FileText /> Logs
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {p.role === "worker" && (
              <DropdownMenuItem
                disabled={readOnly || draining}
                onSelect={() =>
                  onConfirm({
                    title: "Drain this worker?",
                    body: (
                      <>
                        <p>
                          <span className="font-mono text-xs">{p.name}</span> stops taking new jobs, finishes the ones it's running, then exits. Kubernetes starts a fresh pod in its place.
                        </p>
                        <p>Queued reviews go to the other workers.</p>
                      </>
                    ),
                    action: "Drain worker",
                    icon: <ArrowDownToLine />,
                    done: "Draining worker",
                    doneDetail: `${p.name} · ${p.note ?? ""}`,
                    onConfirm: onDrain,
                  })
                }
              >
                <ArrowDownToLine /> Drain worker
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              variant="destructive"
              disabled={readOnly}
              onSelect={() =>
                onConfirm({
                  title: "Restart this pod?",
                  body: (
                    <>
                      <p>
                        corev deletes <span className="font-mono text-xs">{p.name}</span> and its Deployment starts a new one.
                      </p>
                      <p>{p.role === "worker" ? "Reviews running on it stop and go back to the queue. Drain the worker instead to let them finish." : "Open pages reconnect to another web pod."}</p>
                    </>
                  ),
                  action: "Restart pod",
                  icon: <RotateCw />,
                  destructive: true,
                  done: "Pod deleted",
                  doneDetail: "Kubernetes is starting a replacement.",
                })
              }
            >
              <RotateCw /> Restart pod
            </DropdownMenuItem>
            {readOnly && (
              <DropdownMenuLabel className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
                <Lock className="size-3.5" /> Read-only: no ServiceAccount
              </DropdownMenuLabel>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  );
}
