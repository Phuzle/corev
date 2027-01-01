import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { cn } from "cn";
import {
  Ban,
  Bot,
  Brain,
  ChevronDown,
  CircleCheck,
  CircleSlash,
  CircleStop,
  Copy,
  ExternalLink,
  FileDiff,
  FileText,
  GitBranch,
  History,
  Info,
  Layers,
  ListChecks,
  MoreHorizontal,
  RotateCw,
  ScrollText,
  Send,
  SlidersHorizontal,
  Stethoscope,
  Trash2,
  TriangleAlert,
  Workflow,
  Lock,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useCrumb } from "@/app/crumbs";
import { useNewReview } from "@/app/new-review-context";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { HostTile, hostMeta, Meter, PageHeader } from "@/components/kit";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type AgentRun, ago, api, ApiError, type Finding, fmtMs, fmtTokens, fmtUsd, qk, type Review, type RunOptions, type Severity, shortRef, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { hostOf } from "@/lib/refs";
import { CiTab, CiWaitCard } from "./ci-tab";
import { FilesTab } from "./files-tab";
import { FindingsTab } from "./findings-tab";
import { defaultDraft, type Draft, laneName, mergeRuns, plural, reviewRunning, reviewTitle, runTokens, SEVERITIES, taskLabel, useAgentNames, useNow, useRunFeed, useRunFeedRecorder } from "./lib";
import { LogTab } from "./log-tab";
import { OutcomeBadge, SeverityChip, SeverityIcon } from "./parts";
import { PostPanel } from "./post-panel";
import { SummaryTab } from "./summary-tab";
import { Need } from "@/lib/can-gate";

type Tab = "findings" | "files" | "summary" | "ci" | "log";

/** Failed checks the change itself broke (not known-failing or flaky ones), for the CI tab's badge. */
const ciBroken = (ci: Review["changes"][number]["ci"]) => ci?.checks.filter((x) => x.state === "failed" && x.class === "new").length ?? 0;

