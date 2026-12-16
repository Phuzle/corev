import type { AlertCatalog, AlertChannelItem, AlertChannelType, AlertDelivery, AlertDeliveryDetail, AlertSeverity, AlertSubscriptionItem, AlertSubscriptionWrite, AlertTestResult, EmailSettings } from "@shared/governance";
import { Bell, BellOff, BellRing, Bot, Braces, CheckCircle2, CircleDashed, CircleX, Clock, FilterX, GitPullRequest, Info, KeyRound, Layers, ListOrdered, type LucideIcon, Mail, MoreHorizontal, OctagonAlert, Pencil, Plus, Radio, RefreshCw, ScrollText, SearchX, Send, Server, ShieldCheck, Trash2, TriangleAlert } from "lucide-react";
import type { UseQueryResult } from "@tanstack/react-query";
import { cn } from "cn";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useBulk, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCan } from "@/lib/can";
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

// ───────────────────────── shared parts ─────────────────────────

type Health = "working" | "failing" | "untested" | "off";
const HEALTH: Record<Health, { label: string; icon: LucideIcon; tone: string }> = {
  working: { label: "Working", icon: CheckCircle2, tone: "text-emerald-600 dark:text-emerald-400" },
  failing: { label: "Failing", icon: TriangleAlert, tone: "text-amber-600 dark:text-amber-400" },
  untested: { label: "Untested", icon: CircleDashed, tone: "text-muted-foreground" },
  off: { label: "Off", icon: BellOff, tone: "text-muted-foreground" },
};
const healthOf = (c: AlertChannelItem): Health => (!c.enabled ? "off" : !c.last ? "untested" : c.last.status === "sent" ? "working" : "failing");

function HealthBadge({ c }: { c: AlertChannelItem }) {
  // The last send, whether or not the channel is on (the switch shows that).
  const h = healthOf({ ...c, enabled: true });
  if (h === "working")
    return (
      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 /> Working
      </Badge>
    );
  if (h === "failing")
    return (
      <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
        <TriangleAlert /> Failing
      </Badge>
    );
  return (
    <Badge variant="outline" className="text-muted-foreground">
      <CircleDashed /> Untested
    </Badge>
  );
}

const DELIVERY_STATUS: { value: AlertDelivery["status"]; label: string; icon: LucideIcon; tone: string }[] = [
  { value: "sent", label: "Delivered", icon: CheckCircle2, tone: "text-emerald-600 dark:text-emerald-400" },
  { value: "retrying", label: "Retrying", icon: RefreshCw, tone: "text-amber-600 dark:text-amber-400" },
  { value: "failed", label: "Failed", icon: CircleX, tone: "text-destructive" },
];

function Toolbar({ children, shown, total, sort }: { children: ReactNode; shown?: number; total?: number; sort?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {children}
      <div className="flex items-center gap-2 sm:ml-auto">
        {total !== undefined && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {shown} of {total}
          </span>
        )}
        {sort}
      </div>
    </div>
  );
}

function NoMatch({ what, onReset }: { what: string; onReset: () => void }) {
  return (
    <Card>
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SearchX />
          </EmptyMedia>
          <EmptyTitle>No {what} match</EmptyTitle>
          <EmptyDescription>Try other filters.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" size="sm" onClick={onReset}>
            <FilterX data-icon="inline-start" /> Clear filters
          </Button>
        </EmptyContent>
      </Empty>
    </Card>
  );
}

function ChannelName({ ch, id }: { ch?: AlertChannelItem; id: string }) {
  if (ch)
    return (
      <div className="flex min-w-0 items-center gap-2">
        <ChannelIcon type={ch.type} tone="mono" className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <div className="truncate text-sm">{ch.name}</div>
          <div className="truncate font-mono text-xs text-muted-foreground">{ch.target}</div>
        </div>
      </div>
    );
  return (
    <div className="flex min-w-0 items-center gap-2 text-muted-foreground">
      <Mail className="size-4 shrink-0" aria-hidden />
      <span className="truncate text-sm">{id === "email" ? "Integrations → Email" : "Deleted channel"}</span>
    </div>
  );
}

const pill = "h-7 rounded-full";

// ───────────────────────── subscriptions ─────────────────────────

interface SubRow {
  s: AlertSubscriptionItem;
  ch?: AlertChannelItem;
  name: string;
  groups: string[];
  filter: string;
}

