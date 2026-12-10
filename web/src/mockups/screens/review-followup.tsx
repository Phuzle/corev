import { cn } from "cn";
import {
  ArrowRight,
  BookmarkX,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleSlash,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  History,
  type LucideIcon,
  MoreHorizontal,
  Play,
  RotateCw,
  TriangleAlert,
  Undo2,
  UserRound,
  Workflow,
  X,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { HostTile, PageHeader, PersonAvatar } from "../kit";
import { useNav } from "../lib/nav";
import { review } from "../data";
import type { RunPrefill } from "../lib/run-prefill";
import { EstimateLine, NewReviewDialog, SeverityChip } from "./new-review-dialog";
import { Inline } from "./review";
import { type FollowupStatus as Status, followupPrefill, pr482BaseCommit, pr482EarlierFindings, pr482HeadCommit, pr482NewCommits, pr482RejectedFindings, pr482Run3Head, pr482Runs, pr482SinceCommit, run3, run3Options } from "../data";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const commitUrl = (sha: string) => `${review.url.replace(/\/pull\/\d+$/, "")}/commit/${sha}`;

const statusMeta: Record<Status, { label: string; icon: LucideIcon; className: string }> = {
  present: { label: "Still present", icon: CircleDot, className: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  fixed: { label: "Fixed", icon: CircleCheck, className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
  outdated: { label: "Outdated", icon: CircleSlash, className: "bg-muted text-muted-foreground" },
};

function StatusChip({ status }: { status: Status }) {
  const s = statusMeta[status];
  return (
    <Badge className={s.className}>
      <s.icon aria-hidden /> {s.label}
    </Badge>
  );
}

/**
 * One review thread per PR: new-commits banner (incremental by default), run history,
 * earlier findings matched to the new code, and rejected findings corev remembers.
 * ?scope=full, ?fresh=1 and ?dialog=1 open those states directly.
 */
export default function ReviewFollowup() {
  const { edition, params, href } = useNav();
  const [scope, setScope] = useState<"since" | "full">(params.scope === "full" || params.fresh === "1" ? "full" : "since");
  const [fresh, setFresh] = useState(params.fresh === "1");
  const [dismissed, setDismissed] = useState(false);
  const [dialog, setDialog] = useState<{ open: boolean; prefill?: RunPrefill }>(() => ({ open: params.dialog === "1", prefill: params.dialog === "1" ? followupPrefill() : undefined }));
  const [filter, setFilter] = useState<"all" | Status>("all");
  const [remembered, setRemembered] = useState(pr482RejectedFindings);

  const counts = { fixed: 0, present: 0, outdated: 0 } as Record<Status, number>;
  for (const f of pr482EarlierFindings) counts[f.status]++;
  const shown = pr482EarlierFindings.filter((f) => filter === "all" || f.status === filter);
  const totalCost = pr482Runs.reduce((a, r) => a + Number(r.cost.slice(1)), 0);

  const startFollowup = () => setDialog({ open: true, prefill: followupPrefill() });
  const recheck = (id: string, agents: string[], file: string) =>
    setDialog({ open: true, prefill: { ...run3Options, sinceCommit: undefined, findingId: id, agents, files: [file], source: "rerun", from: run3 } });

  const forget = (id: string) => {
    const r = remembered.find((x) => x.id === id);
    if (!r) return;
    setRemembered((l) => l.filter((x) => x.id !== id));
    toast.info("corev can raise it again", {
      description: `“${r.title}” is forgotten. The next run may report it.`,
      action: { label: "Undo", onClick: () => setRemembered((l) => (l.some((x) => x.id === id) ? l : [...l, r].sort((a, b) => a.id.localeCompare(b.id)))) },
    });
  };

  return (
    <>
      <PageHeader
        title={review.title}
        actions={
          <>
            <Button variant="outline" asChild>
              <a href={href("review")}>
                <GitPullRequest /> Open Run 2
              </a>
            </Button>
            <Button variant="outline" asChild>
              <a href={review.url} target="_blank" rel="noreferrer">
                <BrandIcon brand="github" tone="mono" /> GitHub <ExternalLink />
              </a>
            </Button>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <HostTile host={review.host} size="sm" />
            <span className="font-mono text-sm">
              {review.repo}
              {review.ref}
            </span>
          </span>
          <span className="inline-flex min-w-0 items-center gap-1">
            <GitBranch className="size-3 shrink-0" />
            <span className="truncate font-mono">
              {review.branch} → {review.base}
            </span>
          </span>
          <span>@{review.author}</span>
          <span className="inline-flex items-center gap-1">
            <History className="size-3" /> {plural(pr482Runs.length, "run")} · ${totalCost.toFixed(2)}
          </span>
        </div>
      </PageHeader>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-6">
          {/* New commits */}
          {dismissed ? (
            <Alert>
              <GitCommitHorizontal />
              <AlertTitle>{plural(pr482NewCommits.length, "new commit")} not reviewed yet</AlertTitle>
              <AlertDescription>
                {pr482SinceCommit}..{pr482HeadCommit}. corev asks again on the next push.
              </AlertDescription>
              <AlertAction>
                <Button size="xs" variant="outline" onClick={() => setDismissed(false)}>
                  <Undo2 /> Show
                </Button>
              </AlertAction>
            </Alert>
          ) : (
            <Card className="ring-primary/30">
              <CardHeader>
                <CardTitle className="flex items-start gap-2 leading-snug">
                  <GitCommitHorizontal className="mt-0.5 size-4 shrink-0 text-primary" />
                  {plural(pr482NewCommits.length, "new commit")} since the last run: review only what changed?
                </CardTitle>
                <CardDescription>Pushed to {review.branch} after Run 3. Nothing runs until you press Start in the next step.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <ul className="divide-y rounded-lg border text-sm">
                  {pr482NewCommits.map((c) => (
                    <li key={c.sha} className="flex min-w-0 items-center gap-2 px-3 py-2">
                      <GitCommitHorizontal className="size-4 shrink-0 text-muted-foreground" />
                      <a href={commitUrl(c.sha)} target="_blank" rel="noreferrer" className="shrink-0 font-mono text-xs hover:underline">
                        {c.sha}
                      </a>
                      <span className="min-w-0 flex-1 truncate">{c.message}</span>
                      <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
                        @{c.author} · {c.when}
                      </span>
                    </li>
                  ))}
                </ul>

                <RadioGroup value={scope} onValueChange={(v) => setScope(v as typeof scope)} className="gap-2">
                  <FieldLabel htmlFor="scope-since">
                    <Field orientation="horizontal" data-disabled={fresh || undefined}>
                      <RadioGroupItem value="since" id="scope-since" disabled={fresh} />
                      <FieldContent>
                        <FieldTitle>
                          <GitCommitHorizontal className="size-3.5 text-muted-foreground" /> Only what changed
                        </FieldTitle>
                        <FieldDescription>
                          <span className="font-mono">
                            {pr482SinceCommit}..{pr482HeadCommit}
                          </span>{" "}
                          · {plural(pr482NewCommits.length, "commit")} · 4 files. Earlier findings are matched to the new code.
                        </FieldDescription>
                        <EstimateLine repo={review.repo} groupId="payments-strict" scope="since" />
                      </FieldContent>
                    </Field>
                  </FieldLabel>
                  <FieldLabel htmlFor="scope-full">
                    <Field orientation="horizontal">
                      <RadioGroupItem value="full" id="scope-full" />
                      <FieldContent>
                        <FieldTitle>
                          <GitPullRequest className="size-3.5 text-muted-foreground" /> Whole PR
                        </FieldTitle>
                        <FieldDescription>
                          <span className="font-mono">
                            {pr482BaseCommit}..{pr482HeadCommit}
                          </span>{" "}
                          · 15 files. Takes longer; use it after a big rewrite.
                        </FieldDescription>
                        <EstimateLine repo={review.repo} groupId="payments-strict" scope="full" />
                      </FieldContent>
                    </Field>
                  </FieldLabel>
                </RadioGroup>

                <Field orientation="horizontal" className="rounded-lg border p-3">
                  <FieldContent>
                    <FieldLabel htmlFor="fresh">Start fresh</FieldLabel>
                    <FieldDescription className="text-xs">
                      Ignores earlier findings and the {plural(remembered.length, "remembered rejection")} below. Every finding is raised as new, including ones someone rejected, and nothing is marked fixed. Reviews the whole PR.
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

                <div className="flex flex-wrap gap-2">
                  <Button onClick={startFollowup}>
                    <Play /> {fresh ? "Review fresh…" : scope === "since" ? `Review ${plural(pr482NewCommits.length, "new commit")}…` : "Review whole PR…"}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setDismissed(true);
                      toast.info("Not now", { description: "corev asks again on the next push." });
                    }}
                  >
                    <X /> Not now
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Earlier findings */}
          <Card className="gap-0 py-0">
            <CardHeader className="border-b py-4">
              <CardTitle>Earlier findings</CardTitle>
              <CardDescription>
                As of Run 3: each finding from Runs 1 and 2 was matched to the code at {pr482Run3Head}.
              </CardDescription>
            </CardHeader>
            <div className="overflow-x-auto border-b px-4 py-3">
              <ToggleGroup type="single" size="sm" variant="outline" value={filter} onValueChange={(v) => v && setFilter(v as typeof filter)}>
                <ToggleGroupItem value="all">All {pr482EarlierFindings.length}</ToggleGroupItem>
                {(["present", "fixed", "outdated"] as const).map((s) => {
                  const m = statusMeta[s];
                  return (
                    <ToggleGroupItem key={s} value={s}>
                      <m.icon /> {m.label} {counts[s]}
                    </ToggleGroupItem>
                  );
                })}
              </ToggleGroup>
            </div>
            <ul className="divide-y">
              {shown.map((f) => (
                <li key={f.id} className="flex items-start gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusChip status={f.status} />
                      <SeverityChip severity={f.severity} />
                      <span className="text-xs text-muted-foreground">
                        Raised in Run {f.raisedIn} by {f.agents.join(", ")}
                      </span>
                    </div>
                    <div className={cn("text-sm font-medium leading-snug", f.status !== "present" && "text-muted-foreground")}>
                      <Inline text={f.title} />
                    </div>
                    <div className="truncate font-mono text-xs text-muted-foreground">
                      {f.file}:{f.line}
                      {f.nowLine && f.nowLine !== f.line && <span> → line {f.nowLine}</span>}
                    </div>
                    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                      {f.status === "present" ? <RotateCw className="mt-0.5 size-3.5 shrink-0" /> : <GitCommitHorizontal className="mt-0.5 size-3.5 shrink-0" />}
                      <span className="min-w-0">
                        {f.status === "present" || !f.commit ? (
                          f.note
                        ) : (
                          <>
                            {f.status === "fixed" ? "Fixed" : f.reason} in{" "}
                            <a href={commitUrl(f.commit.sha)} target="_blank" rel="noreferrer" className="font-mono text-foreground hover:underline">
                              {f.commit.sha}
                            </a>{" "}
                            · {f.status === "fixed" ? f.commit.message : f.note} · Run {f.commit.run}
                          </>
                        )}
                      </span>
                    </p>
                  </div>
                  <DropdownMenu>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label="More actions">
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                      </TooltipTrigger>
                      <TooltipContent>More actions</TooltipContent>
                    </Tooltip>
                    <DropdownMenuContent align="end" className="w-56">
                      {f.status === "present" && (
                        <DropdownMenuItem onSelect={() => recheck(f.id, f.agents, f.file)}>
                          <RotateCw /> Re-check this finding
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem asChild>
                        <a href={href("review")}>
                          <GitPullRequest /> Open in Run {f.raisedIn}
                        </a>
                      </DropdownMenuItem>
                      {f.commit && (
                        <DropdownMenuItem asChild>
                          <a href={commitUrl(f.commit.sha)} target="_blank" rel="noreferrer">
                            <GitCommitHorizontal /> Open commit {f.commit.sha}
                          </a>
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          {/* Run history */}
          <Card className="gap-0 py-0">
            <CardHeader className="border-b py-4">
              <CardTitle className="flex items-center gap-2">
                <History className="size-4 text-muted-foreground" /> Run history
              </CardTitle>
              <CardDescription>One thread per PR. Each run starts where the last one stopped.</CardDescription>
              <CardAction className="font-mono text-xs text-muted-foreground">${totalCost.toFixed(2)}</CardAction>
            </CardHeader>
            <ol className="divide-y">
              {!dismissed && (
                <li className="flex items-start gap-2 bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
                  <CircleDashed className="mt-0.5 size-3.5 shrink-0" />
                  <span className="min-w-0">
                    Not reviewed yet:{" "}
                    <span className="font-mono">
                      {pr482SinceCommit}..{pr482HeadCommit}
                    </span>{" "}
                    · {plural(pr482NewCommits.length, "commit")}
                  </span>
                </li>
              )}
              {pr482Runs.map((r) => (
                <li key={r.n} className="space-y-1.5 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <a href={href("review")} className="text-sm font-medium hover:underline">
                      Run {r.n}
                    </a>
                    <Badge variant="outline" className="gap-1 font-normal">
                      {r.kind === "incremental" ? <GitCommitHorizontal /> : <GitPullRequest />}
                      {r.kind === "incremental" ? "New commits" : "Whole PR"}
                    </Badge>
                    {r.n === pr482Runs[0].n && <Badge variant="secondary">Latest</Badge>}
                    <span className="ml-auto text-xs text-muted-foreground">{r.when}</span>
                  </div>
                  <div className="flex min-w-0 items-center gap-1 font-mono text-xs">
                    <GitCommitHorizontal className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">
                      {r.from}..{r.to}
                    </span>
                    <span className="shrink-0 text-muted-foreground">· {plural(r.commits, "commit")}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      {r.trigger.brand ? <BrandIcon brand={r.trigger.brand} tone="mono" className="size-3" /> : <r.trigger.icon className="size-3" />}
                      {r.trigger.label}
                    </span>
                    <a href={href("group-history")} className="inline-flex items-center gap-1 hover:text-foreground hover:underline">
                      <Workflow className="size-3" /> {r.group}
                    </a>
                    <span className="font-mono">{r.cost}</span>
                    <span className="inline-flex items-center gap-1">
                      <TriangleAlert className="size-3" /> {r.found} found
                    </span>
                    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                      <CircleCheck className="size-3" /> {r.fixed} fixed
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          </Card>

          {/* Rejected findings */}
          <Card className="gap-0 py-0">
            <CardHeader className="border-b py-4">
              <CardTitle className="flex items-center gap-2">
                <BookmarkX className="size-4 text-muted-foreground" /> Rejected findings corev remembers
              </CardTitle>
              <CardDescription>corev doesn't raise these again on this PR unless the code they point at changes. Forget one to let corev raise it again.</CardDescription>
            </CardHeader>
            {fresh && (
              <div className="flex items-start gap-2 border-b bg-amber-500/10 px-4 py-2.5 text-xs text-amber-700 dark:text-amber-400">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" /> Start fresh is on: the next run ignores these and may raise them again.
              </div>
            )}
            {remembered.length === 0 ? (
              <Empty className="py-8">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <BookmarkX />
                  </EmptyMedia>
                  <EmptyTitle>No rejected findings</EmptyTitle>
                  <EmptyDescription>When you reject a finding as a false positive, corev remembers it here for this PR.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ul className="divide-y">
                {remembered.map((r) => (
                  <li key={r.id} className="space-y-2 px-4 py-3">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <SeverityChip severity={r.severity} />
                          <Badge variant="outline" className="font-normal text-muted-foreground">
                            <X /> Rejected
                          </Badge>
                        </div>
                        <div className="text-sm font-medium leading-snug">{r.title}</div>
                        <div className="truncate font-mono text-xs text-muted-foreground">
                          {r.file}:{r.line}
                        </div>
                      </div>
                      <Button size="xs" variant="outline" onClick={() => forget(r.id)}>
                        <Undo2 /> Forget
                      </Button>
                    </div>
                    <blockquote className="border-l-2 pl-3 text-sm text-foreground/90">{r.reason}</blockquote>
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      {edition === "enterprise" ? <PersonAvatar initials={r.by.initials} className="size-5" /> : <UserRound className="size-3.5" />}
                      <span>
                        Rejected by {edition === "enterprise" ? r.by.name : "you"} · Run {r.run} · {r.when}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <a href={href("review")} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground hover:underline">
            Open the full review of Run 2 <ArrowRight className="size-3.5" />
          </a>
        </div>
      </div>

      <NewReviewDialog
        open={dialog.open}
        onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
        prefill={dialog.prefill}
        startFresh={dialog.prefill?.source === "followup" ? fresh : undefined}
        wholePr={dialog.prefill?.source === "followup" ? scope === "full" : undefined}
      />
    </>
  );
}
