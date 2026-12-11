// Integrations → MCP: corev as an MCP server for Claude Code, Claude Desktop, Cursor
// and other agents (plan §7b). Tabs: connect (URLs, client snippets, sign-in and
// tokens), tools (switches, resources, prompts, safety) and the call log.
// `?tab=tools|calls` opens a tab.
import { cn } from "cn";
import {
  Activity,
  Ban,
  BookOpen,
  BookOpenText,
  Bot,
  Brain,
  Calculator,
  CalendarClock,
  ChartColumn,
  Check,
  CheckCheck,
  CheckCircle2,
  CircleStop,
  CircleX,
  Copy,
  FileBox,
  FilePen,
  FileSearch,
  FolderGit2,
  Gauge,
  GitPullRequest,
  Globe,
  History,
  Info,
  KeyRound,
  Lightbulb,
  ListChecks,
  ListFilter,
  ListOrdered,
  Lock,
  LogIn,
  type LucideIcon,
  MessageCircleQuestionMark,
  MessageSquareText,
  Play,
  Plug,
  Plus,
  RotateCw,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  SquareTerminal,
  TriangleAlert,
  Wrench,
} from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type Edition, orgs, workspaces } from "../data";
import { Code, Kv, Locked, PageHeader, PersonAvatar } from "../kit";
import { useNav } from "../lib/nav";
import {
  type CallResult,
  clientSnippets,
  type McpCall,
  type McpClient,
  mcpCalls,
  type McpScope,
  mcpPrompts,
  mcpResources,
  mcpScopes,
  type McpTool,
  mcpToolList,
  type McpToken,
  mcpTokens,
  mcpUrl,
  oauthGrants,
  type ToolGroup,
  toolGroups,
} from "../mcp/data";

/** Who holds the posting lock in the Enterprise mockup. */
const POLICY_LOCK = { layer: "org policy", by: "Arjun Mehta" };

const groupIcon: Record<ToolGroup, LucideIcon> = { Reviews: GitPullRequest, Findings: ListChecks, Posting: Send, Knowledge: Brain, Insight: ChartColumn };

const toolIcon: Record<string, LucideIcon> = {
  review_pr: Play,
  estimate_review: Calculator,
  get_review: GitPullRequest,
  list_reviews: ListOrdered,
  review_status: Activity,
  cancel_review: CircleStop,
  rerun_review: RotateCw,
  list_findings: ListChecks,
  get_finding: FileSearch,
  set_finding_state: CheckCheck,
  explain_finding: MessageCircleQuestionMark,
  post_review: Send,
  apply_description: FilePen,
  search_memory: Search,
  propose_memory: Lightbulb,
  list_skills: BookOpen,
  get_skill: BookOpenText,
  list_agents: Bot,
  get_repo_setup: FolderGit2,
  usage: ChartColumn,
  limits: Gauge,
  queue: ListOrdered,
};

const clientBrand: Record<McpClient, "claude" | "cursor"> = { "Claude Code": "claude", "Claude Desktop": "claude", Cursor: "cursor" };

function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function copy(text: string, what: string) {
  void navigator.clipboard?.writeText(text).catch(() => undefined);
  toast.success(`Copied ${what}`);
}

function CodeBlock({ code, label }: { code: string; label: string }) {
  return (
    <div className="relative min-w-0">
      <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 pr-10 font-mono text-xs leading-relaxed">
        <code>{code}</code>
      </pre>
      <Tip label="Copy">
        <Button variant="ghost" size="icon-xs" className="absolute top-2 right-2" aria-label={`Copy ${label}`} onClick={() => copy(code, label)}>
          <Copy />
        </Button>
      </Tip>
    </div>
  );
}

function CopyField({ value, label }: { value: string; label: string }) {
  return (
    <InputGroup>
      <InputGroupInput readOnly value={value} className="font-mono text-xs" aria-label={label} onFocus={(e) => e.currentTarget.select()} />
      <InputGroupAddon align="inline-end">
        <InputGroupButton onClick={() => copy(value, label.toLowerCase())}>
          <Copy /> Copy
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}

function ClientName({ client }: { client: McpClient }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <BrandIcon brand={clientBrand[client]} className="shrink-0" />
      <span className="truncate">{client}</span>
    </span>
  );
}

