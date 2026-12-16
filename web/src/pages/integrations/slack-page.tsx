import type { IntegrationRecord, IntegrationTest } from "@shared/integrations";
import { useParams } from "@tanstack/react-router";
import {
  AtSign,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  Copy,
  ExternalLink,
  FileCode2,
  Hash,
  KeyRound,
  Link2,
  ListChecks,
  MessageSquare,
  Plug,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  SquareTerminal,
  Trash2,
  TriangleAlert,
  UserCheck,
  Users,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { BrandIcon } from "@/components/brand-icon";
import { ConfirmBulk } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, useSelection } from "@/components/data/use-collection";
import { BulkBar } from "@/components/data/view-toggle";
import { Code, PageHeader } from "@/components/kit";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type AgentsResponse, ago, api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { useCan } from "@/lib/can";
import { Need } from "@/lib/can-gate";
import { cn } from "@/lib/utils";

// Integrations → Slack (plan §7a): one Slack app per workspace or org, created from a
// prefilled manifest, connected over Socket Mode from this tenant's worker. Here: the
// manifest link, the two tokens, the connection status and test, channel defaults, who may
// use the bot (an allowlist in Personal, member matching in Enterprise), and removal.

interface ChannelConf {
  name?: string;
  repos?: string[];
  group?: string;
}
interface SlackConfig {
  allow?: string[];
  match_email?: boolean;
  channels?: Record<string, ChannelConf>;
  [k: string]: unknown;
}
interface Manifest {
  manifest: unknown;
  url: string;
  scopes: string[];
}

const KEY = ["integrations", "items", "slack"];

function Section({ title, icon, description, action, children, footer, className }: { title: string; icon: ReactNode; description?: ReactNode; action?: ReactNode; children: ReactNode; footer?: ReactNode; className?: string }) {
  return (
    <Card className={cn("min-w-0", className)}>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          <span className="flex shrink-0 text-muted-foreground [&_svg:not([class*='size-'])]:size-4">{icon}</span>
          {title}
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className="min-w-0">{children}</CardContent>
      {footer && <CardFooter className="flex-wrap gap-2">{footer}</CardFooter>}
    </Card>
  );
}

function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function copy(text: string, label: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success("Copied", { description: label }),
    () => toast.error("Couldn't copy"),
  );
}

function Step({ n, title, done, children }: { n: number; title: string; done?: boolean; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className={done ? "flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground" : "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium"} aria-label={done ? `Step ${n}, done` : `Step ${n}`}>
        {done ? <Check className="size-3.5" /> : n}
      </span>
      <div className="min-w-0 flex-1 space-y-2 pb-5">
        <p className="pt-0.5 text-sm font-medium">{title}</p>
        {children}
      </div>
    </li>
  );
}

export function SlackStatus({ record }: { record: IntegrationRecord | undefined }) {
  if (!record)
    return (
      <Badge variant="outline" className="text-muted-foreground">
        <Plug /> Not set up
      </Badge>
    );
  const s = record.enabled ? record.status.state : "off";
  if (s === "connected")
    return (
      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 /> Connected
      </Badge>
    );
  if (s === "connecting")
    return (
      <Badge variant="outline">
        <Spinner /> Connecting
      </Badge>
    );
  if (s === "error")
    return (
      <Badge className="bg-destructive/10 text-destructive">
        <TriangleAlert /> Error
      </Badge>
    );
  return (
    <Badge variant="outline" className="text-muted-foreground">
      <CircleDashed /> {record.enabled ? "Off" : "Turned off"}
    </Badge>
  );
}

