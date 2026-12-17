// Triggers on the Repositories page: per-repo settings (what starts a review, how corev
// hears about PRs), the webhook URL and secret, the comment allowlist, and the trigger log.
import type { RepoTriggers, RepoTriggersView, SaveTriggersRequest, TriggerEvent, TriggerEventsResponse, WebhookSecretResponse } from "@shared/triggers";
import { TRIGGER_DEFAULTS } from "@shared/triggers";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ChevronDown, CircleCheck, CircleSlash, Copy, GitCommitHorizontal, GitPullRequestArrow, History, Info, KeyRound, MessageSquare, MousePointerClick, Plus, RefreshCw, ShieldX, Tag, TriangleAlert, Webhook, X, Zap, type LucideIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Code, HostIcon, hostMeta } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ago, api, shortRef, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { isTriggerHost, POLL_INTERVALS, REPO_PLACEHOLDER, TRIGGER_HOSTS, type TriggerHostId, useTriggers, WEBHOOK_HINTS } from "./lib";
import { Tip } from "./parts";

const DEFAULT = "__default";
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

function copy(text: string, label: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success("Copied", { description: label }),
    () => toast.error("Couldn't copy"),
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  return (
    <Tip label={`Copy ${label}`}>
      <Button variant="ghost" size="icon-xs" aria-label={`Copy ${label}`} onClick={() => copy(text, label)}>
        <Copy />
      </Button>
    </Tip>
  );
}

/** One trigger: icon, title, help and a switch, with optional settings under it when on. */
function TriggerRow({ id, icon: Icon, title, help, checked, disabled, onChange, children }: { id: string; icon: LucideIcon; title: string; help: ReactNode; checked: boolean; disabled?: boolean; onChange?: (on: boolean) => void; children?: ReactNode }) {
  return (
    <div className="space-y-2 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor={id} className="text-sm">
            <Icon className="size-4 text-muted-foreground" /> {title}
          </Label>
          <p className="text-xs text-muted-foreground">{help}</p>
        </div>
        <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
      </div>
      {checked && children}
    </div>
  );
}

// ───────────────────────── the section in a repo's sheet ─────────────────────────

export function TriggersSection({ ws, provider, repo, groups }: { ws: string; provider: string; repo: string; groups: { id: string; name: string }[] }) {
  const q = useTriggers(ws);
  // Kept here: the form below remounts after each save, and a new secret is shown only once.
  const [shownSecret, setShownSecret] = useState<string | null>(null);
  if (!isTriggerHost(provider)) return <p className="text-xs text-muted-foreground">Local repos are reviewed on demand only: from the queue or a review link.</p>;
  if (q.isPending) return <Skeleton className="h-48 w-full" />;
  if (q.isError)
    return (
      <Alert variant="destructive">
        <AlertTriangle />
        <AlertTitle>Couldn't load triggers</AlertTitle>
        <AlertDescription>{q.error.message}</AlertDescription>
      </Alert>
    );
  const view = q.data.repos.find((r) => r.provider === provider && r.repo === repo);
  return <TriggersForm key={view?.updated_at ?? "new"} ws={ws} provider={provider} repo={repo} view={view} allow={q.data.allow} edition={q.data.edition} groups={groups} shownSecret={shownSecret} setShownSecret={setShownSecret} />;
}

