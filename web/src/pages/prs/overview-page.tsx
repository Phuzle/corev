// Overview: what needs you, reviews asked of you, waiting on others, merged this week, PR
// groups in progress and every repository at a glance. Mockup: mockups/screens/prs-overview.tsx.
import type { PrListResponse, PrOverviewResponse, RepoGlance } from "@shared/prs";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, CircleAlert, Eye, EyeOff, FolderGit2, GitBranch, GitMerge, GitPullRequest, Hourglass, Info, Layers, type LucideIcon, Play, RefreshCw, Users } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { type Column, DataTable } from "@/components/data/data-table";
import { BulkBar } from "@/components/data/view-toggle";
import { HostIcon, PageHeader } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAccess } from "@/lib/can";
import { api, useWsQuery, wsPath } from "@/lib/client";
import { Confirm } from "./dialogs";
import { gapsByHost, hiddenText, hostForRef, hostName, nextMeta, plural, type PrsSearch, repoTail, reviewEach, usePrOverview, useRefresh, useWs } from "./lib";
import { Disabled, Help, LoadError, NextBadge, PrProvider, PrRow, Progress, RowsSkeleton, SourceErrors, useWriteWhy } from "./parts";

function repoColumns(ws: string, gaps: Map<string, string[]>): Column<RepoGlance>[] {
  const num = (id: "open" | "failing" | "awaiting" | "merged", header: string, danger?: boolean): Column<RepoGlance> => ({
    id,
    header,
    cell: (r) => <span className={cn("tabular-nums", danger && r[id] > 0 && "text-destructive")}>{r[id]}</span>,
    sortValue: (r) => r[id],
    align: "right",
  });
  return [
    {
      id: "repo",
      header: "Repository",
      cell: (r) => {
        const gap = gaps.get(r.host);
        return (
          <span className="inline-flex min-w-0 items-center gap-2">
            <Link to="/w/$ws/prs" params={{ ws }} search={{ repo: r.key, show: "all" }} className="inline-flex min-w-0 items-center gap-2 font-mono text-sm hover:underline">
              <HostIcon host={r.host} /> <span className="truncate">{r.repo}</span>
            </Link>
            {gap && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Info tabIndex={0} aria-label={`${hostName(r.host)} doesn't tell corev ${gap.join(" or ")}`} className="size-3.5 shrink-0 text-muted-foreground" />
                </TooltipTrigger>
                <TooltipContent className="max-w-64">
                  {hostName(r.host)} doesn't tell corev {gap.join(" or ")}.
                </TooltipContent>
              </Tooltip>
            )}
          </span>
        );
      },
      sortValue: (r) => r.repo,
      className: "max-w-0 w-full",
    },
    num("open", "Open"),
    num("failing", "CI failing", true),
    { ...num("awaiting", "Awaiting review"), hideBelow: "@xl" },
    { ...num("merged", "Merged (7d)"), hideBelow: "@xl" },
  ];
}

function ListCard({ title, icon: Icon, tone, to, total, empty, children }: { title: string; icon: LucideIcon; tone: string; to: PrsSearch; total: number; empty: string; children: ReactNode }) {
  const ws = useWs();
  return (
    <Card className="gap-0 py-0">
      <CardHeader className="border-b py-3">
        <CardTitle className="flex items-center gap-1.5 text-sm">
          <Icon className={cn("size-4", tone)} /> {title}
        </CardTitle>
        {total > 0 && (
          <CardAction>
            <Button size="sm" variant="ghost" asChild>
              <Link to="/w/$ws/prs" params={{ ws }} search={to}>
                All {total} <ArrowRight />
              </Link>
            </Button>
          </CardAction>
        )}
      </CardHeader>
      {total ? <ul className="divide-y">{children}</ul> : <p className="px-4 py-6 text-center text-sm text-muted-foreground">{empty}</p>}
    </Card>
  );
}

function OverviewSkeleton() {
  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i} className="gap-2 px-4 py-4">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-8 w-10" />
          </Card>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {[0, 1].map((i) => (
          <Card key={i} className="gap-0 py-0">
            <RowsSkeleton rows={3} />
          </Card>
        ))}
      </div>
    </>
  );
}

