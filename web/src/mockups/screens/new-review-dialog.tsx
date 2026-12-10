import { cn } from "cn";
import {
  Bot,
  BrainCircuit,
  ChevronDown,
  CircleAlert,
  Coins,
  Database,
  Eye,
  FileCode2,
  FileDiff,
  FileMinus2,
  Gauge,
  GitCommitHorizontal,
  GitPullRequest,
  History,
  Info,
  Layers,
  Lock,
  type LucideIcon,
  MessageCircle,
  NotebookPen,
  OctagonAlert,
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
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type AgentGroup, agentGroups, agents, changedFiles, type Edition, type Effort, efforts, findings, type HostId, modelConnectors, queue, recent, repos, review, runLocks, running, type Severity } from "../data";
import { HostTile, Locked } from "../kit";
import { RunMemorySection } from "../memory";
import { useNav } from "../lib/nav";
import type { RunOptions, RunPrefill } from "../lib/run-prefill";
import { AttachedSkill, DropOverlay, useFileDrop } from "./skill-drop";
import { bundleExtras, commitsSince, pastFollowupRuns, pastFullRuns, pastRecheckRuns, runCostPerAgent } from "../data";

// ───────────────────────── severity (icon + colour + text) ─────────────────────────

const severityStyle: Record<Severity, { icon: LucideIcon; chip: string; text: string }> = {
  critical: { icon: OctagonAlert, chip: "bg-destructive/10 text-destructive dark:bg-destructive/20", text: "text-destructive" },
  major: { icon: TriangleAlert, chip: "bg-amber-500/15 text-amber-700 dark:text-amber-400", text: "text-amber-600 dark:text-amber-400" },
  minor: { icon: CircleAlert, chip: "bg-sky-500/15 text-sky-700 dark:text-sky-400", text: "text-sky-600 dark:text-sky-400" },
  nit: { icon: MessageCircle, chip: "bg-muted text-muted-foreground", text: "text-muted-foreground" },
};

/** Severity as icon + colour + text. Same colours as kit's SeverityBadge, plus the icon (move to kit.tsx). */
export function SeverityChip({ severity, className }: { severity: Severity; className?: string }) {
  const s = severityStyle[severity];
  return (
    <Badge className={cn("capitalize", s.chip, className)}>
      <s.icon aria-hidden /> {severity}
    </Badge>
  );
}

/** Just the severity icon in its colour, for dense counts and filters. */
export function SeverityIcon({ severity, className }: { severity: Severity; className?: string }) {
  const s = severityStyle[severity];
  return <s.icon aria-hidden className={cn("size-3.5 shrink-0", s.text, className)} />;
}

/** File type: the language's mark, or a lucide icon for SQL, lockfiles and excluded files. */
export function FileTypeIcon({ language, excluded, className }: { language: string; excluded?: boolean; className?: string }) {
  if (excluded) return <FileMinus2 aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground", className)} />;
  if (language === "SQL") return <Database aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground", className)} />;
  return <BrandIcon brand={guessBrand(language)} tone="mono" fallback={FileCode2} className={cn("size-3.5 text-muted-foreground", className)} />;
}

// ───────────────────────── change, group, agent lookups ─────────────────────────

interface PrInfo {
  repo: string;
  ref: string;
  host: HostId;
  title?: string;
  files?: number;
  additions?: number;
  deletions?: number;
  languages: string[];
}