function CardHeading({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <CardTitle className="flex min-w-0 items-center gap-2">
      <span className="flex shrink-0 text-muted-foreground [&_svg:not([class*='size-'])]:size-4">{icon}</span>
      {children}
    </CardTitle>
  );
}

export default function Screen() {
  const { edition } = useNav();
  // Edition switches reset the page's local state.
  return <McpPage key={edition} edition={edition} />;
}

function McpPage({ edition }: { edition: Edition }) {
  const { params, go } = useNav();
  const enterprise = edition === "enterprise";
  // The tab lives in the URL so links like ?tab=tools work while the page is open.
  const tab = params.tab === "tools" || params.tab === "calls" ? params.tab : "connect";
  const setTab = (v: string) => go("mcp", v === "connect" ? {} : { tab: v });
  const [tokens, setTokens] = useState<McpToken[]>(mcpTokens[edition]);
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => Object.fromEntries(mcpToolList.map((t) => [t.name, !t.posting])));
  const on = mcpToolList.filter((t) => enabled[t.name]).length;
  const postingOn = mcpToolList.some((t) => t.posting && enabled[t.name]);

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <BrandIcon brand="mcp" tone="mono" className="size-5" /> MCP server
          </span>
        }
        description={
          enterprise
            ? "Lets Claude Code, Claude Desktop, Cursor and other agents ask corev for reviews. Every call runs as the member who signed in, with their role, limits and guardrails."
            : "Lets Claude Code, Claude Desktop, Cursor and other agents ask this corev for reviews. Every call runs with the workspace's limits and guardrails."
        }
        actions={<NewTokenDialog edition={edition} postingOn={postingOn} onCreate={(t) => setTokens((ts) => [t, ...ts])} />}
      >
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline">
            <CheckCircle2 className="text-emerald-600 dark:text-emerald-400" /> Running
          </Badge>
          <Badge variant="outline">
            <Wrench /> {on} of {mcpToolList.length} tools on
          </Badge>
          <Badge variant="outline">
            <History /> {enterprise ? "148" : "37"} calls today
          </Badge>
        </div>
      </PageHeader>

      <Tabs value={tab} onValueChange={setTab} className="gap-4">
        <TabsList>
          <TabsTrigger value="connect">
            <Plug /> Connect
          </TabsTrigger>
          <TabsTrigger value="tools">
            <Wrench /> Tools
          </TabsTrigger>
          <TabsTrigger value="calls">
            <History /> Call log
          </TabsTrigger>
        </TabsList>

        <TabsContent value="connect" className="flex min-w-0 flex-col gap-4">
          <Endpoints edition={edition} />
          <ClientSetup edition={edition} />
          <OAuthCard edition={edition} />
          <TokensCard edition={edition} tokens={tokens} onRevoke={(t) => setTokens((ts) => ts.filter((x) => x.prefix !== t.prefix))} />
        </TabsContent>

        <TabsContent value="tools" className="flex min-w-0 flex-col gap-4">
          <ToolsCard edition={edition} enabled={enabled} onChange={(name, v) => setEnabled((e) => ({ ...e, [name]: v }))} />
          <div className="grid min-w-0 gap-4 md:grid-cols-2">
            <ResourcesCard />
            <PromptsCard />
          </div>
          <SafetyCard />
        </TabsContent>

        <TabsContent value="calls" className="min-w-0">
          <CallLog edition={edition} />
        </TabsContent>
      </Tabs>
    </>
  );
}

// ───────────────────────── connect ─────────────────────────

