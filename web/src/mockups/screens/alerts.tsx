import { Bell, BellOff, BellRing, Blocks, Bot, Braces, Briefcase, Building2, CheckCircle2, CircleAlert, CircleDashed, CircleX, Clock, Eye, GitPullRequest, KeyRound, Layers, ListOrdered, Lock, type LucideIcon, Mail, MoreHorizontal, OctagonAlert, Pencil, Plus, Radio, RefreshCw, ScrollText, Send, Server, ShieldCheck, Trash2, TriangleAlert, User, UsersRound, Webhook } from "lucide-react";
import { type ComponentProps, type ReactElement, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { alertChannels, alertEvents, type ChannelName, channelNames, type Delivery, deliveries, type Edition, enterpriseOnlyEvents, lockedBy, notSetUp, payloadFor, personalOnlyEvents, repos, retrySchedule, scheduleSeconds, type Subscription, subscriptions, targetPlaceholder, teams } from "../data";
import { Code, HostIcon, Locked, PageHeader } from "../kit";
import { useNav } from "../lib/nav";

interface Sub extends Omit<Subscription, "channel"> {
  channel: ChannelName;
}

function addSeconds(at: string, s: number) {
  const [h, m, sec] = at.split(":").map(Number);
  const t = h * 3600 + m * 60 + sec + s;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(t / 3600) % 24)}:${pad(Math.floor(t / 60) % 60)}:${pad(t % 60)}`;
}

// ───────────────────────── helpers ─────────────────────────

function BusyButton({ children, icon, onDone, ms = 900, ...props }: Omit<ComponentProps<typeof Button>, "onClick"> & { icon?: ReactNode; onDone: () => void; ms?: number }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      {...props}
      disabled={busy || props.disabled}
      onClick={(e) => {
        e.stopPropagation();
        setBusy(true);
        setTimeout(() => {
          setBusy(false);
          onDone();
        }, ms);
      }}
    >
      {busy ? <Spinner data-icon="inline-start" /> : icon}
      {children}
    </Button>
  );
}

function DeliveryBadge({ status }: { status: Delivery["status"] }) {
  if (status === "delivered")
    return (
      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 /> Delivered
      </Badge>
    );
  if (status === "retrying")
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

/** Alert channel → brand. Email and webhooks aren't one product, so they get a lucide icon. */
const channelBrand: Partial<Record<ChannelName, BrandId>> = { Slack: "slack", Teams: "microsoftteams", Discord: "discord", "Google Chat": "googlechat", Mattermost: "mattermost" };
const channelFallback: Partial<Record<ChannelName, LucideIcon>> = { Email: Mail, Webhook };

function ChannelIcon({ channel, tone, className }: { channel: ChannelName; tone?: "color" | "mono"; className?: string }) {
  return <BrandIcon brand={channelBrand[channel]} tone={tone} fallback={channelFallback[channel]} className={className} />;
}

function ChannelTile({ channel }: { channel: ChannelName }) {
  return (
    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border bg-background">
      <ChannelIcon channel={channel} className="size-5" />
    </span>
  );
}

const eventGroupIcon: Record<string, LucideIcon> = { Auth: KeyRound, Agents: Bot, Reviews: GitPullRequest, "Limits & guardrails": ShieldCheck, System: Server };

function EventGroupIcon({ group, className }: { group: string; className?: string }) {
  const Icon = eventGroupIcon[group] ?? Bell;
  return <Icon className={className} />;
}

function ScopeIcon({ scope, className }: { scope: string; className?: string }) {
  const Icon = scope.startsWith("Team") ? UsersRound : scope === "Me" ? User : scope === "Workspace" ? Briefcase : Building2;
  return <Icon className={className} />;
}

function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function ChannelCell({ channel, target }: { channel: ChannelName; target: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <ChannelIcon channel={channel} tone="mono" className="text-muted-foreground" />
      <div className="min-w-0">
        <div className="truncate text-xs text-muted-foreground">{channel}</div>
        <div className="truncate font-mono text-xs">{target}</div>
      </div>
    </div>
  );
}

function scopeText(scope: string, edition: Edition) {
  return edition === "personal" ? "Workspace" : scope;
}

// ───────────────────────── new subscription ─────────────────────────

function NewSubscriptionDialog({ open, onOpenChange, onCreate }: { open: boolean; onOpenChange: (o: boolean) => void; onCreate: (subs: Sub[]) => void }) {
  const { edition, go } = useNav();
  const enterprise = edition === "enterprise";
  const [events, setEvents] = useState<Set<string>>(new Set());
  const [channel, setChannel] = useState<ChannelName>("Slack");
  const [target, setTarget] = useState("");
  const [scope, setScope] = useState<"org" | "team" | "me">("org");
  const [team, setTeam] = useState(teams[0].name);
  const [repo, setRepo] = useState("any");
  const [severity, setSeverity] = useState("any");
  const [lock, setLock] = useState(false);

  const groups = alertEvents.map((g) => ({ ...g, events: g.events.filter((e) => (enterprise ? !personalOnlyEvents.has(e) : !enterpriseOnlyEvents.has(e))) }));

  const reset = () => {
    setEvents(new Set());
    setTarget("");
    setScope("org");
    setRepo("any");
    setSeverity("any");
    setLock(false);
  };

  const create = () => {
    const scopeLabel = !enterprise ? "Workspace" : scope === "org" ? "Org" : scope === "team" ? `Team ${team}` : "Me";
    const filter = [repo !== "any" ? repo : null, severity !== "any" ? `severity ≥ ${severity}` : null].filter(Boolean).join(" · ") || "all";
    const subs: Sub[] = [...events].map((ev, i) => ({
      id: `new-${Date.now()}-${i}`,
      event: ev,
      group: groups.find((g) => g.events.includes(ev))?.group ?? "",
      channel,
      target: target.trim(),
      scope: scopeLabel,
      filter,
      locked: enterprise && lock && scope !== "me" ? (scope === "org" ? "org Acme Inc." : `team ${team}`) : undefined,
      enabled: true,
    }));
    onCreate(subs);
    onOpenChange(false);
    reset();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New subscription</DialogTitle>
          <DialogDescription>Pick events and where they go. One subscription is created per event.</DialogDescription>
        </DialogHeader>
        <div className="-mx-4 min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-1">
          <div className="space-y-4">
            <p className="text-sm font-medium">Events {events.size > 0 && <span className="font-normal text-muted-foreground">· {events.size} selected</span>}</p>
            {groups.map((g) => (
              <FieldSet key={g.group} className="gap-2">
                <FieldLegend variant="label" className="mb-0 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <EventGroupIcon group={g.group} className="size-3.5" /> {g.group}
                </FieldLegend>
                <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
                  {g.events.map((ev) => (
                    <Label key={ev} className="font-normal">
                      <Checkbox
                        checked={events.has(ev)}
                        onCheckedChange={(v) => {
                          const next = new Set(events);
                          if (v) next.add(ev);
                          else next.delete(ev);
                          setEvents(next);
                        }}
                      />
                      {ev}
                    </Label>
                  ))}
                </div>
              </FieldSet>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel>Channel</FieldLabel>
              <Select value={channel} onValueChange={(v) => setChannel(v as ChannelName)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {channelNames.map((c) => (
                    <SelectItem key={c} value={c}>
                      <ChannelIcon channel={c} />
                      {c}
                      {notSetUp.has(c) && <span className="text-muted-foreground"> · not set up</span>}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {notSetUp.has(channel) && (
                <FieldDescription>
                  {channel} isn't set up yet.{" "}
                  <Button variant="link" size="xs" className="h-auto px-0" onClick={() => go("integrations")}>
                    <Blocks data-icon="inline-start" /> Set it up in Integrations
                  </Button>
                </FieldDescription>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor="sub-target">Target</FieldLabel>
              <Input id="sub-target" className={channel === "Webhook" ? "font-mono text-xs" : undefined} placeholder={targetPlaceholder[channel]} value={target} onChange={(e) => setTarget(e.target.value)} />
            </Field>
          </div>

          <Field>
            <FieldLabel>Scope</FieldLabel>
            {enterprise ? (
              <>
                <RadioGroup value={scope} onValueChange={(v) => setScope(v as "org" | "team" | "me")} className="sm:grid-cols-3">
                  {(
                    [
                      ["org", "Org", "Everyone in Acme Inc."],
                      ["team", "Team", "One team's repos and members"],
                      ["me", "Me", "Only events about me"],
                    ] as const
                  ).map(([v, t, d]) => (
                    <FieldLabel key={v} htmlFor={`scope-${v}`}>
                      <Field orientation="horizontal">
                        <RadioGroupItem value={v} id={`scope-${v}`} />
                        <FieldContent>
                          <FieldTitle>
                            <ScopeIcon scope={t} className="size-4 text-muted-foreground" /> {t}
                          </FieldTitle>
                          <FieldDescription className="text-xs">{d}</FieldDescription>
                        </FieldContent>
                      </Field>
                    </FieldLabel>
                  ))}
                </RadioGroup>
                {scope === "team" && (
                  <Select value={team} onValueChange={setTeam}>
                    <SelectTrigger className="w-full sm:w-48" aria-label="Team">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {teams.map((t) => (
                        <SelectItem key={t.id} value={t.name}>
                          <UsersRound /> {t.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Workspace · Personal</p>
            )}
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel>Repository</FieldLabel>
              <Select value={repo} onValueChange={setRepo}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">
                    <Layers /> Any repository
                  </SelectItem>
                  {repos
                    .filter((r) => (enterprise ? r.host !== "local" : true))
                    .map((r) => (
                      <SelectItem key={r.id} value={r.name}>
                        <HostIcon host={r.host} /> {r.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>Severity</FieldLabel>
              <Select value={severity} onValueChange={setSeverity}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">
                    <Layers /> Any severity
                  </SelectItem>
                  <SelectItem value="critical">
                    <OctagonAlert className="text-destructive" /> Critical
                  </SelectItem>
                  <SelectItem value="major">
                    <TriangleAlert className="text-amber-600 dark:text-amber-400" /> Major or above
                  </SelectItem>
                  <SelectItem value="minor">
                    <CircleAlert className="text-sky-600 dark:text-sky-400" /> Minor or above
                  </SelectItem>
                </SelectContent>
              </Select>
              <FieldDescription>Applies to review events.</FieldDescription>
            </Field>
          </div>

          {enterprise && scope !== "me" && (
            <Field orientation="horizontal" className="rounded-lg border p-3">
              <FieldContent>
                <FieldLabel htmlFor="sub-lock">
                  <Lock className="size-4 text-muted-foreground" /> Lock on for everyone below
                </FieldLabel>
                <FieldDescription>Teams and members can't turn it off. Admins only.</FieldDescription>
              </FieldContent>
              <Switch id="sub-lock" checked={lock} onCheckedChange={setLock} />
            </Field>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={events.size === 0 || !target.trim()} onClick={create}>
            <Plus data-icon="inline-start" /> Create{events.size > 1 ? ` ${events.size} subscriptions` : " subscription"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── delivery sheet ─────────────────────────

function DeliveryDetail({ d, onRetry }: { d: Delivery; onRetry: () => void }) {
  const { edition } = useNav();
  const p = payloadFor(d, edition);
  const channel = d.channel as ChannelName;
  const signature = `sha256=${(d.id + p.event).split("").map((c) => c.charCodeAt(0).toString(16)).join("").slice(0, 24)}…`;
  const host = d.target.startsWith("http") ? d.target : `https://${d.target}/hooks/corev`;
  const headers = `POST ${host}
Content-Type: application/json
User-Agent: corev/2.0.0
X-Corev-Event: ${p.event}
X-Corev-Delivery: dlv_${d.id}
X-Corev-Timestamp: 1765375265
X-Corev-Signature: ${signature}`;

  const attempts = Array.from({ length: d.attempts }, (_, i) => {
    const last = i === d.attempts - 1;
    const result = d.status === "delivered" && last ? `200 · ${d.latency}` : d.latency === "timeout" ? "timeout after 10 s" : d.status === "delivered" ? "429 · rate limited" : `${d.latency} · bad gateway`;
    return { n: i + 1, at: addSeconds(d.at, scheduleSeconds[i] ?? 0), result, ok: d.status === "delivered" && last };
  });
  const next = d.status === "retrying" ? addSeconds(d.at, scheduleSeconds[d.attempts] ?? 0) : undefined;

  return (
    <>
      <SheetHeader className="border-b">
        <div className="flex min-w-0 items-start gap-3 pr-8">
          <ChannelTile channel={channel} />
          <div className="min-w-0 space-y-1">
            <SheetTitle className="flex flex-wrap items-center gap-2">
              {p.name} <DeliveryBadge status={d.status} />
            </SheetTitle>
            <SheetDescription className="break-words">
              {p.subject && <>{p.subject} · </>}
              {channel} {d.target} · {d.at}
            </SheetDescription>
          </div>
        </div>
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
        {channel === "Webhook" ? (
          <section className="space-y-2">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <Send className="size-4 text-muted-foreground" /> Request
            </h3>
            <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed">{headers}</pre>
            <p className="text-xs text-muted-foreground">
              Verify with HMAC-SHA256 of <Code>timestamp.body</Code> and the signing secret. Reject timestamps older than 5 minutes.
            </p>
          </section>
        ) : (
          <section className="space-y-2">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <Eye className="size-4 text-muted-foreground" /> Rendered for <ChannelIcon channel={channel} tone="mono" /> {channel}
            </h3>
            <div className="space-y-1.5 rounded-lg border p-3 text-sm">
              {channel === "Email" && <p className="text-xs text-muted-foreground">Subject: [corev] {p.name}{p.subject ? ` · ${p.subject}` : ""}</p>}
              <p className="font-medium">
                {p.name}
                {p.subject ? ` in ${p.subject}` : ""}
              </p>
              <p className="text-muted-foreground">
                {p.event === "review.critical_finding"
                  ? "Idempotency key comes from a header the caller controls. src/webhooks/idempotency.ts:20"
                  : p.event === "limits.budget_80"
                    ? "Team Payments has used $18.20 of its $20.00 daily budget."
                    : p.event === "review.post_blocked"
                      ? "Post blocked: a critical finding needs a Maintainer to approve."
                      : p.event === "auth.failed_signins"
                        ? "7 failed sign-ins from 203.0.113.9 in 10 minutes."
                        : "A review finished: 1 major, 3 minor, 2 nit."}
              </p>
              <p className="text-xs text-primary underline underline-offset-3">View in corev</p>
            </div>
          </section>
        )}

        <section className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <Braces className="size-4 text-muted-foreground" /> Payload {channel === "Webhook" ? "(signed JSON)" : "(event JSON)"}
          </h3>
          <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed">{p.json}</pre>
        </section>

        <section className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <ListOrdered className="size-4 text-muted-foreground" /> Attempts
          </h3>
          <ol className="divide-y rounded-lg border">
            {attempts.map((a) => (
              <li key={a.n} className="flex items-center gap-3 px-3 py-2 text-xs">
                {a.ok ? <CheckCircle2 aria-label="Succeeded" className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <CircleX aria-label="Failed" className="size-4 shrink-0 text-destructive" />}
                <span className="w-4 shrink-0 text-muted-foreground">{a.n}</span>
                <span className="shrink-0 font-mono text-muted-foreground">{a.at}</span>
                <span className="min-w-0 truncate">{a.result}</span>
              </li>
            ))}
            {next && (
              <li className="flex items-center gap-3 px-3 py-2 text-xs text-muted-foreground">
                <Clock className="size-4 shrink-0" />
                <span className="w-4 shrink-0">{d.attempts + 1}</span>
                <span className="shrink-0 font-mono">{next}</span>
                <span>scheduled</span>
              </li>
            )}
          </ol>
          <p className="text-xs text-muted-foreground">
            Retries back off: {retrySchedule.slice(1).join(", ")}. After 6 attempts the delivery is marked failed.
          </p>
        </section>
      </div>
      {d.status !== "delivered" && (
        <SheetFooter className="flex-row justify-end border-t">
          <BusyButton icon={<RefreshCw data-icon="inline-start" />} ms={1100} onDone={onRetry}>
            Retry now
          </BusyButton>
        </SheetFooter>
      )}
    </>
  );
}

