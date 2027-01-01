// The review's CI tab (plan §4a): the head commit's checks with their class, and the
// CI doctor's suggestions, which are not findings and post as their own PR comment.
// Also the "Waiting for CI" card shown while a review holds for the checks.
import { cn } from "cn";
import { CircleCheck, CircleDashed, CircleX, Clock, ExternalLink, FileCode2, GitBranch, GitCommitHorizontal, Hourglass, LoaderCircle, Lock, type LucideIcon, Repeat, Send, ShieldOff, Stethoscope, Shuffle, TriangleAlert } from "lucide-react";
import { useState } from "react";
import type { CheckClass, CheckState, CiCheck, CiReport, CiSuggestion } from "@shared/ci";
import type { ResolvedPolicy } from "@shared/reviews";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { ago, api, fmtMs, type Review, type ReviewChange, shortRef, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { Markdown } from "./findings-tab";
import { plural, useNow } from "./lib";
import { Need } from "@/lib/can-gate";

const classMeta: Record<CheckClass, { label: string; icon: LucideIcon; className: string; hint: string }> = {
  new: { label: "Broken here", icon: CircleX, className: "bg-destructive/10 text-destructive dark:bg-destructive/20", hint: "This change broke it" },
  failing_on_base: { label: "Also failing on base", icon: GitBranch, className: "bg-amber-500/15 text-amber-700 dark:text-amber-400", hint: "Its latest run on the base branch failed too, so this change may not be the cause" },
  known_failing: { label: "Known failing", icon: ShieldOff, className: "bg-amber-500/15 text-amber-700 dark:text-amber-400", hint: "Fails on the base branch too; not this change's fault" },
  flaky: { label: "Flaky", icon: Shuffle, className: "bg-violet-500/15 text-violet-700 dark:text-violet-300", hint: "Passed and failed on one commit" },
};

const stateMeta: Record<CheckState, { icon: LucideIcon; className: string; spin?: boolean }> = {
  queued: { icon: Clock, className: "text-muted-foreground" },
  running: { icon: LoaderCircle, className: "text-sky-600 dark:text-sky-400", spin: true },
  passed: { icon: CircleCheck, className: "text-emerald-600 dark:text-emerald-400" },
  failed: { icon: CircleX, className: "text-destructive" },
  cancelled: { icon: CircleDashed, className: "text-muted-foreground" },
  skipped: { icon: CircleDashed, className: "text-muted-foreground" },
  neutral: { icon: CircleDashed, className: "text-muted-foreground" },
};

export function CheckClassBadge({ cls }: { cls: CheckClass }) {
  const m = classMeta[cls];
  return (
    <Badge className={m.className} title={m.hint}>
      <m.icon aria-hidden /> {m.label}
    </Badge>
  );
}

// ───────────────────────── waiting ─────────────────────────

/** Shown in place of the agent timeline while the review waits for CI. Stop in the header cancels it. */
export function CiWaitCard({ review: r }: { review: Review }) {
  const now = useNow(true);
  const waits = r.changes.flatMap((c) => (c.ci?.wait && !c.ci.wait.outcome ? [{ c, w: c.ci.wait }] : []));
  if (!waits.length)
    return (
      <Card>
        <CardContent className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Spinner /> Reading CI checks…
        </CardContent>
      </Card>
    );
  return (
    <Card className="ring-sky-500/30">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Hourglass className="size-4 text-sky-600 dark:text-sky-400" aria-hidden /> Waiting for CI
        </CardTitle>
        <CardDescription>The review starts when the checks finish, so the agents can use their results. You can leave this page; Stop cancels the wait.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4" role="status" aria-live="polite">
        {waits.map(({ c, w }) => {
          const left = Math.max(0, w.deadline - now);
          return (
            <div key={c.ref} className="space-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {r.changes.length > 1 && <span className="font-mono text-foreground">{shortRef(c.ref)}</span>}
                <span className="inline-flex items-center gap-1 font-mono">
                  <GitCommitHorizontal className="size-3.5" aria-hidden /> {w.sha.slice(0, 7)}
                </span>
                <span>waiting {fmtMs(Math.max(0, now - w.started))}</span>
                <span>starts anyway in {fmtMs(left)}</span>
                {w.restarts > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Repeat className="size-3.5" aria-hidden /> restarted {w.restarts}× after new commits
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {w.pending.length ? (
                  w.pending.map((n) => (
                    <Badge key={n} variant="outline" className="gap-1 font-normal">
                      <LoaderCircle aria-hidden className="motion-safe:animate-spin" /> {n}
                    </Badge>
                  ))
                ) : (
                  <span className="text-xs text-muted-foreground">No checks reported yet.</span>
                )}
              </div>
              {w.skipped.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Not waiting for {w.skipped.join(", ")}: {w.skipped.length === 1 ? "it fails" : "they fail"} on the base branch too.
                </p>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

// ───────────────────────── the tab ─────────────────────────

export function CiTab({ ws, review, change, openFile }: { ws: string; review: Review; change: number; openFile: (path: string, line?: number) => void }) {
  const c = review.changes[change] as ReviewChange;
  const ci = c.ci;
  if (review.state === "waiting_ci") return <CiWaitCard review={review} />;
  if (!ci || ci.status === "unavailable")
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Stethoscope />
          </EmptyMedia>
          <EmptyTitle>No CI results</EmptyTitle>
          <EmptyDescription>
            {ci?.note ? `${ci.note}.` : c.ref.startsWith("local:") ? "Local changes have no CI." : review.state === "done" ? "corev didn't read CI for this change." : "CI results show up here when the run reads them."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  return (
    <div className="space-y-4">
      <WaitSummary ci={ci} />
      {ci.checks.some((x) => x.state === "failed") && <Suggestions ws={ws} review={review} change={change} openFile={openFile} />}
      <Checks ci={ci} />
    </div>
  );
}

function WaitSummary({ ci }: { ci: CiReport }) {
  const w = ci.wait;
  if (!w?.outcome) return null;
  const took = fmtMs(Math.max(0, (w.ended ?? w.started) - w.started));
  const text =
    w.outcome === "finished"
      ? `Waited ${took} for CI on ${w.sha.slice(0, 7)} before reviewing.`
      : w.outcome === "timeout"
        ? `Stopped waiting after ${took}: ${plural(w.pending.length, "check")} (${w.pending.join(", ")}) hadn't finished, so the review used what had.`
        : w.outcome === "cancelled"
          ? "The wait for CI was cancelled."
          : "The host couldn't report CI, so the review didn't wait.";
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <Hourglass className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>
        {text}
        {w.restarts > 0 ? ` The wait restarted ${w.restarts}× after new commits.` : ""}
        {w.skipped.length > 0 ? ` It didn't wait for known-failing ${w.skipped.join(", ")}.` : ""}
      </span>
    </p>
  );
}

function Suggestions({ ws, review, change, openFile }: { ws: string; review: Review; change: number; openFile: (path: string, line?: number) => void }) {
  const c = review.changes[change] as ReviewChange;
  const ci = c.ci!;
  const doctor = review.runs?.find((x) => x.task === "ci");
  const running = !doctor || doctor.state === "queued" || doctor.state === "running";
  const policy = useWsQuery<ResolvedPolicy>(ws, `/policy?repo=${encodeURIComponent(c.repo)}`, { key: ["policy", c.repo], staleTime: 30_000 });
  const [confirm, setConfirm] = useState(false);
  const pr = shortRef(c.ref);
  const post = useWsMutation(ws, () => api<{ url: string | null }>(wsPath(ws, `/reviews/${review.id}/ci/post`), { body: { change } }), {
    invalidate: [["reviews", review.id]],
    success: `CI suggestions posted on ${pr}`,
    onSettled: () => setConfirm(false),
  });
  const mode = policy.data?.["ci.post_suggestions"]?.value as string | undefined;
  const postingOff = policy.data?.["posting.enabled"]?.value === false || mode === "off";
  const block = review.private_to ? "Only you see this review: post it as yourself first" : !c.can_post ? "Local changes can't be posted" : postingOff ? `Posting CI suggestions is off by policy (${mode === "off" ? "ci.post_suggestions" : "posting.enabled"})` : review.state !== "done" ? "Available when the review finishes" : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Stethoscope className="size-4 text-muted-foreground" aria-hidden /> CI suggestions
        </CardTitle>
        <CardDescription>
          From the CI doctor{ci.model ? ` (${ci.model})` : ""}. They aren't findings: they post as their own comment on {pr}
          {mode === "manual" ? ", only from here." : mode === "off" ? "; posting them is off." : ", together with the review or from here."}
        </CardDescription>
        {ci.suggestions.length > 0 && (
          <CardAction>
            {ci.posted ? (
              <Button variant="outline" size="sm" asChild={!!ci.posted.url} disabled={!ci.posted.url}>
                {ci.posted.url ? (
                  <a href={ci.posted.url} target="_blank" rel="noreferrer">
                    <CircleCheck className="text-emerald-600 dark:text-emerald-400" /> Posted {ago(ci.posted.at)} <ExternalLink />
                  </a>
                ) : (
                  <span>
                    <CircleCheck /> Posted {ago(ci.posted.at)}
                  </span>
                )}
              </Button>
            ) : (
              <Need ws={ws} perm="review.post">
                <Button size="sm" disabled={!!block || post.isPending || policy.isPending} title={block ?? undefined} onClick={() => setConfirm(true)}>
                  {post.isPending ? <Spinner /> : block ? <Lock /> : <Send />} Post
                </Button>
              </Need>
            )}
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {ci.summary && (
          <div className="text-sm">
            <Markdown>{ci.summary}</Markdown>
          </div>
        )}
        {ci.suggestions.length ? (
          <ul className="space-y-3">
            {ci.suggestions.map((s) => (
              <SuggestionItem key={s.check} s={s} check={ci.checks.find((x) => x.name === s.check)} openFile={openFile} />
            ))}
          </ul>
        ) : (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            {running && review.state !== "done" ? (
              <>
                <Spinner /> The CI doctor reads the failed checks while the agents review.
              </>
            ) : doctor?.state === "failed" ? (
              <>
                <TriangleAlert className="size-4" aria-hidden /> The CI doctor failed: {doctor.error}
              </>
            ) : doctor?.state === "skipped" ? (
              `The CI doctor didn't run: ${doctor.note ?? "skipped"}.`
            ) : (
              "No suggestions: the logs didn't show a cause."
            )}
          </p>
        )}
        {block && ci.suggestions.length > 0 && !ci.posted && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="size-3.5" aria-hidden /> {block}
          </p>
        )}
      </CardContent>

      <AlertDialog open={confirm} onOpenChange={(o) => !post.isPending && setConfirm(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <Send />
            </AlertDialogMedia>
            <AlertDialogTitle>Post CI suggestions on {pr}?</AlertDialogTitle>
            <AlertDialogDescription>
              {plural(ci.suggestions.length, "suggestion")} go in one new comment, apart from the review, with a note that an AI agent wrote it. It only comments; it never approves or blocks.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={post.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={post.isPending}
              onClick={(e) => {
                e.preventDefault();
                post.mutate();
              }}
            >
              {post.isPending ? <Spinner /> : <Send />} Post comment
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function SuggestionItem({ s, check, openFile }: { s: CiSuggestion; check?: CiCheck; openFile: (path: string, line?: number) => void }) {
  return (
    <li className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <CheckClassBadge cls={s.class} />
        {check?.url ? (
          <a href={check.url} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 font-mono text-sm font-medium [overflow-wrap:anywhere] underline-offset-2 hover:underline">
            {s.check} <ExternalLink className="size-3 shrink-0" aria-label="Open the check" />
          </a>
        ) : (
          <span className="font-mono text-sm font-medium [overflow-wrap:anywhere]">{s.check}</span>
        )}
        <span className="text-xs text-muted-foreground">{s.confidence} confidence</span>
      </div>
      <div className="text-sm leading-relaxed">
        <Markdown>{s.cause}</Markdown>
      </div>
      {s.fix && (
        <div className="rounded-md bg-muted/60 p-2.5 text-sm">
          <div className="mb-1 text-xs font-medium text-muted-foreground">{s.class === "known_failing" || s.class === "failing_on_base" ? "Possible fix" : "Suggested fix"}</div>
          <Markdown>{s.fix}</Markdown>
        </div>
      )}
      {s.path && (
        <button
          type="button"
          onClick={() => openFile(s.path!, s.line ?? undefined)}
          className="inline-flex max-w-full items-center gap-1 font-mono text-xs [overflow-wrap:anywhere] text-muted-foreground underline decoration-muted-foreground/50 underline-offset-2 hover:text-foreground hover:decoration-foreground"
        >
          <FileCode2 className="size-3.5 shrink-0" aria-hidden /> {s.path}
          {s.line ? `:${s.line}` : ""}
        </button>
      )}
    </li>
  );
}

function Checks({ ci }: { ci: CiReport }) {
  const failed = ci.checks.filter((x) => x.state === "failed").length;
  const passed = ci.checks.filter((x) => x.state === "passed").length;
  const order = (x: CiCheck) => (x.state === "failed" ? (x.class === "new" ? 0 : x.class === "flaky" ? 1 : x.class === "failing_on_base" ? 2 : 3) : x.state === "running" || x.state === "queued" ? 4 : x.state === "passed" ? 6 : 5);
  const sorted = [...ci.checks].sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <GitCommitHorizontal className="size-4 text-muted-foreground" aria-hidden /> Checks on {ci.sha.slice(0, 7)}
        </CardTitle>
        <CardDescription>{ci.checks.length ? `${passed} passed, ${failed} failed${ci.checks.length - passed - failed ? `, ${ci.checks.length - passed - failed} other` : ""}.` : "This commit has no CI checks."}</CardDescription>
      </CardHeader>
      {ci.checks.length > 0 && (
        <CardContent>
          <ul className="divide-y rounded-lg border">
            {sorted.map((x) => {
              const s = stateMeta[x.state];
              const ms = x.started && x.finished ? Date.parse(x.finished) - Date.parse(x.started) : null;
              return (
                <li key={`${x.name}/${x.id}`} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2">
                  <s.icon aria-label={x.state} className={cn("mt-0.5 size-4 shrink-0", s.className, s.spin && "motion-safe:animate-spin")} />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-sm [overflow-wrap:anywhere]">{x.name}</span>
                      {x.required && <Badge variant="outline">required</Badge>}
                      {x.class && <CheckClassBadge cls={x.class} />}
                    </div>
                    {x.why && <p className="text-xs text-muted-foreground">{x.why[0]!.toUpperCase() + x.why.slice(1)}.</p>}
                  </div>
                  <div className="ml-7 flex items-center gap-2 text-xs text-muted-foreground sm:ml-0">
                    <span className="capitalize">{x.state}</span>
                    {ms !== null && ms >= 0 && <span className="font-mono">{fmtMs(ms)}</span>}
                    {x.url && (
                      <Button variant="ghost" size="icon-sm" asChild>
                        <a href={x.url} target="_blank" rel="noreferrer" aria-label={`Open ${x.name} on the host`}>
                          <ExternalLink />
                        </a>
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </CardContent>
      )}
    </Card>
  );
}