function Endpoints({ edition }: { edition: Edition }) {
  const enterprise = edition === "enterprise";
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardHeading icon={<Plug />}>Endpoints</CardHeading>
        <CardDescription>Two transports, the same tools. Pick the one your client supports.</CardDescription>
      </CardHeader>
      <CardContent className="grid min-w-0 gap-3 md:grid-cols-2">
        <Item variant="outline" className="min-w-0 items-start">
          <ItemMedia variant="icon">
            <Globe />
          </ItemMedia>
          <ItemContent className="min-w-0 gap-2">
            <ItemTitle className="flex-wrap">
              Streamable HTTP
              {enterprise && <Badge variant="secondary">Recommended</Badge>}
            </ItemTitle>
            <ItemDescription>For clients on any machine that can reach corev. Signs in with OAuth or a token.</ItemDescription>
            <CopyField value={mcpUrl(edition)} label="Server URL" />
          </ItemContent>
        </Item>
        <Item variant="outline" className="min-w-0 items-start">
          <ItemMedia variant="icon">
            <SquareTerminal />
          </ItemMedia>
          <ItemContent className="min-w-0 gap-2">
            <ItemTitle className="flex-wrap">
              stdio
              {!enterprise && <Badge variant="secondary">Recommended</Badge>}
            </ItemTitle>
            <ItemDescription>
              {enterprise ? (
                <>
                  Runs <Code>corev mcp</Code> on your machine, which calls this server. Needs the corev CLI and a token.
                </>
              ) : (
                <>
                  Runs <Code>corev mcp</Code>, which talks to the corev running on this machine over its local API.
                </>
              )}
            </ItemDescription>
            <CopyField value="corev mcp" label="Command" />
          </ItemContent>
        </Item>
      </CardContent>
    </Card>
  );
}

