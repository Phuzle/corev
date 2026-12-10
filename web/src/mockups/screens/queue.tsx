import {
  Ban,
  Bot,
  CircleCheck,
  CircleDashed,
  CircleStop,
  CircleX,
  Clock,
  Eye,
  GitBranch,
  GitCommitHorizontal,
  History,
  Hourglass,
  ListChecks,
  LoaderCircle,
  type LucideIcon,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Send,
  Tag,
  Workflow,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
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

export default function Queue() {
  return <QueueScreen />;
}

export function QueueScreen({ openNewReview = false, attachedSkill, prefill }: { openNewReview?: boolean; attachedSkill?: string; prefill?: RunPrefill }) {
  const { href } = useNav();
  const [dialog, setDialog] = useState<{ open: boolean; prefill?: RunPrefill }>({ open: openNewReview, prefill });
  const [host, setHost] = useState<"all" | HostId>("all");
  const all = [payments482Queued, ...queue];
  const hosts = [...new Set(all.map((q) => q.host))];
  const shown = all.filter((q) => host === "all" || q.host === host);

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

      <section className="mb-8 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="flex items-center gap-1.5 text-sm font-medium">
            <Clock className="size-4 text-muted-foreground" /> Waiting for review <span className="text-muted-foreground">· {all.length}</span>
          </h2>
          <div className="-mx-1 overflow-x-auto px-1">
            <ToggleGroup type="single" size="sm" variant="outline" value={host} onValueChange={(v) => v && setHost(v as typeof host)}>
              <ToggleGroupItem value="all">All</ToggleGroupItem>
              {hosts.map((h) => (
                <Tooltip key={h}>
                  <TooltipTrigger asChild>
                    <ToggleGroupItem value={h} aria-label={hostMeta[h].name}>
                      <HostIcon host={h} /> <span className="hidden sm:inline">{hostMeta[h].name.split(" ")[0]}</span>
                    </ToggleGroupItem>
                  </TooltipTrigger>
                  <TooltipContent>{hostMeta[h].name}</TooltipContent>
                </Tooltip>
              ))}
            </ToggleGroup>
          </div>
        </div>
        <Card className="py-0">
          <ul className="divide-y">
            {shown.map((q) => {
              const nc = newCommitsSince[q.id];
              const action = nc ? { icon: History, label: "Follow-up" } : q.state === "reviewed" ? { icon: RotateCw, label: "Rerun" } : { icon: Play, label: "Review" };
              return (
                <li key={q.id} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:p-4">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <HostTile host={q.host} />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="min-w-0 truncate font-medium">{q.title}</span>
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
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span className="font-mono">{changeOf(q)}</span>
                        <span className="inline-flex min-w-0 items-center gap-1">
                          <GitBranch className="size-3 shrink-0" />
                          <span className="max-w-40 truncate">{q.branch}</span>
                        </span>
                        <span>@{q.author}</span>
                        <span>{q.updated}</span>
                        <span className="font-mono">
                          <span className="text-emerald-600 dark:text-emerald-400">+{q.additions}</span> <span className="text-destructive">−{q.deletions}</span> · {q.files} files
                        </span>
                        <CiStatus ci={q.ci} />
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pl-10 sm:pl-0">
                    {q.labels.map((l) => (
                      <Badge key={l} variant="outline" className="hidden md:inline-flex">
                        <Tag /> {l}
                      </Badge>
                    ))}
                    <Button size="sm" variant={q.state === "new" ? "default" : "outline"} onClick={() => setDialog({ open: true, prefill: prefillFor(q) })}>
                      <action.icon /> {action.label}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      </section>

      <section className="space-y-3">
        <h2 className="flex items-center gap-1.5 text-sm font-medium">
          <ListChecks className="size-4 text-muted-foreground" /> Recent results
        </h2>
        <RecentTable />
      </section>

      <NewReviewDialog open={dialog.open} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} attachedSkill={attachedSkill} prefill={dialog.prefill} />
    </>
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

const statusMeta: Record<RecentReview["status"], { className: string; icon: LucideIcon }> = {
  posted: { className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400", icon: Send },
  "ready to post": { className: "bg-sky-500/15 text-sky-700 dark:text-sky-400", icon: Clock },
  "review only": { className: "bg-muted text-muted-foreground", icon: Eye },
  failed: { className: "bg-destructive/10 text-destructive", icon: CircleX },
  "post blocked": { className: "bg-destructive/10 text-destructive", icon: Ban },
};

function RecentTable() {
  const { go, href } = useNav();
  return (
    <Card className="py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Change</TableHead>
            <TableHead className="hidden lg:table-cell">Group</TableHead>
            <TableHead>Findings</TableHead>
            <TableHead className="hidden md:table-cell">Cost</TableHead>
            <TableHead className="hidden sm:table-cell">Status</TableHead>
            <TableHead className="hidden xl:table-cell pr-4 text-right">Finished</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {recent.map((r) => {
            const st = statusMeta[r.status];
            return (
              <TableRow key={r.id} className="cursor-pointer" onClick={() => go("review")}>
                <TableCell className="max-w-0 pl-4">
                  <div className="flex items-center gap-2">
                    <HostTile host={r.host} size="sm" />
                    <div className="min-w-0">
                      <a href={href("review")} className="block truncate font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
                        {r.title}
                      </a>
                      <div className="truncate font-mono text-xs text-muted-foreground">
                        {r.repo}
                        {/^[#!]/.test(r.ref) ? r.ref : ` ${r.ref}`}
                      </div>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="hidden lg:table-cell">
                  <Badge variant="outline">
                    <Workflow /> {r.group}
                  </Badge>
                </TableCell>
                <TableCell>
                  <Counts r={r} />
                </TableCell>
                <TableCell className="hidden font-mono text-xs md:table-cell">{r.cost}</TableCell>
                <TableCell className="hidden sm:table-cell">
                  <Badge className={`capitalize ${st.className}`}>
                    <st.icon /> {r.status}
                  </Badge>
                </TableCell>
                <TableCell className="hidden pr-4 text-right text-xs text-muted-foreground xl:table-cell">
                  {r.finished} · {r.by}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}
