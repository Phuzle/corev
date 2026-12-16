import { type McpCall, type McpCallLog, type McpGrantRow, type McpInfo, type McpSettings, type McpStatus, type McpSwitch, MCP_SWITCH_POLICY, type McpTokenCreated, type McpTokenRow } from "@shared/mcp";
import { Link, useParams } from "@tanstack/react-router";
import { Activity, AppWindow, CircleCheck, CircleX, Copy, Globe, Info, KeyRound, Lock, Plug, Plus, RefreshCw, ScrollText, ShieldAlert, SquareTerminal, Trash2, TriangleAlert, Unplug, Users, Wrench } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { BrandIcon } from "@/components/brand-icon";
import { ConfirmBulk } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, useBulk, useSelection } from "@/components/data/use-collection";
import { BulkBar } from "@/components/data/view-toggle";
import { PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCan } from "@/lib/can";
import { Need } from "@/lib/can-gate";
import { ago, api, fmtMs, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { cn } from "@/lib/utils";

// Integrations → MCP: corev's own MCP server, for Claude Code, Claude Desktop, Cursor and
// other agents. How to connect each client (stdio or HTTP), the tokens (Personal) or the
// connected apps (Enterprise OAuth), the switches for the tools that write to a git host,
// the tool list, and the call log. Server side: src/integrations/mcp/.

type ClientId = "claude-code" | "claude-desktop" | "cursor" | "other";
type Transport = "stdio" | "http";
const TOKEN_HOLDER = "<your MCP token>";
const ORG_TOKEN_HOLDER = "<org API token with mcp.use>";

function copy(text: string, label: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success("Copied", { description: label }),
    () => toast.error("Couldn't copy"),
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={`Copy ${label}`} onClick={() => copy(text, label)}>
          <Copy />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Copy</TooltipContent>
    </Tooltip>
  );
}