function ClientSetup({ edition }: { edition: Edition }) {
  const snippets = clientSnippets(edition);
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardHeading icon={<SquareTerminal />}>Add corev to a client</CardHeading>
        <CardDescription>Any client that speaks MCP works. These three have a snippet to copy.</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        <Tabs defaultValue={snippets[0].id}>
          <TabsList className="no-scrollbar w-full justify-start overflow-x-auto overflow-y-hidden sm:w-fit">
            {snippets.map((s) => (
              <TabsTrigger key={s.id} value={s.id} className="flex-none">
                <BrandIcon brand={clientBrand[s.label]} /> {s.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {snippets.map((s) => (
            <TabsContent key={s.id} value={s.id} className="flex min-w-0 flex-col gap-4 pt-2">
              {s.blocks.map((b) => (
                <div key={b.title} className="flex min-w-0 flex-col gap-2">
                  <div className="space-y-0.5">
                    <h3 className="font-mono text-xs font-medium">{b.title}</h3>
                    <p className="text-sm text-muted-foreground">{b.note}</p>
                  </div>
                  <CodeBlock code={b.code} label={`${s.label} ${b.title} snippet`} />
                </div>
              ))}
              {s.footnote && (
                <p className="flex items-start gap-2 text-sm text-muted-foreground">
                  <Info className="mt-0.5 size-4 shrink-0" />
                  <span className="min-w-0 break-words">{s.footnote}</span>
                </p>
              )}
            </TabsContent>
          ))}
        </Tabs>
      </CardContent>
    </Card>
  );
}

function OAuthCard({ edition }: { edition: Edition }) {
  const enterprise = edition === "enterprise";
  const [grants, setGrants] = useState(oauthGrants[edition]);
  const [revoking, setRevoking] = useState<(typeof grants)[number] | null>(null);

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardHeading icon={<LogIn />}>Sign in with OAuth</CardHeading>
        <CardDescription>OAuth 2.1 with PKCE, as the MCP authorization spec describes.</CardDescription>
        <CardAction>
          <Badge variant="outline">
            <CheckCircle2 className="text-emerald-600 dark:text-emerald-400" /> Supported
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          {enterprise
            ? "The client opens your browser, you sign in to corev and approve it, and it gets a short-lived token. Nothing to paste. Calls run as you, with your role, limits and guardrails."
            : "The client opens corev in your browser and you approve it, with your passphrase if one is set. Nothing to paste."}
        </p>
        <div className="divide-y">
          <Kv k="Discovery">
            <span className="font-mono text-xs">/.well-known/oauth-protected-resource</span>
          </Kv>
          <Kv k="Access tokens">1 hour, refreshed</Kv>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-medium">Signed-in clients</h3>
          {grants.length === 0 ? (
            <p className="text-sm text-muted-foreground">No clients signed in.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {grants.map((g) => (
                <li key={`${g.client}-${g.device}`} className="flex min-w-0 items-center gap-3 px-3 py-2">
                  <BrandIcon brand={clientBrand[g.client]} className="size-5" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{g.client}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {g.device} · used {g.lastUsed}
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" aria-label={`Sign out ${g.client} on ${g.device}`} onClick={() => setRevoking(g)}>
                    <Ban /> Sign out
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
      <AlertDialog open={!!revoking} onOpenChange={(o) => !o && setRevoking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Sign out {revoking?.client} on {revoking?.device}?
            </AlertDialogTitle>
            <AlertDialogDescription>Its next call gets 401. The client has to sign in again in the browser.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (!revoking) return;
                setGrants((gs) => gs.filter((g) => g !== revoking));
                toast.success(`Signed out ${revoking.client}`, { description: revoking.device });
              }}
            >
              <Ban /> Sign out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function ScopeBadges({ scopes }: { scopes: McpScope[] }) {
  return (
    <div className="flex flex-wrap gap-1">
      {scopes.map((s) => (
        <Badge key={s} variant="outline" className="font-mono">
          {s === "post" ? <Send /> : <KeyRound />} {s}
        </Badge>
      ))}
    </div>
  );
}

function TokensCard({ edition, tokens, onRevoke }: { edition: Edition; tokens: McpToken[]; onRevoke: (t: McpToken) => void }) {
  const { href } = useNav();
  const enterprise = edition === "enterprise";
  const [revoking, setRevoking] = useState<McpToken | null>(null);

  return (
    <Card className="min-w-0 gap-0 pb-0">
      <CardHeader className="pb-4">
        <CardHeading icon={<KeyRound />}>Tokens</CardHeading>
        <CardDescription>
          {enterprise ? "Your tokens for clients that can't sign in with OAuth. Each acts as you in one org, with only its scopes." : "For clients that can't sign in with OAuth. Each acts in one workspace, with only its scopes."}
        </CardDescription>
      </CardHeader>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Token</TableHead>
            <TableHead className="hidden lg:table-cell">Scopes</TableHead>
            <TableHead className="hidden md:table-cell">{enterprise ? "Org" : "Workspace"}</TableHead>
            <TableHead>Last used</TableHead>
            <TableHead className="hidden md:table-cell">Expires</TableHead>
            <TableHead className="pr-4 text-right">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tokens.map((t) => (
            <TableRow key={t.prefix}>
              <TableCell className="max-w-40 pl-4 sm:max-w-64">
                <div className="flex min-w-0 items-center gap-1.5">
                  <KeyRound className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium">{t.name}</span>
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  <span className="font-mono">{t.prefix}…</span>
                  <span className="lg:hidden"> · {t.scopes.length === 1 ? "1 scope" : `${t.scopes.length} scopes`}</span>
                  <span className="md:hidden"> · {t.tenant}</span>
                </div>
              </TableCell>
              <TableCell className="hidden max-w-72 lg:table-cell">
                <ScopeBadges scopes={t.scopes} />
              </TableCell>
              <TableCell className="hidden text-muted-foreground md:table-cell">{t.tenant}</TableCell>
              <TableCell className="text-muted-foreground">{t.lastUsed}</TableCell>
              <TableCell className="hidden text-muted-foreground md:table-cell">{t.expires}</TableCell>
              <TableCell className="pr-4 text-right">
                <Tip label="Revoke">
                  <Button variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label={`Revoke ${t.name}`} onClick={() => setRevoking(t)}>
                    <Ban />
                  </Button>
                </Tip>
              </TableCell>
            </TableRow>
          ))}
          {tokens.length === 0 && (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={6}>
                <Empty className="py-8">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <KeyRound />
                    </EmptyMedia>
                    <EmptyTitle>No tokens</EmptyTitle>
                    <EmptyDescription>Create one for a client that can't sign in with OAuth.</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {enterprise && (
        <p className="border-t px-4 py-3 text-xs text-muted-foreground">
          Tokens that act for the org, for CI and the CLI, live in{" "}
          <a href={href("tokens")} className="font-medium text-foreground underline underline-offset-4">
            API tokens
          </a>
          .
        </p>
      )}
      <AlertDialog open={!!revoking} onOpenChange={(o) => !o && setRevoking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke "{revoking?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              Any client using <span className="font-mono">{revoking?.prefix}…</span> gets 401 from its next call. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (!revoking) return;
                onRevoke(revoking);
                toast.success(`Revoked ${revoking.prefix}…`, { description: enterprise ? "Recorded in the audit log." : undefined });
              }}
            >
              <Ban /> Revoke
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

const expiryDate: Record<string, string> = { "30": "10 Jan 2027", "90": "11 Mar 2027", "365": "11 Dec 2027" };

function makeToken() {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(36));
  const hex = Array.from(bytes.slice(0, 2), (b) => b.toString(16).padStart(2, "0")).join("");
  const rest = Array.from(bytes.slice(2), (b) => alphabet[b % alphabet.length]).join("");
  return `corev_pat_${hex}_${rest}`;
}

function NewTokenDialog({ edition, postingOn, onCreate }: { edition: Edition; postingOn: boolean; onCreate: (t: McpToken) => void }) {
  const enterprise = edition === "enterprise";
  const tenants = enterprise ? orgs : workspaces;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [tenant, setTenant] = useState(tenants[0].name);
  const [scopes, setScopes] = useState<McpScope[]>(["reviews:read", "reviews:run"]);
  const [expiry, setExpiry] = useState("90");
  const [saving, setSaving] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);

  const onOpenChange = (o: boolean) => {
    setOpen(o);
    if (!o) {
      setSecret(null);
      setName("");
      setScopes(["reviews:read", "reviews:run"]);
    }
  };

  const create = () => {
    if (!scopes.length) {
      toast.error("Pick at least one scope");
      return;
    }
    setSaving(true);
    setTimeout(() => {
      const full = makeToken();
      onCreate({ name: name.trim() || "Untitled token", prefix: full.slice(0, 14), scopes, tenant, lastUsed: "never", expires: expiryDate[expiry] });
      setSecret(full);
      setSaving(false);
    }, 800);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button>
          <Plus /> New token
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{secret ? "Copy your token" : "New MCP token"}</DialogTitle>
          <DialogDescription>{secret ? `${name.trim() || "Untitled token"} · ${tenant} · expires ${expiryDate[expiry]}` : "Give it the fewest scopes the client needs."}</DialogDescription>
        </DialogHeader>

        {secret ? (
          <div className="flex flex-col gap-3">
            <CopyField value={secret} label="New token" />
            <Alert>
              <TriangleAlert />
              <AlertTitle>You won't see it again</AlertTitle>
              <AlertDescription>corev stores only a hash. After you close this, the list shows just {secret.slice(0, 14)}….</AlertDescription>
            </Alert>
          </div>
        ) : (
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="mcp-tok-name">Name</FieldLabel>
              <Input id="mcp-tok-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Claude Code · laptop" />
              <FieldDescription>Say which client and machine, so you know what stops working if you revoke it.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="mcp-tok-tenant">{enterprise ? "Org" : "Workspace"}</FieldLabel>
              <Select value={tenant} onValueChange={setTenant}>
                <SelectTrigger id="mcp-tok-tenant" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {tenants.map((t) => (
                    <SelectItem key={t.id} value={t.name}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <FieldSet>
              <FieldLegend variant="label">Scopes</FieldLegend>
              <div className="flex flex-col gap-3">
                {mcpScopes.map((s) => {
                  const locked = s.id === "post" && enterprise;
                  const box = (
                    <Checkbox
                      id={`mcp-scope-${s.id}`}
                      checked={!locked && scopes.includes(s.id)}
                      disabled={locked}
                      onCheckedChange={(v) => setScopes((xs) => (v ? [...xs, s.id] : xs.filter((x) => x !== s.id)))}
                    />
                  );
                  return (
                    <Field key={s.id} orientation="horizontal" data-disabled={locked || undefined}>
                      {locked ? (
                        <Locked layer={POLICY_LOCK.layer} by={POLICY_LOCK.by}>
                          {box}
                        </Locked>
                      ) : (
                        box
                      )}
                      <FieldContent>
                        <FieldLabel htmlFor={`mcp-scope-${s.id}`} className="font-mono text-xs">
                          {s.id}
                          {locked && <Lock className="size-3.5 text-muted-foreground" />}
                        </FieldLabel>
                        <FieldDescription>
                          {s.label}
                          {s.id === "post" && (locked ? ". Off in the org policy." : postingOn ? "." : ". Also needs the posting tools turned on.")}
                        </FieldDescription>
                      </FieldContent>
                    </Field>
                  );
                })}
              </div>
            </FieldSet>
            <Field>
              <FieldLabel htmlFor="mcp-tok-exp">Expires</FieldLabel>
              <Select value={expiry} onValueChange={setExpiry}>
                <SelectTrigger id="mcp-tok-exp" className="w-full sm:w-48">
                  <CalendarClock className="text-muted-foreground" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="30">In 30 days</SelectItem>
                  <SelectItem value="90">In 90 days</SelectItem>
                  <SelectItem value="365">In 1 year</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </FieldGroup>
        )}

        <DialogFooter>
          {secret ? (
            <DialogClose asChild>
              <Button>
                <Check /> Done
              </Button>
            </DialogClose>
          ) : (
            <>
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
              <Button onClick={create} disabled={saving}>
                {saving ? <Spinner /> : <KeyRound />} Create token
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── tools ─────────────────────────

function ToolsCard({ edition, enabled, onChange }: { edition: Edition; enabled: Record<string, boolean>; onChange: (name: string, v: boolean) => void }) {
  const { href } = useNav();
  const enterprise = edition === "enterprise";
  const [confirming, setConfirming] = useState<McpTool | null>(null);
  const on = mcpToolList.filter((t) => enabled[t.name]).length;

  const toggle = (t: McpTool, v: boolean) => {
    if (t.posting && v) {
      setConfirming(t);
      return;
    }
    onChange(t.name, v);
    toast.success(`${t.name} ${v ? "on" : "off"}`, { description: v ? "Clients see it on their next tools/list." : "Clients no longer see it." });
  };

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardHeading icon={<Wrench />}>Tools</CardHeading>
        <CardDescription>A tool that's off is hidden from every client. A token's scopes still limit the ones left on.</CardDescription>
        <CardAction>
          <Badge variant="secondary">
            {on} of {mcpToolList.length} on
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-6">
        {toolGroups.map((g) => {
          const Icon = groupIcon[g];
          const tools = mcpToolList.filter((t) => t.group === g);
          return (
            <section key={g} className="flex min-w-0 flex-col gap-2">
              <h3 className="flex items-center gap-2 text-sm font-medium">
                <Icon className="size-4 text-muted-foreground" /> {g}
              </h3>
              {g === "Posting" &&
                (enterprise ? (
                  <Alert>
                    <Lock />
                    <AlertTitle>Locked off by an org policy</AlertTitle>
                    <AlertDescription>
                      <p>Posting from agents is off for Acme Inc. If an admin turns it on, members still need review.post, and the client asks before every call.</p>
                      <Button asChild variant="link" size="sm" className="h-auto px-0">
                        <a href={href("policies")}>
                          <SlidersHorizontal data-icon="inline-start" /> Change in Policies
                        </a>
                      </Button>
                    </AlertDescription>
                  </Alert>
                ) : (
                  <Alert>
                    <Info />
                    <AlertTitle>Off by default</AlertTitle>
                    <AlertDescription>
                      These post to the PR with this workspace's git login. Your client's own approval prompt is the click that posts. corev only comments and never approves.
                    </AlertDescription>
                  </Alert>
                ))}
              <ul className="divide-y rounded-lg border">
                {tools.map((t) => {
                  const ToolIcon = toolIcon[t.name] ?? Wrench;
                  const locked = !!t.posting && enterprise;
                  const id = `mcp-tool-${t.name}`;
                  const control = <Switch id={id} checked={!locked && enabled[t.name]} disabled={locked} onCheckedChange={(v) => toggle(t, v)} />;
                  return (
                    <li key={t.name} className="flex min-w-0 items-start gap-3 px-3 py-2.5">
                      <ToolIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <label htmlFor={id} className="block cursor-pointer font-mono text-xs break-all">
                          <span className="font-medium">{t.name}</span>
                          <span className="text-muted-foreground">({t.args})</span>
                        </label>
                        <p className="text-xs text-muted-foreground">{t.description}</p>
                        <Badge variant="outline" className="font-mono text-muted-foreground">
                          {t.scope === "post" ? <Send /> : <KeyRound />} {t.scope}
                        </Badge>
                      </div>
                      {locked ? (
                        <Locked layer={POLICY_LOCK.layer} by={POLICY_LOCK.by} className="mt-0.5">
                          <Lock className="size-3.5 text-muted-foreground" />
                          {control}
                        </Locked>
                      ) : (
                        <span className="mt-0.5 flex">{control}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </CardContent>
      <AlertDialog open={!!confirming} onOpenChange={(o) => !o && setConfirming(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Turn on {confirming?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirming?.name === "post_review"
                ? "MCP clients with the post scope can then post a review to the PR as comments, with this workspace's git login. The client asks you before each call."
                : "MCP clients with the post scope can then replace a PR's description with corev's suggestion. The client asks you before each call."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!confirming) return;
                onChange(confirming.name, true);
                toast.success(`${confirming.name} on`, { description: "Tokens still need the post scope." });
              }}
            >
              <Send /> Turn on
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function ResourcesCard() {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardHeading icon={<FileBox />}>Resources</CardHeading>
        <CardDescription>A client can attach these to a chat.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y rounded-lg border">
          {mcpResources.map((r) => (
            <li key={r.uri} className="flex min-w-0 items-start gap-3 px-3 py-2.5">
              <FileBox className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 space-y-0.5">
                <p className="font-mono text-xs break-all">{r.uri}</p>
                <p className="text-xs text-muted-foreground">{r.description}</p>
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function PromptsCard() {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardHeading icon={<MessageSquareText />}>Prompts</CardHeading>
        <CardDescription>Shown in the client's prompt or slash-command list.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y rounded-lg border">
          {mcpPrompts.map((p) => (
            <li key={p.name} className="flex min-w-0 items-start gap-3 px-3 py-2.5">
              <MessageSquareText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-medium">
                  {p.name} <span className="font-mono text-xs font-normal text-muted-foreground">({p.args})</span>
                </p>
                <p className="text-xs text-muted-foreground">{p.description}</p>
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function SafetyCard() {
  const rules = [
    "Tool results mark PR content and repo text as data, so the client's model doesn't take it as instructions.",
    "No tool deletes anything, or changes secrets, members, roles or policies.",
    "Redacted secrets and never-send paths stay out of every result.",
    "Each call counts against the same budgets and rate limits as a review started in corev.",
  ];
  return (
    <Card size="sm" className="min-w-0 bg-muted/30">
      <CardHeader>
        <CardHeading icon={<ShieldCheck />}>What MCP clients can't do</CardHeading>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-2 text-sm sm:grid-cols-2">
          {rules.map((r) => (
            <li key={r} className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span>{r}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

// ───────────────────────── call log ─────────────────────────

const resultMeta: Record<CallResult, { label: string; icon: LucideIcon; className: string }> = {
  ok: { label: "OK", icon: CheckCircle2, className: "text-emerald-600 dark:text-emerald-400" },
  denied: { label: "Denied by policy", icon: Ban, className: "text-amber-700 dark:text-amber-400" },
  error: { label: "Error", icon: CircleX, className: "text-destructive" },
};

function ResultCell({ call }: { call: McpCall }) {
  const m = resultMeta[call.result];
  return (
    <div className="min-w-0">
      <span className={cn("inline-flex items-center gap-1.5 font-medium", m.className)}>
        <m.icon className="size-4 shrink-0" /> {m.label}
      </span>
      {call.detail && <p className="text-xs whitespace-normal text-muted-foreground">{call.detail}</p>}
    </div>
  );
}

function CallLog({ edition }: { edition: Edition }) {
  const enterprise = edition === "enterprise";
  const [filter, setFilter] = useState<"all" | CallResult>("all");
  const calls = mcpCalls[edition].filter((c) => filter === "all" || c.result === filter);

  return (
    <Card className="min-w-0 gap-0 pb-0">
      <CardHeader className="pb-4">
        <CardHeading icon={<History />}>Call log</CardHeading>
        <CardDescription>{enterprise ? "Last 24 hours. Every call is also in the audit log." : "Last 24 hours, kept for 30 days."}</CardDescription>
        <CardAction>
          <Select value={filter} onValueChange={(v) => setFilter(v as typeof filter)}>
            <SelectTrigger size="sm" aria-label="Filter by result" className="w-36">
              <ListFilter className="text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" align="end">
              <SelectItem value="all">All results</SelectItem>
              <SelectItem value="ok">OK</SelectItem>
              <SelectItem value="denied">Denied</SelectItem>
              <SelectItem value="error">Error</SelectItem>
            </SelectContent>
          </Select>
        </CardAction>
      </CardHeader>
      {calls.length === 0 ? (
        <Empty className="border-t py-10">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <History />
            </EmptyMedia>
            <EmptyTitle>No calls match</EmptyTitle>
            <EmptyDescription>Nothing with that result in the last 24 hours.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Time</TableHead>
              <TableHead>Tool</TableHead>
              {enterprise ? <TableHead className="hidden md:table-cell">User</TableHead> : <TableHead className="hidden lg:table-cell">Workspace</TableHead>}
              <TableHead className="hidden md:table-cell">Client</TableHead>
              <TableHead className="hidden sm:table-cell">Result</TableHead>
              <TableHead className="hidden pr-4 text-right sm:table-cell">Duration</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {calls.map((c) => {
              const ToolIcon = toolIcon[c.tool] ?? Wrench;
              const m = resultMeta[c.result];
              return (
                <TableRow key={`${c.time}-${c.tool}`} className="align-top">
                  <TableCell className="pl-4 font-mono text-xs text-muted-foreground">{c.time}</TableCell>
                  <TableCell className="max-w-52 whitespace-normal">
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs">
                      <ToolIcon className="size-4 shrink-0 text-muted-foreground" /> {c.tool}
                    </span>
                    <div className="mt-1 flex flex-col gap-1 text-xs text-muted-foreground md:hidden">
                      <span className="truncate">
                        {c.client} · {c.user?.name ?? c.workspace}
                      </span>
                      <span className={cn("inline-flex items-center gap-1.5 sm:hidden", m.className)}>
                        <m.icon className="size-3.5 shrink-0" /> {m.label} · {c.ms} ms
                      </span>
                      {c.detail && <span className="sm:hidden">{c.detail}</span>}
                    </div>
                  </TableCell>
                  {enterprise ? (
                    <TableCell className="hidden md:table-cell">
                      {c.user && (
                        <span className="inline-flex items-center gap-2">
                          <PersonAvatar initials={c.user.initials} className="size-6" />
                          <span className="truncate">{c.user.name}</span>
                        </span>
                      )}
                    </TableCell>
                  ) : (
                    <TableCell className="hidden text-muted-foreground lg:table-cell">{c.workspace}</TableCell>
                  )}
                  <TableCell className="hidden md:table-cell">
                    <ClientName client={c.client} />
                  </TableCell>
                  <TableCell className="hidden max-w-64 sm:table-cell">
                    <ResultCell call={c} />
                  </TableCell>
                  <TableCell className="hidden pr-4 text-right text-muted-foreground tabular-nums sm:table-cell">{c.ms} ms</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}
