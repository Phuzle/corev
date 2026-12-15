import { ArrowRight, CircleAlert, Eye, GitMerge, GitPullRequest, Hourglass, Info, Layers, Play, RefreshCw, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { type Column, DataTable } from "@/components/data/data-table";
import { BulkBar } from "@/components/data/view-toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { hostMeta } from "../data";
import { HostIcon, Meter, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { Help, NextBadge, PrRow, PrSheet } from "../prs/parts";
import { groupProgress, hostGaps, nextMeta, type NextStep, type PR, prGroups, prs, repoGlance } from "../prs-data";

const NEEDS_YOU: NextStep[] = ["fix-conflicts", "fix-ci", "address-changes", "resolve-threads", "ready", "draft"];

type RepoRow = (typeof repoGlance)[number];

function repoColumns(href: (screen: string, params?: Record<string, string>) => string): Column<RepoRow>[] {
  const num = (id: keyof RepoRow, header: string, danger?: boolean): Column<RepoRow> => ({
    id,
    header,
    cell: (r) => <span className={cn("tabular-nums", danger && (r[id] as number) > 0 && "text-destructive")}>{r[id] as number}</span>,
    sortValue: (r) => r[id] as number,
    align: "right",
  });
  return [
    {
      id: "repo",
      header: "Repository",
      cell: (r) => (
        <span className="inline-flex items-center gap-2">
          <a href={href("prs", { repo: r.repo, mine: "0" })} className="inline-flex items-center gap-2 font-mono text-sm hover:underline">
            <HostIcon host={r.host} /> {r.repo}
          </a>
          {hostGaps[r.host] && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Info className="size-3.5 text-muted-foreground" />
              </TooltipTrigger>
              <TooltipContent className="max-w-64">
                {hostMeta[r.host].name} doesn't tell corev {hostGaps[r.host]!.join(" or ")}.
              </TooltipContent>
            </Tooltip>
          )}
        </span>
      ),
      sortValue: (r) => r.repo,
      className: "w-full",
    },
    num("open", "Open"),
    num("failing", "CI failing", true),
    num("awaiting", "Awaiting review"),
    num("merged", "Merged (7d)"),
  ];
}

export default function PrsOverview() {
  const { href, edition, go } = useNav();
  const [repoSel, setRepoSel] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<PR | null>(null);
  const [hideDrafts, setHideDrafts] = useState(false);
  const live = prs.filter((p) => !(hideDrafts && p.draft));
  const mineOpen = live.filter((p) => p.mine && p.state === "open");
  const needsYou = mineOpen.filter((p) => NEEDS_YOU.includes(p.next)).sort((a, b) => nextMeta[a.next].rank - nextMeta[b.next].rank);
  const asked = live.filter((p) => p.askedOfMe && p.state === "open");
  const waiting = mineOpen.filter((p) => p.next === "wait-review" || p.next === "wait-ci");
  const merged = live.filter((p) => p.mine && p.state === "merged");
  const steps = (Object.keys(nextMeta) as NextStep[]).filter((s) => s !== "merged" && s !== "closed" && s !== "review-it");
  const byStep = steps.map((s) => ({ step: s, n: mineOpen.filter((p) => p.next === s).length })).filter((x) => x.n > 0);
  const maxStep = Math.max(...byStep.map((x) => x.n));
  const groups = prGroups.filter((g) => !g.archived);

  const tiles: { label: string; n: number; icon: typeof Eye; tone: string; to: Record<string, string>; help: string }[] = [
    {
      label: "Needs you",
      n: needsYou.length,
      icon: CircleAlert,
      tone: "text-destructive",
      to: { mine: "1", next: "attention" },
      help: "Your open PRs whose next step is yours: conflicts, failing CI, requested changes, open threads, ready to merge or still a draft.",
    },
    { label: "Reviews asked of you", n: asked.length, icon: Eye, tone: "text-primary", to: { asked: "1" }, help: "Open PRs where someone asked you to review." },
    {
      label: "Waiting on others",
      n: waiting.length,
      icon: Hourglass,
      tone: "text-sky-600 dark:text-sky-400",
      to: { mine: "1", next: "waiting" },
      help: "Your open PRs waiting for a reviewer or for CI.",
    },
    {
      label: "Merged this week",
      n: merged.length,
      icon: GitMerge,
      tone: "text-violet-600 dark:text-violet-400",
      to: { mine: "1", state: "merged", updated: "7d" },
      help: "Your PRs merged in the last 7 days.",
    },
  ];

  return (
    <>
      <PageHeader
        title="Overview"
        description="Your pull requests on every connected host: what needs you, what you're asked to review, and what's on its way."
        actions={
          <>
            <ToggleGroup type="single" size="sm" variant="outline" value={hideDrafts ? "hide" : "show"} onValueChange={(v) => v && setHideDrafts(v === "hide")}>
              <ToggleGroupItem value="show">With drafts</ToggleGroupItem>
              <ToggleGroupItem value="hide">No drafts</ToggleGroupItem>
            </ToggleGroup>
            <Button variant="outline" onClick={() => toast.info("Refreshed from 5 hosts", { description: "2 PRs changed since 14:02" })}>
              <RefreshCw /> Refresh
            </Button>
          </>
        }
      />

      {edition === "enterprise" && (
        <p className="mb-4 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Users className="size-3.5" /> Showing repositories your teams can read (Platform, Payments). Accounts are the org's git host connections.
        </p>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <a key={t.label} href={href("prs", t.to)} className="group">
            <Card className="gap-1 py-4 transition-colors group-hover:border-primary/40">
              <CardHeader className="px-4">
                <CardDescription className="flex items-center gap-1.5">
                  <t.icon className={cn("size-4", t.tone)} /> {t.label} <Help>{t.help}</Help>
                </CardDescription>
              </CardHeader>
              <CardContent className="flex items-end justify-between px-4">
                <span className="text-3xl font-semibold tabular-nums">{t.n}</span>
                <ArrowRight className="size-4 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
              </CardContent>
            </Card>
          </a>
        ))}
      </div>

      <div className="mb-6 grid gap-4 xl:grid-cols-2">
        <Card className="gap-0 py-0">
          <CardHeader className="border-b py-3">
            <CardTitle className="flex items-center gap-1.5 text-sm">
              <CircleAlert className="size-4 text-destructive" /> Needs you
            </CardTitle>
            <CardAction>
              <Button size="sm" variant="ghost" asChild>
                <a href={href("prs", { mine: "1", next: "attention" })}>
                  All {needsYou.length} <ArrowRight />
                </a>
              </Button>
            </CardAction>
          </CardHeader>
          <ul className="divide-y">
            {needsYou.slice(0, 5).map((p) => (
              <PrRow key={p.id} pr={p} compact onOpen={() => setOpen(p)} />
            ))}
          </ul>
        </Card>
        <Card className="gap-0 py-0">
          <CardHeader className="border-b py-3">
            <CardTitle className="flex items-center gap-1.5 text-sm">
              <Eye className="size-4 text-primary" /> Reviews asked of you
            </CardTitle>
            <CardAction>
              <Button size="sm" variant="ghost" asChild>
                <a href={href("prs", { asked: "1" })}>
                  All {asked.length} <ArrowRight />
                </a>
              </Button>
            </CardAction>
          </CardHeader>
          <ul className="divide-y">
            {asked.map((p) => (
              <PrRow key={p.id} pr={p} compact onOpen={() => setOpen(p)} />
            ))}
          </ul>
        </Card>
      </div>

      <div className="mb-6 grid gap-4 xl:grid-cols-[1fr_1.4fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Where your PRs stand</CardTitle>
            <CardDescription>Your {mineOpen.length} open PRs by next step.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {byStep.map(({ step, n }) => (
              <a key={step} href={href("prs", { mine: "1", next: step })} className="grid grid-cols-[9.5rem_1fr_2rem] items-center gap-3 rounded px-1 py-0.5 hover:bg-muted">
                <NextBadge step={step} short />
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div className={cn("h-full rounded-full", nextMeta[step].bar)} style={{ width: `${(n / maxStep) * 100}%` }} />
                </div>
                <span className="text-right text-sm tabular-nums">{n}</span>
              </a>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5 text-sm">
              <Layers className="size-4 text-muted-foreground" /> PR groups in progress
            </CardTitle>
            <CardDescription>Changes that span repositories, until every PR has merged.</CardDescription>
            <CardAction>
              <Button size="sm" variant="ghost" asChild>
                <a href={href("pr-groups")}>
                  All groups <ArrowRight />
                </a>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-4">
            {groups.map((g) => {
              const pg = groupProgress(g);
              return (
                <a key={g.id} href={href("pr-group", { group: g.id })} className="block space-y-1.5 rounded-md p-2 -m-2 hover:bg-muted/60">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-medium">{g.name}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {pg.merged} of {pg.total} merged
                    </span>
                  </div>
                  <Meter value={pg.merged} max={pg.total} className="[&>div]:bg-primary" />
                  <div className="flex flex-wrap gap-1.5">
                    {pg.open.map((p) => (
                      <span key={p.id} className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <HostIcon host={p.host} className="size-3" /> {p.repo.split("/")[1]}: <NextBadge step={p.next} short className="h-5 text-[11px]" />
                      </span>
                    ))}
                  </div>
                </a>
              );
            })}
          </CardContent>
        </Card>
      </div>

      <Card className="gap-0 py-0">
        <CardHeader className="border-b py-3">
          <CardTitle className="text-sm">Repositories at a glance</CardTitle>
        </CardHeader>
        <DataTable
          label="Repositories"
          rows={repoGlance}
          columns={repoColumns(href)}
          rowId={(r) => r.repo}
          selected={repoSel}
          onSelectedChange={setRepoSel}
          defaultSort={{ id: "failing", dir: "desc" }}
        />
      </Card>

      <BulkBar count={repoSel.size} onClear={() => setRepoSel(new Set())} noun={repoSel.size === 1 ? "repository" : "repositories"}>
        <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => go("prs", { repo: [...repoSel].join(","), mine: "0" })}>
          <GitPullRequest /> Show their PRs
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => toast("Queues a corev review of each open PR in them")}>
          <Play /> Review open PRs
        </Button>
      </BulkBar>

      <PrSheet pr={open} onOpenChange={(o) => !o && setOpen(null)} />
    </>
  );
}