function TriggersForm({
  ws,
  provider,
  repo,
  view,
  allow,
  edition,
  groups,
  shownSecret,
  setShownSecret,
}: {
  ws: string;
  provider: TriggerHostId;
  repo: string;
  view?: RepoTriggersView;
  allow: string[];
  edition: "personal" | "enterprise";
  groups: { id: string; name: string }[];
  shownSecret: string | null;
  setShownSecret: (s: string | null) => void;
}) {
  const [cfg, setCfg] = useState<RepoTriggers>(view?.config ?? TRIGGER_DEFAULTS);
  const save = useWsMutation(ws, (body: SaveTriggersRequest) => api<RepoTriggersView & { secret?: string }>(wsPath(ws, "/triggers"), { method: "PUT", body }), {
    invalidate: [["triggers"]],
    onSuccess: (v) => {
      if (v.secret) setShownSecret(v.secret);
      toast.success(`Saved triggers for ${repo}`);
    },
    onError: () => setCfg(view?.config ?? TRIGGER_DEFAULTS),
  });
  const set = (patch: Partial<RepoTriggers>) => {
    const next = { ...cfg, ...patch };
    setCfg(next);
    save.mutate({ provider, repo, config: next });
  };
  const anyOn = cfg.on_open || cfg.on_push || cfg.comment || !!cfg.label;

  return (
    <div className="space-y-3">
      <div className="divide-y rounded-lg border">
        <TriggerRow id="trig-manual" icon={MousePointerClick} title="Manual" help="From the queue, a review link or ⌘K. Always on." checked disabled />
        <TriggerRow id="trig-comment" icon={MessageSquare} title="@corev comment" help={<>Someone comments <Code>@corev review [quick|standard|deep]</Code> on the pull request.</>} checked={cfg.comment} onChange={(v) => set({ comment: v })}>
          <Allowlist ws={ws} provider={provider} allow={allow} edition={edition} />
        </TriggerRow>
        <TriggerRow id="trig-label" icon={Tag} title="Label" help="Adding the label to a pull request starts a review." checked={!!cfg.label} onChange={(v) => set({ label: v ? "corev-review" : "" })}>
          <LabelName value={cfg.label} onSave={(label) => set({ label })} />
        </TriggerRow>
        <TriggerRow id="trig-open" icon={GitPullRequestArrow} title="When a PR opens" help="Every new pull request, and drafts when they're marked ready." checked={cfg.on_open} onChange={(v) => set({ on_open: v })} />
        <TriggerRow id="trig-push" icon={GitCommitHorizontal} title="On new commits" help="Every push to an open pull request. Follow-up runs review what changed since the last one." checked={cfg.on_push} onChange={(v) => set({ on_push: v })} />
        {(cfg.on_open || cfg.on_push) && (
          <div className="flex items-center gap-2 px-3 py-2.5">
            <Checkbox id="trig-drafts" checked={cfg.drafts} onCheckedChange={(v) => set({ drafts: v === true })} />
            <Label htmlFor="trig-drafts" className="text-xs font-normal">
              Review draft pull requests too
            </Label>
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field>
          <FieldLabel htmlFor="trig-group">Agent group</FieldLabel>
          <Select value={cfg.run.group ?? DEFAULT} onValueChange={(v) => set({ run: { ...cfg.run, group: v === DEFAULT ? undefined : v } })}>
            <SelectTrigger id="trig-group" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT}>Repo default</SelectItem>
              {groups.map((g) => (
                <SelectItem key={g.id} value={g.id}>
                  {g.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="trig-effort">Effort</FieldLabel>
          <Select value={cfg.run.effort ?? DEFAULT} onValueChange={(v) => set({ run: { ...cfg.run, effort: v === DEFAULT ? undefined : (v as RepoTriggers["run"]["effort"]) } })}>
            <SelectTrigger id="trig-effort" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT}>Repo default</SelectItem>
              {EFFORTS.map((e) => (
                <SelectItem key={e} value={e}>
                  {e[0].toUpperCase() + e.slice(1)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="trig-mode">Mode</FieldLabel>
          <Select value={cfg.run.mode} onValueChange={(v) => set({ run: { ...cfg.run, mode: v as RepoTriggers["run"]["mode"] } })}>
            <SelectTrigger id="trig-mode" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="review">Review only</SelectItem>
              <SelectItem value="approve">Post after approval</SelectItem>
              <SelectItem value="autopost">Auto-post</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </div>
      {cfg.run.mode === "autopost" && <p className="text-xs text-muted-foreground">Auto-post needs the Auto-post allowed policy. Without it, triggered reviews wait for someone to post them.</p>}

      {anyOn ? (
        <Delivery ws={ws} provider={provider} repo={repo} cfg={cfg} view={view} set={set} shownSecret={shownSecret} setShownSecret={setShownSecret} />
      ) : (
        <p className="text-xs text-muted-foreground">Turn on a comment, label or pull request trigger to choose how corev hears about pull requests.</p>
      )}

      <div className="space-y-2 pt-1">
        <h4 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <History className="size-3.5" /> Trigger log
        </h4>
        <TriggerLog ws={ws} repoKey={`${provider}:${repo}`} provider={provider} repo={repo} limit={20} compact />
      </div>
    </div>
  );
}

function LabelName({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (v.trim() && v.trim() !== value) onSave(v.trim());
  };
  return (
    <form className="flex gap-2" onSubmit={submit}>
      <Input className="h-8 font-mono text-xs" value={v} onChange={(e) => setV(e.target.value)} aria-label="Label that starts a review" maxLength={100} />
      <Button type="submit" variant="outline" size="sm" disabled={!v.trim() || v.trim() === value}>
        Save
      </Button>
    </form>
  );
}

function Allowlist({ ws, provider, allow, edition }: { ws: string; provider: TriggerHostId; allow: string[]; edition: "personal" | "enterprise" }) {
  const [user, setUser] = useState("");
  const save = useWsMutation(ws, (list: string[]) => api<{ allow: string[] }>(wsPath(ws, "/triggers/allow"), { method: "PUT", body: { allow: list } }), { invalidate: [["triggers"]], success: "Allowlist saved" });
  const mine = allow.filter((a) => a.startsWith(`${provider}:`));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const login = user.trim().replace(/^@/, "").toLowerCase();
    if (!login) return;
    save.mutate([...allow, `${provider}:${login}`], { onSuccess: () => setUser("") });
  };
  // Enterprise decides by membership (src/auth/hosts.ts), so the allowlist has no effect there.
  if (edition === "enterprise")
    return (
      <p className="rounded-md bg-muted/50 p-2.5 text-xs text-muted-foreground">
        Runs for members who sign in with their {hostMeta[provider].name} account and have <Code>review.run</Code> on this repo. Anyone else's command is denied and
        recorded in the audit log.
      </p>
    );
  return (
    <div className="space-y-2 rounded-md bg-muted/50 p-2.5 text-xs text-muted-foreground">
      <p>Runs only for these {hostMeta[provider].name} users, in every repo of this workspace. Anyone else's command is logged as denied.</p>
      {mine.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {mine.map((u) => (
            <Badge key={u} variant="outline" className="gap-1 pr-1 font-mono">
              @{u.slice(provider.length + 1)}
              <Tip label="Remove user">
                <Button variant="ghost" size="icon-xs" className="size-4" aria-label={`Remove ${u}`} disabled={save.isPending} onClick={() => save.mutate(allow.filter((x) => x !== u))}>
                  <X />
                </Button>
              </Tip>
            </Badge>
          ))}
        </div>
      ) : (
        <p className="flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
          <TriangleAlert className="size-3.5" /> Nobody yet: every command will be denied.
        </p>
      )}
      <form className="flex gap-2" onSubmit={submit}>
        <Input className="h-8 bg-background font-mono text-xs" placeholder="@username" value={user} onChange={(e) => setUser(e.target.value)} aria-label={`${hostMeta[provider].name} login to allow`} />
        <Button type="submit" variant="outline" size="sm" disabled={!user.trim() || save.isPending}>
          {save.isPending ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" />} Add
        </Button>
      </form>
    </div>
  );
}

function Delivery({
  ws,
  provider,
  repo,
  cfg,
  view,
  set,
  shownSecret,
  setShownSecret,
}: {
  ws: string;
  provider: TriggerHostId;
  repo: string;
  cfg: RepoTriggers;
  view?: RepoTriggersView;
  set: (p: Partial<RepoTriggers>) => void;
  shownSecret: string | null;
  setShownSecret: (s: string | null) => void;
}) {
  const hookUrl = `${window.location.origin}/hooks/${encodeURIComponent(ws)}/${provider}`;
  const poll = useWsMutation(ws, () => api<{ started: number; error?: string; notModified?: boolean }>(wsPath(ws, "/triggers/poll"), { body: { provider, repo } }), {
    invalidate: [["triggers"]],
    success: (r) => (r.error ? `Checked: ${r.error}` : r.notModified ? "Checked: nothing changed" : r.started ? `Checked: started ${r.started} ${r.started === 1 ? "review" : "reviews"}` : "Checked"),
  });
  const rotate = useWsMutation(ws, () => api<WebhookSecretResponse>(wsPath(ws, "/triggers/secret"), { body: { provider, repo } }), {
    invalidate: [["triggers"]],
    onSuccess: (r) => {
      setShownSecret(r.secret);
      toast.success("New webhook secret made", { description: "Paste it into the host's webhook settings. The old one stopped working." });
    },
  });
  const st = view?.poll;
  const hint = WEBHOOK_HINTS[provider];

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <p className="text-xs font-medium">How corev hears about pull requests</p>

      <div className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <Label htmlFor="trig-poll" className="text-sm">
              <RefreshCw className="size-4 text-muted-foreground" /> Polling
            </Label>
            <p className="text-xs text-muted-foreground">Works without a public URL. Uses ETags, so unchanged checks cost the host nothing.</p>
          </div>
          <Switch id="trig-poll" checked={cfg.poll} onCheckedChange={(v) => set({ poll: v })} />
        </div>
        {cfg.poll && (
          <div className="flex flex-wrap items-center gap-2 pl-6">
            <Label htmlFor="trig-interval" className="text-xs font-normal text-muted-foreground">
              Check every
            </Label>
            <Select value={String(cfg.interval_min)} onValueChange={(v) => set({ interval_min: Number(v) })}>
              <SelectTrigger id="trig-interval" size="sm" className="w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[...new Set([...POLL_INTERVALS, cfg.interval_min])].sort((a, b) => a - b).map((m) => (
                  <SelectItem key={m} value={String(m)}>
                    {m} min
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" disabled={!view || poll.isPending} onClick={() => poll.mutate()}>
              {poll.isPending ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />} Check now
            </Button>
            {st && (
              <span className="text-xs text-muted-foreground">
                {st.polled_at ? `Checked ${ago(st.polled_at)}` : st.error ? "" : "Not checked yet"}
                {st.open > 0 && ` · watching ${st.open} open ${st.open === 1 ? "PR" : "PRs"}`}
              </span>
            )}
          </div>
        )}
        {cfg.poll && st?.error && (
          <Alert variant="destructive" className="ml-6 w-auto">
            <AlertTriangle />
            <AlertTitle>{st.failures > 1 ? `The last ${st.failures} checks failed` : "The last check failed"}</AlertTitle>
            <AlertDescription>
              <p className="break-words">{st.error}</p>
              {st.next_at && <p>Next try {new Date(st.next_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.</p>}
            </AlertDescription>
          </Alert>
        )}
      </div>

      <div className="space-y-2 border-t pt-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <Label htmlFor="trig-webhook" className="text-sm">
              <Webhook className="size-4 text-muted-foreground" /> Webhook
            </Label>
            <p className="text-xs text-muted-foreground">Instant. The host must reach corev's address; on a laptop, polling is easier.</p>
          </div>
          <Switch id="trig-webhook" checked={cfg.webhook} onCheckedChange={(v) => set({ webhook: v })} />
        </div>
        {cfg.webhook && (
          <div className="space-y-3 pl-6">
            <Field>
              <FieldLabel htmlFor="hook-url">Webhook URL</FieldLabel>
              <InputGroup>
                <InputGroupInput id="hook-url" readOnly value={hookUrl} className="font-mono text-xs" />
                <InputGroupAddon align="inline-end">
                  <CopyButton text={hookUrl} label="webhook URL" />
                </InputGroupAddon>
              </InputGroup>
              <FieldDescription>Use corev's public address if the host can't reach this one (a tunnel, or your server's name).</FieldDescription>
            </Field>
            <Field>
              <FieldLabel>Secret</FieldLabel>
              {shownSecret ? (
                <Alert>
                  <KeyRound />
                  <AlertTitle>Copy it now: corev won't show it again</AlertTitle>
                  <AlertDescription>
                    <div className="flex w-full min-w-0 items-center gap-1 rounded-md border bg-background px-2 py-1">
                      <span className="min-w-0 flex-1 break-all font-mono text-xs text-foreground">{shownSecret}</span>
                      <CopyButton text={shownSecret} label="webhook secret" />
                    </div>
                  </AlertDescription>
                </Alert>
              ) : (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-muted-foreground">{view?.has_secret ? "•••••••••••••••• (set)" : "not set"}</span>
                  <Button variant="outline" size="xs" disabled={!view || rotate.isPending} onClick={() => rotate.mutate()}>
                    {rotate.isPending ? <Spinner data-icon="inline-start" /> : <KeyRound data-icon="inline-start" />} {view?.has_secret ? "Rotate" : "Make one"}
                  </Button>
                </div>
              )}
              <FieldDescription>Deliveries without a valid signature are dropped and logged. Redeliveries are ignored.</FieldDescription>
            </Field>
            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="xs" className="group -ml-2 text-muted-foreground">
                  <HostIcon host={provider} className="size-3.5" /> Set it up on {hostMeta[provider].name}
                  <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-1.5 pt-1 text-xs text-muted-foreground">
                <p className="font-medium text-foreground">{hint.where}</p>
                <ul className="list-disc space-y-0.5 pl-4">
                  {hint.steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </CollapsibleContent>
            </Collapsible>
          </div>
        )}
      </div>
    </div>
  );
}

// ───────────────────────── the log ─────────────────────────

const OUTCOME: Record<TriggerEvent["outcome"], { label: string; icon: LucideIcon; className: string }> = {
  started: { label: "Started", icon: CircleCheck, className: "border-emerald-500/30 text-emerald-700 dark:text-emerald-400" },
  skipped: { label: "Skipped", icon: CircleSlash, className: "text-muted-foreground" },
  denied: { label: "Denied", icon: ShieldX, className: "border-amber-500/30 text-amber-700 dark:text-amber-400" },
  error: { label: "Error", icon: AlertTriangle, className: "border-destructive/30 text-destructive" },
};

const SOURCE_ICON: Record<TriggerEvent["source"], LucideIcon> = { poll: RefreshCw, webhook: Webhook, comment: MessageSquare, label: Tag, manual: Zap };

export function TriggerLog({ ws, repoKey, provider, repo, limit = 50, compact }: { ws: string; repoKey?: string; provider?: string; repo?: string; limit?: number; compact?: boolean }) {
  const qs = new URLSearchParams({ limit: String(limit), ...(provider && repo ? { provider, repo } : {}) });
  const q = useWsQuery<TriggerEventsResponse>(ws, `/triggers/events?${qs}`, { key: ["triggers", "events", repoKey ?? "all", limit], refetchInterval: 15_000 });
  if (q.isPending) return <Skeleton className="h-16 w-full" />;
  if (q.isError) return <p className="text-xs text-destructive">{q.error.message}</p>;
  if (!q.data.events.length)
    return (
      <p className="flex items-center gap-1.5 rounded-lg border border-dashed px-3 py-3 text-xs text-muted-foreground">
        <Info className="size-3.5 shrink-0" /> Nothing yet. Every decision a trigger makes shows here: started, skipped and why, or denied.
      </p>
    );
  return (
    <ul className="divide-y rounded-lg border">
      {q.data.events.map((e) => {
        const o = OUTCOME[e.outcome];
        const Src = SOURCE_ICON[e.source] ?? Zap;
        return (
          <li key={e.id} className="flex items-start gap-2.5 px-3 py-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className="mt-0.5 rounded-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Src className="size-3.5" aria-label={e.source} />
                </span>
              </TooltipTrigger>
              <TooltipContent>From {e.source}</TooltipContent>
            </Tooltip>
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <Badge variant="outline" className={`gap-1 ${o.className}`}>
                  <o.icon /> {o.label}
                </Badge>
                {!compact && e.repo && <span className="font-medium">{e.repo.slice(e.repo.indexOf(":") + 1)}</span>}
                {e.ref && <span className="font-mono text-muted-foreground">{compact ? (/[#!]\d+$/.exec(e.ref)?.[0] ?? e.ref) : shortRef(e.ref)}</span>}
                {e.actor && <span className="text-muted-foreground">by {e.actor}</span>}
                <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">{ago(e.at)}</span>
              </div>
              {e.detail && <p className="break-words text-xs text-muted-foreground">{e.detail}</p>}
              {e.review_id && (
                <Link to="/w/$ws/reviews/$id" params={{ ws, id: e.review_id }} className="text-xs text-primary underline-offset-4 hover:underline">
                  Open review
                </Link>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// ───────────────────────── add a hosted repo ─────────────────────────

export function AddHostedRepoDialog({ ws, open, onOpenChange, onAdded }: { ws: string; open: boolean; onOpenChange: (o: boolean) => void; onAdded: (key: string) => void }) {
  const [provider, setProvider] = useState<TriggerHostId>("github");
  const [repo, setRepo] = useState("");
  const add = useWsMutation(ws, (body: SaveTriggersRequest) => api<RepoTriggersView>(wsPath(ws, "/triggers"), { method: "PUT", body }), {
    invalidate: [["triggers"]],
    silentError: true,
    success: (v) => `Added ${v.repo}`,
    onSuccess: (v) => {
      close(false);
      onAdded(v.key);
    },
  });
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setRepo("");
      add.reset();
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (repo.trim()) add.mutate({ provider, repo: repo.trim(), config: TRIGGER_DEFAULTS });
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>Add a hosted repository</DialogTitle>
            <DialogDescription>Set up triggers for a repo before corev has reviewed it. Every trigger starts off; turn on the ones you want next.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-[11rem_1fr]">
            <Field>
              <FieldLabel htmlFor="hosted-provider">Host</FieldLabel>
              <Select value={provider} onValueChange={(v) => setProvider(v as TriggerHostId)}>
                <SelectTrigger id="hosted-provider" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TRIGGER_HOSTS.map((h) => (
                    <SelectItem key={h} value={h}>
                      <HostIcon host={h} /> {hostMeta[h].name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field data-invalid={add.isError || undefined}>
              <FieldLabel htmlFor="hosted-repo">Repository</FieldLabel>
              <Input id="hosted-repo" autoFocus className="font-mono" placeholder={REPO_PLACEHOLDER[provider]} value={repo} onChange={(e) => setRepo(e.target.value)} aria-invalid={add.isError} />
              {add.isError && <FieldError>{add.error.message}</FieldError>}
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!repo.trim() || add.isPending}>
              {add.isPending ? <Spinner data-icon="inline-start" /> : <Plus data-icon="inline-start" />} Add repository
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
