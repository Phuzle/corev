import { CircleCheck, CircleStop, CircleX, GitBranch, LoaderCircle, Play, Plus, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type HostId, hostMeta, type Lane, queue, recent, type RecentReview, running, type RunningReview, severities, taskMeta } from "../data";
import { HostTile, Meter, PageHeader, RunStateBadge, severityDot } from "../kit";
import { useNav } from "../lib/nav";
import { NewReviewDialog } from "./new-review-dialog";

export default function Queue() {
  return <QueueScreen />;
}

export function QueueScreen({ openNewReview = false, attachedSkill }: { openNewReview?: boolean; attachedSkill?: string }) {
  const [dialog, setDialog] = useState(openNewReview);
  const [host, setHost] = useState<"all" | HostId>("all");
  const hosts = [...new Set(queue.map((q) => q.host))];
  const shown = queue.filter((q) => host === "all" || q.host === host);

  return (
    <>
      <PageHeader
        title="Queue"
        description="Changes waiting for review on every connected host, what's running now, and recent results."
        actions={
          <>
            <Button variant="outline" onClick={() => toast("Checked 6 hosts", { description: "2 new pull requests since 14:00" })}>
              <RefreshCw /> Refresh
            </Button>
            <Button onClick={() => setDialog(true)}>
              <Plus /> New review
            </Button>
          </>
        }
      />

      <section className="mb-8 space-y-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-medium">Running</h2>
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
          <h2 className="text-sm font-medium">
            Waiting for review <span className="text-muted-foreground">· {queue.length}</span>
          </h2>
          <div className="-mx-1 overflow-x-auto px-1">
            <ToggleGroup type="single" size="sm" variant="outline" value={host} onValueChange={(v) => v && setHost(v as typeof host)}>
              <ToggleGroupItem value="all">All</ToggleGroupItem>
              {hosts.map((h) => (
                <ToggleGroupItem key={h} value={h} aria-label={hostMeta[h].name}>
                  {hostMeta[h].name.split(" ")[0]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        </div>
        <Card className="py-0">
          <ul className="divide-y">
            {shown.map((q) => (
              <li key={q.id} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:p-4">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <HostTile host={q.host} />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="truncate font-medium">{q.title}</span>
                      {q.draft && <Badge variant="outline">Draft</Badge>}
                      {q.state === "changed since review" && <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">Changed since review</Badge>}
                      {q.state === "reviewed" && <Badge variant="secondary">Reviewed</Badge>}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="font-mono">
                        {q.repo}
                        {q.ref}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <GitBranch className="size-3" />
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
                      {l}
                    </Badge>
                  ))}
                  <Button size="sm" variant={q.state === "reviewed" ? "outline" : "default"} onClick={() => setDialog(true)}>
                    <Play /> {q.state === "reviewed" ? "Re-run" : "Review"}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">Recent results</h2>
        <RecentTable />
      </section>

      <NewReviewDialog open={dialog} onOpenChange={setDialog} attachedSkill={attachedSkill} />
    </>
  );
}

function CiStatus({ ci }: { ci: "pass" | "fail" | "running" }) {
  if (ci === "pass") return <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400"><CircleCheck className="size-3" /> CI</span>;
  if (ci === "fail") return <span className="inline-flex items-center gap-1 text-destructive"><CircleX className="size-3" /> CI</span>;
  return <span className="inline-flex items-center gap-1"><LoaderCircle className="size-3 animate-spin" /> CI</span>;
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
  const { go } = useNav();
  const lanes = useLiveLanes(run.lanes);
  const cost = Number(run.cost.slice(1));
  const budget = Number(run.budget.slice(1));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          <HostTile host={run.host} size="sm" />
          <a href="#" onClick={(e) => (e.preventDefault(), go("review"))} className="truncate hover:underline">
            {run.title}
          </a>
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-mono">
            {run.repo}
            {run.ref}
          </span>
          <Badge variant="secondary">{run.group}</Badge>
          <span>{run.startedBy}</span>
          <span>{run.elapsed}</span>
        </CardDescription>
        <CardAction>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="sm" onClick={() => toast("Run stopped", { description: `${run.repo}${run.ref} · findings so far are kept` })}>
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
                <RunStateBadge state={l.state} />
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
          <span className={`size-2 rounded-full ${severityDot(s)}`} />
          {r.counts[s]}
        </span>
      ))}
    </span>
  );
}

const statusClass: Record<RecentReview["status"], string> = {
  posted: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  "ready to post": "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  "review only": "bg-muted text-muted-foreground",
  failed: "bg-destructive/10 text-destructive",
  "post blocked": "bg-destructive/10 text-destructive",
};

function RecentTable() {
  const { go } = useNav();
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
          {recent.map((r) => (
            <TableRow key={r.id} className="cursor-pointer" onClick={() => go("review")}>
              <TableCell className="max-w-0 pl-4">
                <div className="flex items-center gap-2">
                  <HostTile host={r.host} size="sm" />
                  <div className="min-w-0">
                    <div className="truncate font-medium">{r.title}</div>
                    <div className="truncate font-mono text-xs text-muted-foreground">
                      {r.repo}
                      {r.ref}
                    </div>
                  </div>
                </div>
              </TableCell>
              <TableCell className="hidden lg:table-cell">
                <Badge variant="outline">{r.group}</Badge>
              </TableCell>
              <TableCell>
                <Counts r={r} />
              </TableCell>
              <TableCell className="hidden font-mono text-xs md:table-cell">{r.cost}</TableCell>
              <TableCell className="hidden sm:table-cell">
                <Badge className={`capitalize ${statusClass[r.status]}`}>{r.status}</Badge>
              </TableCell>
              <TableCell className="hidden pr-4 text-right text-xs text-muted-foreground xl:table-cell">
                {r.finished} · {r.by}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}
