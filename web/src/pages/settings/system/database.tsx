// System → Database: the stores as a collection (check, compact and prune them one by one or in
// bulk): SQLite files, or schemas on PostgreSQL. Built from the mockup's system/database.tsx (Sqlite).
import type { InstanceDatabase, MaintenanceResult, PerTenant, TenantDbCheck } from "@shared/connections";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, CircleDashed, Database, DatabaseZap, Eraser, KeyRound, Lock, Minimize2, ScrollText, Stethoscope, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { BrandIcon } from "@/components/brand-icon";
import { type Column, DataTable } from "@/components/data/data-table";
import { MultiSelectFilter } from "@/components/data/multi-select-filter";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Code, Kv } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/client";
import { fmtBytes } from "./format";
import { Section } from "./parts";
import { databaseKey, infoKey, useDatabase } from "./queries";

type Health = "ok" | "problem" | "unchecked";

interface FileRow {
  id: string;
  name: string;
  path: string;
  bytes: number;
  health: Health;
  detail?: string;
  schema?: number;
  freed?: number;
  login: Login;
}

type Login = InstanceDatabase["tenants"][number]["login"];

/** PostgreSQL: whether the worker signs in with a role that reaches only its schema, or with corev's own login. */
function LoginMark({ login, word }: { login: Login; word: string }) {
  const [Icon, label, tip] = !login
    ? [CircleDashed, "Not started", `Set when this ${word}'s worker first starts.`]
    : login.mode === "own"
      ? [KeyRound, "Own", `Its worker signs in as a role that can use only this ${word}'s schema.`]
      : [Users, "Shared", `Its worker uses corev's own login, which can read every schema. The server refused a separate role: ${login.reason}`];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="inline-flex items-center gap-1.5 rounded-sm text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Icon className={login?.mode === "own" ? "size-4 text-emerald-600 dark:text-emerald-400" : login ? "size-4 text-amber-600 dark:text-amber-400" : "size-4 text-muted-foreground"} /> {label}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{tip}</TooltipContent>
    </Tooltip>
  );
}