function Body({ ws, data }: { ws: string; data: PrOverviewResponse }) {
  const navigate = useNavigate();
  const writeWhy = useWriteWhy(ws);
  const gaps = useMemo(() => gapsByHost(data.gaps), [data.gaps]);
  const [repoSel, setRepoSel] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState<string[] | null>(null);
  const [starting, setStarting] = useState(false);
  const mineOpen = data.by_step.reduce((n, s) => n + s.count, 0);
  const maxStep = Math.max(1, ...data.by_step.map((x) => x.count));

  const tiles: { label: string; n: number; icon: LucideIcon; tone: string; to: PrsSearch; help: string }[] = [
    {
      label: "Needs you",
      n: data.needs_you.length,
      icon: CircleAlert,
      tone: "text-destructive",
      to: { next: "attention" },
      help: "Your open PRs whose next step is yours: conflicts, failing CI, requested changes, open threads, ready to merge or still a draft.",
    },
    { label: "Reviews asked of you", n: data.asked_of_you.length, icon: Eye, tone: "text-primary", to: { show: "asked" }, help: "Open PRs where someone asked you to review." },
    { label: "Waiting on others", n: data.waiting.length, icon: Hourglass, tone: "text-sky-600 dark:text-sky-400", to: { next: "waiting" }, help: "Your open PRs waiting for a reviewer or for CI." },
    {
      label: "Merged this week",
      n: data.merged_this_week.length,
      icon: GitMerge,
      tone: "text-violet-600 dark:text-violet-400",
      to: { state: "merged", updated: "7d" },
      help: "Your PRs merged in the last 7 days.",
    },
  ];

  // Every open PR in the picked repositories, from the list (corev's cache), one review each.
  const askReviews = async () => {
    setStarting(true);
    try {
      const list = await api<PrListResponse>(wsPath(ws, "/prs?state=open"));
      const refs = list.prs.filter((p) => repoSel.has(p.key)).map((p) => p.ref);
      if (!refs.length) toast.info("No open PRs in these repositories");
      else setAsking(refs);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setStarting(false);
    }
  };
  const startReviews = async (refs: string[]) => {
    const { started, failed } = await reviewEach(ws, refs);
    if (started.length)
      toast.success(`Started ${plural(started.length, "review")}`, {
        description: failed.length ? `Not started: ${failed.join("; ")}` : undefined,
        action: { label: "Open the queue", onClick: () => void navigate({ to: "/w/$ws", params: { ws } }) },
      });
    else toast.error(failed.join("; "));
    setRepoSel(new Set());
  };

  return (
    <PrProvider ws={ws} gaps={gaps}>
      <SourceErrors errors={data.errors} />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <Link key={t.label} to="/w/$ws/prs" params={{ ws }} search={t.to} className="group rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Card className="h-full gap-1 py-4 transition-colors group-hover:border-primary/40">
              <CardHeader className="px-4">
                <CardDescription className="flex items-center gap-1.5">
                  <t.icon className={cn("size-4 shrink-0", t.tone)} /> <span className="min-w-0">{t.label}</span>
                  <span className="hidden sm:inline-flex">
                    <Help>{t.help}</Help>
                  </span>
                </CardDescription>
              </CardHeader>
              <CardContent className="flex items-end justify-between px-4">
                <span className="text-3xl font-semibold tabular-nums">{t.n}</span>
                <ArrowRight className="size-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      <div className="mb-6 grid gap-4 xl:grid-cols-2">
        <ListCard title="Needs you" icon={CircleAlert} tone="text-destructive" to={{ next: "attention" }} total={data.needs_you.length} empty="Nothing needs you right now.">
          {data.needs_you.slice(0, 5).map((p) => (
            <PrRow key={p.ref} pr={p} />
          ))}
        </ListCard>
        <ListCard title="Reviews asked of you" icon={Eye} tone="text-primary" to={{ show: "asked" }} total={data.asked_of_you.length} empty="Nobody is waiting on your review.">
          {data.asked_of_you.slice(0, 5).map((p) => (
            <PrRow key={p.ref} pr={p} />
          ))}
        </ListCard>
      </div>

      <div className="mb-6 grid gap-4 xl:grid-cols-[1fr_1.4fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Where your PRs stand</CardTitle>
            <CardDescription>{mineOpen ? `Your ${plural(mineOpen, "open PR")} by next step.` : "You have no open PRs."}</CardDescription>
          </CardHeader>
          {mineOpen > 0 && (
            <CardContent className="space-y-2">
              {data.by_step.map(({ step, count }) => (
                <Link key={step} to="/w/$ws/prs" params={{ ws }} search={{ next: step }} className="grid grid-cols-[minmax(0,9.5rem)_1fr_2rem] items-center gap-3 rounded px-1 py-0.5 hover:bg-muted">
                  <NextBadge step={step} short className="max-w-full" />
                  <div className="h-2 overflow-hidden rounded-full bg-muted">
                    <div className={cn("h-full rounded-full", nextMeta[step].bar)} style={{ width: `${(count / maxStep) * 100}%` }} />
                  </div>
                  <span className="text-right text-sm tabular-nums">{count}</span>
                </Link>
              ))}
            </CardContent>
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5 text-sm">
              <Layers className="size-4 text-muted-foreground" /> PR groups in progress
            </CardTitle>
            <CardDescription>Changes that span repositories, until every PR has merged.</CardDescription>
            <CardAction>
              <Button size="sm" variant="ghost" asChild>
                <Link to="/w/$ws/pr-groups" params={{ ws }}>
                  All groups <ArrowRight />
                </Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-4">
            {data.groups.length === 0 && <p className="text-sm text-muted-foreground">No groups in progress. Group PRs from the Pull requests list, or take a suggestion on PR groups.</p>}
            {data.groups.map((g) => (
              <Link key={g.id} to="/w/$ws/pr-groups/$id" params={{ ws, id: g.id }} className="-m-2 block space-y-1.5 rounded-md p-2 hover:bg-muted/60">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 truncate font-medium">{g.name}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {g.progress.merged} of {g.progress.total} merged
                  </span>
                </div>
                <Progress merged={g.progress.merged} total={g.progress.total} />
                <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                  {g.left.map((l) => (
                    <span key={l.ref} className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <HostIcon host={hostForRef(l.ref, g.repos)} className="size-3" /> {repoTail(l.ref)}: <NextBadge step={l.next} short className="h-5 text-[11px]" />
                    </span>
                  ))}
                </div>
                {g.hidden > 0 && (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <EyeOff className="size-3.5" /> {hiddenText(g.hidden, "list")}
                  </p>
                )}
              </Link>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card className="gap-0 py-0">
        <CardHeader className="border-b py-3">
          <CardTitle className="text-sm">Repositories at a glance</CardTitle>
        </CardHeader>
        <DataTable
          label="Repositories"
          rows={data.repos}
          columns={repoColumns(ws, gaps)}
          rowId={(r) => r.key}
          selected={repoSel}
          onSelectedChange={setRepoSel}
          defaultSort={{ id: "failing", dir: "desc" }}
          empty="corev reads no repositories yet."
        />
      </Card>

      <BulkBar count={repoSel.size} onClear={() => setRepoSel(new Set())} noun={repoSel.size === 1 ? "repository" : "repositories"}>
        <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => void navigate({ to: "/w/$ws/prs", params: { ws }, search: { repo: [...repoSel].join(","), show: "all" } })}>
          <GitPullRequest /> Show their PRs
        </Button>
        <Disabled why={writeWhy}>
          <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!!writeWhy || starting} onClick={() => void askReviews()}>
            {starting ? <Spinner /> : <Play />} Review open PRs
          </Button>
        </Disabled>
      </BulkBar>

      <Confirm
        open={!!asking}
        onOpenChange={(o) => !o && setAsking(null)}
        title={`Start ${plural(asking?.length ?? 0, "review")}?`}
        action={
          <>
            <Play /> Start
          </>
        }
        onConfirm={() => asking && void startReviews(asking)}
      >
        <p>
          One corev review for each open PR in {repoSel.size === 1 ? "this repository" : `these ${repoSel.size} repositories`}, with the workspace's default agents and limits. Nothing is posted by
          itself.
        </p>
      </Confirm>
    </PrProvider>
  );
}

/** Enterprise: whose repositories the pages show, with the member's team names. */
function ScopeNote({ ws }: { ws: string }) {
  const { access } = useAccess(ws);
  // Every member may list the org's teams (the Teams page); only the names are used here.
  const teams = useWsQuery<{ id: string; name: string }[]>(ws, "/teams", { key: ["org", "teams"], enabled: !!access?.teams.length, staleTime: 60_000 });
  const names = (access?.teams ?? []).map((id) => teams.data?.find((t) => t.id === id)?.name).filter(Boolean);
  return (
    <p className="mb-4 flex items-center gap-1.5 text-xs text-muted-foreground">
      <Users className="size-3.5 shrink-0" />
      {!access || access.repos === null
        ? "Showing every repository the org's git host connections can read."
        : `Showing repositories your teams can read${names.length ? ` (${names.join(", ")})` : ""}. Accounts are the org's git host connections.`}
    </p>
  );
}

export default function OverviewPage() {
  const ws = useWs();
  const [drafts, setDrafts] = useState(true);
  const q = usePrOverview(ws, drafts);
  const refresh = useRefresh(ws);
  const { enterprise } = useAccess(ws);
  const nothing = q.data && !q.data.repos.length && !q.data.groups.length && !q.data.errors.length;

  return (
    <>
      <PageHeader
        title="Overview"
        description="Your pull requests on every connected host: what needs you, what you're asked to review, and what's on its way."
        actions={
          <>
            <ToggleGroup type="single" size="sm" variant="outline" value={drafts ? "show" : "hide"} onValueChange={(v) => v && setDrafts(v === "show")} aria-label="Drafts">
              <ToggleGroupItem value="show">With drafts</ToggleGroupItem>
              <ToggleGroupItem value="hide">No drafts</ToggleGroupItem>
            </ToggleGroup>
            <Button variant="outline" onClick={() => refresh.mutate()} disabled={refresh.isPending}>
              {refresh.isPending ? <Spinner /> : <RefreshCw />} Refresh
            </Button>
          </>
        }
      />

      {enterprise && <ScopeNote ws={ws} />}

      {q.isPending ? (
        <OverviewSkeleton />
      ) : q.isError ? (
        <LoadError what="your pull requests" error={q.error} retry={() => void q.refetch()} />
      ) : nothing ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <GitPullRequest />
            </EmptyMedia>
            <EmptyTitle>No pull requests yet</EmptyTitle>
            <EmptyDescription>corev reads PRs from your git host accounts and from the repositories on the Repositories page. Connect a host or add a repository to see them here.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row flex-wrap justify-center">
            <Button asChild>
              <Link to="/w/$ws/git-hosts" params={{ ws }}>
                <GitBranch /> Git hosts
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to="/w/$ws/repos" params={{ ws }}>
                <FolderGit2 /> Repositories
              </Link>
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <Body ws={ws} data={q.data} />
      )}
    </>
  );
}