function Snippet({ label, text, hint }: { label: string; text: string; hint?: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <CopyButton text={text} label={label} />
      </div>
      <pre className="overflow-x-auto rounded-md border bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre">{text}</pre>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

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

const json = (v: unknown) => JSON.stringify(v, null, 2);

/** The snippets for one client and transport. */
function snippets(o: { client: ClientId; transport: Transport; info: McpInfo; ws: string; several: boolean; token: string | null; origin: string }): { label: string; text: string; hint?: ReactNode }[] {
  const { info, client, transport } = o;
  const ent = info.edition === "enterprise";
  const wsArg = !ent && o.several ? [`--workspace=${o.ws}`] : [];
  const token = o.token ?? (ent ? ORG_TOKEN_HOLDER : TOKEN_HOLDER);
  const env = ent ? { COREV_SERVER: o.origin, COREV_TOKEN: token } : undefined;
  const stdioServer = { command: "corev", args: ["mcp", ...wsArg], ...(env ? { env } : {}) };

  if (transport === "stdio") {
    const localHint = ent ? "corev mcp runs on your computer and talks to this server with the token. Install corev first." : "corev mcp talks to the corev running on this computer; it needs no token. Start corev first.";
    switch (client) {
      case "claude-code":
        return [{ label: "Terminal", text: `claude mcp add corev${env ? ` --env COREV_SERVER=${o.origin} --env COREV_TOKEN=${token}` : ""} -- corev mcp${wsArg.length ? ` ${wsArg[0]}` : ""}`, hint: localHint }];
      case "claude-desktop":
        return [{ label: "claude_desktop_config.json", text: json({ mcpServers: { corev: stdioServer } }), hint: <>In Claude Desktop: Settings → Developer → Edit Config, add this, then restart Claude Desktop. {localHint}</> }];
      case "cursor":
        return [{ label: "~/.cursor/mcp.json (or .cursor/mcp.json in a project)", text: json({ mcpServers: { corev: stdioServer } }), hint: localHint }];
      default:
        return [{ label: "Command", text: `corev mcp${wsArg.length ? ` ${wsArg[0]}` : ""}`, hint: localHint }, ...(env ? [{ label: "Environment", text: Object.entries(env).map(([k, v]) => `${k}=${v}`).join("\n") }] : [])];
    }
  }

  // HTTP: Enterprise signs in with OAuth in the browser; Personal sends its MCP token.
  const header = `Authorization: Bearer ${token}`;
  switch (client) {
    case "claude-code":
      return ent
        ? [{ label: "Terminal", text: `claude mcp add --transport http corev ${info.endpoint}`, hint: "Then run /mcp in Claude Code and pick corev to sign in through your browser." }]
        : [{ label: "Terminal", text: `claude mcp add --transport http corev ${info.endpoint} --header "${header}"` }];
    case "claude-desktop":
      return ent
        ? [{ label: "Connector URL", text: info.endpoint, hint: "In Claude Desktop: Settings → Connectors → Add custom connector, paste this URL, then Connect to sign in to corev." }]
        : [{ label: "Use stdio", text: "Claude Desktop connects to remote servers through OAuth sign-in, which needs corev Enterprise.", hint: "Pick stdio above: it works on this computer with no token." }];
    case "cursor":
      return [{ label: "~/.cursor/mcp.json", text: json({ mcpServers: { corev: ent ? { url: info.endpoint } : { url: info.endpoint, headers: { Authorization: `Bearer ${token}` } } } }), ...(ent ? { hint: "Cursor opens your browser to sign in to corev the first time." } : {}) }];
    default:
      return [
        { label: "Endpoint (Streamable HTTP)", text: info.endpoint, hint: "MCP 2026-07-28 (stateless, server/discover), and 2025-11-25, 2025-06-18 and 2025-03-26 with initialize. One JSON response per POST." },
        ent
          ? { label: "OAuth 2.1 (PKCE S256, dynamic client registration)", text: `${o.origin}/.well-known/oauth-protected-resource/mcp\n${o.origin}/.well-known/oauth-authorization-server`, hint: <>Or send an org API token with the mcp.use scope as <code>{header.replace(token, "<token>")}</code>.</> }
          : { label: "Header", text: header },
      ];
  }
}

const CLIENTS: { id: ClientId; name: string; brand?: "claude" | "cursor" | "mcp" }[] = [
  { id: "claude-code", name: "Claude Code", brand: "claude" },
  { id: "claude-desktop", name: "Claude Desktop", brand: "claude" },
  { id: "cursor", name: "Cursor", brand: "cursor" },
  { id: "other", name: "Other clients", brand: "mcp" },
];

function ConnectCard({ ws, info, token }: { ws: string; info: McpInfo; token: string | null }) {
  const meta = useMeta();
  const [transport, setTransport] = useState<Transport>("stdio");
  const origin = new URL(info.endpoint).origin;
  const several = (meta?.workspaces.length ?? 1) > 1;
  return (
    <Section
      title="Connect a client"
      icon={<Plug />}
      description="Add corev to your coding agent. stdio runs corev mcp on your computer; HTTP connects to this server directly."
      action={
        <ToggleGroup type="single" variant="outline" size="sm" value={transport} onValueChange={(v) => v && setTransport(v as Transport)} aria-label="Transport">
          <ToggleGroupItem value="stdio">
            <SquareTerminal /> stdio
          </ToggleGroupItem>
          <ToggleGroupItem value="http">
            <Globe /> HTTP
          </ToggleGroupItem>
        </ToggleGroup>
      }
    >
      <Tabs defaultValue="claude-code" className="min-w-0">
        <TabsList className="flex-wrap">
          {CLIENTS.map((c) => (
            <TabsTrigger key={c.id} value={c.id}>
              <BrandIcon brand={c.brand} fallback={AppWindow} className="size-4" /> {c.name}
            </TabsTrigger>
          ))}
        </TabsList>
        {CLIENTS.map((c) => (
          <TabsContent key={c.id} value={c.id} className="mt-3 space-y-3">
            {snippets({ client: c.id, transport, info, ws, several, token, origin }).map((s) => (
              <Snippet key={s.label} {...s} />
            ))}
          </TabsContent>
        ))}
      </Tabs>
      {transport === "http" && info.loopback_only && (
        <Alert className="mt-3">
          <Lock />
          <AlertTitle>This computer only</AlertTitle>
          <AlertDescription>Without a passphrase, corev answers MCP requests only from this computer. Set a passphrase in Settings to reach it from other machines.</AlertDescription>
        </Alert>
      )}
    </Section>
  );
}

/** Personal: MCP tokens for this workspace. */
function TokensCard({ ws, onCreated }: { ws: string; onCreated: (t: McpTokenCreated) => void }) {
  const list = useWsQuery<McpTokenRow[]>(ws, "/mcp/tokens", { key: ["mcp", "tokens"] });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [made, setMade] = useState<McpTokenCreated | null>(null);
  const create = useWsMutation(ws, (n: string) => api<McpTokenCreated>(wsPath(ws, "/mcp/tokens"), { method: "POST", body: { name: n } }), {
    invalidate: [["mcp", "tokens"]],
    onSuccess: (t) => {
      setMade(t);
      onCreated(t);
    },
  });
  const reset = (o: boolean) => {
    setOpen(o);
    if (!o) {
      setName("");
      setMade(null);
    }
  };
  return (
    <Section
      title="MCP tokens"
      icon={<KeyRound />}
      description="For HTTP clients. stdio on this computer needs none. corev keeps only a hash: copy a token when you make it."
      action={
        <Dialog open={open} onOpenChange={reset}>
          <DialogTrigger asChild>
            <Button size="sm" variant="outline">
              <Plus data-icon="inline-start" /> New token
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{made ? "Copy your token" : "New MCP token"}</DialogTitle>
              <DialogDescription>{made ? "This is the only time corev shows it. The snippets above now use it." : "Name it after the app that will use it."}</DialogDescription>
            </DialogHeader>
            {made ? (
              <Snippet label={made.name} text={made.token} />
            ) : (
              <Field>
                <FieldLabel htmlFor="mcp-token-name">Name</FieldLabel>
                <Input id="mcp-token-name" value={name} placeholder="Cursor on my laptop" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && name.trim() && create.mutate(name.trim())} />
                <FieldDescription>It can use every tool, as you, in this workspace.</FieldDescription>
              </Field>
            )}
            <DialogFooter>
              {made ? (
                <Button onClick={() => reset(false)}>
                  <CircleCheck data-icon="inline-start" /> Done
                </Button>
              ) : (
                <Button disabled={!name.trim() || create.isPending} onClick={() => create.mutate(name.trim())}>
                  <KeyRound data-icon="inline-start" /> Make token
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      }
    >
      {list.isPending ? (
        <Skeleton className="h-16" />
      ) : !list.data?.length ? (
        <Empty className="border border-dashed py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <KeyRound />
            </EmptyMedia>
            <EmptyTitle>No tokens</EmptyTitle>
            <EmptyDescription>Make one for an HTTP client such as Cursor.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <TokensTable ws={ws} rows={list.data} />
      )}
    </Section>
  );
}

// The three lists on this page are tables only: each sits in its own settings card next to
// the setup it belongs to, and a token or a log line has too little to show as a card.

function TokensTable({ ws, rows }: { ws: string; rows: McpTokenRow[] }) {
  const bulk = useBulk(ws);
  const [sort, setSort] = useState<SortState | null>({ id: "used", dir: "asc" });
  const [confirm, setConfirm] = useState(false);
  const { selected, setSelected, clear } = useSelection(rows.map((t) => t.id));
  const picked = rows.filter((t) => selected.has(t.id));
  const revoke = useWsMutation(ws, (id: string) => api(wsPath(ws, `/mcp/tokens/${id}`), { method: "DELETE" }), { invalidate: [["mcp", "tokens"]], success: "Token revoked" });
  const revokeAll = () =>
    void bulk
      .run(picked, (t) => api(wsPath(ws, `/mcp/tokens/${t.id}`), { method: "DELETE" }), { done: (n) => `Revoked ${countOf(n, "token")}`, invalidate: [["mcp", "tokens"]], name: (t) => t.name })
      .then(() => (clear(), setConfirm(false)));
  const columns: Column<McpTokenRow>[] = [
    { id: "name", header: "Name", sortValue: (t) => t.name, className: "font-medium", cell: (t) => t.name },
    { id: "token", header: "Token", hideBelow: "@xl", className: "font-mono text-xs text-muted-foreground", cell: (t) => `${t.prefix}_…` },
    { id: "used", header: "Last used", sortValue: (t) => (t.last_used ? -t.last_used : null), className: "text-muted-foreground", cell: (t) => (t.last_used ? ago(t.last_used) : "Never") },
    {
      id: "revoke",
      header: <span className="sr-only">Revoke</span>,
      className: "w-0",
      cell: (t) => (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label={`Revoke ${t.name}`}>
              <Trash2 />
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Revoke “{t.name}”?</AlertDialogTitle>
              <AlertDialogDescription>Clients using it stop working at once.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={() => revoke.mutate(t.id)}>
                <Trash2 data-icon="inline-start" /> Revoke
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ),
    },
  ];
  return (
    <>
      <DataTable label="MCP tokens" rows={rows} columns={columns} rowId={(t) => t.id} rowLabel={(t) => t.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
      <BulkBar count={picked.length} onClear={clear}>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={bulk.pending} onClick={() => setConfirm(true)}>
          <Trash2 /> Revoke
        </Button>
      </BulkBar>
      <ConfirmBulk open={confirm} onOpenChange={setConfirm} title={`Revoke ${countOf(picked.length, "token")}?`} confirm="Revoke" onConfirm={revokeAll}>
        Clients using them stop working at once.
      </ConfirmBulk>
    </>
  );
}

function AppsTable({ ws, rows }: { ws: string; rows: McpGrantRow[] }) {
  const bulk = useBulk(ws);
  const [sort, setSort] = useState<SortState | null>({ id: "used", dir: "asc" });
  const [confirm, setConfirm] = useState(false);
  const { selected, setSelected, clear } = useSelection(rows.map((g) => g.id));
  const picked = rows.filter((g) => selected.has(g.id));
  const revoke = useWsMutation(ws, (id: string) => api(wsPath(ws, `/mcp/grants/${id}`), { method: "DELETE" }), { invalidate: [["mcp", "grants"]], success: "Disconnected" });
  const disconnectAll = () =>
    void bulk
      .run(picked, (g) => api(wsPath(ws, `/mcp/grants/${g.id}`), { method: "DELETE" }), { done: (n) => `Disconnected ${countOf(n, "app")}`, invalidate: [["mcp", "grants"]], name: (g) => g.client_name })
      .then(() => (clear(), setConfirm(false)));
  const used = (g: McpGrantRow) => g.last_used ?? g.created_at;
  const columns: Column<McpGrantRow>[] = [
    { id: "app", header: "App", sortValue: (g) => g.client_name, className: "font-medium", cell: (g) => g.client_name },
    {
      id: "scopes",
      header: "May",
      hideBelow: "@xl",
      className: "whitespace-normal",
      cell: (g) => (
        <div className="flex flex-wrap gap-1">
          {g.scopes.map((sc) => (
            <Badge key={sc} variant="outline" className="font-mono text-[11px]">
              {sc}
            </Badge>
          ))}
        </div>
      ),
    },
    { id: "used", header: "Last used", sortValue: (g) => -used(g), className: "text-muted-foreground", cell: (g) => ago(used(g)) },
    {
      id: "disconnect",
      header: <span className="sr-only">Disconnect</span>,
      className: "w-0",
      cell: (g) => (
        <Button variant="ghost" size="xs" onClick={() => revoke.mutate(g.id)}>
          <Unplug data-icon="inline-start" /> Disconnect
        </Button>
      ),
    },
  ];
  return (
    <>
      <DataTable label="Connected apps" rows={rows} columns={columns} rowId={(g) => g.id} rowLabel={(g) => g.client_name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
      <BulkBar count={picked.length} onClear={clear}>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={bulk.pending} onClick={() => setConfirm(true)}>
          <Unplug /> Disconnect
        </Button>
      </BulkBar>
      <ConfirmBulk open={confirm} onOpenChange={setConfirm} title={`Disconnect ${countOf(picked.length, "app")}?`} confirm="Disconnect" onConfirm={disconnectAll}>
        They lose access at once and have to sign in to corev again.
      </ConfirmBulk>
    </>
  );
}

const callName = (c: McpCall) => c.tool.replace(/^tools\/call:/, "");
const initials = (s: string) =>
  s
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/** A read-only log: filters and sorting, no selection (nothing to do to a past call). */
function LogTable({ calls }: { calls: McpCall[] }) {
  const [who, setWho] = useState<string[]>([]);
  const [clients, setClients] = useState<string[]>([]);
  const [tools, setTools] = useState<string[]>([]);
  const [results, setResults] = useState<string[]>([]);
  const [sort, setSort] = useState<SortState | null>({ id: "at", dir: "desc" });
  const clientOf = (c: McpCall) => c.client ?? "—";
  const shown = calls.filter(
    (c) => (!who.length || who.includes(c.actor)) && (!clients.length || clients.includes(clientOf(c))) && (!tools.length || tools.includes(callName(c))) && (!results.length || results.includes(c.ok ? "ok" : "failed")),
  );
  const whoOpts: FilterOption[] = [...countBy(calls, (c) => c.actor)].map(([a, n]) => ({ value: a, label: a, avatar: { initials: initials(a) }, count: n }));
  const clientOpts: FilterOption[] = [...countBy(calls, clientOf)].map(([c, n]) => ({ value: c, label: c, icon: <AppWindow />, count: n }));
  const toolOpts: FilterOption[] = [...countBy(calls, callName)].map(([t, n]) => ({ value: t, label: t, icon: <Wrench />, count: n }));
  const resultCount = countBy(calls, (c) => (c.ok ? "ok" : "failed"));
  const resultOpts: FilterOption[] = [
    { value: "ok", label: "OK", icon: <CircleCheck className="text-emerald-600 dark:text-emerald-400" />, count: resultCount.get("ok") ?? 0 },
    { value: "failed", label: "Failed", icon: <CircleX className="text-destructive" />, count: resultCount.get("failed") ?? 0 },
  ];
  const filtered = who.length + clients.length + tools.length + results.length > 0;
  const columns: Column<McpCall>[] = [
    { id: "at", header: "When", sortValue: (c) => c.at, className: "whitespace-nowrap text-muted-foreground", cell: (c) => ago(c.at) },
    { id: "who", header: "Who", hideBelow: "@2xl", sortValue: (c) => c.actor, className: "max-w-48 truncate", cell: (c) => <span title={c.actor}>{c.actor}</span> },
    {
      id: "client",
      header: "Client",
      hideBelow: "@3xl",
      sortValue: (c) => c.client,
      className: "max-w-40 truncate text-muted-foreground",
      cell: (c) => (
        <span title={c.client ?? ""}>
          {c.client ?? "—"} {c.detail?.via && <span className="text-xs">· {c.detail.via}</span>}
        </span>
      ),
    },
    {
      id: "call",
      header: "Call",
      sortValue: callName,
      className: "w-full max-w-0",
      cell: (c) => (
        <>
          <span className="flex items-center gap-1.5">
            {c.ok ? <CircleCheck className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="OK" /> : <CircleX className="size-3.5 shrink-0 text-destructive" aria-label="Failed" />}
            <code className="truncate text-xs">{callName(c)}</code>
          </span>
          {!c.ok && c.detail?.error && (
            <p className="mt-0.5 truncate text-xs text-muted-foreground" title={c.detail.error}>
              {c.detail.error}
            </p>
          )}
        </>
      ),
    },
    { id: "ms", header: "Time", align: "right", hideBelow: "@xl", sortValue: (c) => c.ms, className: "whitespace-nowrap text-muted-foreground", cell: (c) => fmtMs(c.ms) },
  ];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <MultiSelectFilter label="Who" icon={Users} options={whoOpts} value={who} onChange={setWho} />
        <MultiSelectFilter label="Client" icon={AppWindow} options={clientOpts} value={clients} onChange={setClients} />
        <MultiSelectFilter label="Call" icon={Wrench} options={toolOpts} value={tools} onChange={setTools} />
        <MultiSelectFilter label="Result" icon={CircleCheck} options={resultOpts} value={results} onChange={setResults} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={() => (setWho([]), setClients([]), setTools([]), setResults([]))}>
            Reset
          </Button>
        )}
        <span className="text-xs text-muted-foreground tabular-nums sm:ml-auto">
          {shown.length} of {calls.length}
        </span>
      </div>
      <DataTable label="MCP call log" rows={shown} columns={columns} rowId={(c) => String(c.id)} sort={sort} onSortChange={setSort} empty="No call matches." />
    </div>
  );
}

/** Enterprise: apps this member allowed through OAuth, and where org API tokens live. */
function AppsCard({ ws }: { ws: string }) {
  const list = useWsQuery<McpGrantRow[]>(ws, "/mcp/grants", { key: ["mcp", "grants"] });
  return (
    <Section
      title="Your connected apps"
      icon={<AppWindow />}
      description="Apps you signed in to corev through OAuth. Each acts as you, with your role and your teams' repos."
      footer={
        <Button variant="outline" size="sm" className="h-auto min-h-8 shrink whitespace-normal py-1.5 text-left" asChild>
          <Link to="/w/$ws/tokens" params={{ ws }}>
            <KeyRound data-icon="inline-start" /> API tokens (for CI and headless clients: add the mcp.use scope)
          </Link>
        </Button>
      }
    >
      {list.isPending ? (
        <Skeleton className="h-16" />
      ) : !list.data?.length ? (
        <p className="text-sm text-muted-foreground">No apps yet. Add corev to a client over HTTP and sign in when it asks.</p>
      ) : (
        <AppsTable ws={ws} rows={list.data} />
      )}
    </Section>
  );
}

const SWITCHES: { key: McpSwitch; tool: string; label: string; perm: string }[] = [
  { key: "post_review", tool: "post_review", label: "Post reviews to pull requests", perm: "review.post" },
  { key: "apply_description", tool: "apply_description", label: "Change pull request descriptions", perm: "review.edit_description" },
];

/** Why the switch (the org's policy layer) can't change what this member gets, if it can't. */
function lockNote(s: McpSettings | undefined, key: McpSwitch, word: string): string | null {
  const lock = s?.locked?.[key];
  const where = (layer: string) => (layer === "instance" ? "the instance" : layer === "team" ? "your team" : `this ${word}`);
  if (lock) return `Locked by ${where(lock.layer)}${lock.by ? ` (${lock.by})` : ""}.`;
  if (s?.source?.[key] === "team") return "Set by your team's policy.";
  return null;
}

function ToolsCard({ ws, info }: { ws: string; info: McpInfo }) {
  const settings = useWsQuery<McpSettings>(ws, "/mcp/settings", { key: ["mcp", "settings"] });
  const can = useCan(ws);
  const word = useMeta()?.tenant_word ?? "workspace";
  const save = useWsMutation(ws, (patch: Partial<McpSettings>) => api<McpSettings>(wsPath(ws, "/mcp/settings"), { method: "PUT", body: patch }), { invalidate: [["mcp", "settings"], ["mcp", "status"], ["policy"]], success: "Saved" });
  const s = settings.data;
  return (
    <Section title="Tools" icon={<Wrench />} description="What agents can do through corev. Each call runs as the member behind the token, within their permissions, repos, limits and guardrails. No tool deletes anything or changes secrets, members or policies.">
      <div className="space-y-3">
        {SWITCHES.map((w) => {
          const note = lockNote(s, w.key, word);
          return (
            <div key={w.key} className="flex items-start justify-between gap-4 rounded-md border p-3">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium">
                  <ShieldAlert className="size-4 text-amber-600 dark:text-amber-400" />
                  {w.label}
                  <code className="text-xs text-muted-foreground">{w.tool}</code>
                </div>
                <p className="text-xs text-muted-foreground">
                  Writes to the git host. Off by default; also needs the member's {w.perm} permission, and the client asks before each call. Policy <code>{MCP_SWITCH_POLICY[w.key]}</code>.
                </p>
                {note && (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Lock className="size-3.5 shrink-0" aria-hidden />
                    <span>
                      {note}{" "}
                      <Link to="/w/$ws/policies" params={{ ws }} className="underline underline-offset-2 hover:text-foreground">
                        Policies
                      </Link>
                    </span>
                  </p>
                )}
              </div>
              <Need ws={ws} perm="policy.manage">
                <Switch aria-label={w.label} checked={!!s?.[w.key]} disabled={!s || save.isPending || !can("policy.manage") || !!note} onCheckedChange={(v) => save.mutate({ [w.key]: v })} />
              </Need>
            </div>
          );
        })}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {info.tools
            .filter((t) => !t.switch)
            .map((t) => (
              <Tooltip key={t.name}>
                <TooltipTrigger asChild>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {t.writes ? <Activity /> : <Info />} {t.name}
                  </Badge>
                </TooltipTrigger>
                <TooltipContent>
                  {t.title} · needs {t.perm === "member" ? "membership" : t.perm}
                </TooltipContent>
              </Tooltip>
            ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Also resources (<code>corev://w/{ws}/reviews/…</code>, findings, skills) and prompts: Review this PR, Fix these findings, Explain this review.
        </p>
      </div>
    </Section>
  );
}

function LogCard({ ws }: { ws: string }) {
  const can = useCan(ws);
  const allowed = can("integrations.manage");
  const log = useWsQuery<McpCallLog>(ws, "/mcp/calls?limit=100", { key: ["mcp", "calls"], enabled: allowed, refetchInterval: 15_000 });
  return (
    <Section
      className="xl:col-span-2"
      title="Call log"
      icon={<ScrollText />}
      description="Every tool call, resource read and prompt: who, which client, how it went. Arguments are never kept."
      action={
        allowed && (
          <Button variant="ghost" size="sm" onClick={() => log.refetch()} disabled={log.isFetching}>
            <RefreshCw data-icon="inline-start" className={cn(log.isFetching && "animate-spin")} /> Refresh
          </Button>
        )
      }
    >
      {!allowed ? (
        <p className="text-sm text-muted-foreground">You need the integrations.manage permission to read the log.</p>
      ) : log.isPending ? (
        <Skeleton className="h-24" />
      ) : log.error ? (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertDescription>Couldn't load the log: {log.error.message}</AlertDescription>
        </Alert>
      ) : !log.data.calls.length ? (
        <Empty className="border border-dashed py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ScrollText />
            </EmptyMedia>
            <EmptyTitle>No calls yet</EmptyTitle>
            <EmptyDescription>Connect a client above and ask it to use corev.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <p className="mb-2 text-xs text-muted-foreground">
            {log.data.today} today{log.data.failed_today ? `, ${log.data.failed_today} failed` : ""}
          </p>
          <LogTable calls={log.data.calls} />
        </>
      )}
    </Section>
  );
}

export default function Page() {
  const ws = useParams({ from: "/w/$ws" }).ws;
  const info = useWsQuery<McpInfo>(ws, "/mcp/info", { key: ["mcp", "info"] });
  const status = useWsQuery<McpStatus>(ws, "/mcp/status", { key: ["mcp", "status"], refetchInterval: 30_000 });
  const [token, setToken] = useState<string | null>(null);
  const i = info.data;
  const st = status.data;
  return (
    <>
      <PageHeader
        title="MCP server"
        description="corev is an MCP server: Claude Code, Claude Desktop, Cursor and other agents can start reviews, read findings and accept or reject them, as you."
        actions={
          st ? (
            <Badge variant="outline" className="h-7 gap-1.5 px-2.5">
              {st.last ? <CircleCheck className="text-emerald-600 dark:text-emerald-400" /> : <Plug />}
              {st.last ? `${st.calls_today} call${st.calls_today === 1 ? "" : "s"} today · last ${ago(st.last.at)}` : "No calls yet"}
            </Badge>
          ) : null
        }
      />
      {info.error ? (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertDescription>
            Couldn't load the MCP settings: {info.error.message}{" "}
            <Button variant="link" size="xs" className="h-auto px-0" onClick={() => info.refetch()}>
              <RefreshCw data-icon="inline-start" /> Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : !i ? (
        <div className="grid gap-4">
          <Skeleton className="h-64" />
          <Skeleton className="h-40" />
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          <ConnectCard ws={ws} info={i} token={token} />
          <div className="grid content-start gap-4">
            {i.edition === "enterprise" ? <AppsCard ws={ws} /> : <TokensCard ws={ws} onCreated={(t) => setToken(t.token)} />}
            <ToolsCard ws={ws} info={i} />
          </div>
          <LogCard ws={ws} />
        </div>
      )}
    </>
  );
}
