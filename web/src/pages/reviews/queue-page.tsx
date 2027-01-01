import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Need } from "@/lib/can-gate";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { cn } from "cn";
import {
  Ban,
  Bot,
  CircleCheck,
  CircleDashed,
  CircleStop,
  CircleX,
  Clock,
  ExternalLink,
  Eye,
  FilterX,
  FolderGit2,
  GitBranch,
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
  Trash2,
  UserRound,
  Workflow,
  Lock,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { Identity, ListInfo, ListItem } from "@shared/reviews";
import { useNewReview } from "@/app/new-review-context";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useBulk, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { type HostId, HostIcon, HostTile, hostMeta, Meter, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCan } from "@/lib/can";
import { ago, api, fmtTokens, qk, type Review, type ReviewSummary, shortRef, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { hostOf, isRunning } from "@/lib/refs";
import { QueueEmpty, SetupChecklist } from "./get-started-page";
import { laneName, lastActivity, mergeRuns, type Outcome, outcomeOf, plural, reviewTitle, runTokens, taskLabel, useAgentNames, useRunFeed, useRunFeedRecorder } from "./lib";
import { NodeStateBadge, OutcomeBadge } from "./parts";

export default function QueuePage() {
  const { ws } = useParams({ from: "/w/$ws" });
  const open = useNewReview();
  const qc = useQueryClient();
  const reviews = useWsQuery<ReviewSummary[]>(ws, "/reviews");
  useRunFeedRecorder();
  const running = reviews.data?.filter(isRunning) ?? [];
  const done = reviews.data?.filter((r) => !isRunning(r)) ?? [];
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    await qc.invalidateQueries({ queryKey: qk(ws, "list") });
    await qc.invalidateQueries({ queryKey: qk(ws, "reviews") });
    setRefreshing(false);
  };

  return (
    <>
      <PageHeader
        title="Queue"
        description="Changes waiting for review on every connected host, what's running now, and recent results. Nothing runs until you start it, and nothing is posted until you say so."
        actions={
          <>
            <Button variant="outline" onClick={() => void refresh()} disabled={refreshing}>
              <RefreshCw className={cn(refreshing && "motion-safe:animate-spin")} /> Refresh
            </Button>
            <Need ws={ws} perm="review.run">
              <Button onClick={() => open()}>
                <Plus /> New review
              </Button>
            </Need>
          </>
        }
      />

      {reviews.error && (
        <Alert variant="destructive" className="mb-6">
          <AlertTitle>Couldn't load reviews</AlertTitle>
          <AlertDescription>{reviews.error.message}</AlertDescription>
        </Alert>
      )}
      {reviews.data?.length === 0 && <SetupChecklist ws={ws} />}

      {/* Live runs stay full-width cards: each shows its agents' progress, which has no table form. */}
      {running.length > 0 && (
        <section className="mb-8 space-y-3" aria-labelledby="running-h">
          <div className="flex items-center gap-2">
            <h2 id="running-h" className="flex items-center gap-1.5 text-sm font-medium">
              <LoaderCircle className="size-4 text-muted-foreground" /> Running <span className="text-muted-foreground">· {running.length}</span>
            </h2>
            <span className="relative flex size-2" aria-hidden>
              <span className="absolute inline-flex size-full rounded-full bg-sky-500 opacity-60 motion-safe:animate-ping" />
              <span className="relative inline-flex size-2 rounded-full bg-sky-500" />
            </span>
            <span className="text-xs text-muted-foreground">live</span>
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            {running.map((r) => (
              <RunningCard key={r.id} ws={ws} summary={r} />
            ))}
          </div>
        </section>
      )}

      <Waiting ws={ws} reviews={reviews.data ?? []} />

      <section className="space-y-3" aria-labelledby="recent-h">
        <h2 id="recent-h" className="flex items-center gap-1.5 text-sm font-medium">
          <ListChecks className="size-4 text-muted-foreground" /> Recent results
        </h2>
        {reviews.isPending && <Skeleton className="h-40 w-full" />}
        {reviews.data?.length === 0 && <QueueEmpty ws={ws} />}
        {reviews.data && reviews.data.length > 0 && done.length === 0 && <p className="text-sm text-muted-foreground">Results show up here when a run finishes.</p>}
        {done.length > 0 && <Recent ws={ws} all={done} />}
      </section>
    </>
  );
}

// ───────────────────────── running ─────────────────────────

function RunningCard({ ws, summary }: { ws: string; summary: ReviewSummary }) {
  const q = useWsQuery<Review>(ws, `/reviews/${summary.id}`);
  const feed = useRunFeed(summary.id);
  const names = useAgentNames(ws);
  const r = q.data;
  const runs = mergeRuns(r?.runs, feed);
  const used = feed?.tokens ?? runs.reduce((n, x) => n + runTokens(x), 0);
  const budget = feed?.budget ?? r?.options?.budget_tokens ?? null;
  const cancel = useWsMutation(ws, () => api(wsPath(ws, `/reviews/${summary.id}/cancel`), { body: {} }), { invalidate: [["reviews"]], success: "Stopping the run. Findings so far are kept." });
  const ref = summary.refs[0] ?? "";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          <HostTile host={hostOf(ref)} size="sm" />
          <Link to="/w/$ws/reviews/$id" params={{ ws, id: summary.id }} className="truncate hover:underline">
            {reviewTitle(summary.title, summary.refs)}
          </Link>
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-mono">{summary.refs.length > 1 ? `${shortRef(ref)} +${summary.refs.length - 1}` : shortRef(ref)}</span>
          {summary.group && (
            <Badge variant="secondary">
              <Workflow /> {summary.group}
            </Badge>
          )}
          <span className="capitalize">{summary.state}</span>
          <span>started {ago(summary.created)}</span>
        </CardDescription>
        <CardAction>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
                {cancel.isPending ? <Spinner /> : <CircleStop />} Stop
              </Button>
            </TooltipTrigger>
            <TooltipContent>Stop the run and keep findings so far</TooltipContent>
          </Tooltip>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center gap-3 text-xs">
          <span className="w-16 shrink-0 text-muted-foreground">{budget ? "Budget" : "Tokens"}</span>
          {budget ? <Meter value={used} max={budget} /> : <div className="flex-1" />}
          <span className="shrink-0 font-mono" role="status">
            {fmtTokens(used)}
            {budget ? ` / ${fmtTokens(budget)}` : ""}
          </span>
        </div>
        {q.isPending && <Skeleton className="h-24 w-full" />}
        {r && runs.length === 0 && (
          <p className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm text-muted-foreground">
            <Spinner /> {summary.state === "queued" ? "Waiting for another review to finish" : "Fetching the changes and planning"}…
          </p>
        )}
        {runs.length > 0 && (
          <ul className="divide-y rounded-lg border">
            {runs.map((l) => (
              <li key={l.node} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5 px-3 py-2 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto]">
                <div className="flex min-w-0 items-center gap-2">
                  <Bot className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate text-sm font-medium">{laneName(names, l)}</span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">{taskLabel[l.task]}</span>
                </div>
                <div className="col-span-2 row-start-2 min-w-0 space-y-1 sm:col-span-1 sm:row-start-auto">
                  <div className="relative h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        "absolute inset-y-0 left-0 rounded-full",
                        l.state === "failed" ? "w-full bg-destructive" : l.state === "done" ? "w-full bg-emerald-500" : l.state === "running" ? "w-1/2 bg-sky-500 motion-safe:animate-pulse" : "w-0",
                      )}
                    />
                  </div>
                  <div className="truncate font-mono text-[11px] text-muted-foreground">{lastActivity(l, feed?.tools)}</div>
                </div>
                <div className="flex items-center gap-2 justify-self-end">
                  {l.findings > 0 && <span className="text-xs text-muted-foreground">{l.findings} found</span>}
                  <span className="hidden w-12 text-right font-mono text-[11px] text-muted-foreground sm:inline">{fmtTokens(runTokens(l))}</span>
                  <NodeStateBadge state={l.state} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

// ───────────────────────── shared ─────────────────────────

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

const hostOpts = (hosts: string[], count: Map<string, number>): FilterOption[] =>
  hosts.map((h) => ({ value: h, label: hostMeta[h as HostId]?.name ?? h, icon: <HostIcon host={h as HostId} />, count: count.get(h) ?? 0 }));

// ───────────────────────── waiting ─────────────────────────

function Waiting({ ws, reviews }: { ws: string; reviews: ReviewSummary[] }) {
  const open = useNewReview();
  const qc = useQueryClient();
  const can = useCan(ws);
  const lists = useWsQuery<ListInfo[]>(ws, "/lists", { staleTime: 5 * 60_000 });
  const identity = useWsQuery<Identity>(ws, "/identity", { staleTime: 60_000 });
  const workspace = useWsQuery<{ local_repos: string[] }>(ws, "", { key: ["workspace"], staleTime: 30_000 });
  const [hosts, setHosts] = useUrlList("host");
  const [repos, setRepos] = useUrlList("repo");
  const [authors, setAuthors] = useUrlList("author");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("queue-waiting", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "updated", dir: "desc" });
  const [picked, setPicked] = useState<Record<string, string>>({});

  const providers = (["github", "gitlab", "gitea", "bitbucket", "azure", "local"] as const).filter((p) => (p === "local" ? (workspace.data?.local_repos.length ?? 0) > 0 : !!identity.data?.[p]));
  const listsOf = (p: string) => lists.data?.filter((l) => l.provider === p) ?? [];
  // Every host's list is fetched, so the host filter's counts are real; the filter only hides rows.
  const chosen = providers.map((p) => ({ provider: p, list: picked[p] ?? listsOf(p)[0]?.id })).filter((x): x is { provider: (typeof providers)[number]; list: string } => !!x.list);
  const results = useQueries({
    queries: chosen.map((c) => ({
      queryKey: qk(ws, "list", c.provider, c.list),
      queryFn: ({ signal }: { signal: AbortSignal }) => api<ListItem[]>(wsPath(ws, `/list/${c.provider}/${encodeURIComponent(c.list)}`), { signal }),
      staleTime: 30_000,
    })),
  });
  const items = results.flatMap((r) => r.data ?? []);
  const errors = results.map((r, i) => r.error && { ...chosen[i]!, message: r.error.message }).filter(Boolean) as { provider: string; list: string; message: string }[];
  const loading = lists.isPending || identity.isPending || workspace.isPending || results.some((r) => r.isPending);

  const shown = items.filter((q) => (!hosts.length || hosts.includes(q.provider)) && (!repos.length || repos.includes(q.repo)) && (!authors.length || authors.includes(q.author)));
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((q) => q.ref));
  const chosenItems = shown.filter((q) => selected.has(q.ref));
  const filtered = !!(hosts.length || repos.length || authors.length);
  const resetFilters = () => clearUrl(["host", "repo", "author"]);
  // The list picker (e.g. "Review requested" or "Mine") applies to one host at a time.
  const one = hosts.length === 1 ? hosts[0] : providers.length === 1 ? providers[0] : null;

  const latestFor = (ref: string) => reviews.find((r) => r.refs.length === 1 && r.refs[0] === ref);
  const stateOf = (q: ListItem) => {
    const last = latestFor(q.ref);
    return { last, busy: !!last && isRunning(last) };
  };
  const rerun = async (ref: string, id: string) => {
    try {
      const r = await qc.fetchQuery({ queryKey: qk(ws, "reviews", id), queryFn: () => api<Review>(wsPath(ws, `/reviews/${id}`)) });
      open({ refs: [ref], options: r.options, from: id });
    } catch (e) {
      toast.error("Couldn't load the last run", { description: (e as Error).message });
    }
  };
  const reviewable = chosenItems.filter((q) => !q.draft && !stateOf(q).busy);
  const reviewAll = () => {
    open({ refs: reviewable.map((q) => q.ref) });
    clear();
  };

  const repoCount = countBy(items, (q) => q.repo);
  const repoOpts: FilterOption[] = [...repoCount].map(([r, n]) => {
    const h = items.find((q) => q.repo === r)!.provider as HostId;
    return { value: r, label: r, icon: <HostIcon host={h} />, hint: hostMeta[h]?.name, count: n };
  });
  const authorCount = countBy(items, (q) => q.author || null);
  const authorOpts: FilterOption[] = [...authorCount].map(([a, n]) => ({ value: a, label: `@${a}`, avatar: { initials: a.slice(0, 2).toUpperCase() }, count: n }));

  const actions = (q: ListItem) => {
    const { last, busy } = stateOf(q);
    return (
      <div className="flex items-center justify-end gap-1">
        {q.url && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button asChild size="icon-sm" variant="ghost">
                <a href={q.url} target="_blank" rel="noreferrer" aria-label={`Open ${shortRef(q.ref)} on ${hostMeta[hostOf(q.ref)].name}`}>
                  <ExternalLink />
                </a>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Open on {hostMeta[hostOf(q.ref)].name}</TooltipContent>
          </Tooltip>
        )}
        {last && !busy ? (
          <Need ws={ws} perm="review.run">
            <Button size="sm" variant="outline" onClick={() => void rerun(q.ref, last.id)} aria-label={`Rerun ${shortRef(q.ref)}`}>
              <RotateCw /> Rerun
            </Button>
          </Need>
        ) : (
          <Need ws={ws} perm="review.run">
            <Button size="sm" disabled={busy || q.draft} onClick={() => open({ refs: [q.ref] })} aria-label={`Review ${shortRef(q.ref)}`}>
              <Play /> Review
            </Button>
          </Need>
        )}
      </div>
    );
  };

  const badges = (q: ListItem) => {
    const { last, busy } = stateOf(q);
    return (
      <>
        {q.draft && q.provider !== "local" && (
          <Badge variant="outline">
            <CircleDashed /> Draft
          </Badge>
        )}
        {last && !busy && (
          <Badge variant="secondary" asChild>
            <Link to="/w/$ws/reviews/$id" params={{ ws, id: last.id }}>
              <CircleCheck /> Reviewed {ago(last.created)}
            </Link>
          </Badge>
        )}
        {busy && (
          <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-400">
            <LoaderCircle className="motion-safe:animate-spin" /> Running
          </Badge>
        )}
      </>
    );
  };
  const refText = (q: ListItem) => (q.provider === "local" ? q.repo : shortRef(q.ref));

  const columns: Column<ListItem>[] = [
    {
      id: "title",
      header: "Change",
      sortValue: (q) => q.title,
      className: "w-full max-w-0",
      cell: (q) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <HostTile host={hostOf(q.ref)} size="sm" />
          <div className="min-w-0 space-y-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium">{q.title}</span>
              {badges(q)}
            </div>
            <div className="truncate font-mono text-xs text-muted-foreground">{refText(q)}</div>
          </div>
        </div>
      ),
    },
    { id: "author", header: "Author", hideBelow: "@3xl", sortValue: (q) => q.author || null, className: "text-muted-foreground", cell: (q) => (q.author ? `@${q.author}` : "—") },
    { id: "updated", header: "Updated", hideBelow: "@xl", sortValue: (q) => +new Date(q.updated), className: "whitespace-nowrap text-muted-foreground", cell: (q) => ago(q.updated) },
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: actions },
  ];

  if (!providers.length && !loading) return null;

  return (
    <section className="mb-8 space-y-3" aria-labelledby="waiting-h">
      <h2 id="waiting-h" className="flex items-center gap-1.5 text-sm font-medium">
        <Clock className="size-4 text-muted-foreground" /> Waiting for review {!loading && <span className="text-muted-foreground">· {items.length}</span>}
      </h2>
      <div className="flex flex-wrap items-center gap-2">
        {providers.length > 1 && <MultiSelectFilter label="Host" icon={Layers} options={hostOpts([...providers], countBy(items, (q) => q.provider))} value={hosts} onChange={setHosts} />}
        <MultiSelectFilter label="Repository" icon={FolderGit2} options={repoOpts} value={repos} onChange={setRepos} />
        <MultiSelectFilter label="Author" icon={UserRound} options={authorOpts} value={authors} onChange={setAuthors} />
        {one && listsOf(one).length > 1 && (
          <Select value={picked[one] ?? listsOf(one)[0]!.id} onValueChange={(v) => setPicked((p) => ({ ...p, [one]: v }))}>
            <SelectTrigger size="sm" className="w-44" aria-label={`${hostMeta[one as HostId].name} list`}>
              <HostIcon host={one as HostId} />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {listsOf(one).map((l) => (
                <SelectItem key={l.id} value={l.id}>
                  {l.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          {!loading && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {shown.length} of {items.length}
            </span>
          )}
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>
      {errors
        .filter((e) => !hosts.length || hosts.includes(e.provider))
        .map((e) => (
          <Alert key={`${e.provider}/${e.list}`} variant="destructive">
            <AlertTitle>Couldn't load {hostMeta[e.provider as HostId]?.name ?? e.provider}</AlertTitle>
            <AlertDescription>{e.message}</AlertDescription>
          </Alert>
        ))}
      {loading ? (
        <Skeleton className="h-32 w-full" />
      ) : items.length === 0 ? (
        errors.length === 0 && <p className="rounded-lg border p-4 text-sm text-muted-foreground">Nothing is waiting. New pull requests show up here; paste any link in New review to start one now.</p>
      ) : shown.length === 0 ? (
        <NoMatch what="changes" onReset={resetFilters} />
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Waiting for review" rows={shown} columns={columns} rowId={(q) => q.ref} rowLabel={(q) => refText(q)} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((q) => {
            const on = selected.has(q.ref);
            return (
              <Card key={q.ref} size="sm" className={cn(on && "border-primary ring-1 ring-primary/30")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2.5">
                    <CardCheck checked={on} onChange={(v) => toggle(q.ref, v)} label={refText(q)} />
                    <HostTile host={hostOf(q.ref)} size="sm" />
                    <span className="truncate">{q.title}</span>
                  </CardTitle>
                  <CardDescription className="truncate font-mono text-xs">{refText(q)}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {badges(q)}
                    {q.author && <span>@{q.author}</span>}
                    <span>{ago(q.updated)}</span>
                  </div>
                  {actions(q)}
                </CardContent>
              </Card>
            );
          })}
        </CardGrid>
      )}

      <BulkBar count={chosenItems.length} onClear={clear}>
        {can("review.run") && (
          <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!reviewable.length} onClick={reviewAll}>
            <Play /> Review together{reviewable.length < chosenItems.length ? ` (${reviewable.length})` : ""}
          </Button>
        )}
      </BulkBar>
    </section>
  );
}

// ───────────────────────── recent ─────────────────────────

const outcomeIcon: Record<Outcome, { icon: LucideIcon; tone: string }> = {
  running: { icon: LoaderCircle, tone: "text-sky-600 dark:text-sky-400" },
  posted: { icon: Send, tone: "text-emerald-600 dark:text-emerald-400" },
  "ready to post": { icon: Clock, tone: "text-sky-600 dark:text-sky-400" },
  "review only": { icon: Eye, tone: "text-muted-foreground" },
  failed: { icon: CircleX, tone: "text-destructive" },
  cancelled: { icon: Ban, tone: "text-muted-foreground" },
};
const OUTCOMES: Outcome[] = ["ready to post", "posted", "review only", "failed", "cancelled"];
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

function Recent({ ws, all }: { ws: string; all: ReviewSummary[] }) {
  const identity = useWsQuery<Identity>(ws, "/identity", { staleTime: 60_000 });
  const navigate = useNavigate();
  const can = useCan(ws);
  const bulk = useBulk(ws);
  const [query, setQuery] = useState("");
  const [outcomes, setOutcomes] = useUrlList("outcome");
  const [groups, setGroups] = useUrlList("group");
  const [hosts, setHosts] = useUrlList("run_host");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("queue-results", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "started", dir: "desc" });
  const [confirmDelete, setConfirmDelete] = useState(false);

  const outcome = (r: ReviewSummary) => outcomeOf(r, identity.data ?? {});
  const hostOfReview = (r: ReviewSummary) => hostOf(r.refs[0] ?? "");
  const title = (r: ReviewSummary) => reviewTitle(r.title, r.refs);
  const q = query.trim().toLowerCase();
  const shown = all.filter(
    (r) =>
      (!outcomes.length || outcomes.includes(outcome(r))) &&
      (!groups.length || groups.includes(r.group ?? "")) &&
      (!hosts.length || hosts.includes(hostOfReview(r))) &&
      (!q || `${title(r)} ${r.refs.join(" ")}`.toLowerCase().includes(q)),
  );
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((r) => r.id));
  const picked = shown.filter((r) => selected.has(r.id));
  const filtered = !!(q || outcomes.length || groups.length || hosts.length);
  const resetFilters = () => {
    setQuery("");
    clearUrl(["outcome", "group", "run_host"]);
  };
  const openReview = (r: ReviewSummary) => void navigate({ to: "/w/$ws/reviews/$id", params: { ws, id: r.id } });
  const deleteAll = () =>
    void bulk
      .run(picked, (r) => api(wsPath(ws, `/reviews/${r.id}`), { method: "DELETE" }), { done: (n) => `Deleted ${countOf(n, "review")}`, invalidate: [["reviews"]], name: title })
      .then(clear);

  const outcomeCount = countBy(all, outcome);
  const outcomeOpts: FilterOption[] = OUTCOMES.map((o) => {
    const M = outcomeIcon[o];
    return { value: o, label: cap(o), icon: <M.icon className={M.tone} />, count: outcomeCount.get(o) ?? 0 };
  });
  const groupCount = countBy(all, (r) => r.group ?? "");
  const groupOpts: FilterOption[] = [...groupCount].map(([g, n]) => ({ value: g, label: g || "Single agent", icon: g ? <Workflow /> : <Bot />, count: n }));
  const hostCount = countBy(all, hostOfReview);

  const columns: Column<ReviewSummary>[] = [
    {
      id: "change",
      header: "Change",
      sortValue: title,
      className: "w-full max-w-0",
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <HostTile host={hostOfReview(r)} size="sm" />
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-1.5 font-medium">
              <span className="truncate">{title(r)}</span>
              {r.private && (
                <span className="inline-flex shrink-0 items-center gap-1 text-xs font-normal text-muted-foreground">
                  <Lock className="size-3" /> Only you
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 truncate font-mono text-xs text-muted-foreground">
              {r.refs.length > 1 ? (
                <>
                  <Layers className="size-3 shrink-0" /> bundle of {r.refs.length}
                </>
              ) : (
                <>
                  <GitBranch className="size-3 shrink-0" /> {shortRef(r.refs[0] ?? "")}
                </>
              )}
            </div>
          </div>
        </div>
      ),
    },
    {
      id: "group",
      header: "Group",
      hideBelow: "@4xl",
      sortValue: (r) => r.group ?? "",
      cell: (r) =>
        r.group ? (
          <Badge variant="outline">
            <Workflow /> {r.group}
          </Badge>
        ) : (
          <span className="text-xs text-muted-foreground">single agent</span>
        ),
    },
    { id: "findings", header: "Findings", sortValue: (r) => (r.state === "done" ? r.findings : null), className: "font-mono text-xs", cell: (r) => (r.state === "done" ? plural(r.findings, "finding") : "—") },
    { id: "tokens", header: "Tokens", hideBelow: "@2xl", sortValue: (r) => r.tokens, className: "font-mono text-xs", cell: (r) => fmtTokens(r.tokens) },
    { id: "status", header: "Status", hideBelow: "@xl", sortValue: (r) => OUTCOMES.indexOf(outcome(r)), cell: (r) => <OutcomeBadge outcome={outcome(r)} /> },
    { id: "started", header: "Started", hideBelow: "@3xl", align: "right", sortValue: (r) => r.created, className: "whitespace-nowrap text-xs text-muted-foreground", cell: (r) => ago(r.created) },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-56">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search results" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search results" />
        </InputGroup>
        <MultiSelectFilter label="Status" icon={CircleCheck} options={outcomeOpts} value={outcomes} onChange={setOutcomes} />
        <MultiSelectFilter label="Group" icon={Workflow} options={groupOpts} value={groups} onChange={setGroups} />
        {hostCount.size > 1 && <MultiSelectFilter label="Host" icon={Layers} options={hostOpts([...hostCount.keys()], hostCount)} value={hosts} onChange={setHosts} />}
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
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
        <NoMatch what="results" onReset={resetFilters} />
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Recent results" rows={shown} columns={columns} rowId={(r) => r.id} rowLabel={title} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} onRowClick={openReview} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((r) => {
            const on = selected.has(r.id);
            return (
              <Card key={r.id} size="sm" className={cn("relative transition-colors hover:border-primary/40", on && "border-primary ring-1 ring-primary/30")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2.5">
                    <CardCheck checked={on} onChange={(v) => toggle(r.id, v)} label={title(r)} className="relative z-10" />
                    <HostTile host={hostOfReview(r)} size="sm" />
                    <Link to="/w/$ws/reviews/$id" params={{ ws, id: r.id }} className="min-w-0 truncate after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
                      {title(r)}
                    </Link>
                  </CardTitle>
                  <CardDescription className="truncate font-mono text-xs">{r.refs.length > 1 ? `bundle of ${r.refs.length}` : shortRef(r.refs[0] ?? "")}</CardDescription>
                  <CardAction>
                    <OutcomeBadge outcome={outcome(r)} />
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1">
                    {r.group ? <Workflow className="size-3.5" /> : <Bot className="size-3.5" />} {r.group ?? "single agent"}
                  </span>
                  <span className="font-mono">{r.state === "done" ? plural(r.findings, "finding") : "—"}</span>
                  <span className="font-mono">{fmtTokens(r.tokens)} tokens</span>
                  <span className="ml-auto">{ago(r.created)}</span>
                </CardContent>
              </Card>
            );
          })}
        </CardGrid>
      )}

      <BulkBar count={picked.length} onClear={clear}>
        {can("repos.manage") && (
          <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={bulk.pending} onClick={() => setConfirmDelete(true)}>
            {bulk.pending ? <Spinner /> : <Trash2 />} Delete
          </Button>
        )}
      </BulkBar>
      <ConfirmBulk open={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete ${countOf(picked.length, "review")}?`} confirm="Delete" onConfirm={deleteAll}>
        {picked.length === 1 ? "The review and its findings are" : "These reviews and their findings are"} removed from corev. Comments already posted stay on the host. Later runs of {picked.length === 1 ? "this change" : "these changes"} can't build on {picked.length === 1 ? "it" : "them"}.
      </ConfirmBulk>
    </>
  );
}
