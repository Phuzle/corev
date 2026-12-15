import {
  Ban,
  Bot,
  CircleCheck,
  CircleDashed,
  CircleStop,
  CircleX,
  Clock,
  Eye,
  FilterX,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  History,
  Hourglass,
  Layers,
  ListChecks,
  LoaderCircle,
  type LucideIcon,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  SearchX,
  Send,
  Tag,
  Trash2,
  UserRound,
  Workflow,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type HostId, hostMeta, type Lane, queue, type QueuePR, recent, type RecentReview, repos, running, type RunningReview, type RunState, severities, taskMeta } from "../data";
import { HostIcon, HostTile, Meter, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import type { RunPrefill } from "../lib/run-prefill";
import { NewReviewDialog, SeverityIcon } from "./new-review-dialog";
import { newCommitsSince, payments482Queued } from "../data";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const changeOf = (q: QueuePR) => (/^[#!]/.test(q.ref) ? `${q.repo}${q.ref}` : `${q.repo} ${q.ref}`);
const groupOf = (repo: string) => repos.find((r) => r.name === repo)?.defaultGroup;

/** What each row's button opens: a follow-up for PRs with new commits, a rerun for reviewed ones, else a new review. */
function prefillFor(q: QueuePR): RunPrefill {
  const change = changeOf(q);
  const group = groupOf(q.repo);
  const nc = newCommitsSince[q.id];
  if (nc) return { change, group, sinceCommit: nc.since, source: "followup", from: { runId: nc.lastRunId, label: nc.lastRun, options: { change, group } } };
  if (q.state === "reviewed") return { change, group, source: "rerun", from: { runId: "rv_0c19", label: "Last run · yesterday", options: { change, group } } };
  return { change, group };
}

/** Filters live in the address, several values each: ?host=github,azure&outcome=posted */
function useFilters() {
  const { go, screen, params } = useNav();
  const get = (k: string) => listParam(params, k);
  const set = (k: string) => (v: string[]) => go(screen, { ...params, [k]: joinParam(v) });
  const clear = (keys: string[]) => go(screen, { ...params, ...Object.fromEntries(keys.map((k) => [k, ""])) });
  return { get, set, clear };
}

function NoMatch({ what, onReset }: { what: string; onReset: () => void }) {
  return (
    <Card>
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SearchX />
          </EmptyMedia>
          <EmptyTitle>No {what} match</EmptyTitle>
          <EmptyDescription>Try other filters.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" size="sm" onClick={onReset}>
            <FilterX data-icon="inline-start" /> Clear filters
          </Button>
        </EmptyContent>
      </Empty>
    </Card>
  );
}

const hostOpts = (count: Map<string, number>): FilterOption[] => [...count].map(([h, n]) => ({ value: h, label: hostMeta[h as HostId].name, icon: <HostIcon host={h as HostId} />, count: n }));

export default function Queue() {
  return <QueueScreen />;
}

export function QueueScreen({ openNewReview = false, attachedSkill, prefill }: { openNewReview?: boolean; attachedSkill?: string; prefill?: RunPrefill }) {
  const [dialog, setDialog] = useState<{ open: boolean; prefill?: RunPrefill }>({ open: openNewReview, prefill });

  return (
    <>
      <PageHeader
        title="Queue"
        description="Changes waiting for review on every connected host, what's running now, and recent results."
        actions={
          <>
            <Button variant="outline" onClick={() => toast.info("Checked 6 hosts", { description: "2 new pull requests since 14:00" })}>
              <RefreshCw /> Refresh
            </Button>
            <Button onClick={() => setDialog({ open: true })}>
              <Plus /> New review
            </Button>
          </>
        }
      />

      {/* Live runs stay full-width cards: each shows its agents' progress, which has no table form. */}
      <section className="mb-8 space-y-3">
        <div className="flex items-center gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-medium">
            <LoaderCircle className="size-4 text-muted-foreground" /> Running
          </h2>
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-sky-500 opacity-60" />
            <span className="relative inline-flex size-2 rounded-full bg-sky-500" />
          </span>
          <span className="text-xs text-muted-foreground">live</span>
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          {running.map((r) => (
            <RunningCard key={r.id} run={r} />
          ))}
        </div>
      </section>

      <Waiting onOpen={(p) => setDialog({ open: true, prefill: p })} />

      <section className="space-y-3">
        <h2 className="flex items-center gap-1.5 text-sm font-medium">
          <ListChecks className="size-4 text-muted-foreground" /> Recent results
        </h2>
        <Recent />
      </section>

      <NewReviewDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} attachedSkill={attachedSkill} prefill={dialog.prefill} />
    </>
  );
}

function Waiting({ onOpen }: { onOpen: (p?: RunPrefill) => void }) {
  const { href } = useNav();
  const f = useFilters();
  const [view, setView] = useViewMode("queue-waiting", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "updated", dir: "asc" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const all = [payments482Queued, ...queue];
  const hosts = f.get("host");
  const repoF = f.get("repo");
  const authors = f.get("author");
  const shown = all.filter((q) => (!hosts.length || hosts.includes(q.host)) && (!repoF.length || repoF.includes(q.repo)) && (!authors.length || authors.includes(q.author)));
  const picked = shown.filter((q) => selected.has(q.id));
  const toggle = (id: string, on: boolean) => setSelected((s) => (on ? new Set(s).add(id) : new Set([...s].filter((x) => x !== id))));
  const filtered = !!(hosts.length || repoF.length || authors.length);
  const reset = () => f.clear(["host", "repo", "author"]);

  const repoOpts: FilterOption[] = [...countBy(all, (q) => q.repo)].map(([r, n]) => {
    const h = all.find((q) => q.repo === r)!.host;
    return { value: r, label: r, icon: <HostIcon host={h} />, hint: hostMeta[h].name, count: n };
  });
  const authorOpts: FilterOption[] = [...countBy(all, (q) => q.author)].map(([a, n]) => ({ value: a, label: `@${a}`, avatar: { initials: a.slice(0, 2).toUpperCase() }, count: n }));

  const badges = (q: QueuePR) => {
    const nc = newCommitsSince[q.id];
    return (
      <>
        {q.draft && (
          <Badge variant="outline">
            <CircleDashed /> Draft
          </Badge>
        )}
        {nc ? (
          <Badge asChild className="bg-amber-500/15 text-amber-700 hover:underline dark:text-amber-400">
            <a href={href("review-followup")} title={`Commits after ${nc.since}, the last commit corev reviewed`}>
              <GitCommitHorizontal /> {plural(nc.count, "new commit")}
            </a>
          </Badge>
        ) : (
          q.state === "changed since review" && (
            <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
              <GitCommitHorizontal /> Changed since review
            </Badge>
          )
        )}
        {q.state === "reviewed" && (
          <Badge variant="secondary">
            <CircleCheck /> Reviewed
          </Badge>
        )}
      </>
    );
  };
  const meta = (q: QueuePR) => (
    <>
      <span className="inline-flex min-w-0 items-center gap-1">
        <GitBranch className="size-3 shrink-0" />
        <span className="max-w-40 truncate">{q.branch}</span>
      </span>
      <span className="font-mono">
        <span className="text-emerald-600 dark:text-emerald-400">+{q.additions}</span> <span className="text-destructive">−{q.deletions}</span> · {q.files} files
      </span>
      <CiStatus ci={q.ci} />
    </>
  );
  const action = (q: QueuePR) => {
    const nc = newCommitsSince[q.id];
    const a = nc ? { icon: History, label: "Follow-up" } : q.state === "reviewed" ? { icon: RotateCw, label: "Rerun" } : { icon: Play, label: "Review" };
    return (
      <Button size="sm" variant={q.state === "new" ? "default" : "outline"} onClick={() => onOpen(prefillFor(q))} aria-label={`${a.label} ${changeOf(q)}`}>
        <a.icon /> {a.label}
      </Button>
    );
  };

  const columns: Column<QueuePR>[] = [
    {
      id: "title",
      header: "Change",
      sortValue: (q) => q.title,
      className: "w-full max-w-0",
      cell: (q) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <HostTile host={q.host} size="sm" />
          <div className="min-w-0 space-y-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium">{q.title}</span>
              {badges(q)}
            </div>
            <div className="flex min-w-0 items-center gap-x-3 truncate text-xs text-muted-foreground">
              <span className="font-mono">{changeOf(q)}</span>
              <span className="hidden items-center gap-x-3 @4xl:flex">{meta(q)}</span>
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "labels",
      header: "Labels",
      hideBelow: "@5xl",
      cell: (q) => (
        <div className="flex gap-1">
          {q.labels.map((l) => (
            <Badge key={l} variant="outline">
              <Tag /> {l}
            </Badge>
          ))}
        </div>
      ),
    },
    { id: "author", header: "Author", hideBelow: "@3xl", sortValue: (q) => q.author, className: "text-muted-foreground", cell: (q) => `@${q.author}` },
    // The mockup's times are words ("6 min ago"); the list is already newest first.
    { id: "updated", header: "Updated", hideBelow: "@xl", sortValue: (q) => all.indexOf(q), className: "whitespace-nowrap text-muted-foreground", cell: (q) => q.updated },
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: action },
  ];

  return (
    <section className="mb-8 space-y-3">
      <h2 className="flex items-center gap-1.5 text-sm font-medium">
        <Clock className="size-4 text-muted-foreground" /> Waiting for review <span className="text-muted-foreground">· {all.length}</span>
      </h2>
      <div className="flex flex-wrap items-center gap-2">
        <MultiSelectFilter label="Host" icon={Layers} options={hostOpts(countBy(all, (q) => q.host))} value={hosts} onChange={f.set("host")} />
        <MultiSelectFilter label="Repository" icon={FolderGit2} options={repoOpts} value={repoF} onChange={f.set("repo")} />
        <MultiSelectFilter label="Author" icon={UserRound} options={authorOpts} value={authors} onChange={f.set("author")} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={reset}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          <span className="text-xs text-muted-foreground tabular-nums">
            {shown.length} of {all.length}
          </span>
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>
      {shown.length === 0 ? (
        <NoMatch what="changes" onReset={reset} />
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Waiting for review" rows={shown} columns={columns} rowId={(q) => q.id} rowLabel={changeOf} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((q) => {
            const on = selected.has(q.id);
            return (
              <Card key={q.id} size="sm" className={cn(on && "border-primary ring-1 ring-primary/30")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2.5">
                    <CardCheck checked={on} onChange={(v) => toggle(q.id, v)} label={changeOf(q)} />
                    <HostTile host={q.host} size="sm" />
                    <span className="truncate">{q.title}</span>
                  </CardTitle>
                  <CardDescription className="truncate font-mono text-xs">{changeOf(q)}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    {badges(q)}
                    <span>@{q.author}</span>
                    <span>{q.updated}</span>
                    {meta(q)}
                  </div>
                  <div className="flex justify-end">{action(q)}</div>
                </CardContent>
              </Card>
            );
          })}
        </CardGrid>
      )}
      <BulkBar count={picked.length} onClear={() => setSelected(new Set())}>
        <Button
          size="sm"
          variant="outline"
          className="h-7 rounded-full"
          disabled={picked.every((q) => q.draft)}
          onClick={() => {
            toast(`New bundle review of ${countOf(picked.filter((q) => !q.draft).length, "change")}`);
            onOpen();
            setSelected(new Set());
          }}
        >
          <Play /> Review together
        </Button>
      </BulkBar>
    </section>
  );
}

