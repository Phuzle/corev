// Pieces of the pull request pages: badges, a PR row, card and table columns, its ⋯ menu,
// the detail sheet, and the context that gives every row the PR groups and group actions.
import type { PrGroupSummary, PrHost, PrSourceError, PrView } from "@shared/prs";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CircleCheck,
  CircleDashed,
  CircleX,
  Copy,
  ExternalLink,
  FileDiff,
  FolderPlus,
  GitBranch,
  GitCommitHorizontal,
  Info,
  Layers,
  ListChecks,
  LoaderCircle,
  MessagesSquare,
  MoreHorizontal,
  Play,
  RotateCcw,
  Sparkles,
  Tag,
  Terminal,
} from "lucide-react";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { cn } from "cn";
import { useNewReview } from "@/app/new-review-context";
import type { Column } from "@/components/data/data-table";
import { HostIcon, HostTile } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { missingReason, useAccess } from "@/lib/can";
import { NewGroupDialog } from "./dialogs";
import { ago, ciMeta, ciRank, copyText, hostLinks, hostName, initialsOf, nextMeta, nextRank, prRef, reviewMeta, reviewRank, took, useGroupActions, usePrGroups } from "./lib";

// ---------------------------------------------------------------- context

interface PrCtx {
  ws: string;
  /** What each host can't tell corev. */
  gaps: Map<PrHost, string[]>;
  /** Groups in progress, for "Add to PR group". */
  groups: PrGroupSummary[];
  /** null: the member may change PR groups; otherwise why not. */
  writeWhy: string | null;
  open: (pr: PrView) => void;
  add: (g: PrGroupSummary, prs: PrView[]) => void;
  newGroup: (prs: PrView[]) => void;
  review: (prs: PrView[]) => void;
}

const Ctx = createContext<PrCtx | null>(null);

export function usePrCtx() {
  const v = useContext(Ctx);
  if (!v) throw new Error("usePrCtx outside PrProvider");
  return v;
}

/** Why the signed-in member can't change PR groups (Enterprise, without review.run), or null. */
export function useWriteWhy(ws: string) {
  const { enterprise, access, loading } = useAccess(ws);
  if (!enterprise) return null;
  return loading ? "Checking your access…" : missingReason(access, "review.run");
}

/** Wraps a page: the PR sheet, the New PR group dialog, and the group actions every row's menu uses. */
export function PrProvider({ ws, gaps, children }: { ws: string; gaps: Map<PrHost, string[]>; children: ReactNode }) {
  const [open, setOpen] = useState<PrView | null>(null);
  const [creating, setCreating] = useState<PrView[] | null>(null);
  const groups = usePrGroups(ws);
  const actions = useGroupActions(ws);
  const startReview = useNewReview();
  const writeWhy = useWriteWhy(ws);
  const value = useMemo<PrCtx>(
    () => ({
      ws,
      gaps,
      groups: (groups.data?.groups ?? []).filter((g) => !g.archived),
      writeWhy,
      open: setOpen,
      add: (g, prs) => void actions.add(g, prs),
      newGroup: setCreating,
      review: (prs) => startReview({ refs: prs.map((p) => p.ref) }),
    }),
    [ws, gaps, groups.data, writeWhy, actions, startReview],
  );
  return (
    <Ctx.Provider value={value}>
      {children}
      <PrSheet pr={open} onOpenChange={(o) => !o && setOpen(null)} />
      <NewGroupDialog ws={ws} prs={creating} onOpenChange={(o) => !o && setCreating(null)} />
    </Ctx.Provider>
  );
}

// ---------------------------------------------------------------- small parts

export function Help({ children }: { children: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="inline-flex rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" aria-label={children}>
          <Info className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{children}</TooltipContent>
    </Tooltip>
  );
}

/** A control a member can't use: disabled, with why in its tooltip. */
export function Disabled({ why, children }: { why: string | null; children: ReactNode }) {
  if (!why) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex cursor-not-allowed [&>*]:pointer-events-none" aria-label={why}>
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{why}</TooltipContent>
    </Tooltip>
  );
}

