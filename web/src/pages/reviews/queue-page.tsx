import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Need } from "@/lib/can-gate";
import { Link, useParams } from "@tanstack/react-router";
import { cn } from "cn";
import { Bot, CircleCheck, CircleDashed, CircleStop, Clock, ExternalLink, GitBranch, Layers, ListChecks, LoaderCircle, Play, Plus, RefreshCw, RotateCw, Workflow } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { Identity, ListInfo, ListItem } from "@shared/reviews";
import { useNewReview } from "@/app/new-review-context";
import { type HostId, HostIcon, HostTile, hostMeta, Meter, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ago, api, fmtTokens, qk, type Review, type ReviewSummary, shortRef, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { hostOf, isRunning } from "@/lib/refs";
import { QueueEmpty, SetupChecklist } from "./get-started-page";
import { laneName, lastActivity, mergeRuns, outcomeOf, plural, reviewTitle, runTokens, taskLabel, useAgentNames, useRunFeed, useRunFeedRecorder } from "./lib";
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
        {done.length > 0 && <RecentTable ws={ws} rows={done.slice(0, 20)} />}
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

// ───────────────────────── waiting ─────────────────────────

type HostFilter = "all" | ListItem["provider"];

function Waiting({ ws, reviews }: { ws: string; reviews: ReviewSummary[] }) {
  const open = useNewReview();
  const qc = useQueryClient();
  const lists = useWsQuery<ListInfo[]>(ws, "/lists", { staleTime: 5 * 60_000 });
  const identity = useWsQuery<Identity>(ws, "/identity", { staleTime: 60_000 });
  const workspace = useWsQuery<{ local_repos: string[] }>(ws, "", { key: ["workspace"], staleTime: 30_000 });
  const [host, setHost] = useState<HostFilter>("all");
  const [picked, setPicked] = useState<Record<string, string>>({});

  const providers = (["github", "gitlab", "gitea", "bitbucket", "azure", "local"] as const).filter((p) => (p === "local" ? (workspace.data?.local_repos.length ?? 0) > 0 : !!identity.data?.[p]));
  const listsOf = (p: string) => lists.data?.filter((l) => l.provider === p) ?? [];
  const chosen = providers.filter((p) => host === "all" || host === p).map((p) => ({ provider: p, list: picked[p] ?? listsOf(p)[0]?.id })).filter((x): x is { provider: (typeof providers)[number]; list: string } => !!x.list);
  const results = useQueries({
    queries: chosen.map((c) => ({
      queryKey: qk(ws, "list", c.provider, c.list),
      queryFn: ({ signal }: { signal: AbortSignal }) => api<ListItem[]>(wsPath(ws, `/list/${c.provider}/${encodeURIComponent(c.list)}`), { signal }),
      staleTime: 30_000,
    })),
  });
  const items = results
    .flatMap((r) => r.data ?? [])
    .sort((a, b) => +new Date(b.updated) - +new Date(a.updated));
  const errors = results.map((r, i) => r.error && { ...chosen[i]!, message: r.error.message }).filter(Boolean) as { provider: string; list: string; message: string }[];
  const loading = lists.isPending || identity.isPending || workspace.isPending || results.some((r) => r.isPending);

  const latestFor = (ref: string) => reviews.find((r) => r.refs.length === 1 && r.refs[0] === ref);
  const rerun = async (ref: string, id: string) => {
    try {
      const r = await qc.fetchQuery({ queryKey: qk(ws, "reviews", id), queryFn: () => api<Review>(wsPath(ws, `/reviews/${id}`)) });
      open({ refs: [ref], options: r.options, from: id });
    } catch (e) {
      toast.error("Couldn't load the last run", { description: (e as Error).message });
    }
  };

  if (!providers.length && !loading) return null;

  return (
    <section className="mb-8 space-y-3" aria-labelledby="waiting-h">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h2 id="waiting-h" className="flex items-center gap-1.5 text-sm font-medium">
          <Clock className="size-4 text-muted-foreground" /> Waiting for review {!loading && <span className="text-muted-foreground">· {items.length}</span>}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {providers.length > 1 && (
            <ToggleGroup type="single" size="sm" variant="outline" value={host} onValueChange={(v) => v && setHost(v as HostFilter)} aria-label="Host">
              <ToggleGroupItem value="all">All</ToggleGroupItem>
              {providers.map((h) => (
                <ToggleGroupItem key={h} value={h} aria-label={hostMeta[h as HostId].name}>
                  <HostIcon host={h as HostId} /> <span className="hidden sm:inline">{hostMeta[h as HostId].name.split(" ")[0]}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
          {chosen.length === 1 && listsOf(chosen[0]!.provider).length > 1 && (
            <Select value={chosen[0]!.list} onValueChange={(v) => setPicked((p) => ({ ...p, [chosen[0]!.provider]: v }))}>
              <SelectTrigger size="sm" className="w-44" aria-label="List">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {listsOf(chosen[0]!.provider).map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>
      {errors.map((e) => (
        <Alert key={`${e.provider}/${e.list}`} variant="destructive">
          <AlertTitle>Couldn't load {hostMeta[e.provider as HostId]?.name ?? e.provider}</AlertTitle>
          <AlertDescription>{e.message}</AlertDescription>
        </Alert>
      ))}
      {loading && <Skeleton className="h-32 w-full" />}
      {!loading && items.length === 0 && errors.length === 0 && <p className="rounded-lg border p-4 text-sm text-muted-foreground">Nothing is waiting. New pull requests show up here; paste any link in New review to start one now.</p>}
      {items.length > 0 && (
        <Card className="py-0">
          <ul className="divide-y">
            {items.map((q) => {
              const last = latestFor(q.ref);
              const busy = !!last && isRunning(last);
              return (
                <li key={q.ref} className="group flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:p-4">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <HostTile host={hostOf(q.ref)} />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="min-w-0 truncate font-medium">{q.title}</span>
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
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span className="font-mono">{q.provider === "local" ? q.repo : shortRef(q.ref)}</span>
                        {q.author && <span>@{q.author}</span>}
                        <span>{ago(q.updated)}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 pl-10 sm:pl-0">
                    {q.url && (
                      <Button asChild size="icon-sm" variant="ghost" className="sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                        <a href={q.url} target="_blank" rel="noreferrer" aria-label={`Open ${shortRef(q.ref)} on ${hostMeta[hostOf(q.ref)].name}`}>
                          <ExternalLink />
                        </a>
                      </Button>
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
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </section>
  );
}

// ───────────────────────── recent ─────────────────────────

function RecentTable({ ws, rows }: { ws: string; rows: ReviewSummary[] }) {
  const identity = useWsQuery<Identity>(ws, "/identity", { staleTime: 60_000 });
  return (
    <Card className="py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Change</TableHead>
            <TableHead className="hidden xl:table-cell">Group</TableHead>
            <TableHead>Findings</TableHead>
            <TableHead className="hidden md:table-cell">Tokens</TableHead>
            <TableHead className="hidden sm:table-cell">Status</TableHead>
            <TableHead className="hidden pr-4 text-right xl:table-cell">Started</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell className="max-w-0 pl-4">
                <div className="flex items-center gap-2">
                  <HostTile host={hostOf(r.refs[0] ?? "")} size="sm" />
                  <div className="min-w-0">
                    <Link to="/w/$ws/reviews/$id" params={{ ws, id: r.id }} className="block truncate font-medium hover:underline">
                      {reviewTitle(r.title, r.refs)}
                    </Link>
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
              </TableCell>
              <TableCell className="hidden xl:table-cell">
                {r.group ? (
                  <Badge variant="outline">
                    <Workflow /> {r.group}
                  </Badge>
                ) : (
                  <span className="text-xs text-muted-foreground">single agent</span>
                )}
              </TableCell>
              <TableCell className="font-mono text-xs">{r.state === "done" ? plural(r.findings, "finding") : "—"}</TableCell>
              <TableCell className="hidden font-mono text-xs md:table-cell">{fmtTokens(r.tokens)}</TableCell>
              <TableCell className="hidden sm:table-cell">
                <OutcomeBadge outcome={outcomeOf(r, identity.data ?? {})} />
              </TableCell>
              <TableCell className="hidden pr-4 text-right text-xs text-muted-foreground xl:table-cell">{ago(r.created)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}
