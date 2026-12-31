// System → Maintenance: drain, compact the databases, prune old logs, and /metrics.
// Built from the mockup's system/maintenance.tsx.
import type { InstanceInfo, MaintenanceResult, PerTenant, UpdateInfo } from "@shared/connections";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Activity, Check, CircleArrowUp, CircleCheck, CirclePause, CloudOff, Eraser, Hammer, Hourglass, Minimize2, RefreshCw, ScrollText, Stethoscope } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { UpdateCommand, updateKey, useUpdate } from "@/app/update-notice";
import { Code, Kv } from "@/components/kit";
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ago, api } from "@/lib/client";
import { fmtBytes } from "./format";
import { ActionRow, Section } from "./parts";
import { databaseKey, infoKey, useInfo } from "./queries";

type Job = "vacuum" | "prune";

const failedNote = (tenants: PerTenant<unknown>[]) => {
  const bad = tenants.filter((t) => t.error);
  return bad.length ? ` ${bad.length} couldn't run: ${bad.map((t) => t.name).join(", ")}.` : "";
};

export function MaintenanceTab({ onDatabase, error }: { onDatabase: () => void; error: (e: Error) => React.ReactNode }) {
  const info = useInfo();
  const meta = useMeta();
  const qc = useQueryClient();
  const enterprise = meta?.edition === "enterprise";
  const word = meta?.tenant_word ?? "workspace";
  const [confirm, setConfirm] = useState<Job | null>(null);
  const [days, setDays] = useState("30");

  const drain = useMutation({
    mutationFn: (on: boolean) => api<{ drain: InstanceInfo["drain"] }>("/api/instance/system/drain", { method: "POST", body: { on } }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: infoKey });
      toast.success(r.drain ? "Draining" : "Draining stopped", { description: r.drain ? "New reviews are refused. Running ones finish." : "New reviews start again." });
    },
    onError: (e) => toast.error("Couldn't change draining", { description: e.message }),
  });
  const vacuum = useMutation({
    mutationFn: () => api<MaintenanceResult>("/api/instance/system/vacuum", { method: "POST" }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: databaseKey });
      await qc.invalidateQueries({ queryKey: infoKey });
      toast.success(r.freed_bytes ? `Freed ${fmtBytes(r.freed_bytes)}` : "Databases compacted", { description: `control.db and ${r.tenants.length} ${word} database${r.tenants.length === 1 ? "" : "s"}.${failedNote(r.tenants)}` });
    },
    onError: (e) => toast.error("Couldn't compact the databases", { description: e.message }),
  });
  const prune = useMutation({
    mutationFn: (d: number) => api<{ days: number; rows: number; tenants: PerTenant<{ rows: number }>[] }>("/api/instance/system/prune", { method: "POST", body: { days: d } }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: databaseKey });
      toast.success(r.rows ? `Removed ${r.rows.toLocaleString()} old log rows` : "Nothing old enough to remove", { description: `Older than ${r.days} days.${failedNote(r.tenants)}` });
    },
    onError: (e) => toast.error("Couldn't prune the logs", { description: e.message }),
  });

  if (info.error) return error(info.error);
  const i = info.data;
  const d = i?.drain ?? null;

  return (
    <div className="flex flex-col gap-4">
      <Section title="Drain" icon={<CirclePause />} description="Before a restart or an upgrade. Nothing is lost.">
        {!i ? (
          <Skeleton className="h-14" />
        ) : (
          <div className="space-y-4">
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="drain">Stop taking new reviews</FieldLabel>
                <FieldDescription>
                  New reviews, from people, triggers and chat, are refused in every {word}. Queued and running ones finish. Turns off by itself when corev restarts.
                </FieldDescription>
              </FieldContent>
              <Switch id="drain" checked={!!d} disabled={drain.isPending} onCheckedChange={(v) => drain.mutate(v)} />
            </Field>
            {d && (
              <Alert>
                {d.jobs ? <Hourglass /> : <CircleCheck />}
                <AlertTitle>{d.jobs ? `Draining: ${d.jobs} review${d.jobs === 1 ? "" : "s"} still queued or running` : "Drained: nothing is running"}</AlertTitle>
                <AlertDescription>
                  {d.jobs ? "corev refuses new reviews until they finish and you restart it or turn draining off." : "It's safe to stop or restart corev now."} Started {ago(d.since)} by {d.by}.
                </AlertDescription>
              </Alert>
            )}
          </div>
        )}
      </Section>

      <UpdatesSection error={error} />

      <Section
        title="Housekeeping"
        icon={<Hammer />}
        footer={
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Check className="size-3.5 shrink-0" />
            {enterprise ? "Every action here goes in the instance audit log." : "Each action goes in the instance audit log."}
          </p>
        }
      >
        <div className="divide-y">
          <ActionRow icon={<Minimize2 />} title="Compact the databases" detail={`Folds the write-ahead log back in and rebuilds control.db and every ${word}'s database. Writes wait a moment while it runs.`}>
            <Button size="sm" variant="outline" disabled={vacuum.isPending} onClick={() => setConfirm("vacuum")}>
              {vacuum.isPending ? <Spinner data-icon="inline-start" /> : <Minimize2 data-icon="inline-start" />} Compact
            </Button>
          </ActionRow>
          <ActionRow icon={<Eraser />} title="Prune old logs" detail="Trigger history, webhook ids, CI check history, alert delivery and MCP call logs. Reviews, findings, memory and audit logs stay.">
            <Select value={days} onValueChange={setDays}>
              <SelectTrigger size="sm" className="w-32" aria-label="Prune logs older than">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["7", "30", "90", "365"].map((n) => (
                  <SelectItem key={n} value={n}>
                    <ScrollText /> {n} days
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" disabled={prune.isPending} onClick={() => setConfirm("prune")}>
              {prune.isPending ? <Spinner data-icon="inline-start" /> : <Eraser data-icon="inline-start" />} Prune
            </Button>
          </ActionRow>
          <ActionRow icon={<Stethoscope />} title="Check the database files" detail="Runs SQLite's quick_check on every file.">
            <Button size="sm" variant="outline" onClick={onDatabase}>
              <Stethoscope data-icon="inline-start" /> Open Database
            </Button>
          </ActionRow>
        </div>
      </Section>

      <MetricsSection info={i} />

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === "vacuum" ? "Compact the databases?" : `Prune logs older than ${days} days?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "vacuum"
                ? `corev starts each ${word}'s worker if it isn't running and rebuilds its file. On big databases this takes a while and needs free disk space about the size of the largest file.`
                : "The rows are deleted for good. Reviews, findings, memory, settings and audit logs aren't touched."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            {confirm === "vacuum" ? (
              <AlertDialogAction onClick={() => vacuum.mutate()}>
                <Minimize2 /> Compact
              </AlertDialogAction>
            ) : (
              <AlertDialogAction variant="destructive" onClick={() => prune.mutate(Number(days))}>
                <Eraser /> Prune
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function UpdatesSection({ error }: { error: (e: Error) => React.ReactNode }) {
  const q = useUpdate();
  const qc = useQueryClient();
  const set = (r: UpdateInfo) => qc.setQueryData(updateKey, r);
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api<UpdateInfo>("/api/instance/update", { method: "PUT", body: { enabled } }),
    onSuccess: set,
    onError: (e) => toast.error("Couldn't change update checks", { description: e.message }),
  });
  const check = useMutation({
    mutationFn: () => api<UpdateInfo>("/api/instance/update/check", { method: "POST" }),
    onSuccess: set,
    onError: (e) => toast.error("Couldn't check for updates", { description: e.message }),
  });
  if (q.error) return error(q.error);
  const u = q.data;
  const busy = toggle.isPending || check.isPending;
  const status = !u
    ? null
    : u.locked === "source"
      ? "This corev is built from source, so it doesn't check. Update it with git."
      : u.locked === "env"
        ? "Turned off by COREV_UPDATE_URL on the server."
        : !u.enabled
          ? "Off. corev asks nobody about new versions."
          : u.available
            ? `corev ${u.available.version} is ${u.available.security ? "a security update" : "available"}.`
            : u.checked_at
              ? "No newer version found."
              : "Not checked yet.";
  return (
    <Section
      title="Updates"
      icon={<CircleArrowUp />}
      description={u ? `This is corev ${u.current}. It never updates itself, and old versions keep working.` : undefined}
      action={
        u?.enabled && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => check.mutate()}>
            {check.isPending ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />} Check now
          </Button>
        )
      }
    >
      {!u ? (
        <Skeleton className="h-14" />
      ) : (
        <div className="space-y-4">
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="updates">Tell me about new versions</FieldLabel>
              <FieldDescription>
                corev asks {u.host ?? "the release server"} for the newest release when it starts and once a day. The request says nothing about this install.
              </FieldDescription>
            </FieldContent>
            <Switch id="updates" checked={u.enabled} disabled={busy || !!u.locked} onCheckedChange={(v) => toggle.mutate(v)} />
          </Field>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="flex items-center gap-1.5">
              {u.available ? <CircleArrowUp className="size-4 text-primary" /> : u.enabled ? <CircleCheck className="size-4 text-muted-foreground" /> : <CirclePause className="size-4 text-muted-foreground" />} {status}
            </span>
            {u.enabled && u.checked_at && <span className="text-xs text-muted-foreground">Checked {ago(u.checked_at)}</span>}
            {u.available?.url && (
              <a href={u.available.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs underline underline-offset-3">
                <ScrollText className="size-3.5" /> Release notes
              </a>
            )}
          </div>
          {u.enabled && u.error && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <CloudOff className="size-3.5 shrink-0" /> The last check of {u.host} didn't work: {u.error}. corev tries again tomorrow.
            </p>
          )}
          {u.available && <UpdateCommand install={u.available.install} />}
        </div>
      )}
    </Section>
  );
}

function MetricsSection({ info }: { info?: InstanceInfo }) {
  const m = info?.metrics;
  const guard = !m ? "" : m.token && m.allow ? "a bearer token and an address allowlist" : m.token ? "a bearer token" : m.allow ? "an address allowlist" : info?.edition === "enterprise" ? "nothing yet: scrapes are refused" : "this machine only";
  return (
    <Section
      title="Prometheus metrics"
      icon={<Activity />}
      description="Reviews, durations, tokens and cost, workers, queue depth, HTTP requests and alert deliveries at /metrics."
      action={
        m && (
          <Badge variant={m.enabled ? "secondary" : "outline"}>
            {m.enabled ? <CircleCheck /> : <CirclePause />} {m.enabled ? "On" : "Off"}
          </Badge>
        )
      }
    >
      {!m ? (
        <Skeleton className="h-20" />
      ) : (
        <div className="divide-y">
          <Kv k="Turn on">
            <Code>COREV_METRICS=1</Code>
          </Kv>
          <Kv k="Who may read">{m.enabled ? guard : <span className="text-muted-foreground">set COREV_METRICS_TOKEN or COREV_METRICS_ALLOW</span>}</Kv>
          <Kv k="Org names">
            {m.tenant_labels ? (
              <span>
                labelled per {info?.edition === "enterprise" ? "organization" : "workspace"} (<Code>COREV_METRICS_TENANTS=1</Code>)
              </span>
            ) : (
              <span className="text-muted-foreground">never in metrics, unless COREV_METRICS_TENANTS=1</span>
            )}
          </Kv>
        </div>
      )}
    </Section>
  );
}