export function NextBadge({ step, short, className }: { step: PrView["next"]; short?: boolean; className?: string }) {
  const m = nextMeta[step];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge tabIndex={0} className={cn("border-transparent", m.tone, className)}>
          <m.icon /> {short ? m.short : m.label}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{m.help}</TooltipContent>
    </Tooltip>
  );
}

export function PersonMark({ login, src, className }: { login: string; src?: string | null; className?: string }) {
  return (
    <Avatar className={cn("size-5", className)}>
      {src && <AvatarImage src={src} alt="" />}
      <AvatarFallback className="text-[9px]">{initialsOf(login)}</AvatarFallback>
    </Avatar>
  );
}

export function AuthorCell({ pr, className }: { pr: PrView; className?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5 text-sm", className)}>
      <PersonMark login={pr.author} src={pr.author_avatar} />
      <span className="truncate">@{pr.author}</span>
    </span>
  );
}

const checkIcon = (s: PrView["ci"]["checks"][number]["state"]) =>
  s === "failed" ? (
    <CircleX className="size-3.5 text-destructive" />
  ) : s === "running" || s === "queued" ? (
    <LoaderCircle className="size-3.5 animate-spin text-sky-600 dark:text-sky-400" />
  ) : s === "passed" ? (
    <CircleCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />
  ) : (
    <CircleDashed className="size-3.5 text-muted-foreground" />
  );

export function CiPill({ pr }: { pr: PrView }) {
  const { open } = usePrCtx();
  const c = pr.ci;
  const n = (s: string) => c.checks.filter((x) => x.state === s).length;
  const Icon = c.state === "failed" ? CircleX : c.state === "running" ? LoaderCircle : c.state === "passed" ? CircleCheck : CircleDashed;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" onClick={() => open(pr)} className={cn("inline-flex items-center gap-1 rounded px-1 text-xs whitespace-nowrap hover:bg-muted", ciMeta[c.state].tone)}>
          <Icon className={cn("size-3.5", c.state === "running" && "animate-spin")} />
          {c.state === "failed"
            ? `${n("failed")} failed`
            : c.state === "running"
              ? `${n("running") + n("queued")} running`
              : c.state === "passed"
                ? `${n("passed")}/${c.checks.length}`
                : ciMeta[c.state].label}
        </button>
      </TooltipTrigger>
      <TooltipContent>CI: {ciMeta[c.state].label}. Only the latest run of each check counts. Click for the checks.</TooltipContent>
    </Tooltip>
  );
}

export function ReviewPill({ pr, iconOnly }: { pr: PrView; iconOnly?: boolean }) {
  const m = reviewMeta[pr.review.state];
  const rs = pr.review.reviewers;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className={cn("inline-flex items-center gap-1 text-xs", m.tone)}>
          <m.icon className="size-3.5" />
          {!iconOnly && <span className="hidden lg:inline">{m.label}</span>}
          {rs.length > 0 && (
            <span className="ml-0.5 flex -space-x-1.5">
              {rs.slice(0, 3).map((r) => (
                <PersonMark key={r.login} login={r.login} src={r.avatar} className="size-4 ring-2 ring-background [&_[data-slot=avatar-fallback]]:text-[8px]" />
              ))}
            </span>
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {m.label}
        {rs.length > 0 && `: ${rs.map((r) => `@${r.login} (${r.state === "requested" ? "asked" : r.state})`).join(", ")}`}
      </TooltipContent>
    </Tooltip>
  );
}

export function ThreadsPill({ pr }: { pr: PrView }) {
  const t = pr.threads;
  if (t === null)
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <MessagesSquare className="size-3.5" /> –
          </span>
        </TooltipTrigger>
        <TooltipContent>{hostName(pr.host)} doesn't report unresolved threads.</TooltipContent>
      </Tooltip>
    );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className={cn("inline-flex items-center gap-1 text-xs", t.unresolved > 0 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground")}>
          <MessagesSquare className="size-3.5" /> {t.unresolved}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {t.unresolved} unresolved thread{t.unresolved === 1 ? "" : "s"}
        {pr.comments !== null && ` · ${pr.comments} comments`}
      </TooltipContent>
    </Tooltip>
  );
}

const corevLabel = (c: NonNullable<PrView["corev"]>) =>
  c.state === "running" ? "reviewing…" : c.state === "queued" ? "queued" : c.state === "error" ? "failed" : c.findings ? `${c.findings} finding${c.findings === 1 ? "" : "s"}` : "clean";

export function CorevPill({ pr }: { pr: PrView }) {
  const { ws } = usePrCtx();
  const c = pr.corev;
  if (!c) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          to="/w/$ws/reviews/$id"
          params={{ ws, id: c.review_id }}
          className={cn("inline-flex items-center gap-1 rounded px-1 text-xs whitespace-nowrap text-muted-foreground hover:bg-muted hover:text-foreground", c.state === "error" && "text-destructive")}
        >
          <Sparkles className="size-3.5 text-primary" />
          {corevLabel(c)}
        </Link>
      </TooltipTrigger>
      <TooltipContent>corev's review, {ago(c.at)}. Opens it.</TooltipContent>
    </Tooltip>
  );
}