function CiStatus({ ci }: { ci: "pass" | "fail" | "running" }) {
  if (ci === "pass") return <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400"><CircleCheck className="size-3" /> CI</span>;
  if (ci === "fail") return <span className="inline-flex items-center gap-1 text-destructive"><CircleX className="size-3" /> CI</span>;
  return <span className="inline-flex items-center gap-1"><LoaderCircle className="size-3 animate-spin" /> CI</span>;
}

const laneState: Record<RunState, { icon: LucideIcon; className: string; spin?: boolean }> = {
  queued: { icon: Clock, className: "bg-muted text-muted-foreground" },
  waiting: { icon: Hourglass, className: "bg-muted text-muted-foreground" },
  running: { icon: LoaderCircle, className: "bg-sky-500/15 text-sky-700 dark:text-sky-400", spin: true },
  done: { icon: CircleCheck, className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
  failed: { icon: CircleX, className: "bg-destructive/10 text-destructive dark:bg-destructive/20" },
};

/** Run state as icon + colour + text (kit's RunStateBadge without the icon). */
function LaneStateBadge({ state }: { state: RunState }) {
  const s = laneState[state];
  return (
    <Badge className={cn("capitalize", s.className)}>
      <s.icon aria-hidden className={cn(s.spin && "animate-spin")} /> {state}
    </Badge>
  );
}

/** Nudges running lanes forward so the mockup feels live. */
function useLiveLanes(lanes: Lane[]) {
  const [state, setState] = useState(lanes);
  useEffect(() => {
    const t = setInterval(() => {
      setState((ls) => ls.map((l) => (l.state === "running" ? { ...l, progress: l.progress >= 96 ? 40 + Math.round(Math.random() * 20) : l.progress + Math.round(Math.random() * 4) } : l)));
    }, 900);
    return () => clearInterval(t);
  }, []);
  return state;
}

function RunningCard({ run }: { run: RunningReview }) {
  const { href } = useNav();
  const lanes = useLiveLanes(run.lanes);
  const cost = Number(run.cost.slice(1));
  const budget = Number(run.budget.slice(1));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          <HostTile host={run.host} size="sm" />
          <a href={href("review")} className="truncate hover:underline">
            {run.title}
          </a>
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-mono">
            {run.repo}
            {run.ref}
          </span>
          <Badge variant="secondary">
            <Workflow /> {run.group}
          </Badge>
          <span>{run.startedBy}</span>
          <span>{run.elapsed}</span>
        </CardDescription>
        <CardAction>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="sm" onClick={() => toast.info("Run stopped", { description: `${run.repo}${run.ref} · findings so far are kept` })}>
                <CircleStop /> Stop
              </Button>
            </TooltipTrigger>
            <TooltipContent>Stop the run and keep findings so far</TooltipContent>
          </Tooltip>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center gap-3 text-xs">
          <span className="w-24 shrink-0 text-muted-foreground">Budget</span>
          <Meter value={cost} max={budget} />
          <span className="shrink-0 font-mono">
            {run.cost} / {run.budget}
          </span>
        </div>
        <div className="divide-y rounded-lg border">
          {lanes.map((l, i) => (
            <div key={i} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5 px-3 py-2 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto]">
              <div className="flex min-w-0 items-center gap-2">
                <Bot className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate text-sm font-medium">{l.agent}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">{taskMeta[l.task].label}</span>
              </div>
              <div className="col-span-2 row-start-2 min-w-0 space-y-1 sm:col-span-1 sm:row-start-auto">
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full transition-[width] duration-700 ${l.state === "failed" ? "bg-destructive" : l.state === "done" ? "bg-emerald-500" : l.state === "running" ? "bg-sky-500" : "bg-transparent"}`}
                    style={{ width: `${l.progress}%` }}
                  />
                </div>
                <div className="truncate font-mono text-[11px] text-muted-foreground">{l.last}</div>
              </div>
              <div className="flex items-center gap-2 justify-self-end">
                {l.findings > 0 && <span className="text-xs text-muted-foreground">{l.findings} found</span>}
                <span className="hidden w-12 text-right font-mono text-[11px] text-muted-foreground sm:inline">{l.tokens}</span>
                <LaneStateBadge state={l.state} />
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function Counts({ r }: { r: RecentReview }) {
  return (
    <span className="inline-flex items-center gap-2">
      {severities.map((s) => (
        <span key={s} className={`inline-flex items-center gap-1 font-mono text-xs ${r.counts[s] ? "" : "opacity-30"}`} title={`${r.counts[s]} ${s}`}>
          <SeverityIcon severity={s} className="size-3" />
          {r.counts[s]}
          <span className="sr-only"> {s}</span>
        </span>
      ))}
    </span>
  );
}

const statusMeta: Record<RecentReview["status"], { className: string; icon: LucideIcon; tone: string }> = {
  posted: { className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400", icon: Send, tone: "text-emerald-600 dark:text-emerald-400" },
  "ready to post": { className: "bg-sky-500/15 text-sky-700 dark:text-sky-400", icon: Clock, tone: "text-sky-600 dark:text-sky-400" },
  "review only": { className: "bg-muted text-muted-foreground", icon: Eye, tone: "text-muted-foreground" },
  failed: { className: "bg-destructive/10 text-destructive", icon: CircleX, tone: "text-destructive" },
  "post blocked": { className: "bg-destructive/10 text-destructive", icon: Ban, tone: "text-destructive" },
};
const STATUSES = Object.keys(statusMeta) as RecentReview["status"][];
const total = (r: RecentReview) => severities.reduce((n, s) => n + r.counts[s], 0);

function StatusBadge({ status }: { status: RecentReview["status"] }) {
  const st = statusMeta[status];
  return (
    <Badge className={`capitalize ${st.className}`}>
      <st.icon /> {status}
    </Badge>
  );
}

function Recent() {
  const { go, href } = useNav();
  const f = useFilters();
  const [q, setQ] = useState("");
  const [view, setView] = useViewMode("queue-results", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "finished", dir: "asc" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const outcomes = f.get("outcome");
  const groups = f.get("group");
  const hosts = f.get("run_host");
  const needle = q.trim().toLowerCase();
  const shown = recent.filter(
    (r) =>
      (!outcomes.length || outcomes.includes(r.status)) &&
      (!groups.length || groups.includes(r.group)) &&
      (!hosts.length || hosts.includes(r.host)) &&
      (!needle || `${r.title} ${r.repo}${r.ref}`.toLowerCase().includes(needle)),
  );
  const picked = shown.filter((r) => selected.has(r.id));
  const toggle = (id: string, on: boolean) => setSelected((s) => (on ? new Set(s).add(id) : new Set([...s].filter((x) => x !== id))));
  const filtered = !!(needle || outcomes.length || groups.length || hosts.length);
  const reset = () => {
    setQ("");
    f.clear(["outcome", "group", "run_host"]);
  };

  const statusCount = countBy(recent, (r) => r.status);
  const statusOpts: FilterOption[] = STATUSES.map((s) => {
    const M = statusMeta[s];
    return { value: s, label: s[0]!.toUpperCase() + s.slice(1), icon: <M.icon className={M.tone} />, count: statusCount.get(s) ?? 0 };
  });
  const groupOpts: FilterOption[] = [...countBy(recent, (r) => r.group)].map(([g, n]) => ({ value: g, label: g, icon: <Workflow />, count: n }));

  const columns: Column<RecentReview>[] = [
    {
      id: "change",
      header: "Change",
      sortValue: (r) => r.title,
      className: "w-full max-w-0",
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <HostTile host={r.host} size="sm" />
          <div className="min-w-0">
            <div className="truncate font-medium">{r.title}</div>
            <div className="truncate font-mono text-xs text-muted-foreground">
              {r.repo}
              {/^[#!]/.test(r.ref) ? r.ref : ` ${r.ref}`}
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "group",
      header: "Group",
      hideBelow: "@4xl",
      sortValue: (r) => r.group,
      cell: (r) => (
        <Badge variant="outline">
          <Workflow /> {r.group}
        </Badge>
      ),
    },
    { id: "findings", header: "Findings", sortValue: total, cell: (r) => <Counts r={r} /> },
    { id: "cost", header: "Cost", hideBelow: "@2xl", sortValue: (r) => Number.parseFloat(r.cost.slice(1)), className: "font-mono text-xs", cell: (r) => r.cost },
    { id: "status", header: "Status", hideBelow: "@xl", sortValue: (r) => STATUSES.indexOf(r.status), cell: (r) => <StatusBadge status={r.status} /> },
    // Already newest first in the mockup data.
    { id: "finished", header: "Finished", hideBelow: "@3xl", align: "right", sortValue: (r) => recent.indexOf(r), className: "whitespace-nowrap text-xs text-muted-foreground", cell: (r) => `${r.finished} · ${r.by}` },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-56">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search results" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search results" />
        </InputGroup>
        <MultiSelectFilter label="Status" icon={CircleCheck} options={statusOpts} value={outcomes} onChange={f.set("outcome")} />
        <MultiSelectFilter label="Group" icon={Workflow} options={groupOpts} value={groups} onChange={f.set("group")} />
        <MultiSelectFilter label="Host" icon={Layers} options={hostOpts(countBy(recent, (r) => r.host))} value={hosts} onChange={f.set("run_host")} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={reset}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          <span className="text-xs text-muted-foreground tabular-nums">
            {shown.length} of {recent.length}
          </span>
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {shown.length === 0 ? (
        <NoMatch what="results" onReset={reset} />
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Recent results" rows={shown} columns={columns} rowId={(r) => r.id} rowLabel={(r) => r.title} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} onRowClick={() => go("review")} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((r) => {
            const on = selected.has(r.id);
            return (
              <Card key={r.id} size="sm" className={cn("relative transition-colors hover:border-primary/40", on && "border-primary ring-1 ring-primary/30")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2.5">
                    <CardCheck checked={on} onChange={(v) => toggle(r.id, v)} label={r.title} className="relative z-10" />
                    <HostTile host={r.host} size="sm" />
                    <a href={href("review")} className="min-w-0 truncate after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
                      {r.title}
                    </a>
                  </CardTitle>
                  <CardDescription className="truncate font-mono text-xs">
                    {r.repo}
                    {/^[#!]/.test(r.ref) ? r.ref : ` ${r.ref}`}
                  </CardDescription>
                  <CardAction>
                    <StatusBadge status={r.status} />
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <Workflow className="size-3.5" /> {r.group}
                  </span>
                  <Counts r={r} />
                  <span className="font-mono">{r.cost}</span>
                  <span className="ml-auto">
                    {r.finished} · {r.by}
                  </span>
                </CardContent>
              </Card>
            );
          })}
        </CardGrid>
      )}

      <BulkBar count={picked.length} onClear={() => setSelected(new Set())}>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" onClick={() => setConfirm(true)}>
          <Trash2 /> Delete
        </Button>
      </BulkBar>
      <ConfirmBulk
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete ${countOf(picked.length, "review")}?`}
        confirm="Delete"
        onConfirm={() => {
          toast.success(`Deleted ${countOf(picked.length, "review")}`);
          setSelected(new Set());
        }}
      >
        {picked.length === 1 ? "The review and its findings are" : "These reviews and their findings are"} removed from corev. Comments already posted stay on the host.
      </ConfirmBulk>
    </>
  );
}
