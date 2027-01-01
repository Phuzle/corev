import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import {
  Bot,
  BrainCircuit,
  ChevronDown,
  CircleAlert,
  Coins,
  Eye,
  FileDiff,
  FileText,
  FolderGit2,
  FolderPlus,
  Gauge,
  GitPullRequest,
  History,
  Info,
  Layers,
  Lock,
  type LucideIcon,
  NotebookPen,
  PencilLine,
  Play,
  Plus,
  RotateCw,
  Send,
  Sparkles,
  TriangleAlert,
  Workflow,
  X,
  Zap,
  EyeOff,
  Hourglass,
} from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";
import type { ChangePreview, ListItem, ResolvedPolicy } from "@shared/reviews";
import type { NewReviewPrefill } from "@/app/new-review-context";
import { useMeta } from "@/app/meta";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { HostTile, Locked } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type AgentsResponse, api, ApiError, type ConnectorItem, type Effort, type Estimate, fmtMs, fmtTokens, fmtUsd, qk, type Review, type RunOptions, shortRef, useWsQuery, wsPath } from "@/lib/client";
import { hostOf } from "@/lib/refs";
import { plural } from "./lib";
import { SkillPicker } from "./skill-picker";

const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];
type Mode = NonNullable<RunOptions["mode"]>;
const modeLabel: Record<Mode, string> = { review: "review only", approve: "post after approval", autopost: "auto-post" };
const DEFAULT_MODEL = "__default";

const sameSet = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((x) => b.includes(x));
const lockLayer = (e: ResolvedPolicy[string]) => (e?.locked_by ? `${e.locked_by.layer} policy` : "");

/** PR/MR links, owner/repo#12, group/project!12 or local refs, one per line or space. */
function splitRefs(text: string) {
  return text
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// ───────────────────────── small pieces ─────────────────────────

function Legend({ icon: Icon, children, extra, id }: { icon: LucideIcon; children: ReactNode; extra?: ReactNode; id?: string }) {
  return (
    <FieldLegend variant="label" className="flex w-full flex-wrap items-center gap-x-2 gap-y-1">
      <span id={id} className="inline-flex items-center gap-1.5">
        <Icon aria-hidden className="size-4 text-muted-foreground" /> {children}
      </span>
      {extra}
    </FieldLegend>
  );
}

/** Marks an option that differs from the run being repeated; the tooltip has the old value. */
function ChangedBadge({ from, was }: { from: string; was?: string }) {
  if (was === undefined) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge tabIndex={0} variant="outline" className="cursor-default gap-1 border-primary/30 bg-primary/10 font-normal text-primary">
          <PencilLine aria-hidden /> Changed
        </Badge>
      </TooltipTrigger>
      <TooltipContent>
        {from}: {was}
      </TooltipContent>
    </Tooltip>
  );
}

