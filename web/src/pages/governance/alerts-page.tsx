import type { AlertCatalog, AlertChannelItem, AlertDelivery, AlertDeliveryDetail, AlertSeverity, AlertSubscriptionItem, AlertSubscriptionWrite, AlertTestResult, EmailSettings } from "@shared/governance";
import { Bell, BellOff, BellRing, Bot, Braces, CheckCircle2, CircleDashed, CircleX, Clock, GitPullRequest, Info, KeyRound, Layers, ListOrdered, type LucideIcon, Mail, MoreHorizontal, OctagonAlert, Pencil, Plus, Radio, RefreshCw, ScrollText, Send, Server, ShieldCheck, Trash2, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/kit";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ago, api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { plural, TYPE_LABEL, useWs } from "./hooks";
import { ChannelDialog, ChannelIcon, ChannelTile } from "./channels";
import { LoadError, RowsSkeleton, Tip } from "./lib";

// Alerts: channels (where messages go), subscriptions (which events go to which
// channel) and the delivery log. Channel secrets (URLs, signing keys, header
// values) are write-only: the API says whether each is set, never what it is.

const GROUP_ICON: Record<string, LucideIcon> = { auth: KeyRound, agents: Bot, review: GitPullRequest, limits: ShieldCheck, system: Server };
const SEVERITY: { value: AlertSeverity; label: string; icon: LucideIcon; className: string }[] = [
  { value: "info", label: "Info or above", icon: Info, className: "text-sky-600 dark:text-sky-400" },
  { value: "warning", label: "Warning or above", icon: TriangleAlert, className: "text-amber-600 dark:text-amber-400" },
  { value: "critical", label: "Critical only", icon: OctagonAlert, className: "text-destructive" },
];

function StatusBadge({ status }: { status: "sent" | "failed" | "retrying" | "pending" }) {
  if (status === "sent")
    return (
      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 /> Delivered
      </Badge>
    );
  if (status === "retrying" || status === "pending")
    return (
      <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
        <RefreshCw /> Retrying
      </Badge>
    );
  return (
    <Badge variant="destructive">
      <CircleX /> Failed
    </Badge>
  );
}

const when = (at: string | number) => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

// ───────────────────────── data ─────────────────────────

function useAlerts(ws: string) {
  const catalog = useWsQuery<AlertCatalog>(ws, "/alerts/catalog", { key: ["alerts", "catalog"], staleTime: Infinity });
  const channels = useWsQuery<AlertChannelItem[]>(ws, "/alerts/channels", { key: ["alerts", "channels"] });
  const subs = useWsQuery<AlertSubscriptionItem[]>(ws, "/alerts/subscriptions", { key: ["alerts", "subscriptions"] });
  const log = useWsQuery<AlertDelivery[]>(ws, "/alerts/log?limit=200", {
    key: ["alerts", "log"],
    // Keep the log moving while something is still being retried.
    refetchInterval: (q) => ((q.state.data as AlertDelivery[] | undefined)?.some((d) => d.status === "retrying") ? 5000 : false),
  });
  const label = (type: string) => (type === "test" ? "Test alert" : (catalog.data?.events.find((e) => e.type === type)?.label ?? type));
  return { catalog, channels, subs, log, label };
}

// ───────────────────────── subscription dialog ─────────────────────────

function SubscriptionDialog({ ws, open, onOpenChange, editing, catalog, channels, onAddChannel }: { ws: string; open: boolean; onOpenChange: (o: boolean) => void; editing: AlertSubscriptionItem | null; catalog: AlertCatalog; channels: AlertChannelItem[]; onAddChannel: () => void }) {
  const [events, setEvents] = useState<Set<string>>(new Set());
  const [channel, setChannel] = useState("");
  const [repos, setRepos] = useState("");
  const [severity, setSeverity] = useState("any");
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  if (open && shown !== (editing?.id ?? "new")) {
    setShown(editing?.id ?? "new");
    setEvents(new Set(editing?.events ?? []));
    setShowAll(false);
    setChannel(editing?.channel_id ?? channels[0]?.id ?? "");
    setRepos((editing?.filters.repos ?? []).join(", "));
    setSeverity(editing?.filters.min_severity ?? "any");
    setError("");
  }
  if (!open && shown !== null) setShown(null);

  const save = useWsMutation(ws, (w: AlertSubscriptionWrite) => (editing ? api(wsPath(ws, `/alerts/subscriptions/${editing.id}`), { method: "PUT", body: w }) : api(wsPath(ws, "/alerts/subscriptions"), { body: w })), {
    invalidate: [["alerts"]],
    silentError: true,
    onSuccess: () => {
      toast.success(editing ? "Subscription saved" : "Subscription created", { description: `${plural(events.size, "event")} → ${channels.find((c) => c.id === channel)?.name ?? "channel"}` });
      onOpenChange(false);
    },
    onError: (e) => setError(e.message),
  });

  // Events corev doesn't raise yet stay hidden unless asked for (or already picked).
  const hidden = catalog.events.filter((e) => !e.raised && !events.has(e.type)).length;
  const groups = catalog.groups.map((g) => ({ ...g, events: catalog.events.filter((e) => e.group === g.id && (showAll || e.raised || events.has(e.type))) })).filter((g) => g.events.length);
  const toggle = (type: string, on: boolean) => {
    const next = new Set(events);
    if (on) next.add(type);
    else next.delete(type);
    setEvents(next);
    setError("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit subscription" : "New subscription"}</DialogTitle>
          <DialogDescription>Pick events and the channel they go to.</DialogDescription>
        </DialogHeader>
        {channels.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Radio />
              </EmptyMedia>
              <EmptyTitle>Add a channel first</EmptyTitle>
              <EmptyDescription>A subscription sends events to a channel: a webhook, an email list or a chat app.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => (onOpenChange(false), onAddChannel())}>
                <Plus data-icon="inline-start" /> Add a channel
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <form
            id="sub-form"
            className="-mx-4 min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-1"
            onSubmit={(e) => {
              e.preventDefault();
              if (!events.size) return setError("Pick at least one event");
              save.mutate({
                channel_id: channel,
                events: [...events],
                filters: { repos: repos.split(/[,\s]+/).filter(Boolean), ...(severity !== "any" ? { min_severity: severity as AlertSeverity } : {}) },
                ...(editing ? {} : { enabled: true }),
              });
            }}
          >
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">Events {events.size > 0 && <span className="font-normal text-muted-foreground">· {events.size} selected</span>}</p>
                {(hidden > 0 || showAll) && (
                  <Label className="text-xs font-normal text-muted-foreground">
                    <Switch size="sm" checked={showAll} onCheckedChange={setShowAll} />
                    Show events corev doesn't raise yet
                  </Label>
                )}
              </div>
              {groups.map((g) => {
                const Icon = GROUP_ICON[g.id] ?? Bell;
                return (
                  <FieldSet key={g.id} className="gap-2">
                    <FieldLegend variant="label" className="mb-0 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Icon className="size-3.5" aria-hidden /> {g.label}
                    </FieldLegend>
                    <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
                      {g.events.map((ev) => (
                        <Label key={ev.type} htmlFor={`ev-${ev.type}`} className="items-start font-normal">
                          <Checkbox id={`ev-${ev.type}`} className="mt-px" checked={events.has(ev.type)} onCheckedChange={(v) => toggle(ev.type, v === true)} />
                          <span>
                            {ev.label}
                            {!ev.raised && <span className="block text-xs text-muted-foreground">Not raised in Personal yet</span>}
                          </span>
                        </Label>
                      ))}
                    </div>
                  </FieldSet>
                );
              })}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="sub-channel">Channel</FieldLabel>
                <Select value={channel} onValueChange={setChannel}>
                  <SelectTrigger id="sub-channel" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {channels.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        <ChannelIcon type={c.type} /> {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="sub-severity">Severity</FieldLabel>
                <Select value={severity} onValueChange={setSeverity}>
                  <SelectTrigger id="sub-severity" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="any">
                      <Layers /> Any severity
                    </SelectItem>
                    {SEVERITY.map((s) => (
                      <SelectItem key={s.value} value={s.value}>
                        <s.icon className={s.className} /> {s.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldDescription>The event's own severity, e.g. a critical finding is critical.</FieldDescription>
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="sub-repos">Repositories</FieldLabel>
              <Input id="sub-repos" className="font-mono text-xs" placeholder="Any repository · or acme/api, acme/*" value={repos} onChange={(e) => setRepos(e.target.value)} />
              <FieldDescription>Separate with commas; * matches any name. With a filter, events that aren't about a repo, like budgets, are skipped.</FieldDescription>
            </Field>
            {error && <FieldError>{error}</FieldError>}
          </form>
        )}
        {channels.length > 0 && (
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" form="sub-form" disabled={save.isPending}>
              {save.isPending ? <Spinner data-icon="inline-start" /> : editing ? <CheckCircle2 data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
              {editing ? "Save" : "Create subscription"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── delivery sheet ─────────────────────────

function DeliveryDetail({ ws, id, label, channel, onRetry, retrying }: { ws: string; id: string; label: (t: string) => string; channel?: AlertChannelItem; onRetry: () => void; retrying: boolean }) {
  const d = useWsQuery<AlertDeliveryDetail>(ws, `/alerts/deliveries/${encodeURIComponent(id)}`, { key: ["alerts", "delivery", id] });
  const latest = d.data?.attempts[0];
  const status = d.data?.job ? (d.data.job.status === "pending" ? "retrying" : d.data.job.status) : latest?.status;
  const event = d.data?.job?.event_type ?? latest?.event_type ?? "";
  return (
    <>
      <SheetHeader className="border-b">
        <div className="flex min-w-0 items-start gap-3 pr-8">
          {channel ? <ChannelTile type={channel.type} /> : <ChannelTile type="webhook" />}
          <div className="min-w-0 space-y-1">
            <SheetTitle className="flex flex-wrap items-center gap-2">
              {label(event)} {status && <StatusBadge status={status} />}
            </SheetTitle>
            <SheetDescription className="break-words">
              {channel ? `${channel.name} · ${channel.target}` : "Deleted channel"}
              {latest && ` · ${when(latest.at)}`}
            </SheetDescription>
          </div>
        </div>
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
        {d.error ? (
          <LoadError what="this delivery" error={d.error} onRetry={() => d.refetch()} />
        ) : !d.data ? (
          <RowsSkeleton rows={5} />
        ) : (
          <>
            {d.data.job ? (
              <section className="space-y-2">
                <h3 className="flex items-center gap-2 text-sm font-medium">
                  <Braces className="size-4 text-muted-foreground" aria-hidden /> Message {d.data.job.channel_type === "webhook" ? "(JSON body, signed when sent)" : `as built for ${TYPE_LABEL[d.data.job.channel_type]}`}
                </h3>
                <pre className="max-h-80 overflow-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed">{JSON.stringify(d.data.job.channel_type === "webhook" ? ((d.data.job.rendered as { body?: unknown }).body ?? d.data.job.rendered) : d.data.job.rendered, null, 2)}</pre>
              </section>
            ) : (
              <p className="text-sm text-muted-foreground">A test send: it isn't queued, so there's no stored message.</p>
            )}
            <section className="space-y-2">
              <h3 className="flex items-center gap-2 text-sm font-medium">
                <ListOrdered className="size-4 text-muted-foreground" aria-hidden /> Attempts
              </h3>
              <ol className="divide-y rounded-lg border">
                {[...d.data.attempts].reverse().map((a) => (
                  <li key={a.id} className="flex items-start gap-3 px-3 py-2 text-xs">
                    {a.status === "sent" ? <CheckCircle2 aria-label="Succeeded" className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <CircleX aria-label="Failed" className="size-4 shrink-0 text-destructive" />}
                    <span className="w-4 shrink-0 text-muted-foreground">{a.attempts}</span>
                    <span className="shrink-0 font-mono text-muted-foreground">{when(a.at)}</span>
                    <span className="min-w-0 break-words">{a.status === "sent" ? (a.response ?? "Delivered") : (a.last_error ?? "Failed")}</span>
                  </li>
                ))}
                {d.data.job?.next_at && (
                  <li className="flex items-center gap-3 px-3 py-2 text-xs text-muted-foreground">
                    <Clock className="size-4 shrink-0" aria-hidden />
                    <span className="w-4 shrink-0">{d.data.job.attempts + 1}</span>
                    <span className="shrink-0 font-mono">{when(d.data.job.next_at)}</span>
                    <span>scheduled</span>
                  </li>
                )}
              </ol>
              <p className="text-xs text-muted-foreground">Failed sends are retried 5 times with growing gaps, then marked failed.</p>
            </section>
          </>
        )}
      </div>
      {d.data?.job && d.data.job.status !== "sent" && (
        <SheetFooter className="flex-row justify-end border-t">
          <Button onClick={onRetry} disabled={retrying}>
            {retrying ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />} Retry now
          </Button>
        </SheetFooter>
      )}
    </>
  );
}

// ───────────────────────── page ─────────────────────────

export default function Page() {
  const ws = useWs();
  const { catalog, channels, subs, log, label } = useAlerts(ws);
  const email = useWsQuery<EmailSettings>(ws, "/email", { key: ["email"] });
  const [tab, setTab] = useState("subscriptions");
  const [groupFilter, setGroupFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [subDialog, setSubDialog] = useState<{ open: boolean; editing: AlertSubscriptionItem | null }>({ open: false, editing: null });
  const [chDialog, setChDialog] = useState<{ open: boolean; editing: AlertChannelItem | null }>({ open: false, editing: null });
  const [deleting, setDeleting] = useState<{ kind: "channel"; item: AlertChannelItem } | { kind: "subscription"; item: AlertSubscriptionItem } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);

  const channelById = useMemo(() => new Map((channels.data ?? []).map((c) => [c.id, c])), [channels.data]);
  // The log has a row per attempt; the table shows each delivery once, at its latest attempt.
  const deliveries = useMemo(() => {
    const seen = new Set<string>();
    return (log.data ?? []).filter((d) => (seen.has(d.delivery_id) ? false : (seen.add(d.delivery_id), true)));
  }, [log.data]);
  const failing = deliveries.filter((d) => d.status !== "sent").length;
  const shownDeliveries = deliveries.filter((d) => statusFilter === "all" || d.status === statusFilter);
  const groupOf = (type: string) => catalog.data?.events.find((e) => e.type === type)?.group;
  const shownSubs = (subs.data ?? []).filter((s) => groupFilter === "all" || s.events.some((e) => groupOf(e) === groupFilter));

  const update = useWsMutation(ws, ({ kind, id, body }: { kind: "channels" | "subscriptions"; id: string; body: unknown }) => api(wsPath(ws, `/alerts/${kind}/${id}`), { method: "PUT", body }), { invalidate: [["alerts"]] });
  const remove = useWsMutation(ws, ({ kind, id }: { kind: "channels" | "subscriptions"; id: string }) => api(wsPath(ws, `/alerts/${kind}/${id}`), { method: "DELETE" }), {
    invalidate: [["alerts"]],
    success: (_o, v) => (v.kind === "channels" ? "Channel deleted" : "Subscription deleted"),
  });
  const retry = useWsMutation(ws, (id: string) => api<{ status: string; last_error?: string | null }>(wsPath(ws, `/alerts/log/${encodeURIComponent(id)}/retry`), { body: {} }), {
    invalidate: [["alerts", "log"], ["alerts", "delivery"], ["alerts", "channels"]],
    onSuccess: (r) => (r.status === "sent" ? toast.success("Delivered") : toast.warning("Still failing", { description: r.last_error ?? "Another retry is scheduled." })),
  });

  const sendTest = async (c: AlertChannelItem) => {
    setTesting(c.id);
    try {
      const r = await api<AlertTestResult>(wsPath(ws, `/alerts/channels/${c.id}/test`), { body: {} });
      if (r.ok) toast.success(`Test sent to ${c.name}`, { description: r.response });
      else toast.error(`Test to ${c.name} failed`, { description: r.error });
    } catch (e) {
      toast.error(`Couldn't send a test to ${c.name}`, { description: (e as Error).message });
    } finally {
      setTesting(null);
      void log.refetch();
      void channels.refetch();
    }
  };

  const loadError = catalog.error ?? channels.error ?? subs.error;
  if (loadError) return <LoadError what="alerts" error={loadError} onRetry={() => (catalog.refetch(), channels.refetch(), subs.refetch())} />;
  const ready = catalog.data && channels.data && subs.data;

  return (
    <>
      <PageHeader
        title="Alerts"
        description="Choose which events reach which channel. Every delivery is logged, and failed ones are retried with backoff."
        actions={
          <>
            <Button variant="outline" onClick={() => setChDialog({ open: true, editing: null })}>
              <Radio data-icon="inline-start" /> Add channel
            </Button>
            <Button onClick={() => setSubDialog({ open: true, editing: null })} disabled={!ready}>
              <Plus data-icon="inline-start" /> New subscription
            </Button>
          </>
        }
      />

      <Tabs value={tab} onValueChange={setTab} className="gap-4">
        <TabsList className="no-scrollbar max-w-full justify-start overflow-x-auto overflow-y-hidden">
          <TabsTrigger value="subscriptions">
            <BellRing /> Subscriptions
          </TabsTrigger>
          <TabsTrigger value="log">
            <ScrollText /> Delivery log
            {failing > 0 && (
              <Badge className="ml-1 bg-amber-500/15 text-amber-700 dark:text-amber-400">
                <TriangleAlert /> {failing}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="channels">
            <Radio /> Channels {channels.data && <span className="text-muted-foreground tabular-nums">{channels.data.length}</span>}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="subscriptions" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={groupFilter} onValueChange={setGroupFilter}>
              <SelectTrigger className="w-full sm:w-56" aria-label="Filter by event group">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  <Layers /> All event groups
                </SelectItem>
                {(catalog.data?.groups ?? []).map((g) => {
                  const Icon = GROUP_ICON[g.id] ?? Bell;
                  return (
                    <SelectItem key={g.id} value={g.id}>
                      <Icon /> {g.label}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
            {subs.data && <span className="text-xs text-muted-foreground sm:ml-auto">{plural(shownSubs.length, "subscription")}</span>}
          </div>
          <Card className="py-0">
            {!ready ? (
              <div className="p-4">
                <RowsSkeleton />
              </div>
            ) : shownSubs.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <BellOff />
                  </EmptyMedia>
                  <EmptyTitle>{groupFilter === "all" ? "No subscriptions yet" : "None in this group"}</EmptyTitle>
                  <EmptyDescription>{channels.data?.length ? "Subscribe a channel to the events you care about." : "Add a channel, then subscribe it to events."}</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  {channels.data?.length ? (
                    <Button onClick={() => setSubDialog({ open: true, editing: null })}>
                      <Plus data-icon="inline-start" /> New subscription
                    </Button>
                  ) : (
                    <Button onClick={() => setChDialog({ open: true, editing: null })}>
                      <Radio data-icon="inline-start" /> Add a channel
                    </Button>
                  )}
                </EmptyContent>
              </Empty>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-4">Events</TableHead>
                    <TableHead className="hidden sm:table-cell">Channel</TableHead>
                    <TableHead className="hidden lg:table-cell">Filter</TableHead>
                    <TableHead className="text-right">On</TableHead>
                    <TableHead className="w-10 pr-4">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shownSubs.map((s) => {
                    const ch = channelById.get(s.channel_id);
                    const Icon = GROUP_ICON[groupOf(s.events[0] ?? "") ?? ""] ?? Bell;
                    const sev = SEVERITY.find((x) => x.value === s.filters.min_severity);
                    const filter = [s.filters.repos?.length ? s.filters.repos.join(", ") : null, sev?.label.toLowerCase()].filter(Boolean).join(" · ") || "All";
                    const name = `${label(s.events[0] ?? "")}${s.events.length > 1 ? ` and ${s.events.length - 1} more` : ""}`;
                    return (
                      <TableRow key={s.id}>
                        <TableCell className="max-w-[13rem] pl-4 sm:max-w-none">
                          <div className="flex min-w-0 items-center gap-2 font-medium">
                            <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                            <Tip label={s.events.map(label).join(", ")}>
                              <span className="truncate">{name}</span>
                            </Tip>
                          </div>
                          <div className="truncate text-xs text-muted-foreground sm:hidden">{ch?.name ?? "Deleted channel"}</div>
                          <div className="hidden truncate text-xs text-muted-foreground sm:block lg:hidden">{filter}</div>
                        </TableCell>
                        <TableCell className="hidden max-w-[16rem] sm:table-cell">
                          {ch ? (
                            <div className="flex min-w-0 items-center gap-2">
                              <ChannelIcon type={ch.type} tone="mono" className="size-4 text-muted-foreground" />
                              <div className="min-w-0">
                                <div className="truncate text-sm">{ch.name}</div>
                                <div className="truncate font-mono text-xs text-muted-foreground">{ch.target}</div>
                              </div>
                            </div>
                          ) : (
                            <span className="text-muted-foreground">Deleted channel</span>
                          )}
                        </TableCell>
                        <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">{filter}</TableCell>
                        <TableCell className="text-right">
                          <Switch checked={s.enabled} aria-label={`${name} to ${ch?.name ?? "channel"}`} onCheckedChange={(v) => update.mutate({ kind: "subscriptions", id: s.id, body: { enabled: v } })} />
                        </TableCell>
                        <TableCell className="pr-4">
                          <DropdownMenu>
                            <Tip label="More actions">
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${name}`}>
                                  <MoreHorizontal />
                                </Button>
                              </DropdownMenuTrigger>
                            </Tip>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => setSubDialog({ open: true, editing: s })}>
                                <Pencil /> Edit
                              </DropdownMenuItem>
                              {ch && (
                                <DropdownMenuItem disabled={testing === ch.id} onSelect={() => sendTest(ch)}>
                                  <Send /> Send a test to {ch.name}
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuSeparator />
                              <DropdownMenuItem variant="destructive" onSelect={() => setDeleting({ kind: "subscription", item: s })}>
                                <Trash2 /> Delete
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="log" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full sm:w-44" aria-label="Filter by status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  <Layers /> Any status
                </SelectItem>
                <SelectItem value="sent">
                  <CheckCircle2 /> Delivered
                </SelectItem>
                <SelectItem value="retrying">
                  <RefreshCw /> Retrying
                </SelectItem>
                <SelectItem value="failed">
                  <CircleX /> Failed
                </SelectItem>
              </SelectContent>
            </Select>
            <Button variant="ghost" size="sm" className="sm:ml-auto" onClick={() => log.refetch()} disabled={log.isFetching}>
              {log.isFetching ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />} Refresh
            </Button>
          </div>
          <Card className="py-0">
            {log.error ? (
              <div className="p-4">
                <LoadError what="the delivery log" error={log.error} onRetry={() => log.refetch()} />
              </div>
            ) : !log.data ? (
              <div className="p-4">
                <RowsSkeleton />
              </div>
            ) : shownDeliveries.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ScrollText />
                  </EmptyMedia>
                  <EmptyTitle>{statusFilter === "all" ? "Nothing sent yet" : "No deliveries with this status"}</EmptyTitle>
                  <EmptyDescription>Alerts and test sends show here, newest first, for 30 days.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="hidden pl-4 sm:table-cell">Time</TableHead>
                    <TableHead className="pl-4 sm:pl-2">Event</TableHead>
                    <TableHead className="hidden sm:table-cell">Channel</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden text-right md:table-cell">Attempts</TableHead>
                    <TableHead className="pr-4 text-right">
                      <span className="sr-only">Retry</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shownDeliveries.map((d) => {
                    const ch = channelById.get(d.channel_id);
                    const chName = d.channel_id === "email" ? "Integrations → Email" : (ch?.name ?? "Deleted channel");
                    return (
                      <TableRow key={d.delivery_id} tabIndex={0} className="cursor-pointer" aria-label={`${label(d.event_type)}, ${d.status}. Open details`} onClick={() => setSelected(d.delivery_id)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setSelected(d.delivery_id))}>
                        <TableCell className="hidden pl-4 font-mono text-xs text-muted-foreground sm:table-cell">
                          <Tip label={when(d.at)}>
                            <span>{ago(d.at)}</span>
                          </Tip>
                        </TableCell>
                        <TableCell className="max-w-[12rem] pl-4 sm:max-w-[18rem] sm:pl-2 lg:max-w-none">
                          <div className="truncate">{label(d.event_type)}</div>
                          <div className="truncate text-xs text-muted-foreground">
                            <span className="sm:hidden">
                              {ago(d.at)} · {chName}
                            </span>
                            {d.status !== "sent" && d.last_error && <span className="hidden sm:inline">{d.last_error}</span>}
                          </div>
                        </TableCell>
                        <TableCell className="hidden max-w-[12rem] sm:table-cell">
                          <div className="flex min-w-0 items-center gap-2">
                            {ch ? <ChannelIcon type={ch.type} tone="mono" className="size-4 text-muted-foreground" /> : <Mail className="size-4 text-muted-foreground" aria-hidden />}
                            <span className="truncate text-sm">{chName}</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={d.status} />
                        </TableCell>
                        <TableCell className="hidden text-right tabular-nums md:table-cell">{d.attempts}</TableCell>
                        <TableCell className="pr-4 text-right">
                          {d.status === "failed" && d.event_type !== "test" && (
                            <Button
                              variant="outline"
                              size="xs"
                              disabled={retry.isPending && retry.variables === d.delivery_id}
                              onClick={(e) => {
                                e.stopPropagation();
                                retry.mutate(d.delivery_id);
                              }}
                            >
                              {retry.isPending && retry.variables === d.delivery_id ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />} Retry
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </Card>
          <p className="text-xs text-muted-foreground">Newest first. Open a delivery to see the message and each attempt.</p>
        </TabsContent>

        <TabsContent value="channels">
          {!channels.data ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-40 rounded-xl" />
              ))}
            </div>
          ) : channels.data.length === 0 ? (
            <Card>
              <CardContent>
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Radio />
                    </EmptyMedia>
                    <EmptyTitle>No channels yet</EmptyTitle>
                    <EmptyDescription>Send alerts to a signed webhook, an email list, or Slack, Teams, Discord, Google Chat and Mattermost through their incoming webhooks.</EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button onClick={() => setChDialog({ open: true, editing: null })}>
                      <Plus data-icon="inline-start" /> Add a channel
                    </Button>
                  </EmptyContent>
                </Empty>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {channels.data.map((c) => (
                <Card key={c.id} size="sm" className={c.enabled ? undefined : "opacity-70"}>
                  <CardHeader>
                    <div className="flex min-w-0 items-start gap-3">
                      <ChannelTile type={c.type} />
                      <div className="min-w-0 space-y-0.5">
                        <CardTitle className="truncate">{c.name}</CardTitle>
                        <CardDescription className="truncate text-xs">
                          {TYPE_LABEL[c.type]} · <span className="font-mono">{c.target || "—"}</span>
                        </CardDescription>
                      </div>
                    </div>
                    <CardAction>
                      {!c.last ? (
                        <Badge variant="outline" className="text-muted-foreground">
                          <CircleDashed /> Untested
                        </Badge>
                      ) : c.last.status === "sent" ? (
                        <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 /> Working
                        </Badge>
                      ) : (
                        <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
                          <TriangleAlert /> Failing
                        </Badge>
                      )}
                    </CardAction>
                  </CardHeader>
                  <CardContent className="flex-1 space-y-1 text-xs text-muted-foreground">
                    <p>
                      {plural(c.subscriptions, "subscription")}
                      {c.last && ` · last send ${ago(c.last.at)}`}
                    </p>
                    {c.last?.error && c.last.status !== "sent" && (
                      <p className="flex items-start gap-1.5 break-words text-amber-700 dark:text-amber-400">
                        <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> {c.last.error}
                      </p>
                    )}
                  </CardContent>
                  <CardFooter className="flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => sendTest(c)} disabled={testing === c.id}>
                      {testing === c.id ? <Spinner data-icon="inline-start" /> : <Send data-icon="inline-start" />} Send test
                    </Button>
                    <Tip label="Edit">
                      <Button variant="ghost" size="icon-sm" aria-label={`Edit ${c.name}`} onClick={() => setChDialog({ open: true, editing: c })}>
                        <Pencil />
                      </Button>
                    </Tip>
                    <Tip label="Delete">
                      <Button variant="ghost" size="icon-sm" aria-label={`Delete ${c.name}`} onClick={() => setDeleting({ kind: "channel", item: c })}>
                        <Trash2 />
                      </Button>
                    </Tip>
                    <Label className="ml-auto text-xs font-normal text-muted-foreground">
                      {c.enabled ? "On" : "Off"}
                      <Switch checked={c.enabled} aria-label={`Send alerts to ${c.name}`} onCheckedChange={(v) => update.mutate({ kind: "channels", id: c.id, body: { enabled: v } })} />
                    </Label>
                  </CardFooter>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {catalog.data && channels.data && (
        <SubscriptionDialog
          ws={ws}
          open={subDialog.open}
          editing={subDialog.editing}
          onOpenChange={(o) => setSubDialog((s) => ({ ...s, open: o }))}
          catalog={catalog.data}
          channels={channels.data}
          onAddChannel={() => (setTab("channels"), setChDialog({ open: true, editing: null }))}
        />
      )}
      <ChannelDialog ws={ws} open={chDialog.open} editing={chDialog.editing} onOpenChange={(o) => setChDialog((s) => ({ ...s, open: o }))} email={email.data} />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{deleting?.kind === "channel" ? `Delete ${deleting.item.name}?` : "Delete this subscription?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting?.kind === "channel"
                ? `Its stored secrets are erased, ${plural(deleting.item.subscriptions, "subscription")} to it ${deleting.item.subscriptions === 1 ? "is" : "are"} deleted, and queued sends to it are dropped.`
                : "Its events stop going to the channel. The delivery log keeps what was already sent."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (deleting) remove.mutate({ kind: deleting.kind === "channel" ? "channels" : "subscriptions", id: deleting.item.id });
                setDeleting(null);
              }}
            >
              <Trash2 data-icon="inline-start" /> Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Sheet open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          {selected && (
            <DeliveryDetail
              key={selected}
              ws={ws}
              id={selected}
              label={label}
              channel={channelById.get(log.data?.find((d) => d.delivery_id === selected)?.channel_id ?? "")}
              retrying={retry.isPending && retry.variables === selected}
              onRetry={() => retry.mutate(selected)}
            />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
