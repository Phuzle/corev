import { Blocks, Check, CheckCircle2, ChevronDown, CircleAlert, CircleDashed, CircleDot, CircleX, Copy, ExternalLink, FileCode2, Hash, KeyRound, Lock, LockOpen, type LucideIcon, Mail, MessageSquare, OctagonAlert, Plug, Plus, RefreshCw, ScrollText, Send, Settings2, ShieldCheck, SquareTerminal, Trash2, TriangleAlert, Webhook, Workflow, Wrench, X, Zap } from "lucide-react";
import { type ComponentProps, type ReactElement, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { agentGroups, categories, ciSnippets, currentUser, deliveries, type Integration, integrations, jiraRules, mcpTools, serverUrl, slackAllowlist, slackChannels, slackManifest, testResults, webhookEndpoints } from "../data";
import { Code, PageHeader } from "../kit";
import { useNav } from "../lib/nav";

// ───────────────────────── helpers ─────────────────────────

type Status = Integration["status"];

function StatusBadge({ status }: { status: Status }) {
  if (status === "connected")
    return (
      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 /> Connected
      </Badge>
    );
  if (status === "error")
    return (
      <Badge variant="destructive">
        <CircleX /> Error
      </Badge>
    );
  return (
    <Badge variant="outline" className="text-muted-foreground">
      <CircleDashed /> Not set up
    </Badge>
  );
}

/** Integration → brand. SMTP, webhooks and CI aren't one product, so they get a lucide icon. */
const integrationBrand: Partial<Record<string, BrandId>> = {
  slack: "slack",
  teams: "microsoftteams",
  discord: "discord",
  gchat: "googlechat",
  mattermost: "mattermost",
  jira: "jira",
  linear: "linear",
  "gh-issues": "github",
  "gl-issues": "gitlab",
  mcp: "mcp",
};
const integrationFallback: Partial<Record<string, LucideIcon>> = { smtp: Mail, webhooks: Webhook, ci: SquareTerminal };

function IntegrationTile({ id }: { id: string }) {
  return (
    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border bg-background">
      <BrandIcon brand={integrationBrand[id]} fallback={integrationFallback[id] ?? (integrationBrand[id] ? undefined : Blocks)} className="size-5" />
    </span>
  );
}

const categoryIcon: Record<Integration["category"], ReactNode> = {
  Chat: <MessageSquare className="size-4" />,
  "Issue trackers": <CircleDot className="size-4" />,
  Email: <Mail className="size-4" />,
  Webhooks: <Webhook className="size-4" />,
  CI: <SquareTerminal className="size-4" />,
  MCP: <BrandIcon brand="mcp" tone="mono" />,
};

function SeverityIcon({ severity }: { severity: "critical" | "major" | "minor" }) {
  if (severity === "critical") return <OctagonAlert className="text-destructive" />;
  if (severity === "major") return <TriangleAlert className="text-amber-600 dark:text-amber-400" />;
  return <CircleAlert className="text-sky-600 dark:text-sky-400" />;
}

function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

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

function runTest(id: string, name: string) {
  const r = testResults[id];
  if (!r) return toast.success(`${name} is reachable`);
  if (r.ok) toast.success(r.title, { description: r.description });
  else toast.warning(r.title, { description: r.description });
}

function copy(text: string) {
  void navigator.clipboard?.writeText(text);
  toast.success("Copied");
}

function CodeBlock({ code, label }: { code: string; label?: string }) {
  return (
    <div className="relative min-w-0">
      <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 pr-10 font-mono text-xs leading-relaxed">
        <code>{code}</code>
      </pre>
      <Tip label="Copy">
        <Button variant="ghost" size="icon-xs" className="absolute top-2 right-2" aria-label={`Copy ${label ?? "code"}`} onClick={() => copy(code)}>
          <Copy />
        </Button>
      </Tip>
    </div>
  );
}

function SecretRow({ label, masked, hint }: { label: string; masked: string; hint?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
      <div className="min-w-0">
        <div className="text-sm">{label}</div>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate font-mono text-xs">{masked}</span>
        <Button variant="outline" size="xs" onClick={() => setOpen(true)}>
          <KeyRound data-icon="inline-start" /> Replace
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Replace {label.toLowerCase()}</DialogTitle>
            <DialogDescription>The saved value is deleted when you save. corev never shows a saved secret.</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="replace-secret">New value</FieldLabel>
            <Input id="replace-secret" type="password" autoComplete="off" placeholder="Paste the new value" />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              onClick={() => {
                setOpen(false);
                toast.success(`${label} replaced`);
              }}
            >
              <Check data-icon="inline-start" /> Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Section({ title, icon, description, children, action }: { title: string; icon?: ReactNode; description?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            {icon}
            {title}
          </h3>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Step({ n, title, done, children }: { n: number; title: string; done?: boolean; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className={done ? "flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground" : "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium"}>
        {done ? <Check className="size-3.5" /> : n}
      </span>
      <div className="min-w-0 flex-1 space-y-2 pb-5">
        <p className="pt-0.5 text-sm font-medium">{title}</p>
        {children}
      </div>
    </li>
  );
}

// ───────────────────────── per-type config ─────────────────────────

function SlackConfig() {
  const { edition } = useNav();
  const tenant = edition === "enterprise" ? "organization" : "workspace";
  const [channels, setChannels] = useState(slackChannels);
  const [allow, setAllow] = useState(slackAllowlist);
  const [userId, setUserId] = useState("");

  const commands = [
    { cmd: "@corev review acme/payments#482 deep post", note: "Deep review, then post when done if policy allows." },
    { cmd: "@corev review <link> <link>", note: "Several links in one message make one bundle." },
    { cmd: "@corev status", note: "What's running and queued." },
    ...(edition === "enterprise" ? [{ cmd: "/corev link", note: "Link your Slack user to your corev member." }] : []),
  ];

  return (
    <div className="space-y-6">
      <Section title="Setup">
        <ol>
          <Step n={1} title="Create the app from the manifest" done>
            <p className="text-xs text-muted-foreground">Opens Slack with corev's manifest filled in: bot scopes, Socket Mode, the app_mention event. One app per {tenant}.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => toast.info("Opens api.slack.com/apps with the manifest prefilled")}>
                <BrandIcon brand="slack" fallback={MessageSquare} /> Create app in Slack <ExternalLink data-icon="inline-end" />
              </Button>
            </div>
            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button variant="link" size="xs" className="group h-auto px-0">
                  <FileCode2 data-icon="inline-start" /> View manifest <ChevronDown data-icon="inline-end" className="transition-transform group-data-[state=open]:rotate-180" />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                <CodeBlock code={slackManifest} label="manifest" />
              </CollapsibleContent>
            </Collapsible>
          </Step>
          <Step n={2} title="Paste the tokens" done>
            <SecretRow label="App-level token" hint="xapp-… with connections:write" masked="xapp-1-••••••••8c2d" />
            <SecretRow label="Bot token" hint="xoxb-…" masked="xoxb-••••••••41fa" />
            <p className="text-xs text-muted-foreground">Stored encrypted. You can replace them, never view them.</p>
          </Step>
          <Step n={3} title="Connect" done>
            <div className="flex items-start gap-2 rounded-lg border p-3 text-sm">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div className="min-w-0">
                <p className="font-medium">Socket Mode connected</p>
                <p className="text-xs text-muted-foreground">acme.slack.com · connected 3 h ago. No public URL needed: the socket runs in this {tenant}'s worker.</p>
              </div>
            </div>
          </Step>
        </ol>
      </Section>

      <Separator />

      <Section
        title="Channels"
        description="A channel can default to some repos and an agent group."
        action={
          <Button
            variant="outline"
            size="xs"
            onClick={() => setChannels([...channels, { channel: "#mobile", repos: "acme/mobile", group: "Standard" }])}
          >
            <Plus data-icon="inline-start" /> Add
          </Button>
        }
      >
        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Channel</TableHead>
                <TableHead>Repos</TableHead>
                <TableHead className="hidden sm:table-cell">Group</TableHead>
                <TableHead className="w-8" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {channels.map((c) => (
                <TableRow key={c.channel}>
                  <TableCell className="font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      <Hash className="size-4 text-muted-foreground" />
                      {c.channel.replace(/^#/, "")}
                    </span>
                  </TableCell>
                  <TableCell className="max-w-[9rem] truncate font-mono text-xs sm:max-w-[14rem]">{c.repos}</TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {c.group === "—" ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <Select defaultValue={c.group}>
                        <SelectTrigger size="sm" className="w-36">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {agentGroups.map((g) => (
                            <SelectItem key={g.id} value={g.name}>
                              <Workflow /> {g.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </TableCell>
                  <TableCell>
                    <Tip label="Remove channel">
                      <Button variant="ghost" size="icon-xs" aria-label={`Remove ${c.channel}`} onClick={() => setChannels(channels.filter((x) => x.channel !== c.channel))}>
                        <X />
                      </Button>
                    </Tip>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>

      <Separator />

      <Section title="Who can use it">
        {edition === "enterprise" ? (
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>
              Slack users are matched to members by verified email (<Code>users:read.email</Code>) or by running <Code>/corev link</Code>. Roles apply: <Code>review.run</Code> to start a review,{" "}
              <Code>review.post</Code> for the Post to PR button.
            </p>
            <p className="text-xs">38 of 42 members matched. Unmatched users get a reply that explains how to link.</p>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Only these Slack user IDs can run commands. Everyone else is ignored.</p>
            <div className="flex flex-wrap gap-1.5">
              {allow.map((u) => (
                <Badge key={u.id} variant="outline" className="gap-1 pr-1">
                  <span className="font-mono">{u.id}</span>
                  <span className="text-muted-foreground">{u.who}</span>
                  <Tip label="Remove user">
                    <Button variant="ghost" size="icon-xs" className="size-4" aria-label={`Remove ${u.id}`} onClick={() => setAllow(allow.filter((x) => x.id !== u.id))}>
                      <X />
                    </Button>
                  </Tip>
                </Badge>
              ))}
            </div>
            <div className="flex gap-2">
              <Input className="font-mono text-xs" placeholder="U0123ABCD" value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="Slack user ID" />
              <Button
                variant="outline"
                disabled={!userId.trim()}
                onClick={() => {
                  setAllow([...allow, { id: userId.trim().toUpperCase(), who: "" }]);
                  setUserId("");
                }}
              >
                <Plus data-icon="inline-start" /> Add
              </Button>
            </div>
          </div>
        )}
      </Section>

      <Separator />

      <Section title="Commands" description="Replies go in the thread: a started message that updates live, then a summary with counts, a link and a Post to PR button.">
        <div className="space-y-2">
          {commands.map((c) => (
            <div key={c.cmd} className="space-y-1">
              <CodeBlock code={c.cmd} label="command" />
              <p className="text-xs text-muted-foreground">{c.note}</p>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}

function JiraConfig() {
  const [rules, setRules] = useState(jiraRules);
  const [severity, setSeverity] = useState("critical");
  const [category, setCategory] = useState("Security");
  const [project, setProject] = useState("SEC");

  return (
    <div className="space-y-6">
      <Section title="Connection">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="jira-site">Site</FieldLabel>
            <Input id="jira-site" className="font-mono text-xs" defaultValue="acme.atlassian.net" />
          </Field>
          <Field>
            <FieldLabel htmlFor="jira-email">Account email</FieldLabel>
            <Input id="jira-email" defaultValue="corev-bot@acme.dev" />
          </Field>
        </FieldGroup>
        <SecretRow label="API token" masked="••••••••••••Jk2Q" />
      </Section>
      <Separator />
      <Section title="Rules" description="File issues automatically. Each issue links back to the review.">
        <div className="divide-y rounded-lg border">
          {rules.map((r) => (
            <div key={r.id} className="flex items-start gap-3 p-3">
              <BrandIcon brand="jira" tone="mono" className="mt-0.5 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="text-sm">{r.when}</p>
                <p className="text-xs text-muted-foreground">→ {r.then}</p>
              </div>
              <Switch checked={r.on} aria-label={r.when} onCheckedChange={(v) => setRules(rules.map((x) => (x.id === r.id ? { ...x, on: v } : x)))} />
              <Tip label="Delete rule">
                <Button variant="ghost" size="icon-xs" aria-label="Delete rule" onClick={() => setRules(rules.filter((x) => x.id !== r.id))}>
                  <Trash2 />
                </Button>
              </Tip>
            </div>
          ))}
        </div>
        <div className="space-y-2 rounded-lg border border-dashed p-3">
          <p className="text-xs font-medium">New rule</p>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Select value={severity} onValueChange={setSeverity}>
              <SelectTrigger size="sm" className="w-32" aria-label="Severity">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="critical">
                  <SeverityIcon severity="critical" /> Critical
                </SelectItem>
                <SelectItem value="major">
                  <SeverityIcon severity="major" /> Major or above
                </SelectItem>
                <SelectItem value="minor">
                  <SeverityIcon severity="minor" /> Minor or above
                </SelectItem>
              </SelectContent>
            </Select>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger size="sm" className="w-36" aria-label="Category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["Security", "Correctness", "Data migration", "Any category"].map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-muted-foreground">→</span>
            <Select value={project} onValueChange={setProject}>
              <SelectTrigger size="sm" className="w-24" aria-label="Project">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["SEC", "PAY", "WEB", "PLAT"].map((p) => (
                  <SelectItem key={p} value={p}>{p}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const sev = severity === "critical" ? "Critical" : severity === "major" ? "Major or critical" : "Minor and above";
                setRules([...rules, { id: `j${rules.length + 10}`, when: `${sev} ${category === "Any category" ? "" : `${category.toLowerCase()} `}findings`, then: `${project} · Task`, on: true }]);
              }}
            >
              <Plus data-icon="inline-start" /> Add rule
            </Button>
          </div>
        </div>
      </Section>
      <Separator />
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <Label htmlFor="jira-button">Create issue button on findings</Label>
          <p className="text-xs text-muted-foreground">Lets reviewers file one finding at a time.</p>
        </div>
        <Switch id="jira-button" defaultChecked />
      </div>
    </div>
  );
}

function SmtpConfig() {
  const { edition } = useNav();
  const [tls, setTls] = useState("starttls");
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">{edition === "enterprise" ? "Used for sign-in links and codes, invites and alert emails." : "Used for alert emails."}</p>
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
          <Field>
            <FieldLabel htmlFor="smtp-host">Host</FieldLabel>
            <Input id="smtp-host" className="font-mono text-xs" defaultValue="smtp.acme.dev" />
          </Field>
          <Field>
            <FieldLabel htmlFor="smtp-port">Port</FieldLabel>
            <Input id="smtp-port" type="number" defaultValue={587} />
          </Field>
        </div>
        <Field>
          <FieldLabel>TLS</FieldLabel>
          <Select value={tls} onValueChange={setTls}>
            <SelectTrigger className="w-full sm:w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="starttls">
                <Lock /> STARTTLS
              </SelectItem>
              <SelectItem value="tls">
                <ShieldCheck /> TLS (implicit)
              </SelectItem>
              <SelectItem value="none">
                <LockOpen /> None
              </SelectItem>
            </SelectContent>
          </Select>
          {tls === "none" && (
            <FieldDescription className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
              <TriangleAlert className="size-4 shrink-0" /> Mail and passwords are sent in plain text.
            </FieldDescription>
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor="smtp-user">Username</FieldLabel>
          <Input id="smtp-user" defaultValue="corev@acme.dev" />
        </Field>
      </FieldGroup>
      <SecretRow label="Password" masked="••••••••••••" />
      <Field>
        <FieldLabel htmlFor="smtp-from">From</FieldLabel>
        <Input id="smtp-from" defaultValue="corev <corev@acme.dev>" />
      </Field>
      <Separator />
      <Section title="Send a test email">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input aria-label="Test recipient" defaultValue={edition === "enterprise" ? currentUser.email : "you@example.com"} />
          <BusyButton
            variant="outline"
            icon={<Send data-icon="inline-start" />}
            ms={1200}
            onDone={() => toast.success("Test email sent", { description: "Accepted by smtp.acme.dev in 640 ms" })}
          >
            Send test email
          </BusyButton>
        </div>
      </Section>
    </div>
  );
}

function WebhooksConfig() {
  const { go } = useNav();
  const [endpoints, setEndpoints] = useState(webhookEndpoints);
  const [url, setUrl] = useState("");
  const recent = deliveries.filter((d) => d.channel === "Webhook");

  return (
    <div className="space-y-6">
      <Section title="Endpoints" description="Each gets the events its alert subscriptions route to it.">
        <div className="divide-y rounded-lg border">
          {endpoints.map((e) => (
            <div key={e.url} className="flex items-start gap-3 p-3">
              {e.status === "ok" ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <CircleX className="mt-0.5 size-4 shrink-0 text-destructive" />
              )}
              <div className="min-w-0 flex-1">
                <p className="break-all font-mono text-xs">{e.url}</p>
                <p className="text-xs text-muted-foreground">{e.events}</p>
                <p className="text-xs text-muted-foreground">
                  <span className={e.status === "ok" ? "font-medium text-emerald-700 dark:text-emerald-400" : "font-medium text-destructive"}>{e.status === "ok" ? "Working" : "Failing"}</span> · Last: {e.last}
                </p>
              </div>
              <Switch checked={e.on} aria-label={`Enable ${e.url}`} onCheckedChange={(v) => setEndpoints(endpoints.map((x) => (x.url === e.url ? { ...x, on: v } : x)))} />
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <Input className="font-mono text-xs" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="New endpoint URL" />
          <Button
            variant="outline"
            disabled={!url.trim()}
            onClick={() => {
              setEndpoints([...endpoints, { url: url.trim(), events: "No subscriptions yet", status: "ok", last: "never", on: true }]);
              setUrl("");
            }}
          >
            <Plus data-icon="inline-start" /> Add
          </Button>
        </div>
      </Section>
      <Separator />
      <Section title="Signing secret">
        <SecretRow label="Signing secret" hint="Shared by all endpoints" masked="whsec_••••••••a0e7" />
        <p className="text-xs text-muted-foreground">
          Each request carries <Code>X-Corev-Signature: sha256=…</Code>, an HMAC of the timestamp and body. Failed deliveries are retried after 30 s, 2 min, 10 min, 1 h and 6 h.
        </p>
      </Section>
      <Separator />
      <Section
        title="Recent deliveries"
        action={
          <Button variant="link" size="xs" className="h-auto px-0" onClick={() => go("alerts")}>
            <ScrollText data-icon="inline-start" /> Full log
          </Button>
        }
      >
        <div className="divide-y rounded-lg border">
          {recent.map((d) => (
            <div key={d.id} className="flex items-center gap-3 p-3 text-xs">
              <span className="shrink-0 font-mono text-muted-foreground">{d.at}</span>
              <span className="min-w-0 flex-1 truncate">{d.event}</span>
              <Badge variant={d.status === "failed" ? "destructive" : "outline"} className={d.status === "retrying" ? "border-transparent bg-amber-500/15 text-amber-700 dark:text-amber-400" : undefined}>
                {d.status === "failed" ? <CircleX /> : d.status === "retrying" ? <RefreshCw /> : <CheckCircle2 />}
                {d.status} · {d.attempts}×
              </Badge>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}

function CiConfig() {
  const { edition, go } = useNav();
  const snippets = ciSnippets(edition);
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">Each runs a review on the corev server with an API token. The CI runner has to reach the server.</p>
      <Tabs defaultValue="github" className="gap-3">
        <TabsList>
          <TabsTrigger value="github">
            <BrandIcon brand="githubactions" tone="mono" /> GitHub Action
          </TabsTrigger>
          <TabsTrigger value="gitlab">
            <BrandIcon brand="gitlab" tone="mono" /> GitLab CI
          </TabsTrigger>
          <TabsTrigger value="cli">
            <SquareTerminal /> CLI
          </TabsTrigger>
        </TabsList>
        <TabsContent value="github">
          <CodeBlock code={snippets.github} label="workflow" />
        </TabsContent>
        <TabsContent value="gitlab">
          <CodeBlock code={snippets.gitlab} label="GitLab CI config" />
        </TabsContent>
        <TabsContent value="cli">
          <CodeBlock code={snippets.cli} label="CLI command" />
        </TabsContent>
      </Tabs>
      <Separator />
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <Label htmlFor="ci-fail">Let jobs fail on critical findings</Label>
          <p className="text-xs text-muted-foreground">When off, <Code>fail-on</Code> is ignored and jobs always pass. {edition === "enterprise" ? "Org setting." : "Workspace setting."}</p>
        </div>
        <Switch id="ci-fail" defaultChecked />
      </div>
      <Alert>
        <KeyRound />
        <AlertTitle>Token</AlertTitle>
        <AlertDescription>
          <p>Use a token with review.run and review.view. Store it as a CI secret, not in the file.</p>
          <Button variant="link" size="xs" className="h-auto px-0" onClick={() => go(edition === "enterprise" ? "tokens" : "settings")}>
            <Plus data-icon="inline-start" /> {edition === "enterprise" ? "Create one in API tokens" : "Create one in Settings"}
          </Button>
        </AlertDescription>
      </Alert>
    </div>
  );
}

function McpConfig() {
  const { edition } = useNav();
  const cmd = `claude mcp add --transport http corev ${serverUrl(edition)}/mcp \\\n  --header "Authorization: Bearer $COREV_TOKEN"`;
  return (
    <div className="space-y-6">
      <Section title="Add to Claude Code" icon={<BrandIcon brand="claude" />}>
        <CodeBlock code={cmd} label="command" />
        <p className="text-xs text-muted-foreground">Any MCP client that speaks streamable HTTP works. {edition === "enterprise" ? "API tokens and roles apply." : "Uses a workspace token."}</p>
      </Section>
      <Separator />
      <Section title="Tools" icon={<BrandIcon brand="mcp" tone="mono" />}>
        <div className="divide-y rounded-lg border">
          {mcpTools.map((t) => (
            <div key={t.name} className="flex items-start gap-3 p-3">
              <Wrench className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 space-y-1">
                <p className="break-all font-mono text-xs">
                  <span className="font-medium">{t.name}</span>
                  <span className="text-muted-foreground">({t.args})</span>
                </p>
                <p className="text-xs text-muted-foreground">{t.description}</p>
              </div>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}

function GenericConfig({ i }: { i: Integration }) {
  switch (i.id) {
    case "teams":
      return (
        <FieldGroup>
          <p className="text-sm text-muted-foreground">Register a bot in Azure Bot Service, then paste its details. Same @corev commands and replies as Slack.</p>
          <Field>
            <FieldLabel htmlFor="t-app">App ID</FieldLabel>
            <Input id="t-app" className="font-mono text-xs" placeholder="00000000-0000-…" />
          </Field>
          <Field>
            <FieldLabel htmlFor="t-tenant">Tenant ID</FieldLabel>
            <Input id="t-tenant" className="font-mono text-xs" placeholder="00000000-0000-…" />
          </Field>
          <Field>
            <FieldLabel htmlFor="t-secret">App password</FieldLabel>
            <Input id="t-secret" type="password" autoComplete="off" placeholder="Paste the client secret" />
            <FieldDescription>Stored encrypted. You can replace it later, but never view it.</FieldDescription>
          </Field>
        </FieldGroup>
      );
    case "gchat":
      return (
        <FieldGroup>
          <p className="text-sm text-muted-foreground">Create a Chat app in Google Cloud and give corev a service account key.</p>
          <Field>
            <FieldLabel htmlFor="g-name">App name</FieldLabel>
            <Input id="g-name" defaultValue="corev" />
          </Field>
          <Field>
            <FieldLabel htmlFor="g-key">Service account key (JSON)</FieldLabel>
            <Input id="g-key" type="password" autoComplete="off" placeholder="Paste the key" />
            <FieldDescription>Stored encrypted. You can replace it later, but never view it.</FieldDescription>
          </Field>
        </FieldGroup>
      );
    case "mattermost":
      return (
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="mm-url">Server URL</FieldLabel>
            <Input id="mm-url" className="font-mono text-xs" placeholder="https://chat.acme.dev" />
          </Field>
          <Field>
            <FieldLabel htmlFor="mm-token">Bot access token</FieldLabel>
            <Input id="mm-token" type="password" autoComplete="off" placeholder="Paste the token" />
            <FieldDescription>Stored encrypted. You can replace it later, but never view it.</FieldDescription>
          </Field>
        </FieldGroup>
      );
    case "discord":
      return (
        <div className="space-y-4">
          <div className="flex items-start gap-2 rounded-lg border p-3 text-sm">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>Gateway connected. No public URL needed.</span>
          </div>
          <SecretRow label="Bot token" masked="MTE••••••••••••x9Qw" />
          <Field>
            <FieldLabel htmlFor="dc-channel">Default channel</FieldLabel>
            <Input id="dc-channel" defaultValue="#reviews" />
          </Field>
        </div>
      );
    case "gh-issues":
    case "gl-issues":
      return (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {i.id === "gh-issues" ? "Uses the GitHub App corev-acme. It needs Issues: read and write." : "Uses the GitLab connector (GitLab self-managed). The token needs the api scope."}
          </p>
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <Label htmlFor="iss-button">Create issue button on findings</Label>
              <p className="text-xs text-muted-foreground">Files the issue in the reviewed repo, linking back to the review.</p>
            </div>
            <Switch id="iss-button" defaultChecked={i.status === "connected"} />
          </div>
        </div>
      );
    case "linear":
      return (
        <div className="space-y-4">
          <Alert variant="destructive">
            <RefreshCw />
            <AlertTitle>OAuth token expired on 8 Dec</AlertTitle>
            <AlertDescription>Rules and the Create issue button are paused until you reconnect.</AlertDescription>
          </Alert>
          <Field>
            <FieldLabel>Default team</FieldLabel>
            <Select defaultValue="eng">
              <SelectTrigger className="w-full sm:w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="eng">Engineering (ENG)</SelectItem>
                <SelectItem value="sec">Security (SEC)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </div>
      );
    default:
      return <p className="text-sm text-muted-foreground">{i.description}</p>;
  }
}

function ConfigBody({ i }: { i: Integration }) {
  switch (i.id) {
    case "slack":
      return <SlackConfig />;
    case "jira":
      return <JiraConfig />;
    case "smtp":
      return <SmtpConfig />;
    case "webhooks":
      return <WebhooksConfig />;
    case "ci":
      return <CiConfig />;
    case "mcp":
      return <McpConfig />;
    default:
      return <GenericConfig i={i} />;
  }
}

// ───────────────────────── page ─────────────────────────

export default function Screen() {
  const { edition } = useNav();
  const [statuses, setStatuses] = useState<Record<string, Status>>(() => Object.fromEntries(integrations.map((i) => [i.id, i.status])));
  const [current, setCurrent] = useState<Integration | null>(null);
  const [open, setOpen] = useState(false);

  const openConfig = (i: Integration) => {
    setCurrent(i);
    setOpen(true);
  };
  const reconnect = (i: Integration) => {
    setStatuses((s) => ({ ...s, [i.id]: "connected" }));
    toast.success(`${i.name} reconnected`, { description: "Rules and buttons are running again." });
  };

  const currentStatus = current ? statuses[current.id] : "not set up";

  return (
    <>
      <PageHeader
        title="Integrations"
        description={`Chat, issue trackers, email, webhooks, CI and MCP. Tokens are stored encrypted for this ${edition === "enterprise" ? "organization" : "workspace"}, and each connection runs in its worker.`}
      />

      <div className="space-y-8">
        {categories.map((cat) => {
          const items = integrations.filter((i) => i.category === cat);
          return (
            <section key={cat} className="space-y-3">
              <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                {categoryIcon[cat]}
                {cat}
              </h2>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {items.map((i) => {
                  const status = statuses[i.id];
                  return (
                    <Card key={i.id} size="sm">
                      <CardHeader>
                        <div className="flex min-w-0 items-start gap-3">
                          <IntegrationTile id={i.id} />
                          <div className="min-w-0 space-y-0.5">
                            <CardTitle className="truncate">{i.name}</CardTitle>
                            <CardDescription className={status === "error" ? "truncate text-xs text-destructive" : "truncate text-xs"}>{i.detail}</CardDescription>
                          </div>
                        </div>
                        <CardAction>
                          <StatusBadge status={status} />
                        </CardAction>
                      </CardHeader>
                      <CardContent className="flex-1 text-muted-foreground">{i.description}</CardContent>
                      <CardFooter className="flex-wrap gap-2">
                        {status === "error" ? (
                          <>
                            <BusyButton size="sm" icon={<RefreshCw data-icon="inline-start" />} ms={1200} onDone={() => reconnect(i)}>
                              Reconnect
                            </BusyButton>
                            <Button variant="ghost" size="sm" onClick={() => openConfig(i)}>
                              <Settings2 data-icon="inline-start" /> Configure
                            </Button>
                          </>
                        ) : status === "connected" ? (
                          <>
                            <Button variant="outline" size="sm" onClick={() => openConfig(i)}>
                              <Settings2 data-icon="inline-start" /> Configure
                            </Button>
                            <BusyButton variant="ghost" size="sm" icon={<Zap data-icon="inline-start" />} onDone={() => runTest(i.id, i.name)}>
                              Test
                            </BusyButton>
                          </>
                        ) : (
                          <Button variant="outline" size="sm" onClick={() => openConfig(i)}>
                            <Plus data-icon="inline-start" /> Set up
                          </Button>
                        )}
                      </CardFooter>
                    </Card>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
          {current && (
            <>
              <SheetHeader className="border-b">
                <div className="flex min-w-0 items-center gap-3 pr-8">
                  <IntegrationTile id={current.id} />
                  <div className="min-w-0">
                    <SheetTitle className="flex flex-wrap items-center gap-2">
                      {current.name} <StatusBadge status={currentStatus} />
                    </SheetTitle>
                    <SheetDescription className="truncate">{current.detail}</SheetDescription>
                  </div>
                </div>
              </SheetHeader>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                <ConfigBody key={current.id} i={current} />
              </div>
              <SheetFooter className="flex-row flex-wrap justify-end border-t">
                {currentStatus === "connected" && (
                  <BusyButton variant="outline" icon={<Zap data-icon="inline-start" />} className="mr-auto" onDone={() => runTest(current.id, current.name)}>
                    Test
                  </BusyButton>
                )}
                {currentStatus === "error" && (
                  <BusyButton variant="outline" icon={<RefreshCw data-icon="inline-start" />} className="mr-auto" ms={1200} onDone={() => reconnect(current)}>
                    Reconnect
                  </BusyButton>
                )}
                <Button variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                {currentStatus === "not set up" ? (
                  <BusyButton
                    ms={1100}
                    icon={<Plug data-icon="inline-start" />}
                    onDone={() => {
                      setStatuses((s) => ({ ...s, [current.id]: "connected" }));
                      setOpen(false);
                      toast.success(`${current.name} connected`, { description: "Send a test to check it." });
                    }}
                  >
                    Connect
                  </BusyButton>
                ) : (
                  <Button
                    onClick={() => {
                      setOpen(false);
                      toast.success(`Saved ${current.name}`);
                    }}
                  >
                    <Check data-icon="inline-start" /> Save
                  </Button>
                )}
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