export function Size({ pr }: { pr: PrView }) {
  if (pr.additions === null || pr.deletions === null) return <span className="text-xs text-muted-foreground">–</span>;
  return (
    <span className="font-mono text-xs whitespace-nowrap">
      <span className="text-emerald-600 dark:text-emerald-400">+{pr.additions}</span> <span className="text-destructive">−{pr.deletions}</span>
    </span>
  );
}

const when = (pr: PrView) => (pr.state === "merged" && pr.merged_at ? `merged ${ago(pr.merged_at)}` : pr.state === "closed" && pr.closed_at ? `closed ${ago(pr.closed_at)}` : ago(pr.updated));

function Stacked({ pr }: { pr: PrView }) {
  if (!pr.stacked_on) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-px font-mono">
          <Layers className="size-3" /> on #{pr.stacked_on}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        Stacked: its base is {pr.base}, the branch of #{pr.stacked_on}. Merge that first.
      </TooltipContent>
    </Tooltip>
  );
}

function Flags({ pr, className }: { pr: PrView; className?: string }) {
  return (
    <>
      {pr.draft && (
        <Badge variant="outline" className={className}>
          <CircleDashed /> Draft
        </Badge>
      )}
      {pr.bot && (
        <Badge variant="outline" className={className}>
          <Bot /> Bot
        </Badge>
      )}
    </>
  );
}

// ---------------------------------------------------------------- menu

