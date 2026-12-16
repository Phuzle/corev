import type { SessionView } from "@shared/signin";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { cn } from "cn";
import { FilterX, Globe, KeyRound, LogOut, Monitor, MonitorSmartphone, RefreshCw, SearchX, Smartphone, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows, useBulk, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ago, api } from "@/lib/client";
import { METHOD_NAMES } from "./api";

// My sessions: every browser signed in as me, with where and how it signed in. Ending one
// signs that browser out at its next request.

const KEY = ["auth", "sessions"];
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const mobile = (d: string) => /iphone|ipad|android|mobile/i.test(d);
const deviceOf = (s: SessionView) => (mobile(s.device) ? "mobile" : "desktop");
const methodName = (m: string) => METHOD_NAMES[m] ?? m ?? "unknown";
const BRANDS: Record<string, BrandId> = { github: "github", gitlab: "gitlab", slack: "slack" };

function MethodIcon({ method, className }: { method: string; className?: string }) {
  return <BrandIcon brand={BRANDS[method]} tone="mono" fallback={KeyRound} className={className} />;
}

export default function Page() {
  const ws = useParams({ from: "/w/$ws" }).ws;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => api<SessionView[]>("/api/auth/sessions") });
  const bulk = useBulk(ws);
  const [confirm, setConfirm] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [methodF, setMethodF] = useUrlList("method");
  const [deviceF, setDeviceF] = useUrlList("device");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("account-sessions", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "last", dir: "asc" });
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/api/auth/sessions/${id}`, { method: "DELETE" }),
    onSuccess: (_r, id) => {
      qc.setQueryData<SessionView[]>(KEY, (l) => l?.filter((s) => s.id !== id));
      toast.success("Session ended");
    },
    onError: (e) => toast.error("Couldn't end the session", { description: e.message }),
  });
  const others = useMutation({
    mutationFn: () => api<{ revoked: number }>("/api/auth/sessions/revoke-others", { body: {} }),
    onSuccess: (r) => {
      qc.setQueryData<SessionView[]>(KEY, (l) => l?.filter((s) => s.current));
      toast.success(r.revoked ? `Signed out ${plural(r.revoked, "other session")}` : "No other sessions");
      setConfirm(false);
    },
    onError: (e) => toast.error("Couldn't sign out the other sessions", { description: e.message }),
  });

  const all = q.data ?? [];
  const rest = all.filter((s) => !s.current).length;
  const shown = all.filter((s) => (!methodF.length || methodF.includes(s.method)) && (!deviceF.length || deviceF.includes(deviceOf(s))));
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((s) => s.id));
  const picked = shown.filter((s) => selected.has(s.id));
  // This browser's session ends by signing out, not here (the server refuses it).
  const toEnd = picked.filter((s) => !s.current);
  const filtered = !!(methodF.length || deviceF.length);
  const endAll = () =>
    void bulk
      .run(toEnd, (s) => api(`/api/auth/sessions/${s.id}`, { method: "DELETE" }), { done: (n) => `Ended ${plural(n, "session")}`, name: (s) => s.device })
      .then(() => {
        void qc.invalidateQueries({ queryKey: KEY });
        clear();
        setConfirmEnd(false);
      });

  const methodCount = countBy(all, (s) => s.method);
  const methodOpts: FilterOption[] = [...methodCount].map(([m, n]) => ({ value: m, label: methodName(m), icon: <MethodIcon method={m} />, count: n }));
  const deviceCount = countBy(all, deviceOf);
  const deviceOpts: FilterOption[] = [
    { value: "desktop", label: "Computer", icon: <Monitor />, count: deviceCount.get("desktop") ?? 0 },
    { value: "mobile", label: "Phone or tablet", icon: <Smartphone />, count: deviceCount.get("mobile") ?? 0 },
  ];

  const device = (s: SessionView) => {
    const Icon = mobile(s.device) ? Smartphone : Monitor;
    return (
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
          <Icon className="size-4 text-muted-foreground" aria-hidden />
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium">{s.device}</span>
          {s.current && <Badge variant="secondary">This browser</Badge>}
        </div>
      </div>
    );
  };
  const lastUsed = (s: SessionView) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0}>{s.current ? "active now" : `last used ${ago(s.last_seen)}`}</span>
      </TooltipTrigger>
      <TooltipContent>
        Signed in {when(s.created_at)} · ends {when(s.expires_at)} at the latest
      </TooltipContent>
    </Tooltip>
  );
  const method = (s: SessionView) => (
    <span className="inline-flex items-center gap-1.5">
      <MethodIcon method={s.method} className="size-3.5" /> {methodName(s.method)}
    </span>
  );
  const ip = (s: SessionView) =>
    s.ip ? (
      <span className="inline-flex items-center gap-1 font-mono">
        <Globe className="size-3" aria-hidden /> {s.ip}
      </span>
    ) : (
      "—"
    );
  const end = (s: SessionView) =>
    !s.current && (
      <Button variant="ghost" size="sm" disabled={revoke.isPending && revoke.variables === s.id} onClick={() => revoke.mutate(s.id)} aria-label={`End the session on ${s.device}`}>
        {revoke.isPending && revoke.variables === s.id ? <Spinner /> : <X />}
        <span className="hidden sm:inline">End</span>
      </Button>
    );

  const columns: Column<SessionView>[] = [
    { id: "device", header: "Device", sortValue: (s) => s.device, className: "w-full max-w-0", cell: device },
    { id: "method", header: "Signed in with", hideBelow: "@xl", sortValue: (s) => methodName(s.method), className: "text-muted-foreground", cell: method },
    { id: "ip", header: "IP", hideBelow: "@2xl", sortValue: (s) => s.ip, className: "text-xs text-muted-foreground", cell: ip },
    { id: "last", header: "Last used", sortValue: (s) => (s.current ? Number.NEGATIVE_INFINITY : -s.last_seen), className: "text-muted-foreground", cell: lastUsed },
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: end },
  ];

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="My sessions"
        description="Browsers signed in as you. End any you don't recognise, then check the sign-in methods on your accounts."
        actions={
          <>
            <Button variant="ghost" size="icon-sm" aria-label="Refresh" onClick={() => q.refetch()} disabled={q.isFetching}>
              <RefreshCw className={q.isFetching ? "animate-spin" : undefined} />
            </Button>
            <Button variant="outline" size="sm" disabled={rest === 0} onClick={() => setConfirm(true)}>
              <LogOut /> Sign out other sessions
            </Button>
          </>
        }
      />

      {q.data && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <MultiSelectFilter label="Signed in with" icon={KeyRound} options={methodOpts} value={methodF} onChange={setMethodF} />
          <MultiSelectFilter label="Device" icon={MonitorSmartphone} options={deviceOpts} value={deviceF} onChange={setDeviceF} />
          {filtered && (
            <Button size="sm" variant="ghost" className="h-8" onClick={() => clearUrl(["method", "device"])}>
              Reset
            </Button>
          )}
          <div className="flex items-center gap-2 sm:ml-auto">
            <span className="text-xs text-muted-foreground tabular-nums">
              {shown.length} of {all.length}
            </span>
            {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
            <ViewToggle value={view} onChange={setView} />
          </div>
        </div>
      )}

      {q.error && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>Couldn't load your sessions</AlertTitle>
          <AlertDescription>{q.error.message}</AlertDescription>
        </Alert>
      )}
      {q.isLoading && (
        <Card className="gap-0 divide-y overflow-hidden p-0" aria-busy>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-3">
              <Skeleton className="size-9 rounded-lg" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-64" />
              </div>
            </div>
          ))}
        </Card>
      )}
      {q.data &&
        (shown.length === 0 ? (
          <Card>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SearchX />
                </EmptyMedia>
                <EmptyTitle>No sessions match</EmptyTitle>
                <EmptyDescription>Try another sign-in method or device.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" size="sm" onClick={() => clearUrl(["method", "device"])}>
                  <FilterX /> Clear filters
                </Button>
              </EmptyContent>
            </Empty>
          </Card>
        ) : view === "table" ? (
          <Card className="gap-0 py-0">
            <DataTable label="Sessions" rows={shown} columns={columns} rowId={(s) => s.id} rowLabel={(s) => s.device} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
          </Card>
        ) : (
          <CardGrid className="2xl:grid-cols-2">
            {sortRows(shown, columns, sort).map((s) => (
              <Card key={s.id} size="sm" className={cn("min-w-0", selected.has(s.id) && "border-primary ring-1 ring-primary/30")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2.5">
                    {!s.current && <CardCheck checked={selected.has(s.id)} onChange={(v) => toggle(s.id, v)} label={s.device} />}
                    {device(s)}
                  </CardTitle>
                  <CardAction>{end(s)}</CardAction>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {method(s)}
                  {s.ip && ip(s)}
                  {lastUsed(s)}
                </CardContent>
              </Card>
            ))}
          </CardGrid>
        ))}

      <BulkBar count={picked.length} onClear={clear}>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!toEnd.length || bulk.pending} onClick={() => setConfirmEnd(true)}>
          {bulk.pending ? <Spinner /> : <LogOut />} End{toEnd.length < picked.length ? ` (${toEnd.length})` : ""}
        </Button>
      </BulkBar>
      <ConfirmBulk open={confirmEnd} onOpenChange={setConfirmEnd} title={`End ${plural(toEnd.length, "session")}?`} confirm="End sessions" onConfirm={endAll}>
        Those browsers are signed out at their next request. This browser stays signed in.
      </ConfirmBulk>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out {plural(rest, "other session")}?</AlertDialogTitle>
            <AlertDialogDescription>Every browser but this one is signed out at its next request. This one stays signed in.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={others.isPending}
              onClick={(e) => {
                e.preventDefault();
                others.mutate();
              }}
            >
              {others.isPending ? <Spinner /> : <LogOut />} Sign out others
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
