import { type McpCallLog, type McpGrantRow, type McpInfo, type McpSettings, type McpStatus, type McpSwitch, MCP_SWITCH_POLICY, type McpTokenCreated, type McpTokenRow } from "@shared/mcp";
import { Link, useParams } from "@tanstack/react-router";
import { Activity, AppWindow, CircleCheck, CircleX, Copy, Globe, Info, KeyRound, Lock, Plug, Plus, RefreshCw, ScrollText, ShieldAlert, SquareTerminal, Trash2, TriangleAlert, Unplug, Wrench } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { BrandIcon } from "@/components/brand-icon";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
  const revoke = useWsMutation(ws, (id: string) => api(wsPath(ws, `/mcp/tokens/${id}`), { method: "DELETE" }), { invalidate: [["mcp", "tokens"]], success: "Token revoked" });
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
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Token</TableHead>
              <TableHead>Last used</TableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.data.map((t) => (
              <TableRow key={t.id}>
                <TableCell className="font-medium">{t.name}</TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">{t.prefix}_…</TableCell>
                <TableCell className="text-muted-foreground">{t.last_used ? ago(t.last_used) : "Never"}</TableCell>
                <TableCell>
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
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}

/** Enterprise: apps this member allowed through OAuth, and where org API tokens live. */
function AppsCard({ ws }: { ws: string }) {
  const list = useWsQuery<McpGrantRow[]>(ws, "/mcp/grants", { key: ["mcp", "grants"] });
  const revoke = useWsMutation(ws, (id: string) => api(wsPath(ws, `/mcp/grants/${id}`), { method: "DELETE" }), { invalidate: [["mcp", "grants"]], success: "Disconnected" });
  return (
    <Section
      title="Your connected apps"
      icon={<AppWindow />}
      description="Apps you signed in to corev through OAuth. Each acts as you, with your role and your teams' repos."
      footer={
        <Button variant="outline" size="sm" asChild>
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
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>App</TableHead>
              <TableHead>May</TableHead>
              <TableHead>Last used</TableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.data.map((g) => (
              <TableRow key={g.id}>
                <TableCell className="font-medium">{g.client_name}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {g.scopes.map((s) => (
                      <Badge key={s} variant="outline" className="font-mono text-[11px]">
                        {s}
                      </Badge>
                    ))}
                  </div>
                </TableCell>
                <TableCell className="text-muted-foreground">{g.last_used ? ago(g.last_used) : ago(g.created_at)}</TableCell>
                <TableCell>
                  <Button variant="ghost" size="xs" onClick={() => revoke.mutate(g.id)}>
                    <Unplug data-icon="inline-start" /> Disconnect
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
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
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Client</TableHead>
                <TableHead>Call</TableHead>
                <TableHead className="text-right">Time</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {log.data.calls.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{ago(c.at)}</TableCell>
                  <TableCell className="max-w-48 truncate" title={c.actor}>
                    {c.actor}
                  </TableCell>
                  <TableCell className="max-w-40 truncate text-muted-foreground" title={c.client ?? ""}>
                    {c.client ?? "—"} {c.detail?.via && <span className="text-xs">· {c.detail.via}</span>}
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center gap-1.5">
                      {c.ok ? <CircleCheck className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="OK" /> : <CircleX className="size-3.5 shrink-0 text-destructive" aria-label="Failed" />}
                      <code className="text-xs">{c.tool.replace(/^tools\/call:/, "")}</code>
                    </span>
                    {!c.ok && c.detail?.error && <p className="mt-0.5 max-w-md truncate text-xs text-muted-foreground" title={c.detail.error}>{c.detail.error}</p>}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap text-muted-foreground">{fmtMs(c.ms)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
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