/** A list of short strings (path globs) with an add box. */
function TagList({ label, values, onChange, placeholder, mono, locked }: { label: string; values: string[]; onChange: (v: string[]) => void; placeholder: string; mono?: boolean; locked?: { values: string[]; layer: string } }) {
  const [draft, setDraft] = useState("");
  const id = useId();
  const add = (e?: FormEvent) => {
    e?.preventDefault();
    const v = draft.trim();
    if (v && !values.includes(v)) onChange([...values, v]);
    setDraft("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </label>
      {values.map((g) => (
        <Badge key={g} variant="secondary" className={cn("gap-1", mono && "font-mono")}>
          {g}
          <button type="button" className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Remove ${g}`} onClick={() => onChange(values.filter((y) => y !== g))}>
            <X className="size-3" />
          </button>
        </Badge>
      ))}
      {locked && locked.values.length > 0 && (
        <Locked layer={locked.layer}>
          <Badge variant="outline" className="gap-1 font-mono text-muted-foreground">
            <Lock /> {locked.values.join(" · ")}
          </Badge>
        </Locked>
      )}
      <Input
        id={id}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") add(e);
        }}
        onBlur={() => add()}
        placeholder={placeholder}
        className={cn("h-6 w-36 text-xs", mono && "font-mono")}
      />
    </div>
  );
}

// ───────────────────────── changes ─────────────────────────

function RefRow({ ws, refText, main, onRemove }: { ws: string; refText: string; main: boolean; onRemove: () => void }) {
  const q = useQuery({
    queryKey: qk(ws, "preview", refText),
    queryFn: ({ signal }) => api<ChangePreview>(wsPath(ws, "/preview"), { body: { ref: refText }, signal }),
    staleTime: 60_000,
    retry: false,
  });
  const p = q.data;
  return (
    <li className="flex items-center gap-2.5 px-3 py-2">
      <HostTile host={hostOf(refText)} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-mono text-xs font-medium">{shortRef(refText)}</span>
          {main && (
            <Badge variant="secondary" className="shrink-0">
              Main
            </Badge>
          )}
        </div>
        <div className="min-w-0 text-xs text-muted-foreground">
          {q.isPending && <Skeleton className="mt-1 h-3 w-48" />}
          {q.error && (
            <span className="inline-flex items-center gap-1 text-destructive">
              <CircleAlert className="size-3 shrink-0" /> {q.error.message}
            </span>
          )}
          {p && (
            <span className="block truncate">
              {p.title} · {plural(p.files, "file")} · <span className="font-mono">+{p.additions} −{p.deletions}</span>
            </span>
          )}
        </div>
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${shortRef(refText)}`} onClick={onRemove}>
            <X />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Remove</TooltipContent>
      </Tooltip>
    </li>
  );
}

function LocalRepos({ ws, picked, onPick }: { ws: string; picked: string[]; onPick: (ref: string) => void }) {
  const qc = useQueryClient();
  const list = useWsQuery<ListItem[]>(ws, "/list/local/repos", { staleTime: 15_000 });
  const [path, setPath] = useState("");
  const [adding, setAdding] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const id = useId();
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!path.trim()) return;
    setAdding({ busy: true });
    try {
      await api(wsPath(ws, "/local"), { body: { path: path.trim() } });
      setPath("");
      setAdding({ busy: false });
      await qc.invalidateQueries({ queryKey: qk(ws, "list", "local") });
      void qc.invalidateQueries({ queryKey: qk(ws, "workspace") });
    } catch (err) {
      setAdding({ busy: false, error: (err as Error).message });
    }
  };
  return (
    <div className="space-y-2">
      {list.isPending && <Skeleton className="h-9 w-full" />}
      {list.error && <p className="text-xs text-destructive">Couldn't list local repos: {list.error.message}</p>}
      {list.data && list.data.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {list.data.map((i) => (
            <li key={i.ref} className="flex items-center gap-2.5 px-3 py-2">
              <FolderGit2 className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{i.repo}</div>
                <div className="truncate text-xs text-muted-foreground">{i.title}</div>
              </div>
              <Button type="button" size="xs" variant="outline" disabled={i.draft || picked.includes(i.ref)} onClick={() => onPick(i.ref)} aria-label={`Add ${i.repo}: ${i.title}`}>
                <Plus /> {picked.includes(i.ref) ? "Added" : "Add"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="space-y-1">
        <label htmlFor={id} className="sr-only">
          Allow a local repo folder
        </label>
        <InputGroup>
          <InputGroupAddon>
            <FolderPlus />
          </InputGroupAddon>
          <InputGroupInput id={id} value={path} onChange={(e) => setPath(e.target.value)} placeholder="~/code/my-repo" className="font-mono text-xs" aria-invalid={!!adding.error} />
          <InputGroupAddon align="inline-end">
            <InputGroupButton type="submit" size="xs" disabled={!path.trim() || adding.busy}>
              {adding.busy ? <Spinner /> : <Plus />} Allow folder
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        {adding.error ? (
          <p role="alert" className="text-xs text-destructive">
            {adding.error}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">corev reads its uncommitted changes or its branch. Nothing is posted for local repos.</p>
        )}
      </form>
    </div>
  );
}

// ───────────────────────── estimate ─────────────────────────

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  const key = JSON.stringify(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ms]);
  return v;
}

const range = (a: string, b: string) => (a === b ? a : `${a}–${b}`);

function EstimateBox({ ws, refs, options, budget }: { ws: string; refs: string[]; options: RunOptions; budget?: number }) {
  const input = useDebounced({ refs, options }, 600);
  const q = useQuery({
    queryKey: qk(ws, "reviews", "estimate", input),
    queryFn: ({ signal }) => api<Estimate>(wsPath(ws, "/reviews/estimate"), { body: input, signal }),
    enabled: input.refs.length > 0,
    staleTime: 60_000,
    retry: false,
    placeholderData: (prev) => prev,
  });
  const e = q.data;
  const names = useAgentLabel(ws);
  return (
    <div className="space-y-1.5 rounded-lg bg-muted/60 p-3 text-sm" role="status" aria-live="polite" aria-busy={q.isFetching}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5 font-medium">
          {e?.basis === "static" ? "No history yet: rough estimate" : "Estimate"}
          {q.isFetching && <Spinner className="size-3" />}
        </span>
        {e && (
          <span className="font-mono text-xs sm:text-sm">
            {range(fmtTokens(e.tokens.low), fmtTokens(e.tokens.high))} tokens · {e.cost ? range(fmtUsd(e.cost.low), fmtUsd(e.cost.high)) : "no price set"} · {range(fmtMs(e.ms.low), fmtMs(e.ms.high))}
          </span>
        )}
      </div>
      {!refs.length && <p className="text-xs text-muted-foreground">Add a change to see what this run may cost.</p>}
      {q.error && <p className="text-xs text-destructive">Couldn't estimate: {q.error.message}</p>}
      {e && (
        <>
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            {e.basis === "static" ? <Info className="mt-0.5 size-3 shrink-0" /> : <History className="mt-0.5 size-3 shrink-0" />}
            {e.basis === "static"
              ? `From the diff size (${plural(e.files, "file")}, ${plural(e.lines, "line")}) and ${plural(e.agents, "review agent")}. Ranges from past runs appear after a few runs.`
              : `From past runs of these agents${e.basis === "mixed" ? ", with rough guesses where there's no history" : ""}. ${plural(e.files, "file")}, ${plural(e.lines, "line")}, ${plural(e.agents, "review agent")}.`}
          </p>
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button type="button" variant="link" size="xs" className="h-auto px-0 text-muted-foreground">
                <Bot /> Per agent
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ul className="mt-1 space-y-1 text-xs">
                {e.runs.map((r) => (
                  <li key={r.node} className="flex justify-between gap-3">
                    <span className="truncate text-muted-foreground">{names(r.agent)}</span>
                    <span className="shrink-0 font-mono">
                      {range(fmtTokens(r.tokens.low), fmtTokens(r.tokens.high))}
                      {r.samples > 0 ? ` · ${plural(r.samples, "run")}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
          {budget && e.tokens.high > budget ? (
            <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
              <TriangleAlert className="mt-0.5 size-3 shrink-0" /> The top of the range is above the {fmtTokens(budget)} token cap. The run stops at the cap and keeps the findings so far.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">{budget ? "The run stops if it reaches the cap; findings so far are kept." : "No token cap: the run goes until every agent finishes."}</p>
          )}
        </>
      )}
    </div>
  );
}

function useAgentLabel(ws: string) {
  const q = useWsQuery<AgentsResponse>(ws, "/agents", { staleTime: 60_000 });
  return (id: string) => q.data?.agents.find((a) => a.id === id)?.name ?? id;
}

// ───────────────────────── the dialog ─────────────────────────

export default function NewReviewDialog({ ws, open, onOpenChange, prefill }: { ws: string; open: boolean; onOpenChange: (o: boolean) => void; prefill: NewReviewPrefill }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <RunDialogContent ws={ws} onOpenChange={onOpenChange} prefill={prefill} />
    </Dialog>
  );
}

function RunDialogContent({ ws, onOpenChange, prefill }: { ws: string; onOpenChange: (o: boolean) => void; prefill: NewReviewPrefill }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const was = prefill.options;
  const fromId = prefill.from;

  const [refs, setRefs] = useState<string[]>(prefill.refs ?? []);
  const [draftRef, setDraftRef] = useState("");
  const [targetTab, setTargetTab] = useState<"link" | "local">(prefill.refs?.some((r) => r.startsWith("local:")) ? "local" : "link");
  const [agentTab, setAgentTab] = useState<"group" | "custom">(was?.agents?.length ? "custom" : "group");
  const [group, setGroup] = useState<string | undefined>(was?.group);
  const [picked, setPicked] = useState<string[]>(was?.agents ?? []);
  const [effort, setEffort] = useState<Effort | undefined>(was?.effort);
  const [model, setModel] = useState(was?.model ?? DEFAULT_MODEL);
  const [include, setInclude] = useState<string[]>(was?.include ?? []);
  const [exclude, setExclude] = useState<string[]>(was?.exclude ?? []);
  const [mode, setMode] = useState<Mode | undefined>(was?.mode);
  const [budgetK, setBudgetK] = useState(was?.budget_tokens ? String(Math.round(was.budget_tokens / 1000)) : "");
  const [notes, setNotes] = useState(was?.notes ?? "");
  const [skills, setSkills] = useState<string[]>(was?.skills ?? []);
  const [fresh, setFresh] = useState(!!was?.fresh);
  const [describe, setDescribe] = useState<boolean | undefined>(was?.describe);
  const [ciWait, setCiWait] = useState<boolean | undefined>(was?.ci_wait);
  const [filesOpen, setFilesOpen] = useState(!!(was?.include?.length || was?.exclude?.length));
  // Organizations only: a review nobody else sees, until its owner posts it.
  const enterprise = useMeta()?.edition === "enterprise";
  const [mine, setMine] = useState(!!was?.private);
  const [start, setStart] = useState<{ busy: boolean; error?: ApiError | Error }>({ busy: false });

  const bundle = refs.length > 1;
  // One pull request at a time: posting one of several would show everyone the rest.
  const isPrivate = enterprise && mine && !bundle;
  const firstPreview = useQuery({
    queryKey: qk(ws, "preview", refs[0] ?? ""),
    queryFn: ({ signal }) => api<ChangePreview>(wsPath(ws, "/preview"), { body: { ref: refs[0] }, signal }),
    enabled: !!refs[0],
    staleTime: 60_000,
    retry: false,
  });
  const repo = firstPreview.data?.repo;
  const policyQ = useWsQuery<ResolvedPolicy>(ws, `/policy${repo ? `?repo=${encodeURIComponent(repo)}` : ""}`, { key: ["policy", repo ?? ""], staleTime: 30_000 });
  const pol = policyQ.data ?? {};
  const agentsQ = useWsQuery<AgentsResponse>(ws, "/agents", { staleTime: 60_000 });
  const connectorsQ = useWsQuery<{ connectors: ConnectorItem[] }>(ws, "/connectors", { staleTime: 60_000 });
  const fromQ = useWsQuery<Review>(ws, `/reviews/${fromId}`, { enabled: !!fromId });
  const connectors = connectorsQ.data?.connectors ?? [];
  const modelsQ = useQueries({
    queries: connectors.map((c) => ({
      queryKey: qk(ws, "connectors", c.id, "models"),
      queryFn: ({ signal }: { signal: AbortSignal }) => api<{ id: string }[]>(wsPath(ws, `/connectors/${encodeURIComponent(c.id)}/models`), { signal }),
      staleTime: 5 * 60_000,
      retry: false,
    })),
  });

  // ── policy: defaults, locks and limits
  const val = <T,>(k: string, d: T) => (pol[k]?.value ?? d) as T;
  const groupLock = pol["review.group"]?.locked_by ? pol["review.group"] : undefined;
  const required = val<string[]>("review.agents.required", []);
  const blocked = val<string[]>("review.agents.blocked", []);
  const effortMin = EFFORTS.indexOf(val<Effort>("review.effort.min", "low"));
  const effortMax = EFFORTS.indexOf(val<Effort>("review.effort.max", "max"));
  const effortLock = pol["review.effort"]?.locked_by ? pol["review.effort"] : undefined;
  const modeLock = pol["review.mode"]?.locked_by ? pol["review.mode"] : undefined;
  const autopostAllowed = val<boolean>("posting.autopost_allowed", false);
  const allowedConnectors = val<string[]>("models.allowed_connectors", []);
  const modelLock = pol["models.default"]?.locked_by ? pol["models.default"] : undefined;
  const describeLock = pol["review.describe"]?.locked_by ? pol["review.describe"] : undefined;
  const ciLock = pol["ci.wait"]?.locked_by ? pol["ci.wait"] : undefined;
  const budgetCap = val<number | null>("limits.run_budget_tokens", null);
  const maxBundle = val<number>("limits.max_bundle", 6);
  const neverSend = val<string[]>("guardrails.never_send_paths", []);
  const policyExclude = val<string[]>("review.exclude_paths", []);
  const effortAllowed = (e: Effort) => !effortLock && EFFORTS.indexOf(e) >= effortMin && EFFORTS.indexOf(e) <= effortMax;
  const connectorAllowed = (id: string) => !allowedConnectors.length || allowedConnectors.includes(id);

  // Effective values: what the run gets, after policy.
  const groups = agentsQ.data?.groups ?? [];
  const effGroup = groupLock ? String(groupLock.value) : (group ?? val<string>("review.group", "standard"));
  const policyEffort = val<Effort>("review.effort", "high");
  const wantEffort = effortLock ? (effortLock.value as Effort) : (effort ?? groups.find((g) => g.id === effGroup)?.effort ?? policyEffort);
  const effEffort = effortLock ? wantEffort : EFFORTS[Math.min(effortMax, Math.max(effortMin, EFFORTS.indexOf(wantEffort)))]!;
  const wantMode = modeLock ? (modeLock.value as Mode) : (mode ?? val<Mode>("review.mode", "review"));
  const effMode: Mode = wantMode === "autopost" && (!autopostAllowed || isPrivate) ? "approve" : wantMode;
  const effModel = modelLock ? String(modelLock.value) : model === DEFAULT_MODEL ? "" : model;
  const effDescribe = describeLock ? !!describeLock.value : (describe ?? val<boolean>("review.describe", true));
  // Manual runs don't wait for CI unless asked; a lock on ci.wait decides for every run.
  const hasCi = refs.some((r) => !r.startsWith("local:"));
  const effCiWait = ciLock ? ciLock.value === "wait" : (ciWait ?? false);
  const budgetTokens = Number(budgetK) > 0 ? Math.round(Number(budgetK) * 1000) : undefined;
  const effBudget = budgetCap && (!budgetTokens || budgetTokens > budgetCap) ? budgetCap : budgetTokens;
  const effAgents = agentTab === "custom" ? [...new Set([...required, ...picked])].filter((a) => !blocked.includes(a)) : undefined;

  const adjusted: string[] = [];
  if (policyQ.data && was) {
    if (was.effort && was.effort !== effEffort) adjusted.push(`Effort: ${was.effort} isn't allowed here, so ${effEffort} is used.`);
    if (was.mode === "autopost" && effMode !== "autopost" && !isPrivate) adjusted.push("After the review: auto-post isn't allowed by policy, so the run waits for you to post.");
    const dropped = (was.agents ?? []).filter((a) => blocked.includes(a));
    if (dropped.length) adjusted.push(`Agents: ${dropped.join(", ")} ${dropped.length === 1 ? "is" : "are"} blocked by policy and won't run.`);
    if (was.budget_tokens && budgetCap && was.budget_tokens > budgetCap) adjusted.push(`Budget: ${fmtTokens(was.budget_tokens)} tokens is over the ${fmtTokens(budgetCap)} cap, so the cap is used.`);
    if (was.model && effModel !== was.model) adjusted.push(`Model: ${was.model} is replaced by policy.`);
  }

  const options: RunOptions = {
    ...(effAgents ? { agents: effAgents } : { group: effGroup }),
    effort: effEffort,
    ...(effModel ? { model: effModel } : {}),
    ...(include.length ? { include } : {}),
    ...(exclude.length ? { exclude } : {}),
    mode: effMode,
    ...(effBudget ? { budget_tokens: effBudget } : {}),
    ...(notes.trim() ? { notes: notes.trim() } : {}),
    ...(skills.length ? { skills } : {}),
    ...(fresh ? { fresh: true } : {}),
    describe: effDescribe,
    ...(hasCi ? { ci_wait: effCiWait } : {}),
    ...(isPrivate ? { private: true } : {}),
  };

  // "Changed" badges compare with the run being repeated.
  const fromName = fromQ.data ? `Run of ${new Date(fromQ.data.created).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : "Last run";
  const changed: Record<string, string | undefined> = (() => {
    if (!fromId || !was) return {};
    const wasAgents = was.agents ?? [];
    return {
      refs: sameSet(fromQ.data?.changes.map((c) => c.ref) ?? refs, refs) ? undefined : plural(fromQ.data?.changes.length ?? 0, "change"),
      agents: agentTab === "custom" ? (sameSet(wasAgents, effAgents) ? undefined : wasAgents.length ? wasAgents.join(", ") : `group ${was.group ?? "default"}`) : wasAgents.length ? wasAgents.join(", ") : (was.group ?? "standard") !== effGroup ? `group ${was.group ?? "standard"}` : undefined,
      effort: (was.effort ?? effEffort) !== effEffort ? was.effort : undefined,
      model: (was.model ?? "") !== effModel ? was.model || "each agent's own model" : undefined,
      files: sameSet(was.include, include) && sameSet(was.exclude, exclude) ? undefined : [was.include?.length ? `include ${was.include.join(", ")}` : "", was.exclude?.length ? `exclude ${was.exclude.join(", ")}` : ""].filter(Boolean).join("; ") || "all files",
      mode: (was.mode ?? effMode) !== effMode ? modeLabel[was.mode!] : undefined,
      budget: (was.budget_tokens ?? 0) !== (effBudget ?? 0) ? (was.budget_tokens ? `${fmtTokens(was.budget_tokens)} tokens` : "no cap") : undefined,
      notes: (was.notes ?? "").trim() !== notes.trim() ? (was.notes?.trim() ? `“${was.notes.trim()}”` : "no notes") : undefined,
      skills: sameSet(was.skills, skills) ? undefined : was.skills?.join(", ") || "none",
      fresh: !!was.fresh !== fresh ? (was.fresh ? "on" : "off") : undefined,
      describe: was.describe !== undefined && was.describe !== effDescribe ? (was.describe ? "on" : "off") : undefined,
      ciWait: was.ci_wait !== undefined && hasCi && was.ci_wait !== effCiWait ? (was.ci_wait ? "on" : "off") : undefined,
    };
  })();

  const addRefs = (text: string) => {
    const next = splitRefs(text).filter((r) => !refs.includes(r));
    if (next.length) setRefs((r) => [...r, ...next]);
    setDraftRef("");
  };

  const submit = async () => {
    if (!refs.length) return;
    setStart({ busy: true });
    try {
      const { id } = await api<{ id: string }>(wsPath(ws, "/reviews"), { body: { refs, options } });
      void qc.invalidateQueries({ queryKey: qk(ws, "reviews") });
      onOpenChange(false);
      await navigate({ to: "/w/$ws/reviews/$id", params: { ws, id } });
    } catch (err) {
      setStart({ busy: false, error: err as Error });
    }
  };

  const title = fromId ? "Rerun with edits" : "New review";
  const specialists = (agentsQ.data?.agents ?? []).filter((a) => a.enabled && a.id !== "lead" && a.id !== "verifier" && !a.id.startsWith("lang-"));
  const languageAgents = (agentsQ.data?.agents ?? []).filter((a) => a.enabled && a.id.startsWith("lang-"));
  const ids = { agents: useId(), effort: useId(), mode: useId(), model: useId(), group: useId(), notes: useId(), budget: useId(), describe: useId(), ciWait: useId(), fresh: useId(), mine: useId(), ref: useId() };
  const limitError = start.error instanceof ApiError && start.error.status === 429;

  return (
    <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl">
      <DialogHeader className="border-b p-4">
        <DialogTitle className="flex items-center gap-2">
          {fromId ? <RotateCw className="size-4" /> : <GitPullRequest className="size-4" />}
          {title}
        </DialogTitle>
        <DialogDescription>Choose what runs. Options set by a policy are shown but can't be changed here.</DialogDescription>
      </DialogHeader>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
        {(fromId || adjusted.length > 0) && (
          <div className="space-y-2">
            {fromId && (
              <Alert>
                <RotateCw />
                <AlertTitle>Rerun of {fromQ.data ? fromQ.data.title : "an earlier run"}</AlertTitle>
                <AlertDescription>Options that differ from that run are marked Changed. It's kept as it was. Nothing runs until you press Start.</AlertDescription>
              </Alert>
            )}
            {adjusted.length > 0 && (
              <Alert>
                <Lock />
                <AlertTitle>{adjusted.length === 1 ? "1 option was adjusted to fit policy" : `${adjusted.length} options were adjusted to fit policy`}</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc space-y-0.5 pl-4">
                    {adjusted.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}
          </div>
        )}

        {/* Changes */}
        <FieldSet>
          <Legend icon={bundle ? Layers : GitPullRequest} extra={<ChangedBadge from={fromName} was={changed.refs} />}>
            {bundle ? `Changes · bundle of ${refs.length}` : "Change"}
          </Legend>
          {refs.length > 0 && (
            <ul className="divide-y rounded-lg border">
              {refs.map((r, i) => (
                <RefRow key={r} ws={ws} refText={r} main={bundle && i === 0} onRemove={() => setRefs((x) => x.filter((y) => y !== r))} />
              ))}
            </ul>
          )}
          {bundle && <FieldDescription className="text-xs">One run reviews all {refs.length} changes together, so agents can spot mismatches between them. Findings are posted on each change separately.</FieldDescription>}
          {refs.length >= maxBundle ? (
            <p className="text-xs text-muted-foreground">A bundle holds at most {maxBundle} changes (limits.max_bundle).</p>
          ) : (
            <Tabs value={targetTab} onValueChange={(v) => setTargetTab(v as typeof targetTab)}>
              <TabsList>
                <TabsTrigger value="link">
                  <GitPullRequest /> {refs.length ? "Add a link" : "Link"}
                </TabsTrigger>
                <TabsTrigger value="local">
                  <FolderGit2 /> Local repo
                </TabsTrigger>
              </TabsList>
              <TabsContent value="link" className="pt-2">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    addRefs(draftRef);
                  }}
                  className="space-y-1"
                >
                  <label htmlFor={ids.ref} className="sr-only">
                    Pull request link
                  </label>
                  <InputGroup>
                    <InputGroupAddon>
                      <HostTile host={hostOf(draftRef)} size="sm" />
                    </InputGroupAddon>
                    <InputGroupInput
                      id={ids.ref}
                      value={draftRef}
                      onChange={(e) => setDraftRef(e.target.value)}
                      onPaste={(e) => {
                        const text = e.clipboardData.getData("text");
                        if (splitRefs(text).length > 1) {
                          e.preventDefault();
                          addRefs(text);
                        }
                      }}
                      placeholder="https://github.com/owner/repo/pull/12"
                      autoFocus={!refs.length}
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupButton type="submit" size="xs" disabled={!draftRef.trim()}>
                        <Plus /> {refs.length ? "Add (bundle)" : "Add"}
                      </InputGroupButton>
                    </InputGroupAddon>
                  </InputGroup>
                  <p className="text-xs text-muted-foreground">A pull request or merge request link, owner/repo#123 or group/project!123. Paste several to review them as one bundle.</p>
                </form>
              </TabsContent>
              <TabsContent value="local" className="pt-2">
                <LocalRepos ws={ws} picked={refs} onPick={(r) => setRefs((x) => [...x, r])} />
              </TabsContent>
            </Tabs>
          )}
        </FieldSet>

        {/* Agents */}
        <FieldSet>
          <Legend icon={Bot} id={ids.agents} extra={<ChangedBadge from={fromName} was={changed.agents} />}>
            Agents
          </Legend>
          <Tabs value={agentTab} onValueChange={(v) => setAgentTab(v as typeof agentTab)}>
            <TabsList>
              <TabsTrigger value="group">
                <Workflow /> Agent group
              </TabsTrigger>
              <TabsTrigger value="custom" disabled={!!groupLock}>
                <Bot /> Pick agents
              </TabsTrigger>
            </TabsList>
            <TabsContent value="group" className="space-y-2 pt-2">
              <label htmlFor={ids.group} className="sr-only">
                Agent group
              </label>
              {groupLock ? (
                <Locked layer={lockLayer(groupLock)} by={groupLock.locked_by?.by}>
                  <Select value={effGroup} disabled>
                    <SelectTrigger id={ids.group} className="w-full sm:w-80">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={effGroup}>
                        <Workflow /> {groups.find((g) => g.id === effGroup)?.name ?? effGroup}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <Lock className="size-3.5 text-muted-foreground" />
                </Locked>
              ) : (
                <Select value={effGroup} onValueChange={setGroup}>
                  <SelectTrigger id={ids.group} className="w-full sm:w-80">
                    <SelectValue placeholder="Pick a group" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectLabel>Groups</SelectLabel>
                      {groups.map((g) => (
                        <SelectItem key={g.id} value={g.id}>
                          <Workflow /> {g.name}
                          <span className="text-muted-foreground"> · {plural(g.nodes.length, "step")}</span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              )}
              <p className="text-xs text-muted-foreground">{groups.find((g) => g.id === effGroup)?.description}</p>
            </TabsContent>
            <TabsContent value="custom" className="space-y-2 pt-2">
              {agentsQ.isPending && <Skeleton className="h-24 w-full" />}
              {agentsQ.error && <p className="text-xs text-destructive">Couldn't load agents: {agentsQ.error.message}</p>}
              <div className="grid gap-2 sm:grid-cols-2" role="group" aria-labelledby={ids.agents}>
                {[...specialists, ...languageAgents.filter((a) => picked.includes(a.id))].map((a) => {
                  const forced = required.includes(a.id);
                  const off = blocked.includes(a.id);
                  const id = `${ids.agents}-${a.id}`;
                  const box = (
                    <Field orientation="horizontal" className="rounded-lg border p-2.5" data-disabled={forced || off || undefined}>
                      <Checkbox id={id} checked={!off && (forced || picked.includes(a.id))} disabled={forced || off} onCheckedChange={(v) => setPicked((p) => (v ? [...p, a.id] : p.filter((x) => x !== a.id)))} />
                      <FieldContent>
                        <FieldLabel htmlFor={id} className="gap-1.5">
                          {a.name} {(forced || off) && <Lock className="size-3 text-muted-foreground" />}
                        </FieldLabel>
                        <FieldDescription className="line-clamp-1 text-xs">{a.description}</FieldDescription>
                      </FieldContent>
                    </Field>
                  );
                  return forced || off ? (
                    <Locked key={a.id} layer={lockLayer(pol[forced ? "review.agents.required" : "review.agents.blocked"]) || "policy"} className="block">
                      {box}
                    </Locked>
                  ) : (
                    <div key={a.id}>{box}</div>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">Lead plans and summarizes, Verifier re-checks, and the language router adds agents for the languages in the diff. They always run.</p>
            </TabsContent>
          </Tabs>
        </FieldSet>

        {/* Effort + model */}
        <div className="grid gap-6 sm:grid-cols-2">
          <FieldSet>
            <Legend icon={Gauge} id={ids.effort} extra={<ChangedBadge from={fromName} was={changed.effort} />}>
              Effort
            </Legend>
            <ToggleGroup type="single" variant="outline" value={effEffort} onValueChange={(v) => v && setEffort(v as Effort)} className="w-full" aria-labelledby={ids.effort}>
              {EFFORTS.map((e) =>
                effortAllowed(e) ? (
                  <ToggleGroupItem key={e} value={e} className="flex-1 px-1 capitalize">
                    {e}
                  </ToggleGroupItem>
                ) : (
                  <Locked key={e} layer={effortLock ? lockLayer(effortLock) : `policy (${EFFORTS[effortMin]}–${EFFORTS[effortMax]})`} className="flex-1">
                    <ToggleGroupItem value={e} disabled className="w-full px-1 capitalize">
                      {e}
                    </ToggleGroupItem>
                  </Locked>
                ),
              )}
            </ToggleGroup>
          </FieldSet>
          <FieldSet>
            <Legend icon={BrainCircuit} extra={<ChangedBadge from={fromName} was={changed.model} />}>
              <label htmlFor={ids.model}>Model</label>
            </Legend>
            {modelLock ? (
              <Locked layer={lockLayer(modelLock)} by={modelLock.locked_by?.by} className="w-full">
                <Input id={ids.model} value={String(modelLock.value) || "each agent's own model"} disabled className="font-mono text-xs" />
              </Locked>
            ) : (
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger id={ids.model} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT_MODEL}>
                    <Bot /> Each agent's own model
                  </SelectItem>
                  {model !== DEFAULT_MODEL && !connectors.some((c) => model.startsWith(`${c.id}/`)) && (
                    <SelectItem value={model}>
                      <BrainCircuit /> {model}
                    </SelectItem>
                  )}
                  {connectors.map((c, i) => (
                    <SelectGroup key={c.id}>
                      <SelectLabel className="flex items-center gap-1.5">
                        <BrandIcon brand={guessBrand(c.type)} fallback={Bot} className="size-3.5" />
                        {c.name}
                        {!connectorAllowed(c.id) && " · not allowed by policy"}
                      </SelectLabel>
                      {modelsQ[i]?.isPending && <div className="px-2 py-1 text-xs text-muted-foreground">Loading models…</div>}
                      {modelsQ[i]?.error && <div className="px-2 py-1 text-xs text-destructive">Couldn't list models</div>}
                      {modelsQ[i]?.data?.map((m) => (
                        <SelectItem key={m.id} value={`${c.id}/${m.id}`} disabled={!connectorAllowed(c.id)}>
                          <BrandIcon brand={guessBrand(m.id) ?? guessBrand(c.type)} fallback={BrainCircuit} />
                          {m.id}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FieldSet>
        </div>

        {/* Files */}
        <FieldSet>
          <Legend icon={FileDiff} extra={<ChangedBadge from={fromName} was={changed.files} />}>
            Files
          </Legend>
          <TagList label="Exclude" values={exclude} onChange={setExclude} placeholder="Add a glob…" mono locked={{ values: [...policyExclude, ...neverSend], layer: "policy (excluded and never-send paths)" }} />
          <Collapsible open={filesOpen} onOpenChange={setFilesOpen}>
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
                <ChevronDown className={cn("transition-transform", filesOpen && "rotate-180")} /> {include.length ? `Only ${plural(include.length, "path")}` : "Only some files…"}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="pt-1">
              <TagList label="Include only" values={include} onChange={setInclude} placeholder="src/**/*.ts" mono />
            </CollapsibleContent>
          </Collapsible>
        </FieldSet>

        {/* Mode */}
        <FieldSet>
          <Legend icon={Send} id={ids.mode} extra={<ChangedBadge from={fromName} was={changed.mode} />}>
            After the review
          </Legend>
          <RadioGroup value={effMode} onValueChange={(v) => setMode(v as Mode)} className="gap-2" aria-labelledby={ids.mode} disabled={!!modeLock}>
            {(
              [
                { v: "review", icon: Eye, title: "Review only", desc: "Findings stay in corev until you choose to post." },
                { v: "approve", icon: Send, title: "Review, then post after I approve", desc: "You edit, accept or reject findings, then post them as comments." },
                { v: "autopost", icon: Zap, title: "Auto-post", desc: "Posts as soon as Verify finishes." },
              ] as const
            ).filter((o) => o.v !== "autopost" || !isPrivate).map((o) => {
              const off = !!modeLock || (o.v === "autopost" && !autopostAllowed);
              const id = `${ids.mode}-${o.v}`;
              const row = (
                <FieldLabel htmlFor={id} className={cn(off && "opacity-60")}>
                  <Field orientation="horizontal" data-disabled={off || undefined}>
                    <RadioGroupItem value={o.v} id={id} disabled={off} />
                    <FieldContent>
                      <FieldTitle>
                        <o.icon className="size-3.5 text-muted-foreground" /> {o.title} {off && <Lock className="size-3" />}
                      </FieldTitle>
                      <FieldDescription>{o.desc}</FieldDescription>
                    </FieldContent>
                  </Field>
                </FieldLabel>
              );
              return off && o.v !== effMode ? (
                <Locked key={o.v} layer={modeLock ? lockLayer(modeLock) : "policy (posting.autopost_allowed is off)"} className="block">
                  {row}
                </Locked>
              ) : (
                <div key={o.v}>{row}</div>
              );
            })}
          </RadioGroup>
          {enterprise && !bundle && (
            <Field orientation="horizontal" className="rounded-lg border p-3">
              <FieldContent>
                <FieldLabel htmlFor={ids.mine} className="gap-1.5">
                  <EyeOff className="size-3.5 text-muted-foreground" /> Only for me
                </FieldLabel>
                <FieldDescription className="text-xs">Nobody else sees this review until you post it, which you do as yourself. The audit log still says that you ran one.</FieldDescription>
              </FieldContent>
              <Switch id={ids.mine} checked={mine} onCheckedChange={setMine} />
            </Field>
          )}
          <Field orientation="horizontal" className="rounded-lg border p-3" data-disabled={describeLock ? true : undefined}>
            <FieldContent>
              <FieldLabel htmlFor={ids.describe} className="gap-1.5">
                <FileText className="size-3.5 text-muted-foreground" /> Check the PR description <ChangedBadge from={fromName} was={changed.describe} />
              </FieldLabel>
              <FieldDescription className="text-xs">Lead compares the title and description with the code and suggests a better one. Nothing on the PR changes unless you apply it.</FieldDescription>
            </FieldContent>
            {describeLock ? (
              <Locked layer={lockLayer(describeLock)}>
                <Switch id={ids.describe} checked={effDescribe} disabled />
              </Locked>
            ) : (
              <Switch id={ids.describe} checked={effDescribe} onCheckedChange={setDescribe} />
            )}
          </Field>
          {hasCi && (
            <Field orientation="horizontal" className="rounded-lg border p-3" data-disabled={ciLock ? true : undefined}>
              <FieldContent>
                <FieldLabel htmlFor={ids.ciWait} className="gap-1.5">
                  <Hourglass className="size-3.5 text-muted-foreground" /> Wait for CI <ChangedBadge from={fromName} was={changed.ciWait} />
                </FieldLabel>
                <FieldDescription className="text-xs">
                  Start when the head commit's checks finish (at most {val<number>("ci.wait_timeout_min", 30)} min), so the agents see the results. Checks already failing on the base branch aren't waited for. Failed checks get CI suggestions either way.
                </FieldDescription>
              </FieldContent>
              {ciLock ? (
                <Locked layer={lockLayer(ciLock)}>
                  <Switch id={ids.ciWait} checked={effCiWait} disabled />
                </Locked>
              ) : (
                <Switch id={ids.ciWait} checked={effCiWait} onCheckedChange={setCiWait} />
              )}
            </Field>
          )}
        </FieldSet>

        {/* Notes + skills */}
        <FieldSet>
          <Legend icon={NotebookPen} extra={<ChangedBadge from={fromName} was={changed.notes} />}>
            <label htmlFor={ids.notes}>Notes for this run</label>
          </Legend>
          <Textarea id={ids.notes} value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={4000} placeholder="e.g. Focus on the retry state machine. The idempotency fix is in b7e4a90." />
          <FieldDescription className="text-xs">The lead agent reads these for this run only. They aren't saved to the group or the repo.</FieldDescription>
          <div className="flex items-start gap-2">
            <SkillPicker ws={ws} value={skills} onChange={setSkills} />
            <ChangedBadge from={fromName} was={changed.skills} />
          </div>
          {fromId && (
            <Field orientation="horizontal" className="rounded-lg border p-3">
              <FieldContent>
                <FieldLabel htmlFor={ids.fresh} className="gap-1.5">
                  <Sparkles className="size-3.5 text-muted-foreground" /> Start fresh <ChangedBadge from={fromName} was={changed.fresh} />
                </FieldLabel>
                <FieldDescription className="text-xs">Ignores earlier findings and remembered rejections: every finding is raised as new, including ones someone rejected. Reviews the whole change.</FieldDescription>
              </FieldContent>
              <Switch id={ids.fresh} checked={fresh} onCheckedChange={setFresh} />
            </Field>
          )}
        </FieldSet>

        {/* Budget + estimate */}
        <FieldSet>
          <Legend icon={Coins} extra={<ChangedBadge from={fromName} was={changed.budget} />}>
            <label htmlFor={ids.budget}>Token budget</label>
          </Legend>
          <InputGroup className="sm:w-64">
            <InputGroupInput id={ids.budget} type="number" inputMode="numeric" min={1} value={budgetK} onChange={(e) => setBudgetK(e.target.value)} placeholder={budgetCap ? String(Math.round(budgetCap / 1000)) : "No cap"} />
            <InputGroupAddon align="inline-end">
              <InputGroupText>k tokens</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
          {budgetCap && (
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <Lock className="size-3" /> At most {fmtTokens(budgetCap)} tokens per run (limits.run_budget_tokens).
            </p>
          )}
          <EstimateBox ws={ws} refs={refs} options={options} budget={effBudget} />
        </FieldSet>

      </div>

      <DialogFooter className="m-0 flex-row flex-wrap items-center justify-between gap-2 rounded-b-xl border-t bg-muted/40 p-4 sm:justify-between">
        {start.error && (
          <Alert variant="destructive" className="basis-full" aria-live="polite">
            {limitError ? <Coins /> : <TriangleAlert />}
            <AlertTitle>{limitError ? "Limit reached" : "Couldn't start the review"}</AlertTitle>
            <AlertDescription>{start.error.message}</AlertDescription>
          </Alert>
        )}
        <span className="hidden text-xs text-muted-foreground sm:block">{bundle ? "Findings are posted on each change separately." : fromId ? "Starts a new run. The earlier one is kept as it was." : "Nothing is posted until you say so."}</span>
        <div className="ml-auto flex gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void submit()} disabled={!refs.length || start.busy}>
            {start.busy ? <Spinner /> : <Play />} {fromId ? "Start rerun" : "Start review"}
          </Button>
        </div>
      </DialogFooter>
    </DialogContent>
  );
}