export default function Page() {
  const ws = useParams({ from: "/w/$ws" }).ws;
  const meta = useMeta();
  const enterprise = meta?.edition === "enterprise";
  const tenant = meta?.tenant_word ?? "workspace";
  // Polls while connecting, so the status settles without a reload.
  const items = useWsQuery<IntegrationRecord[]>(ws, "/integrations/items?kind=slack", {
    key: KEY,
    refetchInterval: (q) => ((q.state.data as IntegrationRecord[] | undefined)?.some((r) => r.enabled && r.status.state === "connecting") ? 2000 : 15_000),
  });
  const rec = items.data?.[0];

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <BrandIcon brand="slack" fallback={MessageSquare} className="size-6" /> Slack
          </span>
        }
        description={`@corev review in threads, live progress and a Post to PR button. One Slack app per ${tenant}, over Socket Mode: no public URL needed.`}
        actions={rec ? <EnableSwitch ws={ws} record={rec} /> : undefined}
      />
      {items.error ? (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertDescription>
            Couldn't load the Slack settings: {items.error.message}{" "}
            <Button variant="link" size="xs" className="h-auto px-0" onClick={() => items.refetch()}>
              <RefreshCw data-icon="inline-start" /> Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : !items.data ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-96 rounded-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <SetupCard ws={ws} record={rec} tenant={tenant} />
          <div className="flex min-w-0 flex-col gap-4">
            {rec && <WhoCard ws={ws} record={rec} enterprise={enterprise} />}
            {rec && <ChannelsCard ws={ws} record={rec} />}
            <CommandsCard enterprise={enterprise} />
          </div>
        </div>
      )}
    </>
  );
}

function useSave(ws: string, record: IntegrationRecord | undefined) {
  return useWsMutation(ws, (body: { config?: SlackConfig; enabled?: boolean; secrets?: Record<string, string | null> }) => api<IntegrationRecord>(wsPath(ws, `/integrations/items/${record!.id}`), { method: "PUT", body }), { invalidate: [KEY] });
}

function EnableSwitch({ ws, record }: { ws: string; record: IntegrationRecord }) {
  const save = useSave(ws, record);
  return (
    <div className="flex items-center gap-3">
      <SlackStatus record={record} />
      <Need ws={ws} perm="integrations.manage">
        <Field orientation="horizontal" className="w-auto gap-2">
          <Switch id="slack-enabled" checked={record.enabled} disabled={save.isPending} onCheckedChange={(on) => save.mutate({ enabled: on }, { onSuccess: () => toast.success(on ? "Slack bot turned on" : "Slack bot turned off") })} />
          <FieldLabel htmlFor="slack-enabled" className="flex items-center gap-1.5">
            <Power className="size-4 text-muted-foreground" /> On
          </FieldLabel>
        </Field>
      </Need>
    </div>
  );
}