export default function ReviewPage() {
  const { ws, id } = useParams({ from: "/w/$ws/reviews/$id" });
  useRunFeedRecorder();
  const q = useWsQuery<Review>(ws, `/reviews/${id}`, {
    // Events keep it fresh; this is the fallback if the stream drops one.
    refetchInterval: (query) => (query.state.data && reviewRunning(query.state.data.state) ? 5000 : false),
  });
  const r = q.data;
  useCrumb(r ? (r.changes.length > 1 ? `Bundle of ${r.changes.length}` : r.changes[0]?.ref ? shortRef(r.changes[0].ref) : r.title) : null);

  if (q.isPending)
    return (
      <div className="grid gap-4" aria-busy="true" aria-label="Loading the review">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-8 w-96 max-w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  if (q.error || !r)
    return (
      <Empty className="min-h-[50vh] border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <TriangleAlert />
          </EmptyMedia>
          <EmptyTitle>{q.error instanceof ApiError && q.error.status === 404 ? "This review doesn't exist" : "Couldn't load this review"}</EmptyTitle>
          <EmptyDescription>{q.error?.message}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex-row justify-center">
          <Button variant="outline" onClick={() => void q.refetch()}>
            <RotateCw /> Try again
          </Button>
          <Button asChild>
            <Link to="/w/$ws" params={{ ws }}>
              <ListChecks /> Open the queue
            </Link>
          </Button>
        </EmptyContent>
      </Empty>
    );
  return <ReviewScreen key={r.id} ws={ws} review={r} />;
}

/** The finding a `?finding=<id>` link points at (issues corev files link back that way). */
function linkedFinding(r: Review): Finding | undefined {
  const fid = new URLSearchParams(window.location.search).get("finding");
  return fid ? r.findings.find((f) => f.id === fid) : undefined;
}

function ReviewScreen({ ws, review: r }: { ws: string; review: Review }) {
  const open = useNewReview();
  const [tab, setTab] = useState<Tab>("findings");
  const [change, setChange] = useState(() => linkedFinding(r)?.change ?? 0);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [summaries, setSummaries] = useState<Record<number, string>>({});
  const [focus, setFocusState] = useState<{ path: string; line?: number; n: number } | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [postOpen, setPostOpen] = useState(false);
  const running = reviewRunning(r.state);
  const c = r.changes[change] ?? r.changes[0]!;
  const findings = r.findings.filter((f) => f.change === change);

  const setDraft = (fid: string, d: Partial<Draft>) =>
    setDrafts((x) => {
      const f = r.findings.find((y) => y.id === fid);
      return f ? { ...x, [fid]: { ...(x[fid] ?? defaultDraft(f)), ...d } } : x;
    });
  const setFocus = (f: { path: string; line?: number }) => setFocusState((p) => ({ ...f, n: (p?.n ?? 0) + 1 }));
  // ?finding=<id> (the link in an issue corev filed): its change is opened above; scroll to it.
  useEffect(() => {
    const fid = linkedFinding(r)?.id;
    if (!fid) return;
    const t = setTimeout(() => document.querySelector(`[data-finding="${CSS.escape(fid)}"]`)?.scrollIntoView({ block: "center" }), 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.id]);
  const openFile = (path: string, line?: number) => {
    setFocus({ path, line });
    setTab("files");
  };
  const summary = summaries[change] ?? [r.summary, r.changes.length > 1 ? c.summary : ""].filter(Boolean).join("\n\n");

  const refs = r.changes.map((x) => x.ref);
  const rerun = (o: RunOptions = r.options ?? {}) => open({ refs, options: { ...o, ...(r.private_to ? { private: true } : {}) }, from: r.id });
  const recheck = (f: Finding) => rerun({ ...(r.options ?? {}), group: undefined, agents: f.agents, include: [f.path] });

  const canPost = c.can_post && !c.posted;
  const showPost = !running && r.state === "done";

  return (
    <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-6">
        <ReviewHeader ws={ws} review={r} change={change} onRerun={rerun} onPost={showPost && !c.posted && !c.ref.startsWith("local:") ? () => setPostOpen(true) : undefined} selectedFiles={selectedFiles} />
        <Notices review={r} />
        {r.followup && <FollowupBanner ws={ws} review={r} />}
        <AgentTimeline ws={ws} review={r} />

        {r.changes.length > 1 && (
          <Tabs value={String(change)} onValueChange={(v) => setChange(Number(v))}>
            <div className="-mx-1 overflow-x-auto px-1">
              <TabsList aria-label="Changes in this bundle">
                {r.changes.map((x, i) => (
                  <TabsTrigger key={x.ref} value={String(i)} className="gap-1.5">
                    <HostTile host={hostOf(x.ref)} size="sm" className="size-4 border-0 bg-transparent" />
                    <span className="font-mono text-xs">{shortRef(x.ref)}</span>
                    <Badge variant="outline">{r.findings.filter((f) => f.change === i).length}</Badge>
                    {x.posted && <CircleCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-label="Posted" />}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
          </Tabs>
        )}

        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <div className="-mx-1 overflow-x-auto px-1">
            <TabsList variant="line">
              <TabsTrigger value="findings">
                <ListChecks /> Findings <Badge variant="secondary">{findings.length}</Badge>
              </TabsTrigger>
              <TabsTrigger value="files">
                <FileDiff /> Files <Badge variant="secondary">{c.files.length}</Badge>
              </TabsTrigger>
              <TabsTrigger value="summary">
                <FileText /> Summary
                {c.description && !c.description.current_ok && <span className="size-1.5 rounded-full bg-amber-500" aria-label="PR description suggestion" />}
              </TabsTrigger>
              {(c.ci || r.state === "waiting_ci") && (
                <TabsTrigger value="ci">
                  <Stethoscope /> CI
                  {ciBroken(c.ci) > 0 && <Badge className="bg-destructive/10 text-destructive dark:bg-destructive/20">{ciBroken(c.ci)}</Badge>}
                </TabsTrigger>
              )}
              <TabsTrigger value="log">
                <ScrollText /> Agent log
              </TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="findings" className="pt-4">
            <FindingsTab ws={ws} review={r} change={change} drafts={drafts} setDraft={setDraft} openFile={openFile} onRecheck={recheck} onPost={canPost && showPost ? () => setPostOpen(true) : undefined} active={tab === "findings"} />
          </TabsContent>
          <TabsContent value="files" className="pt-4">
            <FilesTab
              ws={ws}
              review={r}
              change={change}
              focus={focus}
              setFocus={setFocus}
              selected={selectedFiles}
              setSelected={setSelectedFiles}
              onRerunFiles={() => rerun({ ...(r.options ?? {}), include: selectedFiles })}
              drafts={drafts}
              setDraft={setDraft}
            />
          </TabsContent>
          <TabsContent value="summary" className="pt-4">
            <SummaryTab ws={ws} review={r} change={change} openFile={openFile} />
          </TabsContent>
          <TabsContent value="ci" className="pt-4">
            <CiTab ws={ws} review={r} change={change} openFile={openFile} />
          </TabsContent>
          <TabsContent value="log" className="pt-4">
            <LogTab ws={ws} review={r} />
          </TabsContent>
        </Tabs>
      </div>

      <aside className="hidden 2xl:block" aria-label="Post">
        <div className="sticky top-20">
          <PostPanel ws={ws} review={r} change={change} drafts={drafts} summary={summary} setSummary={(s) => setSummaries((x) => ({ ...x, [change]: s }))} />
        </div>
      </aside>
      <Sheet open={postOpen} onOpenChange={setPostOpen}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <HostTile host={hostOf(c.ref)} size="sm" /> Post to {hostMeta[hostOf(c.ref)].name}
            </SheetTitle>
            <SheetDescription className="font-mono">
              {shortRef(c.ref)} · head {c.head_sha.slice(0, 7)}
            </SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-6">
            <PostPanel ws={ws} review={r} change={change} drafts={drafts} summary={summary} setSummary={(s) => setSummaries((x) => ({ ...x, [change]: s }))} bare />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

// ───────────────────────── header ─────────────────────────

function useCost(ws: string, r: Review) {
  return useWsQuery<{ usd: number; unpriced: string[] }>(ws, `/reviews/${r.id}/cost`, { key: ["reviews", r.id, "cost", r.state, r.runs?.length ?? 0], staleTime: 60_000 });
}

function ReviewHeader({ ws, review: r, change, onRerun, onPost, selectedFiles }: { ws: string; review: Review; change: number; onRerun: (o?: RunOptions) => void; onPost?: () => void; selectedFiles: string[] }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const names = useAgentNames(ws);
  const cost = useCost(ws, r);
  const [deleting, setDeleting] = useState(false);
  const running = reviewRunning(r.state);
  const c = r.changes[change] ?? r.changes[0]!;
  const usage = r.usage;
  const tokensIn = usage?.input_tokens ?? 0;
  const tokensOut = usage?.output_tokens ?? 0;
  const budget = r.options?.budget_tokens;
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, r.findings.filter((f) => f.change === change && f.state !== "rejected" && f.severity === s).length])) as Record<Severity, number>;
  const models = r.models?.length ? r.models : r.model ? [r.model] : [];
  const now = useNow(running);
  const elapsed = (r.finished ?? now) - r.created;
  const reviewers = [...new Set((r.runs ?? []).filter((x) => x.task === "review").map((x) => x.agent))];
  const host = hostOf(c.ref);

  const cancel = useWsMutation(ws, () => api(wsPath(ws, `/reviews/${r.id}/cancel`), { body: {} }), { invalidate: [["reviews"]], success: "Stopping the run. Findings so far are kept." });
  const remove = useWsMutation(ws, () => api(wsPath(ws, `/reviews/${r.id}`), { method: "DELETE" }), {
    onSuccess: async () => {
      setDeleting(false);
      toast.success("Review deleted");
      qc.removeQueries({ queryKey: qk(ws, "reviews", r.id) });
      await qc.invalidateQueries({ queryKey: qk(ws, "reviews") });
      await navigate({ to: "/w/$ws", params: { ws } });
    },
    onError: () => setDeleting(false),
  });
  const again = useWsMutation(ws, () => api<{ id: string }>(wsPath(ws, "/reviews"), { body: { refs: r.changes.map((x) => x.ref), options: r.options ?? {} } }), {
    invalidate: [["reviews"]],
    success: "Rerun started",
    onSuccess: ({ id }) => void navigate({ to: "/w/$ws/reviews/$id", params: { ws, id } }),
  });
  const copyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(await api<string>(wsPath(ws, `/reviews/${r.id}/markdown`), { text: true }));
      toast.success("Copied as Markdown");
    } catch (e) {
      toast.error("Couldn't copy", { description: (e as Error).message });
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={reviewTitle(r.title, r.changes.map((x) => x.ref))}
        actions={
          <>
            {running ? (
              <Button variant="outline" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
                {cancel.isPending ? <Spinner /> : <CircleStop />} Stop
              </Button>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" disabled={again.isPending}>
                    {again.isPending ? <Spinner /> : <RotateCw />} Rerun <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Starts a new run; this one is kept</DropdownMenuLabel>
                  <DropdownMenuItem onSelect={() => again.mutate()}>
                    <RotateCw /> Rerun with the same options
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onRerun()}>
                    <SlidersHorizontal /> Rerun with edits…
                  </DropdownMenuItem>
                  {reviewers.length > 0 && (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>
                        <Bot /> Rerun one agent
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="w-60">
                        {reviewers.map((a) => (
                          <DropdownMenuItem key={a} onSelect={() => onRerun({ ...(r.options ?? {}), group: undefined, agents: [a] })}>
                            <Bot /> <span className="truncate">{names(a)}</span>
                            <DropdownMenuShortcut className="tracking-normal">{plural(r.findings.filter((f) => f.agents.includes(a)).length, "finding")}</DropdownMenuShortcut>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  )}
                  <DropdownMenuItem disabled={selectedFiles.length === 0} onSelect={() => onRerun({ ...(r.options ?? {}), include: selectedFiles })}>
                    <FileDiff /> Rerun on selected files
                    <DropdownMenuShortcut className="tracking-normal">{selectedFiles.length}</DropdownMenuShortcut>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {c.url && (
              <Button variant="outline" size="sm" asChild>
                <a href={c.url} target="_blank" rel="noreferrer">
                  <BrandIcon brand={guessBrand(host)} tone="mono" fallback={GitBranch} /> {hostMeta[host].name.split(" ")[0]} <ExternalLink />
                </a>
              </Button>
            )}
            {onPost && (
              <Need ws={ws} perm="review.post">
                <Button size="sm" onClick={onPost} className="2xl:hidden">
                  <Send /> Post
                </Button>
              </Need>
            )}
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="More review actions">
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>More</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={running} onSelect={() => void copyMarkdown()}>
                  <Copy /> Copy as Markdown
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" disabled={running} onSelect={() => setDeleting(true)}>
                  <Trash2 /> Delete review…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <HostTile host={host} size="sm" />
            <span className="font-mono text-sm">{r.changes.length > 1 ? `${shortRef(r.changes[0]!.ref)} +${r.changes.length - 1}` : shortRef(c.ref)}</span>
          </span>
          <OutcomeBadge outcome={running ? "running" : r.state === "error" ? "failed" : r.state === "cancelled" ? "cancelled" : c.posted ? "posted" : c.can_post ? "ready to post" : "review only"} />
          {r.private_to && (
            <Badge variant="outline">
              <Lock /> Only you
            </Badge>
          )}
          {r.changes.length > 1 && (
            <Badge variant="secondary">
              <Layers /> bundle of {r.changes.length}
            </Badge>
          )}
          {c.head_label && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <GitBranch className="size-3 shrink-0" />
              <span className="truncate font-mono">
                {c.head_label} → {c.base_label}
              </span>
            </span>
          )}
          {c.author && <span>@{c.author}</span>}
          {c.head_sha && <span className="font-mono">head {c.head_sha.slice(0, 7)}</span>}
          <span>started {ago(r.created)}</span>
        </div>
      </PageHeader>

      <Card size="sm" className="py-0">
        <div className="grid grid-cols-2 divide-x divide-y sm:grid-cols-3 sm:divide-y-0 xl:grid-cols-5 [&>*]:p-3">
          <div className="space-y-1.5">
            <div className="text-xs text-muted-foreground">Cost</div>
            <div className="font-mono text-sm font-medium">
              {cost.data ? (cost.data.unpriced.length && !cost.data.usd ? "—" : fmtUsd(cost.data.usd)) : <Skeleton className="h-5 w-12" />}
              {cost.data && cost.data.unpriced.length > 0 && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span tabIndex={0} className="ml-1 text-muted-foreground">
                      <Info className="inline size-3" aria-label="Some models have no price" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>No price set for {cost.data.unpriced.join(", ")}. Set one in Models.</TooltipContent>
                </Tooltip>
              )}
            </div>
            {budget ? (
              <>
                <Meter value={tokensIn + tokensOut} max={budget} className="h-1.5" />
                <div className="text-[11px] text-muted-foreground">of {fmtTokens(budget)} token cap</div>
              </>
            ) : null}
          </div>
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground">Tokens</div>
            <div className="font-mono text-sm font-medium">{fmtTokens(tokensIn)} in</div>
            <div className="font-mono text-xs text-muted-foreground">{fmtTokens(tokensOut)} out</div>
          </div>
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground">Time</div>
            <div className="font-mono text-sm font-medium" role={running ? "timer" : undefined}>
              {fmtMs(Math.max(0, elapsed))}
            </div>
            <div className="text-xs text-muted-foreground">{plural(r.runs?.length ?? 0, "agent run")}</div>
          </div>
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground">Run</div>
            <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
              <Workflow className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{r.options?.agents?.length ? plural(r.options.agents.length, "agent") : (r.group ?? "single agent")}</span>
            </div>
            <div className="truncate text-xs text-muted-foreground">
              {[r.effort && `effort ${r.effort}`, r.options?.mode && { review: "review only", approve: "post after approval", autopost: "auto-post" }[r.options.mode]].filter(Boolean).join(" · ")}
            </div>
            <div className="flex flex-wrap gap-1">
              {models.map((m) => (
                <span key={m} className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                  <BrandIcon brand={guessBrand(m)} tone="mono" fallback={Bot} className="size-3" /> {m}
                </span>
              ))}
            </div>
          </div>
          <div className="col-span-2 space-y-1.5 sm:col-span-1">
            <div className="text-xs text-muted-foreground">Findings</div>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {SEVERITIES.map((s) => (
                <span key={s} className="inline-flex items-center gap-1 text-sm">
                  <SeverityIcon severity={s} />
                  <span className="font-mono font-medium">{counts[s]}</span>
                  <span className="text-xs text-muted-foreground">{s}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      </Card>
      {(r.memory_used?.length ?? 0) > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Memory used:</span>
          {r.memory_used!.map((m) => (
            <Badge key={m.id} variant="outline" className="gap-1 font-normal text-muted-foreground">
              <Brain /> {m.tab_name} <span className="font-mono text-[10px]">{m.scope}</span>
            </Badge>
          ))}
        </div>
      )}

      <AlertDialog open={deleting} onOpenChange={(o) => !remove.isPending && setDeleting(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <Trash2 />
            </AlertDialogMedia>
            <AlertDialogTitle>Delete this review?</AlertDialogTitle>
            <AlertDialogDescription>
              “{reviewTitle(r.title, r.changes.map((x) => x.ref))}” and its findings are removed from corev. Comments already posted stay on the host. Later runs of this change can't build on it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={(e) => {
                e.preventDefault();
                remove.mutate();
              }}
            >
              {remove.isPending ? <Spinner /> : <Trash2 />} Delete review
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Notices({ review: r }: { review: Review }) {
  return (
    <>
      {r.state === "error" && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>The review failed</AlertTitle>
          <AlertDescription>{r.error}</AlertDescription>
        </Alert>
      )}
      {r.stopped && (
        <Alert>
          {r.stopped === "budget" ? <TriangleAlert /> : <Ban />}
          <AlertTitle>{r.stopped === "budget" ? "Stopped at the token budget" : "Stopped"}</AlertTitle>
          <AlertDescription>Findings from agents that finished are kept. Rerun with a higher cap or fewer agents to review the rest.</AlertDescription>
        </Alert>
      )}
      {r.notes.length > 0 && (
        <ul className="space-y-1">
          {r.notes.map((n) => (
            <li key={n} className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0" /> {n}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ───────────────────────── follow-up ─────────────────────────

function FollowupBanner({ ws, review: r }: { ws: string; review: Review }) {
  const f = r.followup!;
  const fixed = f.resolved.filter((x) => x.status === "fixed");
  const outdated = f.resolved.filter((x) => x.status === "outdated");
  const carried = r.findings.filter((x) => x.carried);
  return (
    <Card className="ring-primary/30">
      <CardHeader>
        <CardTitle className="flex items-start gap-2 leading-snug">
          <History className="mt-0.5 size-4 shrink-0 text-primary" />
          {f.mode === "incremental" ? `Follow-up: reviewed ${plural(f.files, "changed file")} since the last run` : "Follow-up: reviewed the whole change again"}
        </CardTitle>
        <CardDescription>
          Builds on{" "}
          <Link to="/w/$ws/reviews/$id" params={{ ws, id: f.from }} className="underline underline-offset-2 hover:text-foreground">
            the earlier run
          </Link>
          . Earlier findings were matched to the new code.{f.reason ? ` ${f.reason[0]!.toUpperCase()}${f.reason.slice(1)}${/[.!?]$/.test(f.reason) ? "" : "."}` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
            <CircleCheck /> {fixed.length} fixed
          </Badge>
          <Badge variant="secondary">
            <CircleSlash /> {outdated.length} outdated
          </Badge>
          <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
            <History /> {carried.length} still present
          </Badge>
          {f.suppressed > 0 && (
            <Badge variant="outline">
              <Ban /> {f.suppressed} rejected before, not raised again
            </Badge>
          )}
          {f.duplicates > 0 && <Badge variant="outline">{plural(f.duplicates, "duplicate")} merged</Badge>}
        </div>
        {f.resolved.length > 0 && (
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
                <ChevronDown /> Resolved since the last run ({f.resolved.length})
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ul className="divide-y rounded-lg border text-sm">
                {f.resolved.map((x) => (
                  <li key={x.finding.id} className="space-y-1 px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <SeverityChip severity={x.finding.severity} />
                      {x.status === "fixed" ? (
                        <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                          <CircleCheck /> Fixed
                        </Badge>
                      ) : (
                        <Badge variant="secondary">
                          <CircleSlash /> Outdated
                        </Badge>
                      )}
                      <span className="font-mono text-xs text-muted-foreground">
                        {x.finding.path}:{x.finding.line}
                      </span>
                    </div>
                    <div className="font-medium">{x.finding.title}</div>
                    {x.why && <p className="text-xs text-muted-foreground">{x.why}</p>}
                  </li>
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        )}
      </CardContent>
    </Card>
  );
}

// ───────────────────────── timeline ─────────────────────────

const barColor = (run: AgentRun) =>
  run.state === "failed"
    ? "bg-destructive"
    : run.state === "skipped"
      ? "bg-muted-foreground/30"
      : run.task === "verify"
        ? "bg-violet-500"
        : run.task === "ci"
          ? "bg-rose-500"
        : run.task === "plan" || run.task === "summarize" || run.task === "router"
          ? "bg-foreground/70 dark:bg-foreground/50"
          : "bg-sky-500";

function AgentTimeline({ ws, review: r }: { ws: string; review: Review }) {
  const feed = useRunFeed(r.id);
  const names = useAgentNames(ws);
  const running = reviewRunning(r.state);
  const now = useNow(running);
  const runs = mergeRuns(r.runs, feed);
  if (r.state === "waiting_ci") return <CiWaitCard review={r} />;
  if (!runs.length)
    return running ? (
      <Card>
        <CardContent className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Spinner /> {r.state === "queued" ? "Waiting for another review to finish" : r.state === "fetching" ? "Fetching the changes and files" : "Planning"}… You can leave this page; the review keeps running.
        </CardContent>
      </Card>
    ) : null;
  // The clock starts with the first agent, not at creation: fetching isn't an agent's time.
  const firstStart = Math.min(...runs.map((x) => x.started ?? Infinity));
  const t0 = Number.isFinite(firstStart) ? firstStart : r.created;
  const end = Math.max(r.finished ?? (running ? now : 0), ...runs.map((x) => x.finished ?? (x.state === "running" ? now : (x.started ?? 0))));
  const total = Math.max(1000, end - t0);
  const step = [5, 10, 15, 30, 60, 120, 300, 600].find((s) => (total / 1000) / s <= 7) ?? 1200;
  const ticks = Array.from({ length: Math.floor(total / 1000 / step) + 1 }, (_, i) => i * step);
  const label = (s: number) => (s === 0 ? "0s" : s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bot className="size-4 text-muted-foreground" /> Agent timeline
          {running && (
            <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-400">
              <Spinner className="size-3" /> live
            </Badge>
          )}
        </CardTitle>
        <CardDescription>
          {plural(runs.length, "agent run")} · {fmtTokens(runs.reduce((n, x) => n + runTokens(x), 0))} tokens
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="space-y-1.5">
          <div className="grid grid-cols-[7rem_1fr] gap-3 text-[10px] text-muted-foreground sm:grid-cols-[12rem_1fr]" aria-hidden>
            <span />
            <div className="relative h-3">
              {ticks.map((t) => (
                <span key={t} className="absolute -translate-x-1/2 font-mono first:translate-x-0" style={{ left: `${((t * 1000) / total) * 100}%` }}>
                  {label(t)}
                </span>
              ))}
            </div>
          </div>
          <ul className="space-y-1.5">
            {runs.map((x) => {
              const start = (x.started ?? now) - t0;
              const stop = (x.finished ?? (x.state === "running" ? now : (x.started ?? now))) - t0;
              const secs = Math.max(0, Math.round((stop - start) / 1000));
              return (
                <li key={x.node} className="grid grid-cols-[7rem_1fr] items-center gap-3 sm:grid-cols-[12rem_1fr]">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <BrandIcon brand={guessBrand(x.model)} tone="mono" fallback={Bot} title={x.model} className="size-3.5 text-muted-foreground" />
                    <span className="truncate text-xs font-medium sm:text-sm">{laneName(names, x)}</span>
                    <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">{taskLabel[x.task]}</span>
                  </div>
                  <div className="relative h-5 rounded bg-muted/50">
                    {ticks.slice(1).map((t) => (
                      <span key={t} className="absolute inset-y-0 w-px bg-border" style={{ left: `${((t * 1000) / total) * 100}%` }} />
                    ))}
                    {x.started && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            className={cn("absolute inset-y-0.5 flex min-w-1 items-center justify-end rounded-sm px-1.5 font-mono text-[10px] text-white outline-none focus-visible:ring-2 focus-visible:ring-ring", barColor(x), x.state === "running" && "motion-safe:animate-pulse")}
                            style={{ left: `${(start / total) * 100}%`, width: `${(Math.max(stop - start, total / 200) / total) * 100}%` }}
                            aria-label={`${laneName(names, x)}, ${taskLabel[x.task]}: ${x.state}, ${secs}s, ${fmtTokens(runTokens(x))} tokens${x.task === "review" ? `, ${plural(x.findings, "finding")}` : ""}`}
                          >
                            <span className="hidden sm:inline">{x.findings > 0 && x.task === "review" ? x.findings : ""}</span>
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>
                          {laneName(names, x)} · {x.state} · {secs}s · {fmtTokens(runTokens(x))} tokens · {x.model}
                          {x.task === "review" ? ` · ${plural(x.findings, "finding")}` : ""}
                          {x.error ? ` · ${x.error}` : ""}
                        </TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-sm bg-foreground/70 dark:bg-foreground/50" /> Lead
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-sm bg-sky-500" /> Review
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-sm bg-violet-500" /> Verify
          </span>
          {runs.some((x) => x.task === "ci") && (
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-sm bg-rose-500" /> CI doctor
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-sm bg-destructive" /> Failed
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