export function PrMenu({ pr }: { pr: PrView }) {
  const { groups, add, newGroup, review, writeWhy } = usePrCtx();
  const links = hostLinks(pr);
  const ref = prRef(pr);
  const host = hostName(pr.host);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" variant="ghost" className="size-7" aria-label={`More for ${ref}`}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="font-mono text-xs">{ref}</DropdownMenuLabel>
        {links.open && (
          <DropdownMenuItem asChild>
            <a href={links.open} target="_blank" rel="noreferrer">
              <ExternalLink /> Open on {host}
            </a>
          </DropdownMenuItem>
        )}
        {links.files && (
          <DropdownMenuItem asChild>
            <a href={links.files} target="_blank" rel="noreferrer">
              <FileDiff /> Files
            </a>
          </DropdownMenuItem>
        )}
        {links.checks && (
          <DropdownMenuItem asChild>
            <a href={links.checks} target="_blank" rel="noreferrer">
              <ListChecks /> Checks
            </a>
          </DropdownMenuItem>
        )}
        {links.commits && (
          <DropdownMenuItem asChild>
            <a href={links.commits} target="_blank" rel="noreferrer">
              <GitCommitHorizontal /> Commits
            </a>
          </DropdownMenuItem>
        )}
        {links.open && <DropdownMenuSeparator />}
        {!writeWhy && pr.state === "open" && (
          <DropdownMenuItem onSelect={() => review([pr])}>
            <Play /> Review with corev
          </DropdownMenuItem>
        )}
        {!writeWhy && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <FolderPlus /> Add to PR group
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-w-64">
              {groups.map((g) => (
                <DropdownMenuItem key={g.id} disabled={pr.groups.includes(g.id)} onSelect={() => add(g, [pr])}>
                  <Layers /> <span className="truncate">{g.name}</span>
                  {pr.groups.includes(g.id) && <CircleCheck className="ml-auto" />}
                </DropdownMenuItem>
              ))}
              {groups.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem onSelect={() => newGroup([pr])}>
                <FolderPlus /> New group…
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Copy /> Copy
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {pr.url && (
              <>
                <DropdownMenuItem onSelect={() => void copyText(pr.url!, "the link")}>Link</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void copyText(`[${pr.title}](${pr.url})`, "a Markdown link")}>Markdown link</DropdownMenuItem>
              </>
            )}
            <DropdownMenuItem onSelect={() => void copyText(ref, ref)}>
              <span className="font-mono text-xs">{ref}</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void copyText(pr.head, pr.head)}>
              <GitBranch /> Branch name
            </DropdownMenuItem>
            {pr.host === "github" && pr.host_name === "github.com" && (
              <DropdownMenuItem onSelect={() => void copyText(`gh pr checkout ${pr.number} -R ${pr.repo}`, "the gh command")}>
                <Terminal /> gh pr checkout
              </DropdownMenuItem>
            )}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------- row, card, columns

/** One pull request in a short list (the overview's). */
export function PrRow({ pr }: { pr: PrView }) {
  const { open } = usePrCtx();
  return (
    <li className="flex flex-col gap-2 px-3 py-2.5 sm:px-4">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <HostTile host={pr.host} size="sm" className="mt-0.5" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <button type="button" onClick={() => open(pr)} className="min-w-0 truncate text-left font-medium hover:underline">
              {pr.title}
            </button>
            <Flags pr={pr} />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="font-mono">{prRef(pr)}</span>
            <Stacked pr={pr} />
            <span>@{pr.author}</span>
            <span>{when(pr)}</span>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-8">
        {pr.state === "open" && (
          <>
            <CiPill pr={pr} />
            <ReviewPill pr={pr} />
            <ThreadsPill pr={pr} />
          </>
        )}
        <CorevPill pr={pr} />
        <NextBadge step={pr.next} short />
        <div className="ml-auto flex items-center">
          <PrMenu pr={pr} />
          <Button size="icon" variant="ghost" className="size-7" aria-label={`Details of ${prRef(pr)}`} onClick={() => open(pr)}>
            <ArrowRight />
          </Button>
        </div>
      </div>
    </li>
  );
}

function TitleCell({ pr }: { pr: PrView }) {
  const { open } = usePrCtx();
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <HostIcon host={pr.host} className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={() => open(pr)} className="line-clamp-2 max-w-[28rem] text-left font-medium whitespace-normal hover:underline @xl:truncate">
            {pr.title}
          </button>
          <Flags pr={pr} className="h-5" />
        </div>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
          <span className="font-mono">{prRef(pr)}</span>
          <Stacked pr={pr} />
          <span className="hidden min-w-0 items-center gap-1 @xl:inline-flex">
            <GitBranch className="size-3 shrink-0" />
            <span className="max-w-40 truncate">{pr.head}</span>
          </span>
          {/* Narrow tables drop the CI and Next step columns: the step shows here instead. */}
          <NextBadge step={pr.next} short className="@xl:hidden" />
          {pr.labels.map((l) => (
            <span key={l} className="hidden items-center gap-0.5 @5xl:inline-flex">
              <Tag className="size-3" /> {l}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The columns of every pull request table: the list, a group's PRs. */
export function prColumns(): Column<PrView>[] {
  return [
    { id: "title", header: "Pull request", cell: (p) => <TitleCell pr={p} />, sortValue: (p) => p.title, className: "max-w-0 w-full" },
    { id: "author", header: "Author", cell: (p) => <AuthorCell pr={p} />, sortValue: (p) => p.author, hideBelow: "@3xl" },
    { id: "ci", header: "CI", cell: (p) => (p.state === "open" ? <CiPill pr={p} /> : <span className="text-xs text-muted-foreground">–</span>), sortValue: (p) => ciRank[p.ci.state], hideBelow: "@xl" },
    { id: "review", header: "Review", cell: (p) => <ReviewPill pr={p} iconOnly />, sortValue: (p) => reviewRank[p.review.state], hideBelow: "@2xl" },
    { id: "threads", header: "Threads", cell: (p) => <ThreadsPill pr={p} />, sortValue: (p) => p.threads?.unresolved, align: "right", hideBelow: "@5xl" },
    { id: "corev", header: "corev", cell: (p) => <CorevPill pr={p} />, sortValue: (p) => (p.corev ? p.corev.findings : null), hideBelow: "@6xl" },
    { id: "next", header: "Next step", cell: (p) => <NextBadge step={p.next} />, sortValue: (p) => nextRank(p.next), hideBelow: "@xl" },
    { id: "updated", header: "Updated", cell: (p) => <span className="text-xs whitespace-nowrap text-muted-foreground">{when(p)}</span>, sortValue: (p) => -Date.parse(p.updated), hideBelow: "@xl" },
    { id: "size", header: "Size", cell: (p) => <Size pr={p} />, sortValue: (p) => (p.additions === null ? null : p.additions + (p.deletions ?? 0)), align: "right", hideBelow: "@6xl" },
    { id: "actions", header: <span className="sr-only">Actions</span>, cell: (p) => <RowActions pr={p} /> },
  ];
}

function RowActions({ pr }: { pr: PrView }) {
  const { open } = usePrCtx();
  return (
    <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
      <PrMenu pr={pr} />
      <Button size="icon" variant="ghost" className="size-7" aria-label={`Details of ${prRef(pr)}`} onClick={() => open(pr)}>
        <ArrowRight />
      </Button>
    </div>
  );
}

/** A pull request as a card, for the cards layout. */
export function PrCard({ pr, selected, onSelect }: { pr: PrView; selected?: boolean; onSelect?: (v: boolean) => void }) {
  const { open } = usePrCtx();
  return (
    <Card className={cn("gap-3 py-4", selected && "border-primary ring-1 ring-primary/30")}>
      <CardHeader className="flex items-center gap-2 px-4">
        {onSelect && <Checkbox checked={selected} onCheckedChange={(v) => onSelect(v === true)} aria-label={`Select ${prRef(pr)}`} />}
        <HostIcon host={pr.host} />
        <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{prRef(pr)}</span>
        {pr.stacked_on ? (
          <Badge variant="outline" className="h-5 font-mono">
            <Layers /> on #{pr.stacked_on}
          </Badge>
        ) : null}
        <span className="ml-auto">
          <PrMenu pr={pr} />
        </span>
      </CardHeader>
      <CardContent className="space-y-2 px-4">
        <button type="button" onClick={() => open(pr)} className="line-clamp-2 text-left font-medium hover:underline">
          {pr.title}
        </button>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <AuthorCell pr={pr} className="text-xs" />
          <span>{when(pr)}</span>
          <Size pr={pr} />
          <Flags pr={pr} className="h-5" />
        </div>
      </CardContent>
      <CardFooter className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 pt-3 [.border-t]:pt-3">
        {pr.state === "open" && (
          <>
            <CiPill pr={pr} />
            <ReviewPill pr={pr} />
            <ThreadsPill pr={pr} />
          </>
        )}
        <CorevPill pr={pr} />
        <NextBadge step={pr.next} short className="ml-auto" />
      </CardFooter>
    </Card>
  );
}

// ---------------------------------------------------------------- sheet

function PrSheet({ pr, onOpenChange }: { pr: PrView | null; onOpenChange: (open: boolean) => void }) {
  const { gaps, review, writeWhy, ws } = usePrCtx();
  const navigate = useNavigate();
  const links = pr ? hostLinks(pr) : { open: null };
  const gap = pr ? gaps.get(pr.host) : undefined;
  return (
    <Sheet open={!!pr} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg" onOpenAutoFocus={(e) => e.preventDefault()}>
        {pr && (
          <>
            <SheetHeader className="border-b">
              <div className="flex items-center gap-2 pr-8 text-xs text-muted-foreground">
                <HostIcon host={pr.host} /> <span className="truncate font-mono">{prRef(pr)}</span>
                {pr.stacked_on && (
                  <Badge variant="outline" className="font-mono">
                    <Layers /> on #{pr.stacked_on}
                  </Badge>
                )}
              </div>
              <SheetTitle className="text-base leading-snug">{pr.title}</SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>@{pr.author}</span>
                <span className="inline-flex min-w-0 items-center gap-1 font-mono">
                  <GitBranch className="size-3 shrink-0" /> <span className="truncate">{pr.head}</span> → {pr.base}
                </span>
                <span>opened {ago(pr.created)}</span>
              </SheetDescription>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <NextBadge step={pr.next} />
                {pr.mergeable === "conflicts" && <Badge variant="destructive">Conflicts with {pr.base}</Badge>}
                <Flags pr={pr} />
              </div>
            </SheetHeader>

            <div className="space-y-6 p-4">
              <section className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-sm font-medium">
                  <ListChecks className="size-4 text-muted-foreground" /> Checks <span className="font-normal text-muted-foreground">· latest run of each</span>
                </h3>
                {pr.ci.checks.length ? (
                  <ul className="divide-y rounded-md border">
                    {pr.ci.checks.map((c) => (
                      <li key={c.name} className="flex items-center gap-2 px-3 py-2 text-sm">
                        {checkIcon(c.state)}
                        <span className="min-w-0 flex-1 truncate">{c.name}</span>
                        {c.required && (
                          <Badge variant="outline" className="text-[10px]">
                            Required
                          </Badge>
                        )}
                        <span className="text-xs text-muted-foreground">{took(c.started, c.finished)}</span>
                        {c.url && (
                          <Button size="icon" variant="ghost" className="size-6" aria-label={`Open ${c.name}`} asChild>
                            <a href={c.url} target="_blank" rel="noreferrer">
                              <ExternalLink />
                            </a>
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No checks ran on this commit.</p>
                )}
                {pr.ci.superseded > 0 && <p className="text-xs text-muted-foreground">{pr.ci.superseded} older runs of these checks aren't counted.</p>}
              </section>

              <section className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-sm font-medium">
                  <MessagesSquare className="size-4 text-muted-foreground" /> Reviews
                </h3>
                {pr.review.reviewers.length ? (
                  <ul className="space-y-1.5">
                    {pr.review.reviewers.map((r) => (
                      <li key={r.login} className="flex items-center gap-2 text-sm">
                        <PersonMark login={r.login} src={r.avatar} className="size-6" />
                        <span className="flex-1 truncate">
                          @{r.login}
                          {r.team && <span className="text-muted-foreground"> (team)</span>}
                        </span>
                        <span className="text-xs text-muted-foreground">{r.state === "requested" ? "asked" : r.state === "changes" ? "asked for changes" : r.state}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">Nobody is asked to review yet.</p>
                )}
                <p className="text-sm text-muted-foreground">
                  {pr.comments === null ? `${hostName(pr.host)} doesn't report comments` : `${pr.comments} comments`} ·{" "}
                  {pr.threads === null ? `${hostName(pr.host)} doesn't report unresolved threads` : `${pr.threads.unresolved} unresolved thread${pr.threads.unresolved === 1 ? "" : "s"}`}
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-sm font-medium">
                  <Sparkles className="size-4 text-primary" /> corev
                </h3>
                {pr.corev ? (
                  <p className="text-sm">
                    {pr.corev.state === "running" || pr.corev.state === "queued"
                      ? "Reviewing now."
                      : pr.corev.state === "error"
                        ? `The last review failed, ${ago(pr.corev.at)}.`
                        : `Reviewed ${ago(pr.corev.at)}: ${pr.corev.findings ? `${pr.corev.findings} findings` : "nothing found"}.`}{" "}
                    <Link to="/w/$ws/reviews/$id" params={{ ws, id: pr.corev.review_id }} className="text-primary hover:underline" onClick={() => onOpenChange(false)}>
                      Open the review
                    </Link>
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">corev hasn't reviewed this PR.</p>
                )}
                {pr.state === "open" && (
                  <div className="flex flex-wrap gap-2">
                    <Disabled why={writeWhy}>
                      <Button size="sm" disabled={!!writeWhy} onClick={() => (onOpenChange(false), review([pr]))}>
                        <Play /> {pr.corev ? "Review again" : "Review with corev"}
                      </Button>
                    </Disabled>
                    {pr.ci.state === "failed" && (
                      <Disabled why={writeWhy}>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!!writeWhy}
                          onClick={() => {
                            onOpenChange(false);
                            if (pr.corev) void navigate({ to: "/w/$ws/reviews/$id", params: { ws, id: pr.corev.review_id } });
                            else review([pr]);
                          }}
                        >
                          <Sparkles /> Ask corev's CI doctor
                        </Button>
                      </Disabled>
                    )}
                  </div>
                )}
                {pr.ci.state === "failed" && <p className="text-xs text-muted-foreground">The CI doctor reads the failed checks during a review and suggests fixes in its CI tab.</p>}
              </section>

              {gap && (
                <p className="rounded-md bg-muted/60 p-3 text-xs text-muted-foreground">
                  <Info className="mr-1 inline size-3.5" />
                  {hostName(pr.host)} doesn't tell corev {gap.join(" or ")}.
                </p>
              )}

              <Separator />
              <div className="flex flex-wrap gap-2">
                {links.open && (
                  <Button size="sm" variant="outline" asChild>
                    <a href={links.open} target="_blank" rel="noreferrer">
                      <ExternalLink /> Open on {hostName(pr.host)}
                    </a>
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => void copyText(prRef(pr), prRef(pr))}>
                  <Copy /> Copy reference
                </Button>
                <Button size="sm" variant="outline" onClick={() => void copyText(pr.head, pr.head)}>
                  <GitBranch /> Copy branch
                </Button>
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

// ---------------------------------------------------------------- states

/** The PR groups' progress bar: merged out of those still meant to land. */
export function Progress({ merged, total, className }: { merged: number; total: number; className?: string }) {
  const pct = total ? Math.round((merged / total) * 100) : 0;
  return (
    <div className={cn("h-2 w-full overflow-hidden rounded-full bg-muted", className)} role="meter" aria-label="Merged" aria-valuenow={merged} aria-valuemin={0} aria-valuemax={total}>
      <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Hosts or repos corev couldn't read this time. */
export function SourceErrors({ errors }: { errors: PrSourceError[] | undefined }) {
  if (!errors?.length) return null;
  return (
    <Alert className="mb-4">
      <AlertTriangle />
      <AlertTitle>Couldn't read {errors.length === 1 ? errors[0].where : `${errors.length} sources`}, so some pull requests may be missing</AlertTitle>
      <AlertDescription>
        <ul className="list-inside list-disc">
          {errors.slice(0, 5).map((e) => (
            <li key={e.where}>
              <span className="font-mono text-xs">{e.where}</span>: {e.message}
            </li>
          ))}
          {errors.length > 5 && <li>and {errors.length - 5} more</li>}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

export function LoadError({ what, error, retry }: { what: string; error: Error; retry: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertTriangle />
      <AlertTitle>Couldn't load {what}</AlertTitle>
      <AlertDescription>
        <p>{error.message}</p>
        <Button size="sm" variant="outline" className="mt-2" onClick={retry}>
          <RotateCcw /> Try again
        </Button>
      </AlertDescription>
    </Alert>
  );
}

export function RowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 border-b px-4 py-3 last:border-b-0">
          <Skeleton className="size-5" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-4 w-2/3 max-w-80" />
            <Skeleton className="h-3 w-1/3 max-w-48" />
          </div>
          <Skeleton className="h-5 w-24" />
        </div>
      ))}
    </div>
  );
}