// ───────────────────────── page ─────────────────────────

export default function Screen() {
  const { edition } = useNav();
  // Remount on edition switch so edition-seeded state resets.
  return <AlertsPage key={edition} />;
}

function AlertsPage() {
  const { edition, go } = useNav();
  const enterprise = edition === "enterprise";

  const [subs, setSubs] = useState<Sub[]>(() =>
    subscriptions
      .filter((s) => (enterprise ? !personalOnlyEvents.has(s.event) : !enterpriseOnlyEvents.has(s.event) && !s.scope.startsWith("Team")))
      .map((s) => ({ ...s, channel: s.channel as ChannelName, locked: enterprise ? s.locked : undefined })),
  );
  const [log, setLog] = useState(() => deliveries.filter((d) => enterprise || !d.event.startsWith("Failed sign-ins")));
  const [groupFilter, setGroupFilter] = useState("all");
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<Delivery | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const shownSubs = subs.filter((s) => groupFilter === "all" || s.group === groupFilter);
  const failing = log.filter((d) => d.status !== "delivered").length;

  const retry = (d: Delivery) => {
    const updated: Delivery = { ...d, status: "delivered", attempts: d.attempts + 1, latency: "410 ms" };
    setLog((l) => l.map((x) => (x.id === d.id ? updated : x)));
    if (selected?.id === d.id) setSelected(updated);
    toast.success("Delivered", { description: `${d.event} · attempt ${d.attempts + 1} · 410 ms` });
  };

  return (
    <>
      <PageHeader
        title="Alerts"
        description="Choose which events reach which channel. Every delivery is logged, and failed ones are retried with backoff."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus data-icon="inline-start" /> New subscription
          </Button>
        }
      />

      <Tabs defaultValue="subscriptions" className="gap-4">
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
            <Radio /> Channels
          </TabsTrigger>
        </TabsList>

        <TabsContent value="subscriptions" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={groupFilter} onValueChange={setGroupFilter}>
              <SelectTrigger className="w-full sm:w-52" aria-label="Filter by event group">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  <Layers /> All event groups
                </SelectItem>
                {alertEvents.map((g) => (
                  <SelectItem key={g.group} value={g.group}>
                    <EventGroupIcon group={g.group} /> {g.group}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-xs text-muted-foreground sm:ml-auto">
              {shownSubs.length} {shownSubs.length === 1 ? "subscription" : "subscriptions"}
            </span>
          </div>
          <Card className="py-0">
            {shownSubs.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <BellOff />
                  </EmptyMedia>
                  <EmptyTitle>No subscriptions in {groupFilter}</EmptyTitle>
                  <EmptyDescription>Create one to get these events in a channel.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-4">Event</TableHead>
                    <TableHead className="hidden sm:table-cell">Channel</TableHead>
                    <TableHead className="hidden md:table-cell">Scope</TableHead>
                    <TableHead className="hidden lg:table-cell">Filter</TableHead>
                    <TableHead className="text-right">On</TableHead>
                    <TableHead className="w-10 pr-4">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shownSubs.map((s) => {
                    const sw = <Switch checked={s.enabled} disabled={!!s.locked} aria-label={`${s.event} to ${s.target}`} onCheckedChange={(v) => setSubs(subs.map((x) => (x.id === s.id ? { ...x, enabled: v } : x)))} />;
                    return (
                      <TableRow key={s.id}>
                        <TableCell className="max-w-[13rem] pl-4 sm:max-w-none">
                          <div className="flex min-w-0 items-center gap-2 font-medium">
                            <EventGroupIcon group={s.group} className="size-4 shrink-0 text-muted-foreground" />
                            <span className="truncate">{s.event}</span>
                          </div>
                          <div className="truncate text-xs text-muted-foreground">
                            <span className="sm:hidden">
                              {s.channel} · {s.target}
                            </span>
                            <span className="hidden sm:inline">{s.group}</span>
                          </div>
                        </TableCell>
                        <TableCell className="hidden max-w-[16rem] sm:table-cell">
                          <ChannelCell channel={s.channel} target={s.target} />
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          <Badge variant="outline" className="text-muted-foreground">
                            <ScopeIcon scope={scopeText(s.scope, edition)} /> {scopeText(s.scope, edition)}
                          </Badge>
                        </TableCell>
                        <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">{s.filter}</TableCell>
                        <TableCell className="text-right">
                          {s.locked ? (
                            <Locked layer={s.locked} by={lockedBy[s.locked] ?? "Maya Chen"}>
                              {sw}
                            </Locked>
                          ) : (
                            sw
                          )}
                        </TableCell>
                        <TableCell className="pr-4">
                          <DropdownMenu>
                            <Tip label="More actions">
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${s.event}`}>
                                  <MoreHorizontal />
                                </Button>
                              </DropdownMenuTrigger>
                            </Tip>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => toast.success("Test alert sent", { description: `${s.event} → ${s.channel} ${s.target}` })}>
                                <Send /> Send test
                              </DropdownMenuItem>
                              <DropdownMenuItem disabled={!!s.locked} onSelect={() => toast.info("Editing opens the subscription form", { description: s.event })}>
                                <Pencil /> Edit
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                variant="destructive"
                                disabled={!!s.locked}
                                onSelect={() => {
                                  const before = subs;
                                  setSubs(subs.filter((x) => x.id !== s.id));
                                  toast.success(`Deleted “${s.event}” to ${s.target}`, { action: { label: "Undo", onClick: () => setSubs(before) } });
                                }}
                              >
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
          {enterprise && <p className="text-xs text-muted-foreground">Locked subscriptions were turned on for everyone by an admin. Hover the switch to see who.</p>}
        </TabsContent>

        <TabsContent value="log" className="space-y-4">
          <Card className="py-0">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="hidden pl-4 sm:table-cell">Time</TableHead>
                  <TableHead className="pl-4 sm:pl-2">Event</TableHead>
                  <TableHead className="hidden sm:table-cell">Channel</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Attempts</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Latency</TableHead>
                  <TableHead className="pr-4 text-right">
                    <span className="sr-only">Retry</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {log.map((d) => (
                  <TableRow
                    key={d.id}
                    tabIndex={0}
                    className="cursor-pointer"
                    onClick={() => {
                      setSelected(d);
                      setSheetOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        setSelected(d);
                        setSheetOpen(true);
                      }
                    }}
                  >
                    <TableCell className="hidden pl-4 font-mono text-xs text-muted-foreground sm:table-cell">{d.at}</TableCell>
                    <TableCell className="max-w-[12rem] pl-4 sm:max-w-[18rem] sm:pl-2 lg:max-w-none">
                      <div className="truncate">{d.event}</div>
                      <div className="truncate text-xs text-muted-foreground sm:hidden">
                        <span className="font-mono">{d.at}</span> · {d.channel} {d.target}
                      </div>
                    </TableCell>
                    <TableCell className="hidden max-w-[12rem] sm:table-cell">
                      <ChannelCell channel={d.channel as ChannelName} target={d.target} />
                    </TableCell>
                    <TableCell>
                      <DeliveryBadge status={d.status} />
                    </TableCell>
                    <TableCell className="hidden text-right tabular-nums md:table-cell">{d.attempts}</TableCell>
                    <TableCell className="hidden text-right text-muted-foreground md:table-cell">{d.latency}</TableCell>
                    <TableCell className="pr-4 text-right">
                      {d.status === "failed" && (
                        <BusyButton variant="outline" size="xs" icon={<RefreshCw data-icon="inline-start" />} ms={1100} onDone={() => retry(d)}>
                          Retry
                        </BusyButton>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          <p className="text-xs text-muted-foreground">Today, newest first. Click a delivery to see the payload and each attempt.</p>
        </TabsContent>

        <TabsContent value="channels">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {alertChannels.map((c) => {
              const count = subs.filter((s) => s.channel === c.id).length;
              const configured = c.status !== "untested";
              return (
                <Card key={c.id} size="sm">
                  <CardHeader>
                    <div className="flex min-w-0 items-start gap-3">
                      <ChannelTile channel={c.id} />
                      <div className="min-w-0 space-y-0.5">
                        <CardTitle className="truncate">{c.name}</CardTitle>
                        <CardDescription className="truncate text-xs">{c.detail}</CardDescription>
                      </div>
                    </div>
                    <CardAction>
                      {configured ? (
                        c.status === "ok" ? (
                          <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 /> Working
                          </Badge>
                        ) : (
                          <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
                            <TriangleAlert /> Failing
                          </Badge>
                        )
                      ) : (
                        <Badge variant="outline" className="text-muted-foreground">
                          <CircleDashed /> Not set up
                        </Badge>
                      )}
                    </CardAction>
                  </CardHeader>
                  <CardContent className="flex-1 space-y-1 text-xs text-muted-foreground">
                    <p>{configured ? `${count} ${count === 1 ? "subscription" : "subscriptions"}` : "Set it up in Integrations to send alerts here."}</p>
                    {c.note && (
                      <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
                        <TriangleAlert className="mt-px size-3.5 shrink-0" /> {c.note}
                      </p>
                    )}
                  </CardContent>
                  <CardFooter className="flex-wrap gap-2">
                    {configured && c.test ? (
                      <BusyButton
                        variant="outline"
                        size="sm"
                        icon={<Send data-icon="inline-start" />}
                        onDone={() => {
                          const t = c.test;
                          if (!t) return;
                          if (t.ok) toast.success(t.title, { description: t.description });
                          else toast.warning(t.title, { description: t.description });
                        }}
                      >
                        Send test alert
                      </BusyButton>
                    ) : (
                      <Button variant="outline" size="sm" onClick={() => go("integrations")}>
                        <Plus data-icon="inline-start" /> Set up
                      </Button>
                    )}
                  </CardFooter>
                </Card>
              );
            })}
          </div>
        </TabsContent>
      </Tabs>

      <NewSubscriptionDialog
        open={creating}
        onOpenChange={setCreating}
        onCreate={(n) => {
          setSubs([...subs, ...n]);
          toast.success(`Created ${n.length} ${n.length === 1 ? "subscription" : "subscriptions"}`, { description: `${n[0]?.channel} ${n[0]?.target}` });
        }}
      />

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          {selected && <DeliveryDetail key={selected.id} d={selected} onRetry={() => retry(selected)} />}
        </SheetContent>
      </Sheet>
    </>
  );
}
