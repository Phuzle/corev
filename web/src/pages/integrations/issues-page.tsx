import type { IntegrationRecord, IntegrationTest } from "@shared/integrations";
import { DEFAULT_SEVERITY_MAP, type IssueKind, type IssueLink, type IssueOption, type IssueRule, type IssueSeverity, type IssueTracker, ISSUE_SEVERITIES } from "@shared/issues";
import { useParams } from "@tanstack/react-router";
import { CheckCircle2, ChevronDown, CircleDashed, CircleDot, ExternalLink, FilePlus2, GitBranch, Info, KeyRound, ListChecks, Plus, RefreshCw, Rows3, Save, Send, Settings2, ShieldCheck, Trash2, TriangleAlert, Workflow, Zap } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ago, api, qk, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { useCan } from "@/lib/can";
import { Need } from "@/lib/can-gate";
import { useQuery } from "@tanstack/react-query";
import { Tile } from "./integration-parts";
import { trackerBrand, TRACKER_NAME } from "../reviews/issue-lib";

// Integrations → Issue trackers: connect Jira (Cloud or Data Center), Linear, GitHub
// Issues and GitLab Issues, choose where findings go and at what priority, and set rules
// that file issues by themselves when a review finishes. Secrets are write-only.

const KINDS: { kind: IssueKind; blurb: string; detail: string }[] = [
  { kind: "jira", blurb: "Cloud (email + API token) or Data Center (personal access token).", detail: "Cloud and Data Center" },
  { kind: "linear", blurb: "A personal API key; issues go to a team, optionally a project.", detail: "API key" },
  { kind: "github_issues", blurb: "Acts as your GitHub git host: gh login, token or GitHub App.", detail: "Uses the GitHub git host" },
  { kind: "gitlab_issues", blurb: "Acts as your GitLab git host, self-managed included.", detail: "Uses the GitLab git host" },
];
const isIssueKind = (k: string): k is IssueKind => KINDS.some((x) => x.kind === k);
const CATEGORIES = ["bug", "security", "performance", "reliability", "maintainability", "tests", "docs", "style"];
const LINEAR_PRIORITY = [
  { v: "", label: "Don't set" },
  { v: "1", label: "Urgent" },
  { v: "2", label: "High" },
  { v: "3", label: "Medium" },
  { v: "4", label: "Low" },
];
const csv = (v: unknown) => (Array.isArray(v) ? v.join(", ") : "");
const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