function SubscriptionsTab({
  ws,
  ready,
  subs,
  channels,
  catalog,
  label,
  onNew,
  onAddChannel,
  onEdit,
  onDelete,
  sendTest,
  testing,
}: {
  ws: string;
  ready: boolean;
  subs: AlertSubscriptionItem[];
  channels: AlertChannelItem[];
  catalog?: AlertCatalog;
  label: (t: string) => string;
  onNew: () => void;
  onAddChannel: () => void;
  onEdit: (s: AlertSubscriptionItem) => void;
  onDelete: (s: AlertSubscriptionItem) => void;
  sendTest: (c: AlertChannelItem) => void;
  testing: string | null;
}) {
  const can = useCan(ws);
  const bulk = useBulk(ws);
  const [groups, setGroups] = useUrlList("events");
  const [chans, setChans] = useUrlList("channel");
  const [states, setStates] = useUrlList("enabled");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("alert-subscriptions", "table");
  const [sort, setSort] = useState<SortState | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const update = useWsMutation(ws, ({ id, enabled }: { id: string; enabled: boolean }) => api(wsPath(ws, `/alerts/subscriptions/${id}`), { method: "PUT", body: { enabled } }), { invalidate: [["alerts"]] });

  const channelById = new Map(channels.map((c) => [c.id, c]));
  const groupOf = (type: string) => catalog?.events.find((e) => e.type === type)?.group;
  const all: SubRow[] = subs.map((s) => {
    const sev = SEVERITY.find((x) => x.value === s.filters.min_severity);
    return {
      s,
      ch: channelById.get(s.channel_id),
      name: `${label(s.events[0] ?? "")}${s.events.length > 1 ? ` and ${s.events.length - 1} more` : ""}`,
      groups: [...new Set(s.events.map(groupOf).filter((g): g is string => !!g))],
      filter: [s.filters.repos?.length ? s.filters.repos.join(", ") : null, sev?.label.toLowerCase()].filter(Boolean).join(" · ") || "All",
    };
  });
  const onOf = (r: SubRow) => (r.s.enabled ? "on" : "off");
  const shown = all.filter((r) => (!groups.length || r.groups.some((g) => groups.includes(g))) && (!chans.length || chans.includes(r.s.channel_id)) && (!states.length || states.includes(onOf(r))));
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((r) => r.s.id));
  const picked = shown.filter((r) => selected.has(r.s.id));
  const filtered = !!(groups.length || chans.length || states.length);
  const reset = () => clearUrl(["events", "channel", "enabled"]);

  const groupCount = countBy(all, (r) => r.groups);
  const groupOpts: FilterOption[] = (catalog?.groups ?? []).map((g) => {
    const Icon = GROUP_ICON[g.id] ?? Bell;
    return { value: g.id, label: g.label, icon: <Icon />, count: groupCount.get(g.id) ?? 0 };
  });
  const chanCount = countBy(all, (r) => r.s.channel_id);
  const chanOpts: FilterOption[] = [...chanCount].map(([id, n]) => {
    const ch = channelById.get(id);
    return { value: id, label: ch?.name ?? "Deleted channel", hint: ch ? TYPE_LABEL[ch.type] : undefined, icon: ch ? <ChannelIcon type={ch.type} /> : <Mail />, count: n };
  });
  const stateCount = countBy(all, onOf);
  const stateOpts: FilterOption[] = [
    { value: "on", label: "On", icon: <BellRing />, count: stateCount.get("on") ?? 0 },
    { value: "off", label: "Off", icon: <BellOff />, count: stateCount.get("off") ?? 0 },
  ];

  const actions = (r: SubRow) => (
    <DropdownMenu>
      <Tip label="More actions">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${r.name}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onEdit(r.s)}>
          <Pencil /> Edit
        </DropdownMenuItem>
        {r.ch && (
          <DropdownMenuItem disabled={testing === r.ch.id} onSelect={() => sendTest(r.ch!)}>
            <Send /> Send a test to {r.ch.name}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => onDelete(r.s)}>
          <Trash2 /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const onSwitch = (r: SubRow) => <Switch checked={r.s.enabled} aria-label={`${r.name} to ${r.ch?.name ?? "channel"}`} onCheckedChange={(v) => update.mutate({ id: r.s.id, enabled: v })} />;
  const GroupIcon = ({ r }: { r: SubRow }) => {
    const Icon = GROUP_ICON[r.groups[0] ?? ""] ?? Bell;
    return <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />;
  };

  const columns: Column<SubRow>[] = [
    {
      id: "events",
      header: "Events",
      sortValue: (r) => r.name,
      className: "w-full max-w-0",
      cell: (r) => (
        <>
          <div className="flex min-w-0 items-center gap-2 font-medium">
            <GroupIcon r={r} />
            <Tip label={r.s.events.map(label).join(", ")}>
              <span className="truncate">{r.name}</span>
            </Tip>
          </div>
          <div className="truncate text-xs text-muted-foreground @xl:hidden">{r.ch?.name ?? "Deleted channel"}</div>
          <div className="hidden truncate text-xs text-muted-foreground @xl:block @3xl:hidden">{r.filter}</div>
        </>
      ),
    },
    { id: "channel", header: "Channel", hideBelow: "@xl", sortValue: (r) => r.ch?.name ?? null, className: "max-w-64", cell: (r) => <ChannelName ch={r.ch} id={r.s.channel_id} /> },
    { id: "filter", header: "Filter", hideBelow: "@3xl", sortValue: (r) => r.filter, className: "text-xs text-muted-foreground", cell: (r) => r.filter },
    { id: "on", header: "On", align: "right", sortValue: (r) => (r.s.enabled ? 0 : 1), cell: onSwitch },
    { id: "actions", header: <span className="sr-only">Actions</span>, className: "w-10", cell: actions },
  ];

  const setAll = (on: boolean) => {
    const items = picked.filter((r) => r.s.enabled !== on);
    void bulk
      .run(items, (r) => api(wsPath(ws, `/alerts/subscriptions/${r.s.id}`), { method: "PUT", body: { enabled: on } }), { done: (n) => `Turned ${on ? "on" : "off"} ${countOf(n, "subscription")}`, invalidate: [["alerts"]], name: (r) => r.name })
      .then(clear);
  };
  const deleteAll = () => {
    setConfirmDelete(false);
    void bulk.run(picked, (r) => api(wsPath(ws, `/alerts/subscriptions/${r.s.id}`), { method: "DELETE" }), { done: (n) => `Deleted ${countOf(n, "subscription")}`, invalidate: [["alerts"]], name: (r) => r.name }).then(clear);
  };
  const offCount = picked.filter((r) => !r.s.enabled).length;

  return (
    <>
      <Toolbar
        shown={ready ? shown.length : undefined}
        total={ready ? all.length : undefined}
        sort={
          <>
            {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
            <ViewToggle value={view} onChange={setView} />
          </>
        }
      >
        <MultiSelectFilter label="Event group" icon={Layers} options={groupOpts} value={groups} onChange={setGroups} />
        <MultiSelectFilter label="Channel" icon={Radio} options={chanOpts} value={chans} onChange={setChans} />
        <MultiSelectFilter label="Status" icon={BellRing} options={stateOpts} value={states} onChange={setStates} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={reset}>
            Reset
          </Button>
        )}
      </Toolbar>
      {!ready ? (
        <RowsSkeleton />
      ) : all.length === 0 ? (
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BellOff />
              </EmptyMedia>
              <EmptyTitle>No subscriptions yet</EmptyTitle>
              <EmptyDescription>{channels.length ? "Subscribe a channel to the events you care about." : "Add a channel, then subscribe it to events."}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              {channels.length ? (
                <Button onClick={onNew}>
                  <Plus data-icon="inline-start" /> New subscription
                </Button>
              ) : (
                <Button onClick={onAddChannel}>
                  <Radio data-icon="inline-start" /> Add a channel
                </Button>
              )}
            </EmptyContent>
          </Empty>
        </Card>
      ) : shown.length === 0 ? (
        <NoMatch what="subscriptions" onReset={reset} />
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Subscriptions" rows={shown} columns={columns} rowId={(r) => r.s.id} rowLabel={(r) => r.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((r) => {
            const on = selected.has(r.s.id);
            return (
              <Card key={r.s.id} size="sm" className={cn(!r.s.enabled && "opacity-70", on && "ring-2 ring-primary/40")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2.5">
                    <CardCheck checked={on} onChange={(v) => toggle(r.s.id, v)} label={r.name} />
                    <GroupIcon r={r} />
                    <span className="truncate">{r.name}</span>
                  </CardTitle>
                  <CardAction className="flex items-center gap-1">
                    {onSwitch(r)}
                    {actions(r)}
                  </CardAction>
                </CardHeader>
                <CardContent className="space-y-2">
                  <ChannelName ch={r.ch} id={r.s.channel_id} />
                  <div className="flex flex-wrap gap-1">
                    {r.s.events.slice(0, 4).map((e) => (
                      <Badge key={e} variant="secondary" className="max-w-full font-normal">
                        <span className="truncate">{label(e)}</span>
                      </Badge>
                    ))}
                    {r.s.events.length > 4 && <Badge variant="secondary">+{r.s.events.length - 4}</Badge>}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">Filter: {r.filter}</p>
                </CardContent>
              </Card>
            );
          })}
        </CardGrid>
      )}
      <BulkBar count={picked.length} onClear={clear}>
        {can("integrations.manage") && (
          <>
            <Button size="sm" variant="outline" className={pill} disabled={!offCount || bulk.pending} onClick={() => setAll(true)}>
              {bulk.pending ? <Spinner /> : <BellRing />} Turn on{offCount < picked.length ? ` (${offCount})` : ""}
            </Button>
            <Button size="sm" variant="outline" className={pill} disabled={offCount === picked.length || bulk.pending} onClick={() => setAll(false)}>
              <BellOff /> Turn off{picked.length - offCount < picked.length ? ` (${picked.length - offCount})` : ""}
            </Button>
            <Button size="sm" variant="outline" className={cn(pill, "text-destructive")} disabled={bulk.pending} onClick={() => setConfirmDelete(true)}>
              <Trash2 /> Delete
            </Button>
          </>
        )}
      </BulkBar>
      <ConfirmBulk open={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete ${countOf(picked.length, "subscription")}?`} confirm="Delete" onConfirm={deleteAll}>
        Their events stop going to the channels. The delivery log keeps what was already sent.
      </ConfirmBulk>
    </>
  );
}

// ───────────────────────── delivery log ─────────────────────────

function LogTab({ ws, log, channels, label, onOpen, retry }: { ws: string; log: UseQueryResult<AlertDelivery[], Error>; channels: AlertChannelItem[]; label: (t: string) => string; onOpen: (id: string) => void; retry: { mutate: (id: string) => void; isPending: boolean; variables?: string } }) {
  const can = useCan(ws);
  const bulk = useBulk(ws);
  const [statuses, setStatuses] = useUrlList("status");
  const [tos, setTos] = useUrlList("to");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("alert-log", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "time", dir: "desc" });

  const channelById = new Map(channels.map((c) => [c.id, c]));
  // The log has a row per attempt; the table shows each delivery once, at its latest attempt.
  const all = useMemo(() => {
    const seen = new Set<string>();
    return (log.data ?? []).filter((d) => (seen.has(d.delivery_id) ? false : (seen.add(d.delivery_id), true)));
  }, [log.data]);
  const toOf = (d: AlertDelivery) => (channelById.has(d.channel_id) ? d.channel_id : d.channel_id === "email" ? "email" : "deleted");
  const chName = (d: AlertDelivery) => channelById.get(d.channel_id)?.name ?? (d.channel_id === "email" ? "Integrations → Email" : "Deleted channel");
  const shown = all.filter((d) => (!statuses.length || statuses.includes(d.status)) && (!tos.length || tos.includes(toOf(d))));
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((d) => d.delivery_id));
  const picked = shown.filter((d) => selected.has(d.delivery_id));
  const retryable = picked.filter((d) => d.status === "failed" && d.event_type !== "test");
  const filtered = !!(statuses.length || tos.length);
  const reset = () => clearUrl(["status", "to"]);

  const statusCount = countBy(all, (d) => d.status);
  const statusOpts: FilterOption[] = DELIVERY_STATUS.map((s) => ({ value: s.value, label: s.label, icon: <s.icon className={s.tone} />, count: statusCount.get(s.value) ?? 0 }));
  const toCount = countBy(all, toOf);
  const toOpts: FilterOption[] = [...toCount].map(([id, n]) => {
    const ch = channelById.get(id);
    return { value: id, label: ch?.name ?? (id === "email" ? "Integrations → Email" : "Deleted channels"), hint: ch ? TYPE_LABEL[ch.type] : undefined, icon: ch ? <ChannelIcon type={ch.type} /> : <Mail />, count: n };
  });

  const retryButton = (d: AlertDelivery) =>
    d.status === "failed" &&
    d.event_type !== "test" && (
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
    );

  const columns: Column<AlertDelivery>[] = [
    {
      id: "time",
      header: "Time",
      hideBelow: "@xl",
      sortValue: (d) => Date.parse(d.at),
      className: "font-mono text-xs text-muted-foreground",
      cell: (d) => (
        <Tip label={when(d.at)}>
          <span>{ago(d.at)}</span>
        </Tip>
      ),
    },
    {
      id: "event",
      header: "Event",
      sortValue: (d) => label(d.event_type),
      className: "w-full max-w-0",
      cell: (d) => (
        <>
          <div className="truncate">{label(d.event_type)}</div>
          <div className="truncate text-xs text-muted-foreground">
            <span className="@xl:hidden">
              {ago(d.at)} · {chName(d)}
            </span>
            {d.status !== "sent" && d.last_error && <span className="hidden @xl:inline">{d.last_error}</span>}
          </div>
        </>
      ),
    },
    { id: "channel", header: "Channel", hideBelow: "@xl", sortValue: chName, className: "max-w-56", cell: (d) => <ChannelName ch={channelById.get(d.channel_id)} id={d.channel_id} /> },
    { id: "status", header: "Status", sortValue: (d) => DELIVERY_STATUS.findIndex((s) => s.value === d.status), cell: (d) => <StatusBadge status={d.status} /> },
    { id: "attempts", header: "Attempts", align: "right", hideBelow: "@3xl", sortValue: (d) => d.attempts, className: "tabular-nums", cell: (d) => d.attempts },
    { id: "retry", header: <span className="sr-only">Retry</span>, align: "right", cell: retryButton },
  ];

  const retryAll = () =>
    void bulk
      .run(
        retryable,
        async (d) => {
          const r = await api<{ status: string; last_error?: string | null }>(wsPath(ws, `/alerts/log/${encodeURIComponent(d.delivery_id)}/retry`), { body: {} });
          if (r.status !== "sent") throw new Error(r.last_error ?? "Still failing; another retry is scheduled.");
        },
        { done: (n) => `Delivered ${countOf(n, "alert")}`, invalidate: [["alerts", "log"], ["alerts", "delivery"], ["alerts", "channels"]], name: (d) => label(d.event_type) },
      )
      .then(clear);

  return (
    <>
      <Toolbar
        shown={log.data ? shown.length : undefined}
        total={log.data ? all.length : undefined}
        sort={
          <>
            <Button variant="ghost" size="sm" onClick={() => log.refetch()} disabled={log.isFetching}>
              {log.isFetching ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />} Refresh
            </Button>
            {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
            <ViewToggle value={view} onChange={setView} />
          </>
        }
      >
        <MultiSelectFilter label="Status" icon={CheckCircle2} options={statusOpts} value={statuses} onChange={setStatuses} />
        <MultiSelectFilter label="Channel" icon={Radio} options={toOpts} value={tos} onChange={setTos} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={reset}>
            Reset
          </Button>
        )}
      </Toolbar>
      {log.error ? (
        <LoadError what="the delivery log" error={log.error} onRetry={() => log.refetch()} />
      ) : !log.data ? (
        <RowsSkeleton />
      ) : all.length === 0 ? (
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ScrollText />
              </EmptyMedia>
              <EmptyTitle>Nothing sent yet</EmptyTitle>
              <EmptyDescription>Alerts and test sends show here, newest first, for 30 days.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Card>
      ) : shown.length === 0 ? (
        <NoMatch what="deliveries" onReset={reset} />
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable
            label="Delivery log"
            rows={shown}
            columns={columns}
            rowId={(d) => d.delivery_id}
            rowLabel={(d) => `${label(d.event_type)}, ${d.status}`}
            selected={selected}
            onSelectedChange={setSelected}
            sort={sort}
            onSortChange={setSort}
            onRowClick={(d) => onOpen(d.delivery_id)}
          />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((d) => {
            const on = selected.has(d.delivery_id);
            return (
              <Card key={d.delivery_id} size="sm" className={cn("relative transition-colors hover:border-primary/40", on && "ring-2 ring-primary/40")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2.5">
                    <CardCheck checked={on} onChange={(v) => toggle(d.delivery_id, v)} label={label(d.event_type)} className="relative z-10" />
                    <button
                      type="button"
                      onClick={() => onOpen(d.delivery_id)}
                      className="min-w-0 truncate text-left after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
                    >
                      {label(d.event_type)}
                    </button>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    <Tip label={when(d.at)}>
                      <span className="relative">{ago(d.at)}</span>
                    </Tip>{" "}
                    · {plural(d.attempts, "attempt")}
                  </CardDescription>
                  <CardAction>
                    <StatusBadge status={d.status} />
                  </CardAction>
                </CardHeader>
                <CardContent className="space-y-2">
                  <ChannelName ch={channelById.get(d.channel_id)} id={d.channel_id} />
                  {d.status !== "sent" && d.last_error && <p className="line-clamp-2 text-xs break-words text-muted-foreground">{d.last_error}</p>}
                  {d.status === "failed" && d.event_type !== "test" && <div className="relative">{retryButton(d)}</div>}
                </CardContent>
              </Card>
            );
          })}
        </CardGrid>
      )}
      <p className="text-xs text-muted-foreground">Newest first. Open a delivery to see the message and each attempt.</p>
      <BulkBar count={picked.length} onClear={clear}>
        {can("integrations.manage") && (
          <Button size="sm" variant="outline" className={pill} disabled={!retryable.length || bulk.pending} onClick={retryAll}>
            {bulk.pending ? <Spinner /> : <RefreshCw />} Retry{retryable.length < picked.length ? ` (${retryable.length})` : ""}
          </Button>
        )}
      </BulkBar>
    </>
  );
}

// ───────────────────────── channels ─────────────────────────

function ChannelsTab({ ws, channels, onAdd, onEdit, onDelete, sendTest, testing }: { ws: string; channels?: AlertChannelItem[]; onAdd: () => void; onEdit: (c: AlertChannelItem) => void; onDelete: (c: AlertChannelItem) => void; sendTest: (c: AlertChannelItem) => void; testing: string | null }) {
  const can = useCan(ws);
  const bulk = useBulk(ws);
  const [types, setTypes] = useUrlList("type");
  const [healths, setHealths] = useUrlList("health");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("alert-channels", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const update = useWsMutation(ws, ({ id, enabled }: { id: string; enabled: boolean }) => api(wsPath(ws, `/alerts/channels/${id}`), { method: "PUT", body: { enabled } }), { invalidate: [["alerts"]] });

  const all = channels ?? [];
  const shown = all.filter((c) => (!types.length || types.includes(c.type)) && (!healths.length || healths.includes(healthOf(c))));
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((c) => c.id));
  const picked = shown.filter((c) => selected.has(c.id));
  const filtered = !!(types.length || healths.length);
  const reset = () => clearUrl(["type", "health"]);

  const typeCount = countBy(all, (c) => c.type);
  const typeOpts: FilterOption[] = [...typeCount].map(([t, n]) => ({ value: t, label: TYPE_LABEL[t as AlertChannelType], icon: <ChannelIcon type={t as AlertChannelType} />, count: n }));
  const healthCount = countBy(all, healthOf);
  const healthOpts: FilterOption[] = (Object.keys(HEALTH) as Health[]).map((h) => {
    const M = HEALTH[h];
    return { value: h, label: M.label, icon: <M.icon className={M.tone} />, count: healthCount.get(h) ?? 0 };
  });

  const onSwitch = (c: AlertChannelItem) => <Switch checked={c.enabled} aria-label={`Send alerts to ${c.name}`} onCheckedChange={(v) => update.mutate({ id: c.id, enabled: v })} />;
  const testButton = (c: AlertChannelItem) => (
    <Button variant="outline" size="sm" onClick={() => sendTest(c)} disabled={testing === c.id}>
      {testing === c.id ? <Spinner data-icon="inline-start" /> : <Send data-icon="inline-start" />} Send test
    </Button>
  );
  const iconActions = (c: AlertChannelItem) => (
    <>
      <Tip label="Edit">
        <Button variant="ghost" size="icon-sm" aria-label={`Edit ${c.name}`} onClick={() => onEdit(c)}>
          <Pencil />
        </Button>
      </Tip>
      <Tip label="Delete">
        <Button variant="ghost" size="icon-sm" aria-label={`Delete ${c.name}`} onClick={() => onDelete(c)}>
          <Trash2 />
        </Button>
      </Tip>
    </>
  );

  const columns: Column<AlertChannelItem>[] = [
    {
      id: "name",
      header: "Channel",
      sortValue: (c) => c.name,
      className: "w-full max-w-0",
      cell: (c) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <ChannelIcon type={c.type} className="size-5 shrink-0" />
          <div className="min-w-0">
            <div className="truncate font-medium">{c.name}</div>
            <div className="truncate font-mono text-xs text-muted-foreground">{c.target || "—"}</div>
          </div>
        </div>
      ),
    },
    { id: "type", header: "Type", hideBelow: "@3xl", sortValue: (c) => TYPE_LABEL[c.type], className: "text-muted-foreground", cell: (c) => TYPE_LABEL[c.type] },
    { id: "subscriptions", header: "Subscriptions", align: "right", hideBelow: "@2xl", sortValue: (c) => c.subscriptions, className: "tabular-nums", cell: (c) => c.subscriptions },
    { id: "last", header: "Last send", hideBelow: "@4xl", sortValue: (c) => (c.last ? -Date.parse(c.last.at) : null), className: "text-muted-foreground", cell: (c) => (c.last ? ago(c.last.at) : "—") },
    { id: "health", header: "Status", hideBelow: "@xl", sortValue: (c) => ["failing", "untested", "working", "off"].indexOf(healthOf(c)), cell: (c) => <HealthBadge c={c} /> },
    { id: "on", header: "On", align: "right", sortValue: (c) => (c.enabled ? 0 : 1), cell: onSwitch },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      cell: (c) => (
        <div className="flex items-center justify-end gap-1">
          <Tip label="Send test">
            <Button variant="ghost" size="icon-sm" aria-label={`Send a test to ${c.name}`} disabled={testing === c.id} onClick={() => sendTest(c)}>
              {testing === c.id ? <Spinner /> : <Send />}
            </Button>
          </Tip>
          {iconActions(c)}
        </div>
      ),
    },
  ];

  const testAll = () =>
    void bulk
      .run(
        picked,
        async (c) => {
          const r = await api<AlertTestResult>(wsPath(ws, `/alerts/channels/${c.id}/test`), { body: {} });
          if (!r.ok) throw new Error(r.error ?? "Test failed");
        },
        { done: (n) => `Sent ${countOf(n, "test")}`, invalidate: [["alerts", "log"], ["alerts", "channels"]], name: (c) => c.name },
      )
      .then(clear);
  const setAll = (on: boolean) =>
    void bulk
      .run(
        picked.filter((c) => c.enabled !== on),
        (c) => api(wsPath(ws, `/alerts/channels/${c.id}`), { method: "PUT", body: { enabled: on } }),
        { done: (n) => `Turned ${on ? "on" : "off"} ${countOf(n, "channel")}`, invalidate: [["alerts"]], name: (c) => c.name },
      )
      .then(clear);
  const deleteAll = () => {
    setConfirmDelete(false);
    void bulk.run(picked, (c) => api(wsPath(ws, `/alerts/channels/${c.id}`), { method: "DELETE" }), { done: (n) => `Deleted ${countOf(n, "channel")}`, invalidate: [["alerts"]], name: (c) => c.name }).then(clear);
  };
  const offCount = picked.filter((c) => !c.enabled).length;
  const subCount = picked.reduce((a, c) => a + c.subscriptions, 0);

  return (
    <>
      <Toolbar
        shown={channels ? shown.length : undefined}
        total={channels ? all.length : undefined}
        sort={
          <>
            {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
            <ViewToggle value={view} onChange={setView} />
          </>
        }
      >
        <MultiSelectFilter label="Type" icon={Radio} options={typeOpts} value={types} onChange={setTypes} />
        <MultiSelectFilter label="Status" icon={CheckCircle2} options={healthOpts} value={healths} onChange={setHealths} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={reset}>
            Reset
          </Button>
        )}
      </Toolbar>
      {!channels ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : all.length === 0 ? (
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
                <Button onClick={onAdd}>
                  <Plus data-icon="inline-start" /> Add a channel
                </Button>
              </EmptyContent>
            </Empty>
          </CardContent>
        </Card>
      ) : shown.length === 0 ? (
        <NoMatch what="channels" onReset={reset} />
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Channels" rows={shown} columns={columns} rowId={(c) => c.id} rowLabel={(c) => c.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((c) => {
            const on = selected.has(c.id);
            return (
              <Card key={c.id} size="sm" className={cn(!c.enabled && "opacity-70", on && "ring-2 ring-primary/40")}>
                <CardHeader>
                  <div className="flex min-w-0 items-start gap-3">
                    <CardCheck checked={on} onChange={(v) => toggle(c.id, v)} label={c.name} className="mt-3" />
                    <ChannelTile type={c.type} />
                    <div className="min-w-0 space-y-0.5">
                      <CardTitle className="truncate">{c.name}</CardTitle>
                      <CardDescription className="truncate text-xs">
                        {TYPE_LABEL[c.type]} · <span className="font-mono">{c.target || "—"}</span>
                      </CardDescription>
                    </div>
                  </div>
                  <CardAction>
                    <HealthBadge c={c} />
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
                  {testButton(c)}
                  {iconActions(c)}
                  <Label className="ml-auto text-xs font-normal text-muted-foreground">
                    {c.enabled ? "On" : "Off"}
                    {onSwitch(c)}
                  </Label>
                </CardFooter>
              </Card>
            );
          })}
        </CardGrid>
      )}
      <BulkBar count={picked.length} onClear={clear}>
        {can("integrations.manage") && (
          <>
            <Button size="sm" variant="outline" className={pill} disabled={bulk.pending} onClick={testAll}>
              {bulk.pending ? <Spinner /> : <Send />} Send test
            </Button>
            <Button size="sm" variant="outline" className={pill} disabled={!offCount || bulk.pending} onClick={() => setAll(true)}>
              <Bell /> Turn on{offCount < picked.length ? ` (${offCount})` : ""}
            </Button>
            <Button size="sm" variant="outline" className={pill} disabled={offCount === picked.length || bulk.pending} onClick={() => setAll(false)}>
              <BellOff /> Turn off{picked.length - offCount < picked.length ? ` (${picked.length - offCount})` : ""}
            </Button>
            <Button size="sm" variant="outline" className={cn(pill, "text-destructive")} disabled={bulk.pending} onClick={() => setConfirmDelete(true)}>
              <Trash2 /> Delete
            </Button>
          </>
        )}
      </BulkBar>
      <ConfirmBulk open={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete ${countOf(picked.length, "channel")}?`} confirm="Delete" onConfirm={deleteAll}>
        {`Their stored secrets are erased, ${plural(subCount, "subscription")} to them ${subCount === 1 ? "is" : "are"} deleted, and queued sends to them are dropped.`}
      </ConfirmBulk>
    </>
  );
}