function SetupCard({ ws, record, tenant }: { ws: string; record: IntegrationRecord | undefined; tenant: string }) {
  const manifest = useWsQuery<Manifest>(ws, "/integrations/slack/manifest", { key: ["integrations", "slack", "manifest"], staleTime: Infinity, retry: false });
  const [bot, setBot] = useState("");
  const [app, setApp] = useState("");
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const has = (f: string) => record?.secrets.includes(f) ?? false;

  const create = useWsMutation(ws, () => api<IntegrationRecord>(wsPath(ws, "/integrations/items"), { body: { kind: "slack", name: "Slack", config: {}, secrets: { bot_token: bot, app_token: app } } }), {
    invalidate: [KEY],
    silentError: true,
    onSuccess: () => {
      setBot("");
      setApp("");
      toast.success("Slack connected", { description: "The bot is opening its socket now." });
    },
    onError: (e) => setError(e.message),
  });
  const save = useWsMutation(ws, () => api<IntegrationRecord>(wsPath(ws, `/integrations/items/${record!.id}`), { method: "PUT", body: { secrets: { ...(bot ? { bot_token: bot } : {}), ...(app ? { app_token: app } : {}) } } }), {
    invalidate: [KEY],
    silentError: true,
    onSuccess: () => {
      setBot("");
      setApp("");
      toast.success("Tokens replaced", { description: "The bot reconnects with them." });
    },
    onError: (e) => setError(e.message),
  });
  const test = useWsMutation(ws, () => api<IntegrationTest>(wsPath(ws, `/integrations/items/${record!.id}/test`), { body: {} }), {
    invalidate: [KEY],
    onSuccess: (r) => (r.ok ? toast.success("Slack answered", { description: r.detail }) : toast.error("Slack test failed", { description: r.detail })),
  });
  const remove = useWsMutation(ws, () => api(wsPath(ws, `/integrations/items/${record!.id}`), { method: "DELETE" }), { invalidate: [KEY], success: "Slack removed: its tokens are erased" });

  const tokensOk = (record ? bot || app : bot && app) && (!bot || bot.startsWith("xoxb-")) && (!app || app.startsWith("xapp-"));
  const submit = () => {
    setError("");
    (record ? save : create).mutate();
  };
  const st = record?.status;

  return (
    <Section
      title="Set up"
      icon={<Plug />}
      description={record ? `Added ${ago(record.created_at)}${record.created_by ? ` by ${record.created_by}` : ""}.` : `Three steps, a couple of minutes. The socket runs in this ${tenant}'s worker.`}
      footer={
        record ? (
          <>
            <Need ws={ws} perm="integrations.manage">
              <Button variant="outline" size="sm" disabled={test.isPending} onClick={() => test.mutate()}>
                {test.isPending ? <Spinner data-icon="inline-start" /> : <Zap data-icon="inline-start" />} Test connection
              </Button>
            </Need>
            <Need ws={ws} perm="integrations.manage">
              <Button variant="ghost" size="sm" className="ml-auto text-destructive" disabled={remove.isPending} onClick={() => setRemoving(true)}>
                {remove.isPending ? <Spinner data-icon="inline-start" /> : <Trash2 data-icon="inline-start" />} Remove
              </Button>
            </Need>
          </>
        ) : undefined
      }
    >
      <ol>
        <Step n={1} title="Create the app from the manifest" done={!!record}>
          <p className="text-xs text-muted-foreground">Opens Slack with corev's manifest filled in: Socket Mode, the app_mention and DM events, /corev, interactivity, and the scopes below. Pick your Slack workspace, create it, then install it.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={!manifest.data} asChild={!!manifest.data}>
              {manifest.data ? (
                <a href={manifest.data.url} target="_blank" rel="noreferrer noopener">
                  <BrandIcon brand="slack" fallback={MessageSquare} /> Create app in Slack <ExternalLink data-icon="inline-end" />
                </a>
              ) : (
                <span>
                  <BrandIcon brand="slack" fallback={MessageSquare} /> Create app in Slack
                </span>
              )}
            </Button>
          </div>
          {manifest.data && (
            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button variant="link" size="xs" className="group h-auto px-0">
                  <FileCode2 data-icon="inline-start" /> View manifest <ChevronDown data-icon="inline-end" className="transition-transform group-data-[state=open]:rotate-180" />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-2 pt-2">
                <div className="relative">
                  <pre className="max-h-64 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs">{JSON.stringify(manifest.data.manifest, null, 2)}</pre>
                  <Tip label="Copy">
                    <Button variant="ghost" size="icon-xs" className="absolute top-2 right-2" aria-label="Copy manifest" onClick={() => copy(JSON.stringify(manifest.data!.manifest, null, 2), "Slack app manifest")}>
                      <Copy />
                    </Button>
                  </Tip>
                </div>
                <div className="flex flex-wrap gap-1">
                  {manifest.data.scopes.map((s) => (
                    <Badge key={s} variant="outline" className="font-mono">
                      <ShieldCheck /> {s}
                    </Badge>
                  ))}
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}
        </Step>
        <Step n={2} title="Paste the tokens" done={has("bot_token") && has("app_token")}>
          <form
            id="slack-tokens"
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (tokensOk) submit();
            }}
          >
            <FieldGroup className="gap-3">
              <Field data-invalid={!!bot && !bot.startsWith("xoxb-")}>
                <FieldLabel htmlFor="slack-bot">
                  <KeyRound className="size-4 text-muted-foreground" /> Bot token {has("bot_token") && <Badge variant="outline" className="text-muted-foreground"><Check /> Set</Badge>}
                </FieldLabel>
                <Input id="slack-bot" type="password" autoComplete="off" className="font-mono text-xs" placeholder={has("bot_token") ? "Paste a new one to replace it" : "xoxb-…"} value={bot} onChange={(e) => (setBot(e.target.value.trim()), setError(""))} />
                <FieldDescription>OAuth &amp; Permissions → Bot User OAuth Token, after installing the app.</FieldDescription>
              </Field>
              <Field data-invalid={!!app && !app.startsWith("xapp-")}>
                <FieldLabel htmlFor="slack-app">
                  <KeyRound className="size-4 text-muted-foreground" /> App-level token {has("app_token") && <Badge variant="outline" className="text-muted-foreground"><Check /> Set</Badge>}
                </FieldLabel>
                <Input id="slack-app" type="password" autoComplete="off" className="font-mono text-xs" placeholder={has("app_token") ? "Paste a new one to replace it" : "xapp-…"} value={app} onChange={(e) => (setApp(e.target.value.trim()), setError(""))} />
                <FieldDescription>
                  Basic Information → App-Level Tokens → Generate, with the <Code>connections:write</Code> scope.
                </FieldDescription>
              </Field>
              {error && <FieldError>{error}</FieldError>}
            </FieldGroup>
            <p className="text-xs text-muted-foreground">Stored encrypted. You can replace them, never view them.</p>
            <Need ws={ws} perm="integrations.manage">
              <Button size="sm" type="submit" disabled={!tokensOk || create.isPending || save.isPending}>
                {create.isPending || save.isPending ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" />} {record ? "Replace tokens" : "Save and connect"}
              </Button>
            </Need>
          </form>
        </Step>
        <Step n={3} title="Connect" done={record?.enabled && st?.state === "connected"}>
          {!record ? (
            <p className="text-xs text-muted-foreground">corev opens the socket as soon as both tokens are saved.</p>
          ) : (
            <div className="flex items-start gap-2 rounded-lg border p-3 text-sm">
              {!record.enabled ? (
                <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              ) : st?.state === "connected" ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : st?.state === "error" ? (
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
              ) : (
                <Spinner className="mt-0.5 size-4 shrink-0" />
              )}
              <div className="min-w-0">
                <p className="font-medium">{!record.enabled ? "Turned off" : st?.state === "connected" ? "Socket Mode connected" : st?.state === "error" ? "Not connected" : "Connecting…"}</p>
                <p className="text-xs break-words text-muted-foreground">
                  {!record.enabled ? "Turn it on to open the socket." : (st?.detail ?? "Waiting for Slack.")} {st?.at ? `· ${ago(st.at)}` : ""}
                </p>
              </div>
            </div>
          )}
        </Step>
      </ol>
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove Slack?</AlertDialogTitle>
            <AlertDialogDescription>corev closes the socket and erases both tokens and its channel settings. The app stays in Slack: delete it there too if you're done with it. Accounts people linked stay linked.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <X data-icon="inline-start" /> Cancel
            </AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>
              <Trash2 data-icon="inline-start" /> Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}

function WhoCard({ ws, record, enterprise }: { ws: string; record: IntegrationRecord; enterprise: boolean }) {
  const cfg = record.config as SlackConfig;
  const save = useSave(ws, record);
  const [userId, setUserId] = useState("");
  const allow = cfg.allow ?? [];
  const valid = /^[UW][A-Z0-9]{2,}$/.test(userId.trim().toUpperCase());

  if (enterprise)
    return (
      <Section title="Who can use it" icon={<Users />} description="Slack users act as the org member they're matched to, with that member's role and teams.">
        <div className="space-y-4 text-sm">
          <ul className="space-y-2 text-muted-foreground">
            <li className="flex gap-2">
              <Link2 className="mt-0.5 size-4 shrink-0" />
              <span>
                A member who signed in to corev with Slack is known already. Anyone else says <Code>@corev link</Code> and opens the one-time link the bot sends them privately.
              </span>
            </li>
            <li className="flex gap-2">
              <ShieldCheck className="mt-0.5 size-4 shrink-0" />
              <span>
                Roles apply: <Code>review.run</Code> to start a review, <Code>review.post</Code> for the Post to PR button, and team repo scopes, limits and policies as in corev.
              </span>
            </li>
          </ul>
          <Need ws={ws} perm="integrations.manage">
            <Field orientation="horizontal">
              <Switch id="slack-email" checked={cfg.match_email === true} disabled={save.isPending} onCheckedChange={(on) => save.mutate({ config: { ...cfg, match_email: on } }, { onSuccess: () => toast.success(on ? "Matching by verified email" : "Email matching off") })} />
              <FieldContent>
                <FieldLabel htmlFor="slack-email" className="flex items-center gap-1.5">
                  <AtSign className="size-4 text-muted-foreground" /> Match by verified email
                </FieldLabel>
                <FieldDescription>
                  A Slack user whose confirmed email (<Code>users:read.email</Code>) is a member's email acts as that member without linking. Leave off if your Slack lets people set addresses they don't own.
                </FieldDescription>
              </FieldContent>
            </Field>
          </Need>
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <UserCheck className="mt-0.5 size-4 shrink-0" /> Anyone it can't match gets a private reply that explains how to link.
          </p>
        </div>
      </Section>
    );

  const set = (next: string[]) => save.mutate({ config: { ...cfg, allow: next } }, { onError: () => {} });
  return (
    <Section title="Who can use it" icon={<Users />} description="Only these Slack user IDs can run commands. Anyone else gets a private reply with their own ID, to send you.">
      <div className="space-y-3">
        {allow.length ? (
          <div className="flex flex-wrap gap-1.5">
            {allow.map((u) => (
              <Badge key={u} variant="outline" className="gap-1 pr-1 font-mono">
                <UserCheck /> {u}
                <Need ws={ws} perm="integrations.manage">
                  <Button variant="ghost" size="icon-xs" className="size-4" aria-label={`Remove ${u}`} disabled={save.isPending} onClick={() => set(allow.filter((x) => x !== u))}>
                    <X />
                  </Button>
                </Need>
              </Badge>
            ))}
          </div>
        ) : (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <TriangleAlert className="size-4 text-amber-600 dark:text-amber-400" /> Nobody yet: the bot answers only with how to get added.
          </p>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const id = userId.trim().toUpperCase();
            if (!valid || allow.includes(id)) return;
            set([...allow, id]);
            setUserId("");
          }}
        >
          <Input className="font-mono text-xs" placeholder="U0123ABCD" value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="Slack user ID" />
          <Need ws={ws} perm="integrations.manage">
            <Button variant="outline" type="submit" disabled={!valid || save.isPending}>
              <Plus data-icon="inline-start" /> Add
            </Button>
          </Need>
        </form>
        <p className="text-xs text-muted-foreground">In Slack: your profile → ⋮ → Copy member ID.</p>
      </div>
    </Section>
  );
}

function ChannelsCard({ ws, record }: { ws: string; record: IntegrationRecord }) {
  const cfg = record.config as SlackConfig;
  const channels = Object.entries(cfg.channels ?? {});
  const agents = useWsQuery<AgentsResponse>(ws, "/agents", { key: ["agents"], staleTime: 60_000 });
  const groups = agents.data?.groups ?? [];
  const save = useSave(ws, record);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ id: "", name: "", repos: "", group: "" });
  const [error, setError] = useState("");
  const groupName = (id?: string) => (id ? (groups.find((g) => g.id === id)?.name ?? id) : null);

  const put = (next: Record<string, ChannelConf>, done?: () => void) =>
    save.mutate(
      { config: { ...cfg, channels: next } },
      {
        onSuccess: () => {
          setError("");
          done?.();
        },
        onError: (e) => setError(e.message),
      },
    );
  // Channel defaults: a table only, since they're a short settings list inside this card.
  // Removing several is one config write, like removing one.
  const can = useCan(ws);
  const [groupFilter, setGroupFilter] = useState<string[]>([]);
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [confirmRemove, setConfirmRemove] = useState(false);
  type ChRow = { id: string; c: ChannelConf };
  const rows: ChRow[] = channels.map(([id, c]) => ({ id, c }));
  const chName = (r: ChRow) => r.c.name?.replace(/^#/, "") ?? r.id;
  const shown = rows.filter((r) => !groupFilter.length || groupFilter.includes(r.c.group ?? ""));
  const { selected, setSelected, clear } = useSelection(shown.map((r) => r.id));
  const picked = shown.filter((r) => selected.has(r.id));
  const groupOpts: FilterOption[] = [...countBy(rows, (r) => r.c.group ?? "")].map(([g, n]) => ({ value: g, label: groupName(g) ?? "Default", icon: <Workflow />, count: n }));
  const removeIds = (ids: string[], done?: () => void) => {
    const next = { ...(cfg.channels ?? {}) };
    for (const id of ids) delete next[id];
    put(next, done);
  };
  const removePicked = () => removeIds(picked.map((r) => r.id), () => (clear(), setConfirmRemove(false), toast.success(`Removed ${countOf(picked.length, "channel default")}`)));
  const columns: Column<ChRow>[] = [
    {
      id: "name",
      header: "Channel",
      sortValue: chName,
      className: "font-medium",
      cell: (r) => (
        <>
          <span className="inline-flex items-center gap-1.5">
            <Hash className="size-4 text-muted-foreground" />
            {r.c.name?.replace(/^#/, "") ?? <span className="font-mono text-xs">{r.id}</span>}
          </span>
          {r.c.name && <span className="block font-mono text-xs text-muted-foreground">{r.id}</span>}
        </>
      ),
    },
    { id: "repos", header: "Repos", sortValue: (r) => r.c.repos?.join(", ") || null, className: "w-full max-w-0 truncate font-mono text-xs", cell: (r) => r.c.repos?.join(", ") || <span className="text-muted-foreground">—</span> },
    {
      id: "group",
      header: "Group",
      hideBelow: "@xl",
      sortValue: (r) => groupName(r.c.group) ?? "",
      cell: (r) =>
        r.c.group ? (
          <span className="inline-flex items-center gap-1.5">
            <Workflow className="size-4 text-muted-foreground" /> {groupName(r.c.group)}
          </span>
        ) : (
          <span className="text-muted-foreground">Default</span>
        ),
    },
    {
      id: "remove",
      header: <span className="sr-only">Remove</span>,
      className: "w-8",
      cell: (r) => (
        <Need ws={ws} perm="integrations.manage">
          <Button variant="ghost" size="icon-xs" aria-label={`Remove ${r.c.name ?? r.id}`} disabled={save.isPending} onClick={() => removeIds([r.id])}>
            <X />
          </Button>
        </Need>
      ),
    },
  ];
  const add = () => {
    const id = form.id.trim().toUpperCase();
    const repos = form.repos.split(/[\s,]+/).map((r) => r.trim()).filter(Boolean);
    put({ ...(cfg.channels ?? {}), [id]: { ...(form.name.trim() ? { name: form.name.trim().replace(/^#?/, "#") } : {}), ...(repos.length ? { repos } : {}), ...(form.group ? { group: form.group } : {}) } }, () => {
      setForm({ id: "", name: "", repos: "", group: "" });
      setAdding(false);
      toast.success("Channel defaults saved");
    });
  };

  return (
    <Section
      title="Channels"
      icon={<Hash />}
      description={
        <>
          A channel can default to repos (so <Code>#123</Code> means its first repo's PR 123) and an agent group.
        </>
      }
      action={
        !adding && (
          <Need ws={ws} perm="integrations.manage">
            <Button variant="outline" size="xs" onClick={() => setAdding(true)}>
              <Plus data-icon="inline-start" /> Add
            </Button>
          </Need>
        )
      }
    >
      <div className="space-y-3">
        {channels.length ? (
          <>
            {channels.length > 3 && (
              <div className="flex flex-wrap items-center gap-2">
                <MultiSelectFilter label="Group" icon={Workflow} options={groupOpts} value={groupFilter} onChange={setGroupFilter} />
                {groupFilter.length > 0 && (
                  <Button size="sm" variant="ghost" className="h-8" onClick={() => setGroupFilter([])}>
                    Reset
                  </Button>
                )}
                <span className="text-xs text-muted-foreground tabular-nums sm:ml-auto">
                  {shown.length} of {rows.length}
                </span>
              </div>
            )}
            <div className="overflow-hidden rounded-lg border">
              <DataTable
                label="Channel defaults"
                rows={shown}
                columns={columns}
                rowId={(r) => r.id}
                rowLabel={chName}
                selected={can("integrations.manage") ? selected : undefined}
                onSelectedChange={setSelected}
                sort={sort}
                onSortChange={setSort}
                empty="No channel matches."
              />
            </div>
            <BulkBar count={picked.length} onClear={clear}>
              <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={save.isPending} onClick={() => setConfirmRemove(true)}>
                <Trash2 /> Remove
              </Button>
            </BulkBar>
            <ConfirmBulk open={confirmRemove} onOpenChange={setConfirmRemove} title={`Remove ${countOf(picked.length, "channel default")}?`} confirm="Remove" onConfirm={removePicked}>
              Those channels go back to no default repos or group. Links and owner/repo#123 still work there.
            </ConfirmBulk>
          </>
        ) : (
          !adding && <p className="text-sm text-muted-foreground">No channel defaults: links and <Code>owner/repo#123</Code> work everywhere.</p>
        )}
        {adding && (
          <form
            className="space-y-3 rounded-lg border p-3"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <FieldGroup className="gap-3 sm:grid sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="ch-id">Channel ID</FieldLabel>
                <Input id="ch-id" className="font-mono text-xs" placeholder="C0123ABCD" value={form.id} onChange={(e) => setForm({ ...form, id: e.target.value })} />
                <FieldDescription>Channel details → About, at the bottom.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="ch-name">Name (for this page)</FieldLabel>
                <Input id="ch-name" placeholder="#payments" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="ch-repos">Repos</FieldLabel>
                <Input id="ch-repos" className="font-mono text-xs" placeholder="acme/payments, acme/ledger" value={form.repos} onChange={(e) => setForm({ ...form, repos: e.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="ch-group">Agent group</FieldLabel>
                <Select value={form.group || "__default"} onValueChange={(v) => setForm({ ...form, group: v === "__default" ? "" : v })}>
                  <SelectTrigger id="ch-group" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__default">
                      <ListChecks /> Policy default
                    </SelectItem>
                    {groups.map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        <Workflow /> {g.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </FieldGroup>
            {error && <FieldError>{error}</FieldError>}
            <div className="flex gap-2">
              <Button size="sm" type="submit" disabled={!/^[A-Z0-9]{3,}$/i.test(form.id.trim()) || save.isPending}>
                {save.isPending ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" />} Save channel
              </Button>
              <Button variant="ghost" size="sm" type="button" onClick={() => (setAdding(false), setError(""))}>
                <X data-icon="inline-start" /> Cancel
              </Button>
            </div>
          </form>
        )}
      </div>
    </Section>
  );
}

function CommandsCard({ enterprise }: { enterprise: boolean }) {
  const commands = [
    { cmd: "@corev review acme/payments#482 deep post", note: "A deep review, posted to the PR when done if you may post and policy allows posting without a click." },
    { cmd: "@corev review <link> <link>", note: "Several links in one message make one bundle." },
    { cmd: "@corev status", note: "Reviews running now, that you can see." },
    ...(enterprise ? [{ cmd: "@corev link", note: "Connect your Slack account to your corev account (and @corev unlink)." }] : []),
    { cmd: "/corev review <link>", note: "The same commands as a slash command, also in DMs to the bot." },
  ];
  return (
    <Section title="Commands" icon={<SquareTerminal />} description="Replies go in the thread: a message that updates live as agents work, then the counts, a summary, tokens, a link and a Post to PR button.">
      <div className="space-y-3">
        {commands.map((c) => (
          <div key={c.cmd} className="space-y-1">
            <div className="flex items-center gap-1">
              <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-2 py-1 font-mono text-xs">{c.cmd}</code>
              <Tip label="Copy">
                <Button variant="ghost" size="icon-xs" aria-label={`Copy ${c.cmd}`} onClick={() => copy(c.cmd, "Command")}>
                  <Copy />
                </Button>
              </Tip>
            </div>
            <p className="text-xs text-muted-foreground">{c.note}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}