export default function Page() {
  const ws = useParams({ from: "/w/$ws" }).ws;
  const can = useCan(ws);
  const manage = can("integrations.manage");
  const items = useWsQuery<IntegrationRecord[]>(ws, "/integrations/items", { key: ["integrations", "items"], enabled: manage });
  const readOnly = useWsQuery<IssueTracker[]>(ws, "/issues/trackers", { key: ["issues", "trackers"], enabled: !manage });
  const [open, setOpen] = useState<{ kind: IssueKind; id?: string; saved?: IntegrationRecord } | null>(null);
  const trackers = (items.data ?? []).filter((r) => isIssueKind(r.kind));

  const addMenu = (
    <DropdownMenu>
      <Need ws={ws} perm="integrations.manage">
        <DropdownMenuTrigger asChild>
          <Button>
            <Plus /> Add tracker <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
      </Need>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>Connect an issue tracker</DropdownMenuLabel>
        {KINDS.map((k) => (
          <DropdownMenuItem key={k.kind} onSelect={() => setOpen({ kind: k.kind })}>
            <BrandIcon brand={trackerBrand(k.kind)} fallback={CircleDot} /> {TRACKER_NAME[k.kind]}
            <span className="ml-auto truncate text-xs text-muted-foreground">{k.detail}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      <PageHeader title="Issue trackers" description="Turn review findings into tickets linked back to the review: by hand from a finding, or by rules when a review finishes." actions={addMenu} />

      <div className="space-y-6">
        {!manage ? (
          <ReadOnly trackers={readOnly.data} loading={readOnly.isLoading} error={readOnly.error?.message} />
        ) : items.error ? (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertTitle>Couldn't load the trackers</AlertTitle>
            <AlertDescription>{items.error.message}</AlertDescription>
          </Alert>
        ) : items.isLoading ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-40" />
            <Skeleton className="h-40" />
          </div>
        ) : trackers.length === 0 ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {KINDS.map((k) => (
              <Card key={k.kind} size="sm">
                <CardHeader>
                  <div className="flex items-start gap-3">
                    <Tile brand={trackerBrand(k.kind)} icon={CircleDot} />
                    <div className="min-w-0 space-y-0.5">
                      <CardTitle>{TRACKER_NAME[k.kind]}</CardTitle>
                      <CardDescription className="text-xs">{k.detail}</CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="flex-1 text-sm text-muted-foreground">{k.blurb}</CardContent>
                <CardFooter>
                  <Button variant="outline" size="sm" onClick={() => setOpen({ kind: k.kind })}>
                    <Plus /> Set up {TRACKER_NAME[k.kind]}
                  </Button>
                </CardFooter>
              </Card>
            ))}
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {trackers.map((r) => (
              <TrackerCard key={r.id} ws={ws} r={r} onConfigure={() => setOpen({ kind: r.kind as IssueKind, id: r.id })} />
            ))}
          </div>
        )}

        <HowItWorks />
      </div>

      {open && <TrackerSheet key={open.id ?? open.kind} ws={ws} kind={open.kind} record={trackers.find((r) => r.id === open.id) ?? open.saved} onClose={() => setOpen(null)} onCreated={(saved) => setOpen({ kind: open.kind, id: saved.id, saved })} />}
    </>
  );
}

function ReadOnly({ trackers, loading, error }: { trackers?: IssueTracker[]; loading: boolean; error?: string }) {
  return (
    <div className="space-y-3">
      <Alert>
        <Info />
        <AlertTitle>Only people with the integrations.manage permission set trackers up</AlertTitle>
        <AlertDescription>You can still file findings in these trackers from a review.</AlertDescription>
      </Alert>
      {error && <p className="text-sm text-destructive">Couldn't load the trackers: {error}</p>}
      {loading && <Skeleton className="h-16" />}
      {trackers?.length === 0 && <p className="text-sm text-muted-foreground">No issue tracker is connected yet.</p>}
      <ul className="divide-y rounded-lg border">
        {trackers?.map((t) => (
          <li key={t.id} className="flex items-center gap-3 px-3 py-2.5">
            <BrandIcon brand={trackerBrand(t.kind)} fallback={CircleDot} className="size-4" />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{t.name}</span>
            <span className="truncate text-xs text-muted-foreground">{t.target}</span>
            <StateBadge state={t.status} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function StateBadge({ state, detail }: { state: string; detail?: string }) {
  if (state === "connected")
    return (
      <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" title={detail}>
        <CheckCircle2 /> Working
      </Badge>
    );
  if (state === "error")
    return (
      <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400" title={detail}>
        <TriangleAlert /> Failing
      </Badge>
    );
  return (
    <Badge variant="outline" className="text-muted-foreground" title={detail}>
      <CircleDashed /> Not tested
    </Badge>
  );
}

function describeTarget(r: IntegrationRecord): string {
  const c = r.config as Record<string, any>;
  switch (r.kind) {
    case "jira":
      return `${c.deployment === "datacenter" ? "Data Center" : "Cloud"} · ${c.project ? `project ${c.project}` : "no project yet"}${c.issue_type ? ` · ${c.issue_type}` : ""}`;
    case "linear":
      return c.team_key ? `team ${c.team_key}` : c.team_id ? "a team" : "no team yet";
    case "github_issues":
      return c.target === "repo" ? `always in ${c.repo}` : "in the reviewed repo";
    default:
      return c.target === "project" ? `always in ${c.project}` : "in the reviewed project";
  }
}

function TrackerCard({ ws, r, onConfigure }: { ws: string; r: IntegrationRecord; onConfigure: () => void }) {
  const [removing, setRemoving] = useState(false);
  const rules = (Array.isArray(r.config.rules) ? (r.config.rules as IssueRule[]) : []).filter((x) => x.enabled);
  const test = useWsMutation(ws, () => api<IntegrationTest>(wsPath(ws, `/integrations/items/${r.id}/test`), { body: {} }), {
    invalidate: [["integrations", "items"], ["issues", "trackers"]],
    onSuccess: (t) => (t.ok ? toast.success(`${r.name} works`, { description: t.detail }) : toast.error(`${r.name} failed its test`, { description: t.detail })),
  });
  const toggle = useWsMutation(ws, (enabled: boolean) => api(wsPath(ws, `/integrations/items/${r.id}`), { method: "PUT", body: { enabled } }), { invalidate: [["integrations", "items"], ["issues", "trackers"]] });
  const remove = useWsMutation(ws, () => api(wsPath(ws, `/integrations/items/${r.id}`), { method: "DELETE" }), { invalidate: [["integrations", "items"], ["issues", "trackers"]], success: `${r.name} removed` });

  return (
    <Card size="sm" className={r.enabled ? undefined : "opacity-75"}>
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <Tile brand={trackerBrand(r.kind)} icon={CircleDot} />
          <div className="min-w-0 space-y-0.5">
            <CardTitle className="truncate">{r.name}</CardTitle>
            <CardDescription className="truncate text-xs">
              {TRACKER_NAME[r.kind]} · {describeTarget(r)}
            </CardDescription>
          </div>
        </div>
        <CardAction>{r.enabled ? <StateBadge state={r.status.state} detail={r.status.detail} /> : <Badge variant="outline"><CircleDashed /> Off</Badge>}</CardAction>
      </CardHeader>
      <CardContent className="flex-1 space-y-2 text-sm">
        {r.status.detail && (
          <p className={r.status.state === "error" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}>
            {r.status.detail} <span className="text-xs text-muted-foreground">· {ago(r.status.at)}</span>
          </p>
        )}
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Workflow className="size-3.5" /> {rules.length ? `${rules.length} ${rules.length === 1 ? "rule files" : "rules file"} issues when reviews finish` : "No rules: issues are filed by hand from findings"}
        </p>
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => test.mutate()} disabled={test.isPending}>
          {test.isPending ? <Spinner /> : <Send />} Test
        </Button>
        <Button variant="outline" size="sm" onClick={onConfigure}>
          <Settings2 /> Configure
        </Button>
        <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <Switch size="sm" checked={r.enabled} disabled={toggle.isPending} onCheckedChange={(v) => toggle.mutate(v)} aria-label={`${r.name} on`} /> {r.enabled ? "On" : "Off"}
        </label>
        <Button variant="ghost" size="icon-sm" aria-label={`Remove ${r.name}`} onClick={() => setRemoving(true)}>
          <Trash2 />
        </Button>
      </CardFooter>
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {r.name}?</AlertDialogTitle>
            <AlertDialogDescription>Its stored token and its rules are deleted. Issues already filed stay in {TRACKER_NAME[r.kind]}, and findings keep their links.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>
              <Trash2 /> Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function HowItWorks() {
  const rows: [ReactNode, string, string][] = [
    [<FilePlus2 key="a" />, "By hand", "Open a review, then Create issue on a finding, or tick several and use Create issues. You see the issue before it's filed."],
    [<Workflow key="b" />, "By rules", "When a review finishes, matching findings are filed as corev, noted in the review and in the audit log."],
    [<ListChecks key="c" />, "Once per finding", "A finding gets one issue per tracker. Filing it again returns the issue it already has."],
    [<ShieldCheck key="d" />, "Guardrails", "Masked secrets stay masked, code from never-send paths is left out, and tracker URLs pass the outbound URL checks."],
  ];
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Info className="size-4 text-muted-foreground" /> How filing works
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-3 sm:grid-cols-2">
          {rows.map(([icon, title, text]) => (
            <li key={title} className="flex gap-3 text-sm">
              <span className="mt-0.5 shrink-0 text-muted-foreground [&_svg]:size-4">{icon}</span>
              <span>
                <span className="font-medium">{title}.</span> <span className="text-muted-foreground">{text}</span>
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- the setup sheet

interface Form {
  name: string;
  config: Record<string, any>;
  /** Secrets being set now (never the stored values). */
  secrets: Record<string, string>;
}

function initial(kind: IssueKind, r?: IntegrationRecord): Form {
  if (r) return { name: r.name, config: structuredClone(r.config) as Record<string, any>, secrets: {} };
  const base = { labels: ["corev"], include_snippet: true, rules: [] };
  const config: Record<string, any> =
    kind === "jira" ? { ...base, deployment: "cloud", url: "", email: "", project: "", issue_type: "Bug" } : kind === "linear" ? { ...base } : kind === "github_issues" ? { ...base, target: "reviewed" } : { ...base, target: "reviewed" };
  return { name: TRACKER_NAME[kind]!, config, secrets: {} };
}

function TrackerSheet({ ws, kind, record, onClose, onCreated }: { ws: string; kind: IssueKind; record?: IntegrationRecord; onClose: () => void; onCreated: (saved: IntegrationRecord) => void }) {
  const [form, setForm] = useState<Form>(() => initial(kind, record));
  const set = (patch: Record<string, unknown>) => setForm((f) => ({ ...f, config: { ...f.config, ...patch } }));
  const setSecret = (k: string, v: string) => setForm((f) => ({ ...f, secrets: { ...f.secrets, [k]: v } }));
  const id = record?.id;
  const c = form.config;
  const ids = { name: useId(), url: useId(), email: useId(), token: useId(), labels: useId() };

  const save = useWsMutation(
    ws,
    async () => {
      const secrets = Object.fromEntries(Object.entries(form.secrets).filter(([, v]) => v.trim()));
      const body = { name: form.name, config: form.config, secrets };
      const saved = id ? await api<IntegrationRecord>(wsPath(ws, `/integrations/items/${id}`), { method: "PUT", body }) : await api<IntegrationRecord>(wsPath(ws, "/integrations/items"), { body: { kind, ...body } });
      const test = await api<IntegrationTest>(wsPath(ws, `/integrations/items/${saved.id}/test`), { body: {} }).catch((e: Error) => ({ ok: false, detail: e.message }));
      return { saved, test };
    },
    {
      invalidate: [["integrations", "items"], ["issues", "trackers"]],
      onSuccess: ({ saved, test }) => {
        setForm((f) => ({ ...f, secrets: {} }));
        if (test.ok) toast.success(`${saved.name} saved and working`, { description: test.detail });
        else toast.warning(`${saved.name} saved, but its test failed`, { description: test.detail });
        if (!id) onCreated(saved);
      },
    },
  );

  const secretField = kind === "linear" ? "api_key" : "token";
  const hasSecret = record?.secrets.includes(secretField);

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        <SheetHeader className="border-b">
          <div className="flex min-w-0 items-center gap-3 pr-8">
            <Tile brand={trackerBrand(kind)} icon={CircleDot} />
            <div className="min-w-0">
              <SheetTitle>{record ? record.name : `Connect ${TRACKER_NAME[kind]}`}</SheetTitle>
              <SheetDescription>{KINDS.find((k) => k.kind === kind)?.blurb}</SheetDescription>
            </div>
          </div>
        </SheetHeader>
        <form
          id="tracker-form"
          className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <FieldSet>
            <FieldLegend className="flex items-center gap-2">
              <KeyRound className="size-4 text-muted-foreground" /> Connection
            </FieldLegend>
            <FieldGroup className="gap-4">
              <Field>
                <FieldLabel htmlFor={ids.name}>Name</FieldLabel>
                <Input id={ids.name} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} maxLength={80} required />
              </Field>
              {kind === "jira" && (
                <>
                  <RadioGroup value={c.deployment ?? "cloud"} onValueChange={(v) => set({ deployment: v })} className="grid gap-2 sm:grid-cols-2" aria-label="Jira deployment">
                    {[
                      ["cloud", "Jira Cloud", "acme.atlassian.net, email + API token"],
                      ["datacenter", "Data Center", "Your server, personal access token"],
                    ].map(([v, t, d]) => (
                      <label key={v} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-data-[state=checked]:border-primary">
                        <RadioGroupItem value={v!} className="mt-0.5" />
                        <span>
                          <span className="block text-sm font-medium">{t}</span>
                          <span className="block text-xs text-muted-foreground">{d}</span>
                        </span>
                      </label>
                    ))}
                  </RadioGroup>
                  <Field>
                    <FieldLabel htmlFor={ids.url}>{c.deployment === "datacenter" ? "Server URL" : "Site URL"}</FieldLabel>
                    <Input id={ids.url} type="url" value={c.url ?? ""} onChange={(e) => set({ url: e.target.value })} placeholder={c.deployment === "datacenter" ? "https://jira.example.com" : "https://acme.atlassian.net"} required className="font-mono" />
                  </Field>
                  {c.deployment !== "datacenter" && (
                    <Field>
                      <FieldLabel htmlFor={ids.email}>Account email</FieldLabel>
                      <Input id={ids.email} type="email" value={c.email ?? ""} onChange={(e) => set({ email: e.target.value })} placeholder="corev-bot@acme.com" required />
                      <FieldDescription>The Atlassian account that owns the API token. Issues are reported by it.</FieldDescription>
                    </Field>
                  )}
                </>
              )}
              {(kind === "jira" || kind === "linear") && (
                <Field>
                  <FieldLabel htmlFor={ids.token}>{kind === "linear" ? "API key" : c.deployment === "datacenter" ? "Personal access token" : "API token"}</FieldLabel>
                  <Input id={ids.token} type="password" autoComplete="off" value={form.secrets[secretField] ?? ""} onChange={(e) => setSecret(secretField, e.target.value)} placeholder={hasSecret ? "Saved; type to replace" : ""} required={!hasSecret} className="font-mono" />
                  <FieldDescription>
                    {kind === "linear" ? "Linear → Settings → Security & access → Personal API keys." : c.deployment === "datacenter" ? "Profile → Personal Access Tokens. It needs to create issues in the project." : "id.atlassian.com → Security → API tokens."} Stored encrypted; never shown again.
                  </FieldDescription>
                </Field>
              )}
              {(kind === "github_issues" || kind === "gitlab_issues") && <HostAuth ws={ws} kind={kind} hasToken={!!record?.secrets.includes("token")} value={form.secrets.token ?? ""} onChange={(v) => setSecret("token", v)} />}
            </FieldGroup>
          </FieldSet>

          <FieldSet>
            <FieldLegend className="flex items-center gap-2">
              <GitBranch className="size-4 text-muted-foreground" /> Where issues go
            </FieldLegend>
            {!id && (kind === "jira" || kind === "linear") && <p className="text-xs text-muted-foreground">Save once to pick from your {TRACKER_NAME[kind]} projects{kind === "linear" ? " and teams" : ""}, or type them in.</p>}
            <FieldGroup className="gap-4">
              {kind === "jira" && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Pick ws={ws} id={id} what="projects" label="Project key" value={c.project ?? ""} onChange={(v) => set({ project: v.toUpperCase() })} placeholder="SEC" mono />
                  <Pick ws={ws} id={id} what="issue_types" arg={c.project} label="Issue type" value={c.issue_type ?? ""} onChange={(v) => set({ issue_type: v })} placeholder="Bug" />
                  <Pick ws={ws} id={id} what="components" arg={c.project} label="Components (optional)" value={csv(c.components)} onChange={(v) => set({ components: list(v) })} placeholder="api, web" multi />
                </div>
              )}
              {kind === "linear" && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Pick ws={ws} id={id} what="teams" label="Team" value={c.team_id ?? ""} hint={c.team_key ? `Team ${c.team_key}` : "The team id: pick it, or copy it from Linear."} onChange={(v, o) => set({ team_id: v, team_key: o?.detail ?? (v === c.team_id ? c.team_key : undefined) })} placeholder="Pick a team" mono />
                  <Pick ws={ws} id={id} what="projects" arg={c.team_id} label="Project (optional)" value={c.project_id ?? ""} hint={c.project_name ? `Project ${c.project_name}` : "Only for the default team."} onChange={(v, o) => set({ project_id: v || undefined, project_name: o?.name })} placeholder="None" mono />
                </div>
              )}
              {kind === "github_issues" && (
                <TargetChoice value={c.target ?? "reviewed"} onChange={(v) => set({ target: v })} other="repo" otherLabel="Always in one repo">
                  <Pick ws={ws} id={id} what="repos" label="Repository" value={c.repo ?? ""} onChange={(v) => set({ repo: v })} placeholder="acme/security-findings" mono />
                </TargetChoice>
              )}
              {kind === "gitlab_issues" && (
                <TargetChoice value={c.target ?? "reviewed"} onChange={(v) => set({ target: v })} other="project" otherLabel="Always in one project">
                  <Pick ws={ws} id={id} what="projects" label="Project" value={c.project ?? ""} onChange={(v) => set({ project: v })} placeholder="group/security-findings" mono />
                </TargetChoice>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor={ids.labels}>Labels</FieldLabel>
                  <Input id={ids.labels} value={csv(c.labels)} onChange={(e) => set({ labels: list(e.target.value) })} placeholder="corev, security" />
                  <FieldDescription>Comma-separated. {kind === "linear" ? "Labels Linear doesn't have are skipped." : kind === "jira" ? "Spaces become dashes." : ""}</FieldDescription>
                </Field>
                {kind === "github_issues" && (
                  <Field>
                    <FieldLabel>Assignees (optional)</FieldLabel>
                    <Input value={csv(c.assignees)} onChange={(e) => set({ assignees: list(e.target.value) })} placeholder="octocat" />
                    <FieldDescription>Logins. Someone who can't be assigned is skipped.</FieldDescription>
                  </Field>
                )}
                {kind === "gitlab_issues" && (
                  <Field>
                    <FieldLabel>Assignee ids (optional)</FieldLabel>
                    <Input value={csv(c.assignee_ids)} onChange={(e) => set({ assignee_ids: list(e.target.value).map(Number).filter(Number.isInteger) })} placeholder="42" inputMode="numeric" />
                  </Field>
                )}
              </div>
              <label className="flex items-start gap-3 text-sm">
                <Switch checked={c.include_snippet !== false} onCheckedChange={(v) => set({ include_snippet: v })} className="mt-0.5" />
                <span>
                  Include the code around each finding
                  <span className="block text-xs text-muted-foreground">Never for never-send paths, or when the policy doesn't keep code with reviews.</span>
                </span>
              </label>
            </FieldGroup>
          </FieldSet>

          <SeverityMap ws={ws} id={id} kind={kind} value={c.severity_map} onChange={(m) => set({ severity_map: m })} />

          <Rules kind={kind} rules={(c.rules as IssueRule[]) ?? []} onChange={(rules) => set({ rules })} />

          {id && <Recent ws={ws} id={id} />}
        </form>
        <SheetFooter className="flex-row flex-wrap justify-end gap-2 border-t">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          <Need ws={ws} perm="integrations.manage">
            <Button type="submit" form="tracker-form" disabled={save.isPending}>
              {save.isPending ? <Spinner /> : <Save />} {id ? "Save and test" : "Connect and test"}
            </Button>
          </Need>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function HostAuth({ ws, kind, hasToken, value, onChange }: { ws: string; kind: "github_issues" | "gitlab_issues"; hasToken: boolean; value: string; onChange: (v: string) => void }) {
  const hosts = useWsQuery<Record<"github" | "gitlab", { connected: boolean; host: string; actor: string }>>(ws, "/integrations/issues/hosts", { key: ["issues", "hosts"] });
  const h = hosts.data?.[kind === "github_issues" ? "github" : "gitlab"];
  const brand = kind === "github_issues" ? "github" : "gitlab";
  const tokenId = useId();
  const via: Record<string, string> = { gh: "gh login", glab: "glab login", token: "pasted token", app: "GitHub App" };
  return (
    <div className="space-y-3">
      {hosts.isLoading ? (
        <Skeleton className="h-14" />
      ) : h?.connected ? (
        <Alert>
          <BrandIcon brand={brand} />
          <AlertTitle>Uses your {kind === "github_issues" ? "GitHub" : "GitLab"} git host</AlertTitle>
          <AlertDescription>
            {h.host} · {via[h.actor] ?? h.actor}. No extra token needed{h.actor === "app" ? "; the app needs the Issues: write permission" : ""}.
          </AlertDescription>
        </Alert>
      ) : (
        <Alert>
          <TriangleAlert />
          <AlertTitle>{kind === "github_issues" ? "GitHub" : "GitLab"} isn't connected in this workspace</AlertTitle>
          <AlertDescription>Connect it in Connectors → Git hosts, or paste a token for issues only.</AlertDescription>
        </Alert>
      )}
      {(!h?.connected || hasToken) && (
        <Field>
          <FieldLabel htmlFor={tokenId}>Token for issues (optional)</FieldLabel>
          <Input id={tokenId} type="password" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} placeholder={hasToken ? "Saved; type to replace" : kind === "github_issues" ? "A token with Issues: write" : "A token with the api scope"} className="font-mono" />
          <FieldDescription>Used instead of the git host's credentials when set.</FieldDescription>
        </Field>
      )}
    </div>
  );
}

function TargetChoice({ value, onChange, other, otherLabel, children }: { value: string; onChange: (v: string) => void; other: string; otherLabel: string; children: ReactNode }) {
  return (
    <div className="space-y-3">
      <RadioGroup value={value} onValueChange={onChange} className="grid gap-2 sm:grid-cols-2" aria-label="Where to file">
        {[
          ["reviewed", "In the reviewed repo", "Each finding goes to its own repository"],
          [other, otherLabel, "One place for every review"],
        ].map(([v, t, d]) => (
          <label key={v} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-data-[state=checked]:border-primary">
            <RadioGroupItem value={v!} className="mt-0.5" />
            <span>
              <span className="block text-sm font-medium">{t}</span>
              <span className="block text-xs text-muted-foreground">{d}</span>
            </span>
          </label>
        ))}
      </RadioGroup>
      {value === other && children}
    </div>
  );
}

/** A text field with a menu of choices read from the tracker (once the integration is saved). */
function Pick({ ws, id, what, arg, label, value, hint, onChange, placeholder, mono, multi }: { ws: string; id?: string; what: string; arg?: string; label: string; value: string; hint?: string; onChange: (v: string, o?: IssueOption) => void; placeholder?: string; mono?: boolean; multi?: boolean }) {
  const [want, setWant] = useState(false);
  const inputId = useId();
  const q = useQuery<IssueOption[]>({
    queryKey: qk(ws, "issues", "options", id, what, arg ?? ""),
    queryFn: () => api(wsPath(ws, `/integrations/issues/${id}/options?what=${encodeURIComponent(what)}${arg ? `&arg=${encodeURIComponent(arg)}` : ""}`)),
    enabled: want && !!id,
    staleTime: 60_000,
    retry: false,
  });
  return (
    <Field>
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
      <InputGroup>
        <InputGroupInput id={inputId} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={mono ? "font-mono" : undefined} />
        {id && (
          <InputGroupAddon align="inline-end">
            <DropdownMenu onOpenChange={(o) => o && setWant(true)}>
              <DropdownMenuTrigger asChild>
                <InputGroupButton size="icon-xs" aria-label={`Pick ${label.toLowerCase()}`}>
                  <ChevronDown />
                </InputGroupButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-72 w-64 overflow-y-auto">
                {q.isFetching ? (
                  <DropdownMenuLabel className="flex items-center gap-2 font-normal text-muted-foreground">
                    <Spinner /> Loading…
                  </DropdownMenuLabel>
                ) : q.error ? (
                  <DropdownMenuLabel className="font-normal text-destructive">Couldn't load: {(q.error as Error).message}</DropdownMenuLabel>
                ) : !q.data?.length ? (
                  <DropdownMenuLabel className="font-normal text-muted-foreground">Nothing to pick; type it in.</DropdownMenuLabel>
                ) : (
                  q.data.map((o) => (
                    <DropdownMenuItem key={o.id} onSelect={() => (multi ? onChange([...new Set([...list(value), o.id])].join(", "), o) : onChange(o.id, o))}>
                      <CircleDot /> <span className="truncate">{o.name}</span>
                      {o.detail && <span className="ml-auto truncate text-xs text-muted-foreground">{o.detail}</span>}
                    </DropdownMenuItem>
                  ))
                )}
                {q.data && (
                  <DropdownMenuItem onSelect={(e) => (e.preventDefault(), void q.refetch())}>
                    <RefreshCw /> Reload
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </InputGroupAddon>
        )}
      </InputGroup>
      {hint && <FieldDescription>{hint}</FieldDescription>}
    </Field>
  );
}

function SeverityMap({ ws, id, kind, value, onChange }: { ws: string; id?: string; kind: IssueKind; value: Record<string, unknown> | undefined; onChange: (m: Record<string, unknown>) => void }) {
  const eff = (s: IssueSeverity) => (value && Object.hasOwn(value, s) ? value[s] : DEFAULT_SEVERITY_MAP[kind][s]);
  const put = (s: IssueSeverity, v: unknown) => onChange({ ...Object.fromEntries(ISSUE_SEVERITIES.map((x) => [x, eff(x) ?? ""])), [s]: v });
  const what = kind === "jira" ? "Priority" : kind === "linear" ? "Priority" : "Label";
  return (
    <FieldSet>
      <FieldLegend className="flex items-center gap-2">
        <Zap className="size-4 text-muted-foreground" /> Severity → {what.toLowerCase()}
      </FieldLegend>
      <FieldDescription>{kind === "jira" ? "Jira priority names. A project without a priority field gets the issue without one." : kind === "linear" ? "Linear priority for each severity." : `A label to add for each severity, e.g. severity:critical. Empty: none.`}</FieldDescription>
      <div className="grid gap-3 sm:grid-cols-2">
        {ISSUE_SEVERITIES.map((s) => (
          <div key={s} className="flex items-center gap-3">
            <span className="w-16 shrink-0 text-sm capitalize">{s}</span>
            {kind === "linear" ? (
              <Select value={String(eff(s) ?? "")} onValueChange={(v) => put(s, v === "none" ? "" : Number(v))}>
                <SelectTrigger className="flex-1" aria-label={`Priority for ${s}`}>
                  <SelectValue placeholder="Don't set" />
                </SelectTrigger>
                <SelectContent>
                  {LINEAR_PRIORITY.map((p) => (
                    <SelectItem key={p.v || "none"} value={p.v || "none"}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : kind === "jira" && id ? (
              <div className="flex-1">
                <Pick ws={ws} id={id} what="priorities" label={`${cap(s)} priority`} value={String(eff(s) ?? "")} onChange={(v) => put(s, v)} placeholder="Don't set" />
              </div>
            ) : (
              <Input className="flex-1" aria-label={`${what} for ${s}`} value={String(eff(s) ?? "")} onChange={(e) => put(s, e.target.value)} placeholder="Don't set" />
            )}
          </div>
        ))}
      </div>
    </FieldSet>
  );
}

function Rules({ kind, rules, onChange }: { kind: IssueKind; rules: IssueRule[]; onChange: (r: IssueRule[]) => void }) {
  const put = (i: number, patch: Partial<IssueRule>) => onChange(rules.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const add = () => onChange([...rules, { id: `rule-${Date.now().toString(36)}`, name: "Critical security", enabled: true, min_severity: "critical", categories: ["security"], repos: [], mode: "each" }]);
  const targetLabel = kind === "jira" ? "Project key" : kind === "linear" ? "Team id" : kind === "github_issues" ? "owner/repo" : "group/project";
  return (
    <FieldSet>
      <FieldLegend className="flex items-center gap-2">
        <Workflow className="size-4 text-muted-foreground" /> Rules
      </FieldLegend>
      <FieldDescription>When a review finishes, findings that match a rule are filed as corev. A finding is never filed twice in this tracker.</FieldDescription>
      {rules.length === 0 && (
        <Empty className="border py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Workflow />
            </EmptyMedia>
            <EmptyTitle>No rules</EmptyTitle>
            <EmptyDescription>Issues are filed only by hand. Add a rule like “critical security findings in acme/* → here”.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      <div className="space-y-3">
        {rules.map((r, i) => (
          <div key={r.id} className="space-y-3 rounded-lg border p-3">
            <div className="flex items-center gap-2">
              <Switch size="sm" checked={r.enabled} onCheckedChange={(v) => put(i, { enabled: v })} aria-label={`Rule ${r.name || i + 1} on`} />
              <Input value={r.name} onChange={(e) => put(i, { name: e.target.value })} aria-label="Rule name" className="h-8 flex-1" maxLength={80} />
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove rule ${r.name || i + 1}`} onClick={() => onChange(rules.filter((_, k) => k !== i))}>
                <Trash2 />
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel className="text-xs">At least</FieldLabel>
                <Select value={r.min_severity} onValueChange={(v) => put(i, { min_severity: v as IssueSeverity })}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ISSUE_SEVERITIES.map((s) => (
                      <SelectItem key={s} value={s} className="capitalize">
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel className="text-xs">Repos (empty: any)</FieldLabel>
                <Input value={csv(r.repos)} onChange={(e) => put(i, { repos: list(e.target.value) })} placeholder="acme/*, github:acme/api" className="font-mono" />
              </Field>
            </div>
            <Field>
              <FieldLabel className="text-xs">Categories (none picked: any)</FieldLabel>
              <ToggleGroup type="multiple" variant="outline" size="sm" value={r.categories} onValueChange={(v) => put(i, { categories: v })} className="flex-wrap">
                {CATEGORIES.map((cat) => (
                  <ToggleGroupItem key={cat} value={cat} className="capitalize">
                    {cat}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel className="text-xs">Issues</FieldLabel>
                <ToggleGroup type="single" variant="outline" size="sm" value={r.mode} onValueChange={(v) => v && put(i, { mode: v as "each" | "one" })}>
                  <ToggleGroupItem value="each">
                    <Rows3 /> One per finding
                  </ToggleGroupItem>
                  <ToggleGroupItem value="one">
                    <ListChecks /> One per review
                  </ToggleGroupItem>
                </ToggleGroup>
              </Field>
              <Field>
                <FieldLabel className="text-xs">Send to (empty: the default above)</FieldLabel>
                <Input value={r.target ?? ""} onChange={(e) => put(i, { target: e.target.value || undefined })} placeholder={targetLabel} className="font-mono" />
              </Field>
            </div>
          </div>
        ))}
      </div>
      <div>
        <Button type="button" variant="outline" size="sm" onClick={add}>
          <Plus /> Add rule
        </Button>
      </div>
    </FieldSet>
  );
}

function Recent({ ws, id }: { ws: string; id: string }) {
  const q = useWsQuery<IssueLink[]>(ws, `/integrations/issues/${id}/recent`, { key: ["issues", "recent", id] });
  const seen = new Set<string>();
  const rows = (q.data ?? []).filter((l) => (seen.has(l.key) ? false : (seen.add(l.key), true)));
  return (
    <FieldSet>
      <FieldLegend className="flex items-center gap-2">
        <CircleDot className="size-4 text-muted-foreground" /> Recent issues
      </FieldLegend>
      {q.isLoading && <Skeleton className="h-10" />}
      {q.error && <p className="text-sm text-destructive">Couldn't load: {q.error.message}</p>}
      {q.data && rows.length === 0 && <p className="text-sm text-muted-foreground">Nothing filed here yet.</p>}
      {rows.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {rows.slice(0, 10).map((l) => (
            <li key={l.key} className="flex items-center gap-3 px-3 py-2 text-sm">
              <a href={l.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono font-medium underline-offset-2 hover:underline">
                {l.key} <ExternalLink className="size-3 text-muted-foreground" />
              </a>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{l.rule ? `rule “${l.rule}”` : (l.created_by ?? "")}</span>
              <a href={`/w/${encodeURIComponent(ws)}/reviews/${encodeURIComponent(l.review_id)}?finding=${encodeURIComponent(l.finding_id)}`} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
                Review
              </a>
              <span className="text-xs text-muted-foreground">{ago(l.created_at)}</span>
            </li>
          ))}
        </ul>
      )}
    </FieldSet>
  );
}