const HEALTH: { value: Health; label: string; icon: React.ReactNode }[] = [
  { value: "ok", label: "OK", icon: <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" /> },
  { value: "problem", label: "Problem", icon: <CircleAlert className="size-4 text-destructive" /> },
  { value: "unchecked", label: "Not checked", icon: <CircleDashed className="size-4 text-muted-foreground" /> },
];
const healthOf = (h: Health) => HEALTH.find((x) => x.value === h)!;

export function DatabaseTab({ error }: { error: (e: Error) => React.ReactNode }) {
  const db = useDatabase();
  const meta = useMeta();
  const qc = useQueryClient();
  const word = meta?.tenant_word ?? "workspace";
  const personal = meta?.edition !== "enterprise";
  const [view, setView] = useViewMode("system-databases", "table");
  const [health, setHealth] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [days, setDays] = useState("30");
  // Results of this visit's checks and compactions, by workspace id.
  const [checks, setChecks] = useState<{ control?: boolean; tenants: Map<string, PerTenant<TenantDbCheck>> }>({ tenants: new Map() });
  const [freed, setFreed] = useState<Map<string, number>>(new Map());

  // On PostgreSQL each store is a schema, and control.db is the control schema.
  const pg = db.data?.backend === "postgres";
  const unit = pg ? "schema" : "file";
  const controlName = pg ? (db.data?.control.path ?? "control") : "control.db";
  const names = (ids: string[] | undefined) => (ids ? `${ids.length} ${word}${ids.length === 1 ? "" : "s"}` : `every ${word}`);
  const failed = (t: PerTenant<unknown>[]) => t.filter((x) => x.error).map((x) => x.name);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: databaseKey }), qc.invalidateQueries({ queryKey: infoKey })]);

  const check = useMutation({
    mutationFn: (tenants?: string[]) => api<{ ok: boolean; control: string[]; tenants: PerTenant<TenantDbCheck>[] }>("/api/instance/system/check", { method: "POST", body: { tenants } }),
    onSuccess: (r, tenants) => {
      setChecks((c) => ({ control: r.control.join() === "ok", tenants: new Map([...c.tenants, ...r.tenants.map((t) => [t.tenant, t] as const)]) }));
      if (r.ok) toast.success(`All ${unit}s OK`, { description: `The check passed on ${controlName} and ${names(tenants)}.` });
      else toast.error(`Some ${unit}s need attention`, { description: [r.control.join() !== "ok" ? controlName : "", ...r.tenants.filter((t) => t.error || !t.result?.ok).map((t) => t.name)].filter(Boolean).join(", ") });
    },
    onError: (e) => toast.error(`Couldn't check the ${unit}s`, { description: e.message }),
  });
  const vacuum = useMutation({
    mutationFn: (tenants?: string[]) => api<MaintenanceResult>("/api/instance/system/vacuum", { method: "POST", body: { tenants } }),
    onSuccess: async (r, tenants) => {
      setFreed((f) => new Map([...f, ...r.tenants.filter((t) => t.result).map((t) => [t.tenant, Math.max(0, t.result!.before - t.result!.after)] as const)]));
      await refresh();
      const bad = failed(r.tenants);
      toast.success(r.freed_bytes ? `Freed ${fmtBytes(r.freed_bytes)}` : "Compacted", { description: `${controlName} and ${names(tenants)}.${bad.length ? ` Couldn't run in ${bad.join(", ")}.` : ""}` });
    },
    onError: (e) => toast.error("Couldn't compact", { description: e.message }),
  });
  const prune = useMutation({
    mutationFn: (tenants: string[]) => api<{ days: number; rows: number; tenants: PerTenant<{ rows: number }>[] }>("/api/instance/system/prune", { method: "POST", body: { tenants, days: Number(days) } }),
    onSuccess: async (r, tenants) => {
      await refresh();
      const bad = failed(r.tenants);
      toast.success(r.rows ? `Removed ${r.rows.toLocaleString()} old log rows` : "Nothing old enough to remove", { description: `Older than ${r.days} days, in ${names(tenants)}.${bad.length ? ` Couldn't run in ${bad.join(", ")}.` : ""}` });
    },
    onError: (e) => toast.error("Couldn't prune the logs", { description: e.message }),
  });
  const busy = check.isPending || vacuum.isPending || prune.isPending;

  if (db.error) return error(db.error);
  const d = db.data;
  const all: FileRow[] = (d?.tenants ?? []).map((t) => {
    const c = checks.tenants.get(t.id);
    const ok = c && !c.error && c.result?.ok;
    return {
      id: t.id,
      name: t.name,
      path: t.path,
      bytes: t.bytes,
      health: !c ? "unchecked" : ok ? "ok" : "problem",
      detail: c?.error ?? (c?.result && !c.result.ok ? c.result.messages[0] : undefined),
      schema: c?.result?.schema,
      freed: freed.get(t.id),
      login: t.login,
    };
  });
  const rows = health.length ? all.filter((r) => health.includes(r.health)) : all;
  const picked = [...selected].filter((id) => all.some((r) => r.id === id));

  const columns: Column<FileRow>[] = [
    {
      id: "name",
      header: word[0]!.toUpperCase() + word.slice(1),
      sortValue: (r) => r.name,
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate">{r.name}</span>
          <span className="block max-w-[28rem] truncate font-mono text-xs text-muted-foreground" title={r.path}>
            {r.path}
          </span>
        </span>
      ),
    },
    {
      id: "health",
      header: "Check",
      sortValue: (r) => r.health,
      cell: (r) => (
        <span className="flex items-center gap-1.5 text-xs" title={r.detail}>
          {healthOf(r.health).icon} {r.detail ?? healthOf(r.health).label}
        </span>
      ),
    },
    ...(pg ? [{ id: "login", header: "Login", sortValue: (r: FileRow) => r.login?.mode ?? "", cell: (r: FileRow) => <LoginMark login={r.login} word={word} /> }] : []),
    { id: "schema", header: "Schema", align: "right", sortValue: (r) => r.schema ?? null, cell: (r) => <span className="tabular-nums text-muted-foreground">{r.schema ?? "—"}</span>, hideBelow: "@2xl" },
    { id: "freed", header: "Freed", align: "right", sortValue: (r) => r.freed ?? null, cell: (r) => <span className="tabular-nums text-muted-foreground">{r.freed === undefined ? "—" : fmtBytes(r.freed)}</span>, hideBelow: "@xl" },
    { id: "bytes", header: "Size", align: "right", sortValue: (r) => r.bytes, cell: (r) => <span className="tabular-nums">{fmtBytes(r.bytes)}</span> },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Section
        title={pg ? "PostgreSQL" : "SQLite"}
        icon={<BrandIcon brand={pg ? "postgresql" : "sqlite"} />}
        description={!d ? "Loading…" : pg ? `${d.version} · one schema per ${word} plus ${controlName}` : `${d.version} · journal ${d.journal_mode} · one file per ${word} plus control.db`}
        action={<ViewToggle value={view} onChange={setView} />}
        footer={
          <>
            <Button size="sm" disabled={busy || !d} onClick={() => check.mutate(undefined)}>
              {check.isPending ? <Spinner data-icon="inline-start" /> : <Stethoscope data-icon="inline-start" />} Check all {unit}s
            </Button>
            <p className="text-xs text-muted-foreground">Select {word}s to check, compact or prune only those.</p>
          </>
        }
      >
        {!d ? (
          <div className="space-y-2">
            {[0, 1, 2].map((n) => (
              <Skeleton key={n} className="h-9" />
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="divide-y rounded-lg border px-3">
              <Kv k={controlName}>
                <span className="flex items-center gap-2">
                  {checks.control === undefined ? <Database className="size-4 text-muted-foreground" /> : healthOf(checks.control ? "ok" : "problem").icon}
                  <span className="tabular-nums">{fmtBytes(d.control.bytes)}</span>
                  <span className="text-muted-foreground">· schema {d.control.schema}</span>
                </span>
              </Kv>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <MultiSelectFilter label="Check" icon={Stethoscope} options={HEALTH.map((h) => ({ value: h.value, label: h.label, icon: h.icon, count: all.filter((r) => r.health === h.value).length }))} value={health} onChange={setHealth} />
            </div>

            {view === "table" ? (
              <div className="-mx-4 overflow-x-auto sm:mx-0 sm:rounded-lg sm:border">
                <DataTable label={`${word} databases`} rows={rows} columns={columns} rowId={(r) => r.id} selected={selected} onSelectedChange={setSelected} defaultSort={{ id: "name", dir: "asc" }} empty={`No ${unit}s match.`} />
              </div>
            ) : !rows.length ? (
              <p className="text-sm text-muted-foreground">No {unit}s match.</p>
            ) : (
              <CardGrid>
                {rows.map((r) => (
                  <Card key={r.id} size="sm" className="min-w-0" data-state={selected.has(r.id) ? "selected" : undefined}>
                    <CardHeader>
                      <CardTitle className="flex min-w-0 items-center gap-2">
                        <Checkbox
                          checked={selected.has(r.id)}
                          onCheckedChange={(v) => {
                            const next = new Set(selected);
                            if (v === true) next.add(r.id);
                            else next.delete(r.id);
                            setSelected(next);
                          }}
                          aria-label={`Select ${r.name}`}
                        />
                        <Database className="size-4 shrink-0 text-muted-foreground" />
                        <span className="truncate">{r.name}</span>
                      </CardTitle>
                      <CardDescription className="truncate font-mono text-xs" title={r.path}>
                        {r.path}
                      </CardDescription>
                      <CardAction className="text-sm tabular-nums">{fmtBytes(r.bytes)}</CardAction>
                    </CardHeader>
                    <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        {healthOf(r.health).icon} {r.detail ?? healthOf(r.health).label}
                      </span>
                      {pg && <LoginMark login={r.login} word={word} />}
                      {r.schema !== undefined && <span>schema {r.schema}</span>}
                      {r.freed !== undefined && <span>freed {fmtBytes(r.freed)}</span>}
                    </CardContent>
                  </Card>
                ))}
              </CardGrid>
            )}

            <div className="divide-y">
              <Kv k="Migrations">
                <span className="text-muted-foreground">
                  corev applies them at startup, and each {word}'s before its worker starts.
                </span>
              </Kv>
            </div>
          </div>
        )}
      </Section>

      <BulkBar count={picked.length} onClear={() => setSelected(new Set())} noun={picked.length === 1 ? "database" : "databases"}>
        <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={busy} onClick={() => check.mutate(picked)}>
          {check.isPending ? <Spinner data-icon="inline-start" /> : <Stethoscope data-icon="inline-start" />} Check
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={busy} onClick={() => vacuum.mutate(picked)}>
          {vacuum.isPending ? <Spinner data-icon="inline-start" /> : <Minimize2 data-icon="inline-start" />} Compact
        </Button>
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger size="sm" className="h-7 w-28 rounded-full" aria-label="Prune logs older than">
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
        <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={busy} onClick={() => prune.mutate(picked)}>
          {prune.isPending ? <Spinner data-icon="inline-start" /> : <Eraser data-icon="inline-start" />} Prune logs
        </Button>
      </BulkBar>

      {pg ? null : personal ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Lock className="mt-0.5 size-4 shrink-0" /> SQLite is all a single person needs. PostgreSQL is for teams running several web or worker processes.
        </p>
      ) : (
        <Section title="PostgreSQL" icon={<BrandIcon brand="postgresql" />} description="Needed for more than one web or worker process.">
          <Empty className="border border-dashed py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <DatabaseZap />
              </EmptyMedia>
              <EmptyTitle>Not set up</EmptyTitle>
              <EmptyDescription>
                corev uses SQLite here. To move, stop corev, run <Code>corev db migrate --from=sqlite</Code> with <Code>COREV_DATABASE_URL</Code> set, and start it with the same variable.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Section>
      )}
    </div>
  );
}
