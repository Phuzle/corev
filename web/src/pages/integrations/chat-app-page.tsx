import type { IntegrationRecord, IntegrationTest } from "@shared/integrations";
import { Link, useParams } from "@tanstack/react-router";
import {
  AtSign,
  Check,
  CheckCircle2,
  CircleDashed,
  Copy,
  ExternalLink,
  Globe,
  Hash,
  KeyRound,
  Link2,
  ListChecks,
  MessageSquare,
  Plug,
  Plus,
  Power,
  RefreshCw,
  Save,
  ShieldCheck,
  SquareTerminal,
  Trash2,
  TriangleAlert,
  UserCheck,
  UserPlus,
  Users,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { useCrumb } from "@/app/crumbs";
import { useMeta } from "@/app/meta";
import { BrandIcon, type BrandId } from "@/components/brand-icon";
import { ConfirmBulk } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, useSelection } from "@/components/data/use-collection";
import { BulkBar } from "@/components/data/view-toggle";
import { Code, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type AgentsResponse, ago, api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { useCan } from "@/lib/can";
import { Need } from "@/lib/can-gate";
import { cn } from "@/lib/utils";

// Integrations → Chat → Microsoft Teams, Discord, Google Chat or Mattermost (plan §7): one
// page that adapts to the app. The same bot as Slack (commands, member matching, live
// progress, Post to PR) through each app's own way in:
//   Discord:     a Gateway bot from this tenant's worker, no public URL.
//   Mattermost:  a bot account over the WebSocket API; Post to PR buttons call corev back.
//   Teams:       an Azure Bot whose messaging endpoint is corev's public HTTPS URL.
//   Google Chat: a Chat app whose HTTP endpoint is corev's public HTTPS URL.
// Slack has its own page (slack-page.tsx).

type Kind = "teams" | "discord" | "googlechat" | "mattermost";

interface ChannelConf {
  name?: string;
  repos?: string[];
  group?: string;
}
interface ChatConfig {
  allow?: string[];
  match_email?: boolean;
  channels?: Record<string, ChannelConf>;
  public_url?: string;
  [k: string]: unknown;
}
interface AppInfo {
  endpoint: string | null;
  https: boolean;
  application_id?: string | null;
  invite?: string | null;
}

interface CredField {
  key: string;
  label: string;
  /** Stored sealed (a secret), else in the config. */
  secret?: boolean;
  required?: boolean;
  multiline?: boolean;
  placeholder: string;
  help: ReactNode;
  check?: (v: string) => string | null;
}

interface AppSpec {
  kind: Kind;
  name: string;
  brand: BrandId;
  tagline: string;
  /** "required": the app calls corev (Teams, Google Chat); "buttons": only the Post to PR button does (Mattermost). */
  publicUrl: "required" | "buttons" | "none";
  /** What the app calls corev's address. */
  endpointName: string;
  console: { label: string; url: string; brand: BrandId };
  create: ReactNode[];
  fields: CredField[];
  user: { what: string; placeholder: string; re: RegExp; where: ReactNode };
  channel: { word: string; placeholder: string; re: RegExp; where: ReactNode };
  emailNote: ReactNode;
  commands: { cmd: string; note: string }[];
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const APPS: Record<Kind, AppSpec> = {
  teams: {
    kind: "teams",
    name: "Microsoft Teams",
    brand: "microsoftteams",
    tagline: "@corev in channels and chats, through an Azure Bot. Teams calls corev, so corev needs a public HTTPS address.",
    publicUrl: "required",
    endpointName: "Messaging endpoint",
    console: { label: "Open Azure portal", url: "https://portal.azure.com/#create/Microsoft.AzureBot", brand: "azure" },
    create: [
      <>In the Azure portal, create an <b>Azure Bot</b>. Type of app: <b>Single Tenant</b> for your organization only (recommended), or Multi Tenant.</>,
      <>Bot → <b>Configuration</b>: paste the messaging endpoint below, and copy the <b>Microsoft App ID</b> (and the <b>App Tenant ID</b> for a single-tenant bot).</>,
      <>Next to the App ID, <b>Manage Password</b> → <b>New client secret</b>: copy its <b>Value</b>.</>,
      <>Bot → <b>Channels</b> → add <b>Microsoft Teams</b>. Then add the bot to Teams with an app package (Teams Developer Portal → Apps → New app → App features → Bot, with this App ID) and install it in your teams.</>,
    ],
    fields: [
      { key: "app_id", label: "Microsoft App ID", required: true, placeholder: "00000000-0000-0000-0000-000000000000", help: "Azure Bot → Configuration → Microsoft App ID.", check: (v) => (GUID.test(v) ? null : "The App ID is a GUID.") },
      { key: "tenant_id", label: "App tenant ID (single tenant)", placeholder: "Leave empty for a multi-tenant bot", help: "Microsoft Entra ID → Overview → Tenant ID. Set, it also refuses messages from other tenants.", check: (v) => (!v || GUID.test(v) ? null : "The tenant ID is a GUID.") },
      { key: "app_password", label: "Client secret", secret: true, required: true, placeholder: "The secret's Value", help: "Azure Bot → Configuration → Manage Password → New client secret.", check: (v) => (v.length >= 16 ? null : "That's too short for a client secret.") },
    ],
    user: { what: "Microsoft Entra object ID", placeholder: "00000000-0000-0000-0000-000000000000", re: GUID, where: <>Entra ID → Users → the person → Object ID. Anyone the bot doesn't know is told theirs.</> },
    channel: { word: "Conversation", placeholder: "19:abc…@thread.tacv2", re: /^[\w.:@;=-]{3,128}$/, where: <>The conversation ID the bot sees: in Teams, a channel's ⋯ → Get link to channel, the part after <Code>/channel/</Code>, decoded.</> },
    emailNote: <>A Teams user whose Entra UPN or email (from the conversation's roster) is a member's email acts as that member without linking.</>,
    commands: [
      { cmd: "@corev review https://github.com/acme/web/pull/7 deep", note: "In a channel thread or a chat: the card updates live, then shows counts and a Post to PR button." },
      { cmd: "@corev status", note: "Reviews running now that you can see." },
    ],
  },
  discord: {
    kind: "discord",
    name: "Discord",
    brand: "discord",
    tagline: "@corev, /corev and DMs, through a Gateway bot from this worker. No public URL needed.",
    publicUrl: "none",
    endpointName: "",
    console: { label: "Open Developer Portal", url: "https://discord.com/developers/applications", brand: "discord" },
    create: [
      <>In the Discord Developer Portal, <b>New Application</b> and name it corev.</>,
      <><b>Bot</b> → <b>Reset Token</b> and copy it. Leave the privileged intents off: corev reads only messages that mention it, and DMs.</>,
      <>Save the token below. corev registers the <Code>/corev</Code> command and gives you an invite link with the permissions it needs.</>,
    ],
    fields: [{ key: "bot_token", label: "Bot token", secret: true, required: true, placeholder: "MTEw….…….…", help: "Developer Portal → your app → Bot → Reset Token.", check: (v) => (/^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/.test(v) ? null : "That isn't a Discord bot token.") }],
    user: { what: "Discord user ID", placeholder: "123456789012345678", re: /^\d{15,22}$/, where: <>Settings → Advanced → Developer Mode, then right-click a person → Copy User ID.</> },
    channel: { word: "Channel", placeholder: "123456789012345678", re: /^\d{15,22}$/, where: <>With Developer Mode on, right-click the channel → Copy Channel ID.</> },
    emailNote: <>Discord doesn't share people's emails with bots, so Discord users always link with <Code>@corev link</Code>.</>,
    commands: [
      { cmd: "@corev review acme/web#7 deep post", note: "A reply with an embed that updates live, then counts and a Post to PR button." },
      { cmd: "/corev review https://github.com/acme/web/pull/7", note: "The slash command: private answers stay private (ephemeral)." },
      { cmd: "@corev status", note: "Reviews running now that you can see." },
    ],
  },
  googlechat: {
    kind: "googlechat",
    name: "Google Chat",
    brand: "googlechat",
    tagline: "@corev in spaces and DMs, as a Chat app. Google calls corev, so corev needs a public HTTPS address.",
    publicUrl: "required",
    endpointName: "HTTP endpoint URL",
    console: { label: "Open Google Cloud console", url: "https://console.cloud.google.com/apis/api/chat.googleapis.com/hangouts-chat", brand: "googlecloud" },
    create: [
      <>In a Google Cloud project, enable the <b>Google Chat API</b>, then open its <b>Configuration</b> tab.</>,
      <>Name the app corev, turn on <b>Receive 1:1 messages</b> and <b>Join spaces and group conversations</b>. Connection settings: <b>HTTP endpoint URL</b>, the endpoint below.</>,
      <><b>Authentication audience</b>: Project number (enter it below) or HTTP endpoint URL. Optionally add a slash command <Code>/corev</Code>. Built as a Google Workspace add-on? Pick HTTP endpoint URL and still enter the project number.</>,
      <>IAM → <b>Service accounts</b> → create one → Keys → Add key → <b>JSON</b>. corev uses it to reply and update its cards.</>,
    ],
    fields: [
      { key: "project_number", label: "Project number", placeholder: "123456789012", help: "Project settings → Project number. Needed when the audience is the project number, and for a Chat app built as a Workspace add-on.", check: (v) => (!v || /^\d{6,20}$/.test(v) ? null : "Digits only.") },
      { key: "service_account", label: "Service account key (JSON)", secret: true, required: true, multiline: true, placeholder: '{ "type": "service_account", … }', help: "The JSON key file's contents.", check: (v) => (/"type"\s*:\s*"service_account"/.test(v) ? null : "Paste the whole JSON key file.") },
    ],
    user: { what: "Google Chat user ID", placeholder: "112233445566778899", re: /^\d{6,30}$/, where: <>The number after <Code>users/</Code>. Anyone the bot doesn't know is told theirs.</> },
    channel: { word: "Space", placeholder: "AAAAbCdEfGh", re: /^[\w-]{6,64}$/, where: <>The space's URL: <Code>chat.google.com/room/&lt;space&gt;</Code>.</> },
    emailNote: <>A Google Chat user whose Google account email is a member's email acts as that member without linking.</>,
    commands: [
      { cmd: "@corev review https://github.com/acme/web/pull/7", note: "A card in the thread that updates live, then counts and a Post to PR button." },
      { cmd: "@corev status", note: "Reviews running now that you can see. Private answers are private messages." },
    ],
  },
  mattermost: {
    kind: "mattermost",
    name: "Mattermost",
    brand: "mattermost",
    tagline: "@corev in channels and DMs, through a bot account over Mattermost's WebSocket API.",
    publicUrl: "buttons",
    endpointName: "Button callback URL",
    console: { label: "Open Mattermost", url: "", brand: "mattermost" },
    create: [
      <>System Console → Integrations → <b>Bot Accounts</b>: turn on <b>Enable Bot Account Creation</b>.</>,
      <>Integrations → Bot Accounts → <b>Add Bot Account</b> named corev, then <b>Create New Token</b> and copy it.</>,
      <>Add the bot to your teams and channels. For the Post to PR button, Mattermost's server must reach corev: if corev is on your private network, add its host to <b>Allow untrusted internal connections</b> (System Console → Developer).</>,
    ],
    fields: [
      { key: "url", label: "Mattermost address", required: true, placeholder: "https://chat.acme.dev", help: "Where your Mattermost runs.", check: (v) => (/^https?:\/\/[^\s/]+(\/[^\s]*)?$/.test(v) ? null : "A URL like https://chat.acme.dev.") },
      { key: "bot_token", label: "Bot access token", secret: true, required: true, placeholder: "26 letters and digits", help: "Bot Accounts → corev → Create New Token.", check: (v) => (/^[a-z0-9]{26}$/.test(v) ? null : "A Mattermost token is 26 lowercase letters and digits.") },
    ],
    user: { what: "Mattermost user ID", placeholder: "26 letters and digits", re: /^[a-z0-9]{26}$/, where: <>System Console → Users → the person → User ID. Anyone the bot doesn't know is told theirs.</> },
    channel: { word: "Channel", placeholder: "26 letters and digits", re: /^[a-z0-9]{26}$/, where: <>Channel menu → View Info → the ID at the bottom.</> },
    emailNote: <>A Mattermost user who signs in with single sign-on (SAML, OpenID, GitLab, Google, Entra, LDAP) and whose email is a member's email acts as that member. Mattermost must let the bot see emails (Show Email Address).</>,
    commands: [
      { cmd: "@corev review acme/web#7 deep", note: "A reply in the thread that updates live, then counts and a Post to PR button." },
      { cmd: "@corev status", note: "Reviews running now that you can see." },
    ],
  },
};

const isKind = (k: string): k is Kind => k in APPS;
const keyOf = (kind: Kind) => ["integrations", "items", kind];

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

// "Messaging endpoint" → "messaging endpoint", but "HTTP endpoint URL" keeps its acronym.
function inSentence(name: string) {
  return /^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name;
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

export function BotStatus({ record }: { record: IntegrationRecord | undefined }) {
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
      <CircleDashed /> Turned off
    </Badge>
  );
}

export default function Page() {
  const { ws, kind } = useParams({ strict: false }) as { ws: string; kind: string };
  const meta = useMeta();
  const enterprise = meta?.edition === "enterprise";
  const tenant = meta?.tenant_word ?? "workspace";
  useCrumb(isKind(kind) ? APPS[kind].name : null);
  if (!isKind(kind))
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MessageSquare />
          </EmptyMedia>
          <EmptyTitle>No such chat app</EmptyTitle>
          <EmptyDescription>corev's chat bots work with Slack, Microsoft Teams, Discord, Google Chat and Mattermost.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" size="sm" asChild>
            <Link to="/w/$ws/integrations" params={{ ws }}>
              <Plug data-icon="inline-start" /> All integrations
            </Link>
          </Button>
        </EmptyContent>
      </Empty>
    );
  return <AppPage key={kind} ws={ws} spec={APPS[kind]} enterprise={enterprise} tenant={tenant} />;
}

function AppPage({ ws, spec, enterprise, tenant }: { ws: string; spec: AppSpec; enterprise: boolean; tenant: string }) {
  const items = useWsQuery<IntegrationRecord[]>(ws, `/integrations/items?kind=${spec.kind}`, {
    key: keyOf(spec.kind),
    refetchInterval: (q) => ((q.state.data as IntegrationRecord[] | undefined)?.some((r) => r.enabled && r.status.state === "connecting") ? 2000 : 15_000),
  });
  const rec = items.data?.[0];
  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <BrandIcon brand={spec.brand} fallback={MessageSquare} className="size-6" /> {spec.name}
          </span>
        }
        description={spec.tagline}
        actions={rec ? <EnableSwitch ws={ws} spec={spec} record={rec} /> : undefined}
      />
      {items.error ? (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertDescription>
            Couldn't load the {spec.name} settings: {items.error.message}{" "}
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
          <SetupCard ws={ws} spec={spec} record={rec} tenant={tenant} />
          <div className="flex min-w-0 flex-col gap-4">
            {rec && <WhoCard ws={ws} spec={spec} record={rec} enterprise={enterprise} />}
            {rec && <ChannelsCard ws={ws} spec={spec} record={rec} />}
            <CommandsCard spec={spec} enterprise={enterprise} />
          </div>
        </div>
      )}
    </>
  );
}

function useSave(ws: string, spec: AppSpec, record: IntegrationRecord | undefined) {
  return useWsMutation(ws, (body: { config?: ChatConfig; enabled?: boolean; secrets?: Record<string, string | null> }) => api<IntegrationRecord>(wsPath(ws, `/integrations/items/${record!.id}`), { method: "PUT", body }), { invalidate: [keyOf(spec.kind)] });
}

function EnableSwitch({ ws, spec, record }: { ws: string; spec: AppSpec; record: IntegrationRecord }) {
  const save = useSave(ws, spec, record);
  return (
    <div className="flex items-center gap-3">
      <BotStatus record={record} />
      <Need ws={ws} perm="integrations.manage">
        <Field orientation="horizontal" className="w-auto gap-2">
          <Switch id="bot-enabled" checked={record.enabled} disabled={save.isPending} onCheckedChange={(on) => save.mutate({ enabled: on }, { onSuccess: () => toast.success(on ? `${spec.name} bot turned on` : `${spec.name} bot turned off`) })} />
          <FieldLabel htmlFor="bot-enabled" className="flex items-center gap-1.5">
            <Power className="size-4 text-muted-foreground" /> On
          </FieldLabel>
        </Field>
      </Need>
    </div>
  );
}

/** corev's public address: the integration's own, else the instance's (Enterprise), else this page's origin. */
function usePublicBase(ws: string, spec: AppSpec, record: IntegrationRecord | undefined) {
  const inst = useWsQuery<{ public_url: string | null }>(ws, "/integrations/chat/endpoint", { key: ["integrations", "chat", "endpoint"], staleTime: 60_000, retry: false, enabled: spec.publicUrl !== "none" });
  const saved = typeof record?.config.public_url === "string" ? record.config.public_url : "";
  return saved || inst.data?.public_url || window.location.origin;
}

function SetupCard({ ws, spec, record, tenant }: { ws: string; spec: AppSpec; record: IntegrationRecord | undefined; tenant: string }) {
  const cfg = (record?.config ?? {}) as ChatConfig;
  const base = usePublicBase(ws, spec, record);
  const [publicUrl, setPublicUrl] = useState(base);
  useEffect(() => setPublicUrl(base), [base]);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(spec.fields.filter((f) => !f.secret).map((f) => [f.key, typeof cfg[f.key] === "string" ? (cfg[f.key] as string) : ""])));
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [audience, setAudience] = useState<"project" | "url">(cfg.audience === "url" ? "url" : "project");
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const info = useWsQuery<AppInfo>(ws, `/integrations/chat/${spec.kind}/info?id=${encodeURIComponent(record?.id ?? "")}&base=${encodeURIComponent(publicUrl)}`, { key: ["integrations", "chat", spec.kind, "info", record?.id ?? "", record?.updated_at ?? 0], enabled: !!record, retry: false });
  const has = (f: string) => record?.secrets.includes(f) ?? false;
  const key = keyOf(spec.kind);

  const cleanUrl = publicUrl.trim().replace(/\/+$/, "");
  const urlOk = /^https?:\/\/[^\s/]+$/.test(cleanUrl);
  const https = cleanUrl.startsWith("https://");
  const endpoint = record && urlOk ? `${cleanUrl}/hooks/chat/${encodeURIComponent(ws)}/${encodeURIComponent(record.id)}` : null;

  const problems = spec.fields.map((f) => {
    const v = (f.secret ? secrets[f.key] : values[f.key])?.trim() ?? "";
    if (!v) return f.required && !(f.secret ? has(f.key) : false) && !(record && !f.secret && cfg[f.key]) ? "missing" : null;
    return f.check?.(v) ?? null;
  });
  const needsProject = spec.kind === "googlechat" && audience === "project" && !values.project_number?.trim();
  const changed = spec.fields.some((f) => (f.secret ? !!secrets[f.key]?.trim() : (values[f.key] ?? "") !== ((cfg[f.key] as string | undefined) ?? ""))) || (spec.kind === "googlechat" && audience !== (cfg.audience === "url" ? "url" : "project"));
  const ready = problems.every((p) => !p) && !needsProject && (spec.publicUrl !== "required" || urlOk) && (record ? changed : true);

  const config = (): ChatConfig => {
    const out: ChatConfig = { ...cfg };
    for (const f of spec.fields) {
      if (f.secret) continue;
      const v = values[f.key]?.trim() ?? "";
      if (v) out[f.key] = f.key === "url" ? v.replace(/\/+$/, "") : v;
      else delete out[f.key];
    }
    if (spec.kind === "googlechat") out.audience = audience;
    if (spec.publicUrl !== "none" && urlOk && !record) out.public_url = cleanUrl;
    return out;
  };
  const secretBody = () => Object.fromEntries(spec.fields.filter((f) => f.secret && secrets[f.key]?.trim()).map((f) => [f.key, secrets[f.key]!.trim()]));
  const done = (msg: string, description: string) => {
    setSecrets({});
    setError("");
    toast.success(msg, { description });
  };
  const create = useWsMutation(ws, () => api<IntegrationRecord>(wsPath(ws, "/integrations/items"), { body: { kind: spec.kind, name: spec.name, config: config(), secrets: secretBody() } }), {
    invalidate: [key],
    silentError: true,
    onSuccess: () => done(`${spec.name} saved`, spec.publicUrl === "required" ? `Now paste the ${inSentence(spec.endpointName)} into ${spec.name}.` : "The bot is connecting now."),
    onError: (e) => setError(e.message),
  });
  const update = useWsMutation(ws, () => api<IntegrationRecord>(wsPath(ws, `/integrations/items/${record!.id}`), { method: "PUT", body: { config: config(), secrets: secretBody() } }), {
    invalidate: [key],
    silentError: true,
    onSuccess: () => done("Settings saved", "The bot restarts with them."),
    onError: (e) => setError(e.message),
  });
  const saveUrl = useWsMutation(ws, () => api<IntegrationRecord>(wsPath(ws, `/integrations/items/${record!.id}`), { method: "PUT", body: { config: { ...cfg, public_url: cleanUrl } } }), {
    invalidate: [key],
    success: "Public URL saved",
  });
  const test = useWsMutation(ws, () => api<IntegrationTest>(wsPath(ws, `/integrations/items/${record!.id}/test`), { body: {} }), {
    invalidate: [key],
    onSuccess: (r) => (r.ok ? toast.success(`${spec.name} answered`, { description: r.detail }) : toast.error(`${spec.name} test failed`, { description: r.detail })),
  });
  const remove = useWsMutation(ws, () => api(wsPath(ws, `/integrations/items/${record!.id}`), { method: "DELETE" }), { invalidate: [key], success: `${spec.name} removed: its secrets are erased` });
  const st = record?.status;
  const credsDone = spec.fields.every((f) => !f.required || (f.secret ? has(f.key) : !!cfg[f.key]));
  let n = 0;

  return (
    <Section
      title="Set up"
      icon={<Plug />}
      description={record ? `Added ${ago(record.created_at)}${record.created_by ? ` by ${record.created_by}` : ""}.` : spec.publicUrl === "none" ? `A few minutes. The bot runs in this ${tenant}'s worker.` : `A few minutes. The bot runs in this ${tenant}'s worker; ${spec.name} reaches it at corev's public address.`}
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
        <Step n={++n} title={`Create the ${spec.kind === "teams" ? "Azure Bot" : spec.kind === "googlechat" ? "Chat app" : spec.kind === "discord" ? "Discord app" : "bot account"}`} done={!!record}>
          <ol className="list-decimal space-y-1.5 pl-4 text-xs text-muted-foreground marker:text-muted-foreground">
            {spec.create.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
          {spec.console.url && (
            <Button variant="outline" size="sm" asChild>
              <a href={spec.console.url} target="_blank" rel="noreferrer noopener">
                <BrandIcon brand={spec.console.brand} fallback={ExternalLink} /> {spec.console.label} <ExternalLink data-icon="inline-end" />
              </a>
            </Button>
          )}
        </Step>

        {spec.publicUrl !== "none" && (
          <Step n={++n} title={spec.publicUrl === "required" ? `corev's public address (${spec.name} calls it)` : "corev's address (for the Post to PR button)"} done={!!record && urlOk && (spec.publicUrl !== "required" || https) && cfg.public_url === cleanUrl}>
            {spec.publicUrl === "required" && (
              <Alert>
                <Globe />
                <AlertTitle>{spec.name} needs a public HTTPS URL</AlertTitle>
                <AlertDescription>
                  {spec.name} sends every message to corev over HTTPS from the internet: <Code>localhost</Code> or a private address won't work. Use your server's public name, or a tunnel to this corev.
                </AlertDescription>
              </Alert>
            )}
            <Field data-invalid={!!publicUrl && (!urlOk || (spec.publicUrl === "required" && !https))}>
              <FieldLabel htmlFor="bot-public-url">
                <Globe className="size-4 text-muted-foreground" /> Public URL
              </FieldLabel>
              <div className="flex gap-2">
                <Input id="bot-public-url" className="font-mono text-xs" placeholder="https://corev.acme.dev" value={publicUrl} onChange={(e) => setPublicUrl(e.target.value)} />
                {record && (
                  <Need ws={ws} perm="integrations.manage">
                    <Button variant="outline" disabled={!urlOk || cleanUrl === cfg.public_url || saveUrl.isPending} onClick={() => saveUrl.mutate()}>
                      {saveUrl.isPending ? <Spinner data-icon="inline-start" /> : <Save data-icon="inline-start" />} Save
                    </Button>
                  </Need>
                )}
              </div>
              <FieldDescription>
                {spec.publicUrl === "required" && urlOk && !https ? (
                  <span className="text-destructive">{spec.name} only calls https:// addresses.</span>
                ) : spec.publicUrl === "buttons" ? (
                  "Mattermost's server must be able to reach this address. Without it the bot still works, with no Post to PR button."
                ) : (
                  "A scheme and host, like https://corev.acme.dev."
                )}
              </FieldDescription>
            </Field>
            {endpoint ? (
              <Field>
                <FieldLabel htmlFor="bot-endpoint">
                  <Link2 className="size-4 text-muted-foreground" /> {spec.endpointName}
                </FieldLabel>
                <InputGroup>
                  <InputGroupInput id="bot-endpoint" readOnly value={endpoint} className="font-mono text-xs" />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton size="icon-xs" aria-label={`Copy the ${inSentence(spec.endpointName)}`} onClick={() => copy(endpoint, spec.endpointName)}>
                      <Copy />
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
                <FieldDescription>{spec.kind === "mattermost" ? "corev puts it on its buttons itself: nothing to paste." : `Paste it into ${spec.name} (${spec.kind === "teams" ? "Azure Bot → Configuration" : "Chat API → Configuration → Connection settings"}).`}</FieldDescription>
              </Field>
            ) : (
              <p className="text-xs text-muted-foreground">The {inSentence(spec.endpointName)} appears here once the settings are saved.</p>
            )}
          </Step>
        )}

        <Step n={++n} title="Credentials" done={credsDone}>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!ready) return;
              setError("");
              (record ? update : create).mutate();
            }}
          >
            <FieldGroup className="gap-3">
              {spec.kind === "googlechat" && (
                <Field>
                  <FieldLabel>
                    <ShieldCheck className="size-4 text-muted-foreground" /> Authentication audience
                  </FieldLabel>
                  <RadioGroup value={audience} onValueChange={(v) => setAudience(v as "project" | "url")} className="gap-2">
                    <Field orientation="horizontal">
                      <RadioGroupItem value="project" id="aud-project" />
                      <FieldLabel htmlFor="aud-project" className="font-normal">
                        Project number
                      </FieldLabel>
                    </Field>
                    <Field orientation="horizontal">
                      <RadioGroupItem value="url" id="aud-url" />
                      <FieldLabel htmlFor="aud-url" className="font-normal">
                        HTTP endpoint URL
                      </FieldLabel>
                    </Field>
                  </RadioGroup>
                  <FieldDescription>The same choice as in the Chat app's Connection settings: corev checks Google's token against it.</FieldDescription>
                </Field>
              )}
              {spec.fields.map((f, i) => {
                const v = (f.secret ? secrets[f.key] : values[f.key]) ?? "";
                const set = (x: string) => {
                  setError("");
                  if (f.secret) setSecrets({ ...secrets, [f.key]: x });
                  else setValues({ ...values, [f.key]: x });
                };
                const bad = !!v.trim() && !!problems[i] && problems[i] !== "missing";
                return (
                  <Field key={f.key} data-invalid={bad}>
                    <FieldLabel htmlFor={`bot-${f.key}`}>
                      <KeyRound className="size-4 text-muted-foreground" /> {f.label}
                      {f.secret && has(f.key) && (
                        <Badge variant="outline" className="text-muted-foreground">
                          <Check /> Set
                        </Badge>
                      )}
                    </FieldLabel>
                    {f.multiline ? (
                      <Textarea id={`bot-${f.key}`} rows={4} autoComplete="off" spellCheck={false} className="font-mono text-xs" placeholder={f.secret && has(f.key) ? "Paste a new one to replace it" : f.placeholder} value={v} onChange={(e) => set(e.target.value)} />
                    ) : (
                      <Input id={`bot-${f.key}`} type={f.secret ? "password" : "text"} autoComplete="off" spellCheck={false} className="font-mono text-xs" placeholder={f.secret && has(f.key) ? "Paste a new one to replace it" : f.placeholder} value={v} onChange={(e) => set(e.target.value.trim())} />
                    )}
                    <FieldDescription>{bad ? <span className="text-destructive">{problems[i]}</span> : f.help}</FieldDescription>
                  </Field>
                );
              })}
              {needsProject && <FieldDescription>Set the project number, or switch the audience to the endpoint URL.</FieldDescription>}
              {error && <FieldError>{error}</FieldError>}
            </FieldGroup>
            <p className="text-xs text-muted-foreground">Secrets are stored encrypted. You can replace them, never view them.</p>
            <Need ws={ws} perm="integrations.manage">
              <Button size="sm" type="submit" disabled={!ready || create.isPending || update.isPending}>
                {create.isPending || update.isPending ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" />} {record ? "Save changes" : spec.publicUrl === "none" ? "Save and connect" : "Save"}
              </Button>
            </Need>
          </form>
        </Step>

        <Step n={++n} title={spec.kind === "discord" ? "Connect and invite" : "Connect"} done={record?.enabled && st?.state === "connected"}>
          {!record ? (
            <p className="text-xs text-muted-foreground">{spec.publicUrl === "required" ? `Once saved, corev waits for ${spec.name} at the ${inSentence(spec.endpointName)}.` : "corev connects as soon as the settings are saved."}</p>
          ) : (
            <>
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
                  <p className="font-medium">{!record.enabled ? "Turned off" : st?.state === "connected" ? (spec.publicUrl === "required" ? "Ready" : "Connected") : st?.state === "error" ? "Not connected" : "Connecting…"}</p>
                  <p className="text-xs break-words text-muted-foreground">
                    {!record.enabled ? "Turn it on to start the bot." : (st?.detail ?? `Waiting for ${spec.name}.`)} {st?.at ? `· ${ago(st.at)}` : ""}
                  </p>
                </div>
              </div>
              {spec.kind === "discord" && info.data?.invite && (
                <div className="space-y-1">
                  <Button variant="outline" size="sm" asChild>
                    <a href={info.data.invite} target="_blank" rel="noreferrer noopener">
                      <UserPlus data-icon="inline-start" /> Add to a Discord server <ExternalLink data-icon="inline-end" />
                    </a>
                  </Button>
                  <p className="text-xs text-muted-foreground">With the bot and applications.commands scopes and the permissions it needs: view channels, send messages and embeds, read history.</p>
                </div>
              )}
            </>
          )}
        </Step>
      </ol>
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {spec.name}?</AlertDialogTitle>
            <AlertDialogDescription>corev stops the bot and erases its secrets and channel settings. The app stays in {spec.name}: delete it there too if you're done with it. Accounts people linked stay linked.</AlertDialogDescription>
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

function WhoCard({ ws, spec, record, enterprise }: { ws: string; spec: AppSpec; record: IntegrationRecord; enterprise: boolean }) {
  const cfg = record.config as ChatConfig;
  const save = useSave(ws, spec, record);
  const [userId, setUserId] = useState("");
  const allow = cfg.allow ?? [];
  const id = userId.trim();
  const valid = spec.user.re.test(id);

  if (enterprise)
    return (
      <Section title="Who can use it" icon={<Users />} description={`${spec.name} users act as the org member they're matched to, with that member's role and teams.`}>
        <div className="space-y-4 text-sm">
          <ul className="space-y-2 text-muted-foreground">
            <li className="flex gap-2">
              <Link2 className="mt-0.5 size-4 shrink-0" />
              <span>
                Anyone says <Code>@corev link</Code> and opens the one-time link the bot sends them privately, signed in to corev.
              </span>
            </li>
            <li className="flex gap-2">
              <ShieldCheck className="mt-0.5 size-4 shrink-0" />
              <span>
                Roles apply: <Code>review.run</Code> to start a review, <Code>review.post</Code> for the Post to PR button, and team repo scopes, limits and policies as in corev.
              </span>
            </li>
          </ul>
          {spec.kind !== "discord" && (
            <Need ws={ws} perm="integrations.manage">
              <Field orientation="horizontal">
                <Switch id="bot-email" checked={cfg.match_email === true} disabled={save.isPending} onCheckedChange={(on) => save.mutate({ config: { ...cfg, match_email: on } }, { onSuccess: () => toast.success(on ? "Matching by verified email" : "Email matching off") })} />
                <FieldContent>
                  <FieldLabel htmlFor="bot-email" className="flex items-center gap-1.5">
                    <AtSign className="size-4 text-muted-foreground" /> Match by verified email
                  </FieldLabel>
                  <FieldDescription>{spec.emailNote}</FieldDescription>
                </FieldContent>
              </Field>
            </Need>
          )}
          {spec.kind === "discord" && <p className="flex items-start gap-2 text-xs text-muted-foreground">{spec.emailNote}</p>}
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <UserCheck className="mt-0.5 size-4 shrink-0" /> Anyone it can't match gets a private reply that explains how to link.
          </p>
        </div>
      </Section>
    );

  const set = (next: string[]) => save.mutate({ config: { ...cfg, allow: next } }, { onError: () => {} });
  return (
    <Section title="Who can use it" icon={<Users />} description={`Only these ${spec.user.what}s can run commands. Anyone else gets a private reply with their own ID, to send you.`}>
      <div className="space-y-3">
        {allow.length ? (
          <div className="flex flex-wrap gap-1.5">
            {allow.map((u) => (
              <Badge key={u} variant="outline" className="max-w-full gap-1 pr-1 font-mono">
                <UserCheck /> <span className="truncate">{u}</span>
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
            if (!valid || allow.includes(id)) return;
            set([...allow, id]);
            setUserId("");
          }}
        >
          <Input className="font-mono text-xs" placeholder={spec.user.placeholder} value={userId} onChange={(e) => setUserId(e.target.value)} aria-label={spec.user.what} />
          <Need ws={ws} perm="integrations.manage">
            <Button variant="outline" type="submit" disabled={!valid || save.isPending}>
              <Plus data-icon="inline-start" /> Add
            </Button>
          </Need>
        </form>
        <p className="text-xs text-muted-foreground">{spec.user.where}</p>
      </div>
    </Section>
  );
}

function ChannelsCard({ ws, spec, record }: { ws: string; spec: AppSpec; record: IntegrationRecord }) {
  const cfg = record.config as ChatConfig;
  const channels = Object.entries(cfg.channels ?? {});
  const agents = useWsQuery<AgentsResponse>(ws, "/agents", { key: ["agents"], staleTime: 60_000 });
  const groups = agents.data?.groups ?? [];
  const save = useSave(ws, spec, record);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ id: "", name: "", repos: "", group: "" });
  const [error, setError] = useState("");
  const groupName = (id?: string) => (id ? (groups.find((g) => g.id === id)?.name ?? id) : null);
  const word = spec.channel.word;
  const lower = word.toLowerCase();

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
  // A table only: a short settings list inside this card. Removing several is one config write, like removing one.
  const can = useCan(ws);
  const [groupFilter, setGroupFilter] = useState<string[]>([]);
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [confirmRemove, setConfirmRemove] = useState(false);
  type ChRow = { id: string; c: ChannelConf };
  const rows: ChRow[] = channels.map(([id, c]) => ({ id, c }));
  const chName = (r: ChRow) => r.c.name ?? r.id;
  const shown = rows.filter((r) => !groupFilter.length || groupFilter.includes(r.c.group ?? ""));
  const { selected, setSelected, clear } = useSelection(shown.map((r) => r.id));
  const picked = shown.filter((r) => selected.has(r.id));
  const groupOpts: FilterOption[] = [...countBy(rows, (r) => r.c.group ?? "")].map(([g, n]) => ({ value: g, label: groupName(g) ?? "Default", icon: <Workflow />, count: n }));
  const removeIds = (ids: string[], done?: () => void) => {
    const next = { ...(cfg.channels ?? {}) };
    for (const id of ids) delete next[id];
    put(next, done);
  };
  const removePicked = () => removeIds(picked.map((r) => r.id), () => (clear(), setConfirmRemove(false), toast.success(`Removed ${countOf(picked.length, `${lower} default`)}`)));
  // Long names and repo lists truncate instead of pushing the table wider than its card; the Group
  // column shows by the card's width (it sits in a narrow column on wide screens).
  const columns: Column<ChRow>[] = [
    {
      id: "name",
      header: word,
      sortValue: chName,
      className: "max-w-40 font-medium @md:max-w-56",
      cell: (r) => (
        <>
          <span className="flex min-w-0 items-center gap-1.5">
            <Hash className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{r.c.name ?? <span className="font-mono text-xs">{r.id}</span>}</span>
          </span>
          {r.c.name && <span className="block truncate font-mono text-xs text-muted-foreground">{r.id}</span>}
        </>
      ),
    },
    {
      id: "repos",
      header: "Repos",
      sortValue: (r) => r.c.repos?.join(", ") || null,
      className: "w-full max-w-0 truncate font-mono text-xs",
      cell: (r) => <span title={r.c.repos?.join(", ")}>{r.c.repos?.join(", ") || <span className="text-muted-foreground">—</span>}</span>,
    },
    {
      id: "group",
      header: "Group",
      hideBelow: "@xl",
      sortValue: (r) => groupName(r.c.group) ?? "",
      className: "max-w-32",
      cell: (r) =>
        r.c.group ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <Workflow className="size-4 shrink-0 text-muted-foreground" /> <span className="truncate">{groupName(r.c.group)}</span>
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
    const id = form.id.trim();
    const repos = form.repos.split(/[\s,]+/).map((r) => r.trim()).filter(Boolean);
    put({ ...(cfg.channels ?? {}), [id]: { ...(form.name.trim() ? { name: form.name.trim() } : {}), ...(repos.length ? { repos } : {}), ...(form.group ? { group: form.group } : {}) } }, () => {
      setForm({ id: "", name: "", repos: "", group: "" });
      setAdding(false);
      toast.success(`${word} defaults saved`);
    });
  };

  return (
    <Section
      title={`${word}s`}
      icon={<Hash />}
      description={
        <>
          A {lower} can default to repos (so <Code>#123</Code> means its first repo's PR 123) and an agent group.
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
                label={`${word} defaults`}
                rows={shown}
                columns={columns}
                rowId={(r) => r.id}
                rowLabel={chName}
                selected={can("integrations.manage") ? selected : undefined}
                onSelectedChange={setSelected}
                sort={sort}
                onSortChange={setSort}
                empty={`No ${lower} matches.`}
              />
            </div>
            <BulkBar count={picked.length} onClear={clear}>
              <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={save.isPending} onClick={() => setConfirmRemove(true)}>
                <Trash2 /> Remove
              </Button>
            </BulkBar>
            <ConfirmBulk open={confirmRemove} onOpenChange={setConfirmRemove} title={`Remove ${countOf(picked.length, `${lower} default`)}?`} confirm="Remove" onConfirm={removePicked}>
              {`Those ${lower}s go back to no default repos or group. Links and owner/repo#123 still work there.`}
            </ConfirmBulk>
          </>
        ) : (
          !adding && <p className="text-sm text-muted-foreground">No {lower} defaults: links and <Code>owner/repo#123</Code> work everywhere.</p>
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
                <FieldLabel htmlFor="ch-id">{word} ID</FieldLabel>
                <Input id="ch-id" className="font-mono text-xs" placeholder={spec.channel.placeholder} value={form.id} onChange={(e) => setForm({ ...form, id: e.target.value })} />
                <FieldDescription>{spec.channel.where}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="ch-name">Name (for this page)</FieldLabel>
                <Input id="ch-name" placeholder={spec.kind === "googlechat" ? "Payments" : "#payments"} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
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
              <Button size="sm" type="submit" disabled={!spec.channel.re.test(form.id.trim()) || save.isPending}>
                {save.isPending ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" />} Save {lower}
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

function CommandsCard({ spec, enterprise }: { spec: AppSpec; enterprise: boolean }) {
  const commands = [...spec.commands, { cmd: "@corev review <link> <link>", note: "Several links in one message make one bundle." }, ...(enterprise ? [{ cmd: "@corev link", note: `Connect your ${spec.name} account to your corev account (and @corev unlink).` }] : [])];
  return (
    <Section title="Commands" icon={<SquareTerminal />} description="Replies go in the thread: a message that updates live as agents work, then the counts, a summary, tokens, a link and a Post to PR button.">
      <div className="space-y-3">
        {commands.map((c) => (
          <div key={c.cmd} className="space-y-1">
            <div className="flex items-center gap-1">
              <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-2 py-1 font-mono text-xs">{c.cmd}</code>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon-xs" aria-label={`Copy ${c.cmd}`} onClick={() => copy(c.cmd, "Command")}>
                    <Copy />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Copy</TooltipContent>
              </Tooltip>
            </div>
            <p className="text-xs text-muted-foreground">{c.note}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}