const knownPrs: { repo: string; ref: string; title: string; files?: number; additions?: number; deletions?: number }[] = [
  { repo: review.repo, ref: review.ref, title: review.title, files: review.files, additions: review.additions, deletions: review.deletions },
  ...queue.map((q) => ({ repo: q.repo, ref: q.ref, title: q.title, files: q.files, additions: q.additions, deletions: q.deletions })),
  ...recent.map((r) => ({ repo: r.repo, ref: r.ref, title: r.title })),
  ...running.map((r) => ({ repo: r.repo, ref: r.ref, title: r.title })),
  ...bundleExtras(),
];
const labelOf = (pr: PrInfo) => (/^[#!]/.test(pr.ref) ? `${pr.repo}${pr.ref}` : `${pr.repo} ${pr.ref}`);

/** "https://github.com/acme/payments/pull/482", a GitLab MR link, or "acme/payments#482". */
function parseChange(change: string): PrInfo | null {
  const s = change.trim();
  let repo: string | undefined;
  let ref: string | undefined;
  let host: HostId | undefined;
  const gh = s.match(/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/);
  const gl = s.match(/gitlab\.[^/\s]+\/(.+?)\/-\/merge_requests\/(\d+)/);
  const short = s.match(/^([\w.~-]+(?:\/[\w.-]+)+)([#!]\d+)$/);
  const local = s.match(/^(\S+)\s+(\S+(?:…|\.\.\.)\S+)$/);
  if (gh) {
    repo = gh[1];
    ref = `#${gh[2]}`;
    host = "github";
  } else if (gl) {
    repo = gl[1];
    ref = `!${gl[2]}`;
    host = "gitlab";
  } else if (short) {
    repo = short[1];
    ref = short[2];
  } else if (local) {
    repo = local[1];
    ref = local[2];
    host = "local";
  }
  if (!repo || !ref) return null;
  const meta = repos.find((r) => r.name === repo);
  const known = knownPrs.find((p) => p.repo === repo && p.ref === ref);
  return { repo, ref, host: host ?? meta?.host ?? "github", languages: meta?.languages ?? [], ...known };
}

const groupIdFor = (name?: string) => (name ? agentGroups.find((g) => g.id === name || g.name.toLowerCase() === name.toLowerCase())?.id : undefined);
const groupById = (id: string): AgentGroup | undefined => agentGroups.find((g) => g.id === id);

/** "Security", "Payments invariants ×3" or "TypeScript edge cases" → agent id. */
function agentIdFor(name: string): string | undefined {
  const n = name.replace(/\s*×\d+$/, "").trim().toLowerCase();
  const exact = agents.find((a) => a.id === n || a.name.toLowerCase() === n);
  if (exact) return exact.id;
  const first = n.split(/[\s/]/)[0];
  return agents.find((a) => a.kind === "language" && a.name.toLowerCase().startsWith(first))?.id;
}
const agentName = (id: string) => agents.find((a) => a.id === id)?.name ?? id;

type Mode = "review" | "approve" | "auto";
const modeFrom = (m?: RunOptions["mode"]): Mode => (m === "review-only" ? "review" : m === "auto" ? "auto" : "approve");
const modeLabel: Record<Mode, string> = { review: "review only", approve: "post after approval", auto: "auto-post" };

const allowedConnectors = new Set(["anthropic", "bedrock", "ollama"]);
const allFiles = changedFiles.filter((f) => f.status !== "excluded").map((f) => f.path);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

// ───────────────────────── prefill → initial state ─────────────────────────

interface Init {
  /** One change, or several reviewed together as a bundle (first = main change). */
  changes: string[];
  groupId: string;
  agentTab: "group" | "custom";
  picked: string[];
  effort: Effort;
  model: string;
  mode: Mode;
  budget: number;
  files: string[];
  notes: string;
  since?: string;
  findingId?: string;
  /** Prefilled values the policy didn't allow, and what was used instead. */
  adjusted: string[];
}

function resolve(p: RunPrefill | undefined, edition: Edition): Init {
  const locks = runLocks[edition];
  const adjusted: string[] = [];
  const change = p?.change ?? review.url;
  const pr = parseChange(change);
  const repoMeta = repos.find((r) => r.name === pr?.repo);

  let groupId = groupIdFor(p?.group) ?? groupIdFor(repoMeta?.defaultGroup) ?? "payments-strict";
  if (edition === "enterprise" && groupId === "quick" && pr?.repo === "acme/payments") {
    adjusted.push("Group: Quick isn't allowed for team Payments, so Payments strict is used.");
    groupId = "payments-strict";
  }

  let effort: Effort = p?.effort ?? "high";
  if (effort === "low" || effort === "medium") {
    adjusted.push(`Effort: ${effort} isn't allowed here (${locks.effortMin.layer} needs at least high), so high is used.`);
    effort = "high";
  }

  let model = p?.model ?? "agent-default";
  if (model !== "agent-default") {
    const conn = modelConnectors.find((c) => model.startsWith(`${c.id}/`)) ?? modelConnectors.find((c) => c.models.some((m) => m.id === model));
    const id = conn && (model.startsWith(`${conn.id}/`) ? model : `${conn.id}/${model}`);
    if (!conn || !id) {
      adjusted.push(`Model: ${model} isn't set up, so each agent's own model is used.`);
      model = "agent-default";
    } else if (!allowedConnectors.has(conn.id)) {
      adjusted.push(`Model: ${conn.name} isn't allowed by ${locks.models.layer}, so each agent's own model is used.`);
      model = "agent-default";
    } else model = id;
  }

  let mode = modeFrom(p?.mode);
  if (mode === "auto") {
    adjusted.push(`After the review: auto-post is off for acme/payments (${locks.autopost.layer}), so the run waits for you to post.`);
    mode = "approve";
  }

  let budget = p?.budget ?? 2;
  if (budget > 5) {
    adjusted.push(`Budget: $${budget.toFixed(2)} is over the $5.00 cap set by ${locks.budget.layer}, so $5.00 is used.`);
    budget = 5;
  }

  const picked = (p?.agents ?? []).map(agentIdFor).filter((id): id is string => !!id && id !== "lead" && id !== "verify");
  const scoped = !!p?.agents?.length || !!p?.findingId;

  return {
    changes: p?.changes && p.changes.length > 1 ? p.changes : [change],
    groupId,
    agentTab: scoped ? "custom" : "group",
    picked: scoped ? picked : ["correctness", "security", "performance", "tests"],
    effort,
    model,
    mode,
    budget: Math.max(0.25, budget),
    files: p?.files?.length ? p.files : allFiles,
    notes: p?.notes ?? "",
    since: p?.sinceCommit,
    findingId: p?.findingId,
    adjusted,
  };
}

// ───────────────────────── estimate from history ─────────────────────────

interface Est {
  rough: boolean;
  tokens: [number, number];
  cost: [number, number];
  secs: [number, number];
  /** Where the range comes from, for the tooltip. */
  note?: string;
  runs?: number;
}

const parseUsd = (s: string) => Number(s.replace(/[^0-9.]/g, "")) || 0;
const parseSecs = (s: string) => {
  const m = s.match(/(?:(\d+)m)?\s*(?:(\d+)s)?/);
  return (Number(m?.[1] ?? 0) * 60 + Number(m?.[2] ?? 0)) || 120;
};

function roughFor(g: AgentGroup | undefined, share: number): Est {
  const cost = parseUsd(g?.avgCost ?? "$0.40") * share;
  const secs = parseSecs(g?.avgTime ?? "2m") * Math.max(0.35, share);
  return { rough: true, tokens: [cost * 420, cost * 420], cost: [cost, cost], secs: [secs, secs] };
}

const perAgentTotal = runCostPerAgent().reduce((a, r) => ({ t: a.t + r.tokens, c: a.c + r.cost }), { t: 0, c: 0 });
function agentWeight(id: string) {
  return runCostPerAgent().find((r) => r.id === id) ?? (id.startsWith("lang-") ? { id, label: agentName(id), tokens: 14, cost: 0, local: true } : { id, label: agentName(id), tokens: 20, cost: 0.04 });
}

function estimateFor(o: { repo?: string; groupId: string; scope: "since" | "full"; finding?: boolean; picks?: string[]; files?: { n: number; of: number; share: number }; effort: Effort }): Est {
  const repo = o.repo ?? "this repo";
  const g = groupById(o.groupId);
  if (o.finding) {
    const h = o.repo ? pastRecheckRuns[o.repo] : undefined;
    return h ? { ...h, rough: false, note: `From ${h.runs} finding re-checks on ${repo} in the last 30 days` } : { rough: true, tokens: [6, 6], cost: [0.01, 0.01], secs: [20, 20] };
  }
  let base: Est;
  if (o.scope === "since") {
    const h = o.repo ? pastFollowupRuns[o.repo] : undefined;
    base = h ? { ...h, rough: false, note: `From ${h.runs} follow-up runs on ${repo} in the last 30 days` } : roughFor(g, 0.25);
  } else {
    const h = o.repo ? pastFullRuns[`${o.repo}|${o.groupId}`] : undefined;
    base = h ? { ...h, rough: false, note: `From ${h.runs} runs of ${g?.name ?? "this group"} on ${repo} in the last 30 days` } : roughFor(g, 1);
  }
  let ft = 1;
  let fc = 1;
  const scaled: string[] = [];
  if (o.picks) {
    const verify = agentWeight("verify");
    const w = o.picks.map(agentWeight);
    ft = (verify.tokens + w.reduce((a, r) => a + r.tokens, 0)) / perAgentTotal.t;
    fc = (verify.cost + w.reduce((a, r) => a + r.cost, 0)) / perAgentTotal.c;
    scaled.push(plural(o.picks.length, "agent"));
  }
  if (o.files && o.files.n < o.files.of) {
    const s = 0.2 + 0.8 * o.files.share;
    ft *= s;
    fc *= s;
    scaled.push(`${o.files.n} of ${o.files.of} files`);
  }
  if (o.effort === "max" && g?.effort !== "max") {
    ft *= 1.35;
    fc *= 1.35;
    scaled.push("max effort");
  }
  const ts = Math.max(0.3, Math.min(1.4, ft));
  return {
    ...base,
    tokens: [base.tokens[0] * ft, base.tokens[1] * ft],
    cost: [base.cost[0] * fc, base.cost[1] * fc],
    secs: [base.secs[0] * ts, base.secs[1] * ts],
    note: base.note && scaled.length ? `${base.note}, scaled to ${scaled.join(" and ")}` : base.note,
  };
}

/** A bundle runs once over every change: costs add up, time grows less than linearly. */
function bundleEstimate(parts: Est[]): Est {
  const sum = (f: (e: Est) => number) => parts.reduce((a, e) => a + f(e), 0);
  const rough = parts.some((e) => e.rough);
  const maxSecs = (i: 0 | 1) => Math.max(...parts.map((e) => e.secs[i])) * 1.25;
  return {
    rough,
    tokens: [sum((e) => e.tokens[0]), sum((e) => e.tokens[rough ? 0 : 1])],
    cost: [sum((e) => e.cost[0]), sum((e) => e.cost[rough ? 0 : 1])],
    secs: [maxSecs(0), maxSecs(rough ? 0 : 1)],
    runs: rough ? undefined : sum((e) => e.runs ?? 0),
    note: rough ? undefined : `Sum of the ${parts.length} changes, each from its own runs in the last 30 days`,
  };
}

const sameChanges = (a: string[], b: string[]) => {
  const norm = (c: string) => {
    const pr = parseChange(c);
    return pr ? labelOf(pr) : c.trim();
  };
  return sameSet(a.map(norm), b.map(norm));
};

const fmtK = (n: number) => `${n < 10 ? Math.max(1, Math.round(n)) : Math.round(n / 5) * 5}k`;
const fmtUsd = (n: number) => `$${Math.max(0.01, n).toFixed(2)}`;
const fmtRange = (a: string, b: string) => (a === b ? a : `${a}–${b}`);
const fmtDur = (s: number) => (s >= 55 ? `~${Math.max(1, Math.round(s / 60))} min` : `~${Math.max(10, Math.round(s / 10) * 10)} s`);
function estimateText(e: Est) {
  if (e.rough) return `≈ ${fmtK(e.tokens[0])} tokens · ${fmtUsd(e.cost[0])} · ${fmtDur(e.secs[0])}`;
  return `${fmtRange(fmtK(e.tokens[0]), fmtK(e.tokens[1]))} tokens · ${fmtRange(fmtUsd(e.cost[0]), fmtUsd(e.cost[1]))} · ${fmtDur((e.secs[0] + e.secs[1]) / 2)}`;
}

/** One-line estimate with its source, for places outside the dialog (the follow-up banner). */
export function EstimateLine({ repo, groupId, scope, className }: { repo: string; groupId: string; scope: "since" | "full"; className?: string }) {
  const e = estimateFor({ repo, groupId, scope, effort: "high" });
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground", className)}>
      {e.rough && <span>No history yet: rough estimate</span>}
      <Tooltip>
        <TooltipTrigger className="inline-flex items-center gap-1 font-mono">
          <History className="size-3" /> {estimateText(e)}
        </TooltipTrigger>
        <TooltipContent>{e.note ?? "Rough: from the diff size and the group's agents. Ranges appear after a few runs."}</TooltipContent>
      </Tooltip>
    </span>
  );
}

// ───────────────────────── small pieces ─────────────────────────

function Legend({ icon: Icon, children, extra, className }: { icon: LucideIcon; children: ReactNode; extra?: ReactNode; className?: string }) {
  return (
    <FieldLegend variant="label" className={cn("flex w-full flex-wrap items-center gap-x-2 gap-y-1", className)}>
      <span className="inline-flex items-center gap-1.5">
        <Icon aria-hidden className="size-4 text-muted-foreground" /> {children}
      </span>
      {extra}
    </FieldLegend>
  );
}

/** Marks an option that differs from the run being repeated; the tooltip has the old value. */
function ChangedBadge({ from, was }: { from: string; was: string }) {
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

function SourceLine({ prefill, since }: { prefill?: RunPrefill; since?: string }) {
  if (!prefill?.source) return null;
  if (prefill.source === "cori")
    return (
      <Alert className="border-primary/30 bg-primary/5">
        <Sparkles className="text-primary" />
        <AlertTitle>Prefilled by Cori from your message.</AlertTitle>
        <AlertDescription>Nothing runs until you press Start.</AlertDescription>
      </Alert>
    );
  if (prefill.source === "followup")
    return (
      <Alert>
        <History />
        <AlertTitle>Follow-up on {prefill.from?.label ?? "the last run"}</AlertTitle>
        <AlertDescription>
          {since ? `Reviews only the commits after ${since} unless you pick Whole PR. ` : ""}Earlier findings are matched to the new code. Nothing runs until you press Start.
        </AlertDescription>
      </Alert>
    );
  return (
    <Alert>
      <RotateCw />
      <AlertTitle>Rerun of {prefill.from?.label ?? "the last run"}</AlertTitle>
      <AlertDescription>
        {prefill.from ? `Options that differ from ${runName(prefill.from.label)} are marked Changed. ` : ""}Nothing runs until you press Start.
      </AlertDescription>
    </Alert>
  );
}

const runName = (label: string) => label.split(" · ")[0];

// ───────────────────────── the dialog ─────────────────────────

export function NewReviewDialog({
  open,
  onOpenChange,
  attachedSkill,
  prefill,
  startFresh,
  wholePr,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** File name of a skill attached to this run only (as if dropped on the dialog). */
  attachedSkill?: string;
  /** Open prefilled: a rerun of a past run, a follow-up, or an action card from Cori. */
  prefill?: RunPrefill;
  /** Follow-up only: ignore earlier findings and remembered rejections. */
  startFresh?: boolean;
  /** Follow-up only: start on "Whole PR" although `prefill.sinceCommit` is known. */
  wholePr?: boolean;
}) {
  // A new prefill starts the form over; reopening with the same one keeps your edits.
  const key = JSON.stringify([prefill ?? null, !!startFresh, !!wholePr, attachedSkill ?? null]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <RunDialogContent key={key} onOpenChange={onOpenChange} attachedSkill={attachedSkill} prefill={prefill} startFresh={startFresh} wholePr={wholePr} />
    </Dialog>
  );
}

function RunDialogContent({
  onOpenChange,
  attachedSkill,
  prefill,
  startFresh,
  wholePr,
}: {
  onOpenChange: (v: boolean) => void;
  attachedSkill?: string;
  prefill?: RunPrefill;
  startFresh?: boolean;
  wholePr?: boolean;
}) {
  const { edition, go } = useNav();
  const locks = runLocks[edition];
  const [init] = useState(() => resolve(prefill, edition));
  const [changes, setChanges] = useState<string[]>(init.changes);
  const change = changes[0] ?? "";
  const setChange = (v: string) => setChanges((c) => [v, ...c.slice(1)]);
  const bundle = changes.length > 1;
  const [groupId, setGroupId] = useState(init.groupId);
  const [agentTab, setAgentTab] = useState(init.agentTab);
  const [picked, setPicked] = useState<string[]>(init.picked);
  const [effort, setEffort] = useState<Effort>(init.effort);
  const [model, setModel] = useState(init.model);
  const [mode, setMode] = useState<Mode>(init.mode);
  const [budget, setBudget] = useState([init.budget]);
  const [included, setIncluded] = useState<string[]>(init.files);
  const [filesOpen, setFilesOpen] = useState(!!prefill?.files?.length);
  const [exclude, setExclude] = useState(["bun.lock", "**/*.snap"]);
  const [draft, setDraft] = useState("");
  const [notes, setNotes] = useState(init.notes);
  const [scope, setScope] = useState<"since" | "full">(init.since && !startFresh && !wholePr ? "since" : "full");
  const [fresh, setFresh] = useState(!!startFresh);
  // A skill dropped on the dialog is used for this run only.
  const [attached, setAttached] = useState<{ file: string; checked: boolean } | null>(attachedSkill ? { file: attachedSkill, checked: true } : null);
  const drop = useFileDrop((file) => setAttached({ file, checked: false }));

  const pr = parseChange(change);
  const isDemoPr = !bundle && pr?.repo === review.repo && pr?.ref === review.ref;
  const bundlePrs = changes.map((c) => ({ raw: c, pr: parseChange(c) }));
  const group = groupById(groupId);
  const finding = init.findingId ? findings.find((f) => f.id === init.findingId) : undefined;
  const partial = !!prefill?.agents?.length || !!finding;
  const quickBlocked = edition === "enterprise" && pr?.repo === "acme/payments";
  const since = init.since ? commitsSince[init.since] : undefined;
  const showScope = !!init.since || prefill?.source === "followup";
  const specialists = agents.filter((a) => a.kind !== "language" && a.kind !== "lead" && a.kind !== "verify");
  const extraPicked = agents.filter((a) => a.kind === "language" && picked.includes(a.id));
  const runPicks = agentTab === "custom" ? [...new Set([...(partial ? [] : ["security"]), ...picked])] : undefined;
  const includedFiles = changedFiles.filter((f) => f.status !== "excluded" && included.includes(f.path));
  const allLines = changedFiles.filter((f) => f.status !== "excluded").reduce((a, f) => a + f.additions + f.deletions, 0);
  const pickedLines = includedFiles.reduce((a, f) => a + f.additions + f.deletions, 0);

  const est = bundle
    ? bundleEstimate(bundlePrs.map((b) => estimateFor({ repo: b.pr?.repo, groupId, scope: "full", picks: runPicks, effort })))
    : estimateFor({
        repo: pr?.repo,
        groupId,
        scope: showScope ? scope : "full",
        finding: !!finding,
        picks: runPicks,
        files: isDemoPr && scope === "full" ? { n: includedFiles.length, of: allFiles.length, share: pickedLines / allLines } : undefined,
        effort,
      });

  // "Changed" badges compare with the run being repeated.
  const from = prefill?.from;
  const fromName = from ? runName(from.label) : "";
  const was = from?.options;
  const wasGroupId = was ? (groupIdFor(was.group) ?? init.groupId) : undefined;
  const wasPicks = was?.agents?.map(agentIdFor).filter((x): x is string => !!x) ?? [];
  const wasFiles = was?.files?.length ? was.files : allFiles;
  const wasModel = was?.model ? (modelConnectors.find((c) => was.model?.startsWith(`${c.id}/`)) ? was.model : `anthropic/${was.model}`) : "agent-default";
  const changed: Partial<Record<"change" | "group" | "agents" | "effort" | "model" | "mode" | "files" | "budget" | "notes", string>> = was
    ? {
        change: sameChanges(was.changes?.length ? was.changes : [was.change], changes) ? undefined : (was.changes?.length ?? 0) > 1 ? `bundle of ${was.changes?.length}` : was.change,
        group: wasGroupId !== groupId ? (groupById(wasGroupId ?? "")?.name ?? "default group") : undefined,
        // A finding re-check is partial by nature: no badges for agents and files.
        agents: !finding && ((agentTab === "custom") !== !!wasPicks.length || (agentTab === "custom" && !sameSet(picked, wasPicks))) ? (wasPicks.length ? wasPicks.map(agentName).join(", ") : `every agent in ${groupById(wasGroupId ?? "")?.name ?? "the group"}`) : undefined,
        effort: (was.effort ?? "high") !== effort ? (was.effort ?? "high") : undefined,
        model: wasModel !== model ? (wasModel === "agent-default" ? "each agent's own model" : wasModel.split("/").slice(1).join("/")) : undefined,
        mode: modeFrom(was.mode) !== mode ? modeLabel[modeFrom(was.mode)] : undefined,
        files: !finding && !sameSet(wasFiles, included) ? (was.files?.length ? plural(was.files.length, "file") : `all ${allFiles.length} files`) : undefined,
        budget: (was.budget ?? 2) !== budget[0] ? `$${(was.budget ?? 2).toFixed(2)}` : undefined,
        notes: (was.notes ?? "").trim() !== notes.trim() ? (was.notes?.trim() ? `“${was.notes.trim()}”` : "no notes") : undefined,
      }
    : {};

  const source = prefill?.source;
  const title = finding ? "Re-check a finding" : source === "rerun" ? "Rerun with edits" : source === "followup" ? "Follow-up review" : "New review";
  const startLabel = finding ? "Re-check finding" : source === "rerun" ? "Start rerun" : source === "followup" ? "Start follow-up" : "Start review";
  const prLabel = bundle ? `bundle of ${changes.length} changes` : pr ? labelOf(pr) : change;

  const start = () => {
    onOpenChange(false);
    const parts = finding
      ? [prLabel, `re-check ${finding.file}:${finding.line}`]
      : [
          prLabel,
          runPicks ? plural(runPicks.length, "agent") : (group?.name ?? "group"),
          `effort ${effort}`,
          ...(showScope && scope === "since" && init.since ? [`since ${init.since}`] : []),
          ...(fresh ? ["fresh start"] : []),
          ...(isDemoPr && includedFiles.length < allFiles.length ? [plural(includedFiles.length, "file")] : []),
          ...(attached ? ["1 attached skill"] : []),
          ...(notes.trim() ? ["with notes"] : []),
        ];
    toast.success(finding ? "Re-check started" : source === "rerun" ? "Rerun started" : source === "followup" ? "Follow-up started" : "Review started", { description: parts.join(" · ") });
    go("review");
  };

  return (
    <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl" {...drop.bind}>
      {drop.active && <DropOverlay label="Drop a skill to attach it to this run only" />}
      <DialogHeader className="border-b p-4">
        <DialogTitle className="flex items-center gap-2">
          {finding || source === "rerun" ? <RotateCw className="size-4" /> : source === "followup" ? <History className="size-4" /> : <GitPullRequest className="size-4" />}
          {title}
        </DialogTitle>
        <DialogDescription>Choose what runs. Options set by a policy are shown but can't be changed here.</DialogDescription>
      </DialogHeader>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
        {(prefill?.source || init.adjusted.length > 0) && (
          <div className="space-y-2">
            <SourceLine prefill={prefill} since={init.since} />
            {init.adjusted.length > 0 && (
              <Alert>
                <Lock />
                <AlertTitle>{init.adjusted.length === 1 ? "1 option was adjusted to fit policy" : `${init.adjusted.length} options were adjusted to fit policy`}</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc space-y-0.5 pl-4">
                    {init.adjusted.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}
          </div>
        )}

        {/* One finding */}
        {finding && (
          <FieldSet>
            <Legend icon={RotateCw}>Finding to re-check</Legend>
            <div className="space-y-1.5 rounded-lg border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <SeverityChip severity={finding.severity} />
                <span className="text-xs text-muted-foreground">{finding.category}</span>
              </div>
              <div className="text-sm font-medium leading-snug">{finding.title.replace(/`/g, "")}</div>
              <div className="truncate font-mono text-xs text-muted-foreground">
                {finding.file}:{finding.line}
              </div>
            </div>
            <FieldDescription>
              Verify re-reads this one finding against the current head{picked.length ? `, with ${picked.map(agentName).join(" and ")}` : ""}. The other findings{fromName ? ` of ${fromName}` : ""} stay as they are.
            </FieldDescription>
          </FieldSet>
        )}

        {/* Target */}
        {bundle ? (
          <FieldSet>
            <Legend icon={Layers} extra={changed.change && <ChangedBadge from={fromName} was={changed.change} />}>
              Changes · bundle of {changes.length}
            </Legend>
            <ul className="divide-y rounded-lg border">
              {bundlePrs.map(({ raw, pr: b }, i) => (
                <li key={raw} className="flex items-center gap-2.5 px-3 py-2">
                  <HostTile host={b?.host ?? "github"} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-mono text-xs font-medium">{b ? labelOf(b) : raw}</span>
                      {i === 0 && (
                        <Badge variant="secondary" className="shrink-0">
                          Main
                        </Badge>
                      )}
                    </div>
                    <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      {b?.languages.slice(0, 2).map((l) => <FileTypeIcon key={l} language={l} className="size-3" />)}
                      <span className="truncate">
                        {b?.title ?? (b?.ref.startsWith("!") ? "Merge request" : "Pull request")}
                        {b?.files !== undefined && ` · ${plural(b.files, "file")}`}
                      </span>
                    </div>
                  </div>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button variant="ghost" size="icon-xs" aria-label={`Remove ${b ? labelOf(b) : raw} from the bundle`} onClick={() => setChanges((c) => c.filter((x) => x !== raw))}>
                        <X />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Remove from the bundle</TooltipContent>
                  </Tooltip>
                </li>
              ))}
            </ul>
            <FieldDescription className="text-xs">
              One run reviews all {changes.length} changes together, so agents can spot mismatches between them. Findings are posted on each change separately.
            </FieldDescription>
          </FieldSet>
        ) : (
        <FieldSet>
          <Legend icon={GitPullRequest} extra={changed.change && <ChangedBadge from={fromName} was={changed.change} />}>
            Change
          </Legend>
          <InputGroup>
            <InputGroupAddon>
              <HostTile host={pr?.host ?? "github"} size="sm" />
            </InputGroupAddon>
            <InputGroupInput value={change} onChange={(e) => setChange(e.target.value)} aria-label="Pull request link" />
          </InputGroup>
          {pr ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{prLabel}</span>
              {pr.title && <span className="min-w-0 max-w-full truncate">{pr.title}</span>}
              {pr.files !== undefined && (
                <span className="font-mono">
                  {plural(pr.files, "file")} · +{pr.additions} −{pr.deletions}
                </span>
              )}
              {pr.languages.map((l) => (
                <Badge key={l} variant="outline" className="gap-1">
                  <FileTypeIcon language={l} className="size-3" /> {l}
                </Badge>
              ))}
              <Button variant="link" size="xs" className="h-auto px-0">
                <Plus /> Add a change (bundle)
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Paste a pull request or merge request link, or owner/repo#123.</p>
          )}
        </FieldSet>
        )}

        {/* Scope: follow-ups */}
        {showScope && (
          <FieldSet>
            <Legend icon={GitCommitHorizontal}>What to review</Legend>
            <ToggleGroup type="single" variant="outline" value={scope} onValueChange={(v) => v && setScope(v as typeof scope)} className="w-full">
              <ToggleGroupItem value="since" disabled={fresh || !init.since} className="flex-1">
                <GitCommitHorizontal /> New commits only
              </ToggleGroupItem>
              <ToggleGroupItem value="full" className="flex-1">
                <GitPullRequest /> Whole PR
              </ToggleGroupItem>
            </ToggleGroup>
            <p className="font-mono text-xs text-muted-foreground">
              {scope === "since" && init.since
                ? `${init.since}..${since?.head ?? "head"}${since ? ` · ${plural(since.commits, "commit")} · ${plural(since.files, "file")} · +${since.additions} −${since.deletions}` : ""}`
                : `${since?.base ?? "base"}..${since?.head ?? "head"} · whole PR${pr?.files ? ` · ${plural(pr.files + (since?.newFiles ?? 0), "file")}` : ""}`}
            </p>
            <Field orientation="horizontal" className="rounded-lg border p-3">
              <FieldContent>
                <FieldLabel htmlFor="fresh">Start fresh</FieldLabel>
                <FieldDescription className="text-xs">
                  Ignores earlier findings and remembered rejections: every finding is raised as new, including ones someone rejected. Reviews the whole PR.
                </FieldDescription>
              </FieldContent>
              <Switch
                id="fresh"
                checked={fresh}
                onCheckedChange={(v) => {
                  setFresh(v);
                  if (v) setScope("full");
                }}
              />
            </Field>
          </FieldSet>
        )}

        {/* Agents */}
        <FieldSet>
          <Legend icon={Bot} extra={<>{changed.group && <ChangedBadge from={fromName} was={changed.group} />}{changed.agents && <ChangedBadge from={fromName} was={changed.agents} />}</>}>
            Agents
          </Legend>
          <Tabs value={agentTab} onValueChange={(v) => setAgentTab(v as typeof agentTab)}>
            <TabsList>
              <TabsTrigger value="group">
                <Workflow /> Agent group
              </TabsTrigger>
              <TabsTrigger value="custom">
                <Bot /> Pick agents
              </TabsTrigger>
            </TabsList>
            <TabsContent value="group" className="space-y-2 pt-2">
              <Select value={groupId} onValueChange={setGroupId}>
                <SelectTrigger className="w-full sm:w-80">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectLabel>{edition === "enterprise" ? "Allowed for team Payments" : "Groups"}</SelectLabel>
                    {agentGroups.map((g) => (
                      <SelectItem key={g.id} value={g.id} disabled={quickBlocked && g.id === "quick"}>
                        <Workflow /> {g.name}
                        <span className="text-muted-foreground"> · {g.avgCost} · {g.avgTime}</span>
                        {quickBlocked && g.id === "quick" && <Lock className="ml-auto" />}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {group?.description}
                {pr && repos.find((r) => r.name === pr.repo)?.defaultGroup === group?.name && ` Default for ${pr.repo}, from ${locks.group.layer}.`}
                {quickBlocked && " Quick isn't allowed for team Payments."}
              </p>
            </TabsContent>
            <TabsContent value="custom" className="pt-2">
              <div className="grid gap-2 sm:grid-cols-2">
                {[...specialists, ...extraPicked].map((a) => {
                  const forced = a.id === "security" && !partial;
                  const box = (
                    <Field orientation="horizontal" className="rounded-lg border p-2.5" data-disabled={forced || undefined}>
                      <Checkbox
                        id={`a-${a.id}`}
                        checked={forced || picked.includes(a.id)}
                        disabled={forced}
                        onCheckedChange={(v) => setPicked((p) => (v ? [...p, a.id] : p.filter((x) => x !== a.id)))}
                      />
                      <FieldContent>
                        <FieldLabel htmlFor={`a-${a.id}`} className="gap-1.5">
                          {a.name} {forced && <Lock className="size-3 text-muted-foreground" />}
                        </FieldLabel>
                        <FieldDescription className="line-clamp-1 text-xs">{a.description}</FieldDescription>
                      </FieldContent>
                    </Field>
                  );
                  return forced ? (
                    <Locked key={a.id} layer={locks.security.layer} by={locks.security.by} className="block">
                      {box}
                    </Locked>
                  ) : (
                    <div key={a.id}>{box}</div>
                  );
                })}
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {partial
                  ? `Partial rerun: only the checked agents and Verify run. Findings from the other agents${fromName ? ` in ${fromName}` : ""} are kept. Security is required on full reviews only.`
                  : "Lead plans and summarizes, Verify re-checks, and the language router adds TypeScript and SQL agents. They always run."}
              </p>
            </TabsContent>
          </Tabs>
          {attached && <AttachedSkill key={attached.file} fileName={attached.file} checked={attached.checked} onRemove={() => setAttached(null)} />}
        </FieldSet>

        {/* Effort + model */}
        <div className="grid gap-6 sm:grid-cols-2">
          <FieldSet>
            <Legend icon={Gauge} extra={changed.effort && <ChangedBadge from={fromName} was={changed.effort} />}>
              Effort
            </Legend>
            <ToggleGroup type="single" variant="outline" value={effort} onValueChange={(v) => v && setEffort(v as Effort)} className="w-full">
              {efforts.map((e) =>
                e === "low" || e === "medium" ? (
                  <Locked key={e} layer={`${locks.effortMin.layer} (at least high)`} by={locks.effortMin.by} className="flex-1">
                    <ToggleGroupItem value={e} disabled className="w-full capitalize">
                      {e}
                    </ToggleGroupItem>
                  </Locked>
                ) : (
                  <ToggleGroupItem key={e} value={e} className="flex-1 capitalize">
                    {e}
                  </ToggleGroupItem>
                ),
              )}
            </ToggleGroup>
          </FieldSet>
          <FieldSet>
            <Legend icon={BrainCircuit} extra={changed.model && <ChangedBadge from={fromName} was={changed.model} />}>
              Model
            </Legend>
            <Select value={model} onValueChange={setModel}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="agent-default">
                  <Bot /> Each agent's own model
                </SelectItem>
                {modelConnectors.map((c) => (
                  <SelectGroup key={c.id}>
                    <SelectLabel className="flex items-center gap-1.5">
                      <BrandIcon brand={guessBrand(c.preset)} fallback={c.kind === "local" ? Bot : undefined} className="size-3.5" />
                      {c.name}
                      {!allowedConnectors.has(c.id) && ` · not allowed by ${locks.models.layer}`}
                    </SelectLabel>
                    {c.models.map((m) => (
                      <SelectItem key={m.id} value={`${c.id}/${m.id}`} disabled={!allowedConnectors.has(c.id)}>
                        <BrandIcon brand={guessBrand(m.id) ?? guessBrand(c.preset)} />
                        {m.id}
                        {c.kind === "local" && <span className="text-muted-foreground"> · local</span>}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          </FieldSet>
        </div>

        {/* Files */}
        <FieldSet>
          <Legend icon={FileDiff} extra={changed.files && <ChangedBadge from={fromName} was={changed.files} />}>
            Files
          </Legend>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Exclude</span>
            {exclude.map((g) => (
              <Badge key={g} variant="secondary" className="font-mono">
                {g}
                <button type="button" aria-label={`Remove ${g}`} onClick={() => setExclude((x) => x.filter((y) => y !== g))}>
                  <X className="size-3" />
                </button>
              </Badge>
            ))}
            <Locked layer="instance (never-send paths)" by="setup">
              <Badge variant="outline" className="gap-1 font-mono text-muted-foreground">
                <Lock /> .env* · *.pem · secrets/**
              </Badge>
            </Locked>
            <form
              className="flex"
              onSubmit={(e) => {
                e.preventDefault();
                if (draft.trim()) setExclude((x) => [...x, draft.trim()]);
                setDraft("");
              }}
            >
              <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add a glob…" aria-label="Exclude a glob" className="h-6 w-32 font-mono text-xs" />
            </form>
          </div>
          {isDemoPr ? (
            <Collapsible open={filesOpen} onOpenChange={setFilesOpen}>
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
                  <ChevronDown className={cn("transition-transform", filesOpen && "rotate-180")} /> {includedFiles.length} of {changedFiles.length} files included
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <ul className="mt-1 max-h-48 overflow-y-auto rounded-lg border text-xs">
                  {changedFiles.map((f) => {
                    const excluded = f.status === "excluded";
                    return (
                      <li key={f.path} className="flex items-center gap-2 border-b px-2.5 py-1.5 last:border-0">
                        <Checkbox
                          checked={!excluded && included.includes(f.path)}
                          disabled={excluded}
                          onCheckedChange={(v) => setIncluded((x) => (v ? [...x, f.path] : x.filter((p) => p !== f.path)))}
                          aria-label={f.path}
                        />
                        <FileTypeIcon language={f.language} excluded={excluded} />
                        <span className={cn("min-w-0 flex-1 truncate font-mono", excluded && "text-muted-foreground line-through")}>{f.path}</span>
                        <span className="shrink-0 font-mono text-muted-foreground">
                          +{f.additions} −{f.deletions}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </CollapsibleContent>
            </Collapsible>
          ) : (
            <p className="text-xs text-muted-foreground">
              Every file in {bundle ? `the ${changes.length} changes` : "the change"} is included except the globs above. Pick single files once {bundle ? "they're" : "the change is"} loaded.
            </p>
          )}
        </FieldSet>

        {/* Mode */}
        <FieldSet>
          <Legend icon={Send} extra={changed.mode && <ChangedBadge from={fromName} was={changed.mode} />}>
            After the review
          </Legend>
          <RadioGroup value={mode} onValueChange={(v) => setMode(v as Mode)} className="gap-2">
            <FieldLabel htmlFor="m-review">
              <Field orientation="horizontal">
                <RadioGroupItem value="review" id="m-review" />
                <FieldContent>
                  <FieldTitle>
                    <Eye className="size-3.5 text-muted-foreground" /> Review only
                  </FieldTitle>
                  <FieldDescription>Findings stay in corev. Nothing is posted.</FieldDescription>
                </FieldContent>
              </Field>
            </FieldLabel>
            <FieldLabel htmlFor="m-approve">
              <Field orientation="horizontal">
                <RadioGroupItem value="approve" id="m-approve" />
                <FieldContent>
                  <FieldTitle>
                    <Send className="size-3.5 text-muted-foreground" /> Review, then post after I approve
                  </FieldTitle>
                  <FieldDescription>You edit, include or reject findings, then post them as comments.</FieldDescription>
                </FieldContent>
              </Field>
            </FieldLabel>
            <Locked layer={`${locks.autopost.layer} (auto-post off)`} by={locks.autopost.by} className="block">
              <FieldLabel htmlFor="m-auto" className="opacity-60">
                <Field orientation="horizontal" data-disabled>
                  <RadioGroupItem value="auto" id="m-auto" disabled />
                  <FieldContent>
                    <FieldTitle>
                      <Zap className="size-3.5 text-muted-foreground" /> Auto-post <Lock className="size-3" />
                    </FieldTitle>
                    <FieldDescription>Posts as soon as Verify finishes. {edition === "enterprise" ? "Needs review.autopost." : ""}</FieldDescription>
                  </FieldContent>
                </Field>
              </FieldLabel>
            </Locked>
          </RadioGroup>
        </FieldSet>

        {/* Notes */}
        <FieldSet>
          <Legend icon={NotebookPen} extra={changed.notes && <ChangedBadge from={fromName} was={changed.notes} />}>
            Notes for this run
          </Legend>
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            aria-label="Notes for this run"
            placeholder="e.g. Focus on the retry state machine. The idempotency fix is in b7e4a90."
          />
          <FieldDescription className="text-xs">The lead agent reads these for this run only. They aren't saved to the group or the repo.</FieldDescription>
        </FieldSet>

        {/* Budget + estimate */}
        <FieldSet>
          <Legend icon={Coins} extra={<>{changed.budget && <ChangedBadge from={fromName} was={changed.budget} />}<span className="ml-auto font-mono text-sm">${budget[0].toFixed(2)}</span></>}>
            Budget cap
          </Legend>
          <Slider value={budget} onValueChange={setBudget} min={0.25} max={5} step={0.25} aria-label="Budget cap" />
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>$0.25</span>
            <Tooltip>
              <TooltipTrigger className="inline-flex items-center gap-1">
                <Lock className="size-3" /> max $5.00
              </TooltipTrigger>
              <TooltipContent>Locked by {locks.budget.layer} · set by {locks.budget.by}</TooltipContent>
            </Tooltip>
          </div>
          <EstimateBox est={est} budget={budget[0]} rows={finding ? [...picked, "verify"] : runPicks ? ["lead", ...runPicks, "verify"] : undefined} />
        </FieldSet>

        {/* Memory: renders nothing for repos without a memory scope */}
        {pr && <RunMemorySection repo={pr.repo} />}
      </div>

      <DialogFooter className="m-0 flex-row flex-wrap items-center justify-between gap-2 rounded-b-xl border-t bg-muted/40 p-4 sm:justify-between">
        {bundle ? (
          <span className="hidden text-xs text-muted-foreground sm:block">Findings are posted on each change separately.</span>
        ) : source === "rerun" || source === "followup" || finding ? (
          <span className="hidden text-xs text-muted-foreground sm:block">Starts a new run.{fromName ? ` ${fromName} is kept as it was.` : ""}</span>
        ) : (
          <Label className="hidden text-xs font-normal text-muted-foreground sm:flex">
            <Checkbox defaultChecked={!prefill} /> Remember for {pr?.repo ?? "this repo"}
          </Label>
        )}
        <div className="ml-auto flex gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={start}>
            <Play /> {startLabel}
          </Button>
        </div>
      </DialogFooter>
    </DialogContent>
  );
}

function EstimateBox({ est, budget, rows }: { est: Est; budget: number; rows?: string[] }) {
  const list = rows ? [...new Set(rows)].map(agentWeight) : runCostPerAgent();
  const over = est.cost[1] > budget;
  return (
    <div className="space-y-1.5 rounded-lg bg-muted/60 p-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-medium">{est.rough ? "No history yet: rough estimate" : "Estimate"}</span>
        <span className="font-mono text-xs sm:text-sm">{estimateText(est)}</span>
      </div>
      {est.rough ? (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-3 shrink-0" /> From the diff size and the group's agents. Ranges from past runs appear after a few runs of this group on this repo.
        </p>
      ) : (
        <Tooltip>
          <TooltipTrigger className="inline-flex items-center gap-1 text-left text-xs text-muted-foreground">
            <History className="size-3 shrink-0" /> From {plural(est.runs ?? 0, "past run")}
          </TooltipTrigger>
          <TooltipContent>{est.note}</TooltipContent>
        </Tooltip>
      )}
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button variant="link" size="xs" className="h-auto px-0 text-muted-foreground">
            <Bot /> Per agent (typical)
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="mt-1 space-y-1 text-xs">
            {list.map((e) => (
              <li key={e.id} className="flex justify-between gap-3">
                <span className="truncate text-muted-foreground">{e.label}</span>
                <span className="shrink-0 font-mono">
                  {e.tokens}k · {e.local ? "$0.00 · local" : `$${e.cost.toFixed(2)}`}
                </span>
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      </Collapsible>
      {over && (
        <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
          <TriangleAlert className="mt-0.5 size-3 shrink-0" /> The top of the range is above your ${budget.toFixed(2)} cap. The run stops at the cap and keeps the findings so far.
        </p>
      )}
      {!over && <p className="text-xs text-muted-foreground">The run stops if it reaches the cap; findings so far are kept.</p>}
    </div>
  );
}