// ───────────────────────── page ─────────────────────────

export default function Page() {
  const ws = useWs();
  const { catalog, channels, subs, log, label } = useAlerts(ws);
  const email = useWsQuery<EmailSettings>(ws, "/email", { key: ["email"] });
  const [tab, setTab] = useState("subscriptions");
  const [subDialog, setSubDialog] = useState<{ open: boolean; editing: AlertSubscriptionItem | null }>({ open: false, editing: null });
  const [chDialog, setChDialog] = useState<{ open: boolean; editing: AlertChannelItem | null }>({ open: false, editing: null });
  const [deleting, setDeleting] = useState<{ kind: "channel"; item: AlertChannelItem } | { kind: "subscription"; item: AlertSubscriptionItem } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);

  const channelById = useMemo(() => new Map((channels.data ?? []).map((c) => [c.id, c])), [channels.data]);
  const failing = useMemo(() => {
    const seen = new Set<string>();
    return (log.data ?? []).filter((d) => (seen.has(d.delivery_id) ? false : (seen.add(d.delivery_id), true))).filter((d) => d.status !== "sent").length;
  }, [log.data]);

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
  const ready = !!(catalog.data && channels.data && subs.data);
  const addChannel = () => setChDialog({ open: true, editing: null });

  return (
    <>
      <PageHeader
        title="Alerts"
        description="Choose which events reach which channel. Every delivery is logged, and failed ones are retried with backoff."
        actions={
          <>
            <Button variant="outline" onClick={addChannel}>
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
          <SubscriptionsTab
            ws={ws}
            ready={ready}
            subs={subs.data ?? []}
            channels={channels.data ?? []}
            catalog={catalog.data}
            label={label}
            onNew={() => setSubDialog({ open: true, editing: null })}
            onAddChannel={addChannel}
            onEdit={(s) => setSubDialog({ open: true, editing: s })}
            onDelete={(s) => setDeleting({ kind: "subscription", item: s })}
            sendTest={sendTest}
            testing={testing}
          />
        </TabsContent>

        <TabsContent value="log" className="space-y-4">
          <LogTab ws={ws} log={log} channels={channels.data ?? []} label={label} onOpen={setSelected} retry={retry} />
        </TabsContent>

        <TabsContent value="channels" className="space-y-4">
          <ChannelsTab ws={ws} channels={channels.data} onAdd={addChannel} onEdit={(c) => setChDialog({ open: true, editing: c })} onDelete={(c) => setDeleting({ kind: "channel", item: c })} sendTest={sendTest} testing={testing} />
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
          onAddChannel={() => (setTab("channels"), addChannel())}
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
