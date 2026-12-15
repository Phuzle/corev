// Shared pieces of the Pull requests mockups: badges, a PR row, its ⋯ menu and the detail sheet.
import {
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
  Sparkles,
  Tag,
  Terminal,
} from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import type { Column } from "@/components/data/data-table";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { hostMeta } from "../data";
import { HostIcon, HostTile, PersonAvatar } from "../kit";
import { useNav } from "../lib/nav";
import { ageMins, type Check, ciMeta, hostGaps, nextMeta, type NextStep, people, type PR, prGroups, prRef, reviewMeta } from "../prs-data";

export function Help({ children }: { children: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="inline-flex text-muted-foreground hover:text-foreground" aria-label="What is this?">
          <Info className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{children}</TooltipContent>
    </Tooltip>
  );
}

export function NextBadge({ step, short, className }: { step: NextStep; short?: boolean; className?: string }) {
  const m = nextMeta[step];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge className={cn("border-transparent", m.tone, className)}>
          <m.icon /> {short ? m.short : m.label}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{m.help}</TooltipContent>
    </Tooltip>
  );
}

const checkIcon = (s: Check["state"]) =>
  s === "failed" ? (
    <CircleX className="size-3.5 text-destructive" />
  ) : s === "running" ? (
    <LoaderCircle className="size-3.5 animate-spin text-sky-600 dark:text-sky-400" />
  ) : s === "passed" ? (
    <CircleCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />
  ) : (
    <CircleDashed className="size-3.5 text-muted-foreground" />
  );

export function CiPill({ pr, onClick }: { pr: PR; onClick?: () => void }) {
  const failed = pr.checks.filter((c) => c.state === "failed").length;
  const running = pr.checks.filter((c) => c.state === "running").length;
  const passed = pr.checks.filter((c) => c.state === "passed").length;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" onClick={onClick} className={cn("inline-flex items-center gap-1 rounded px-1 text-xs hover:bg-muted", ciMeta[pr.ci].tone)}>
          {pr.ci === "failed" ? (
            <CircleX className="size-3.5" />
          ) : pr.ci === "running" ? (
            <LoaderCircle className="size-3.5 animate-spin" />
          ) : pr.ci === "passed" ? (
            <CircleCheck className="size-3.5" />
          ) : (
            <CircleDashed className="size-3.5" />
          )}
          {pr.ci === "failed" ? `${failed} failed` : pr.ci === "running" ? `${running} running` : pr.ci === "passed" ? `${passed}/${pr.checks.length}` : ciMeta[pr.ci].label}
        </button>
      </TooltipTrigger>
      <TooltipContent>CI: {ciMeta[pr.ci].label}. Only the latest run of each check counts. Click for the checks.</TooltipContent>
    </Tooltip>
  );
}

export function ReviewPill({ pr, iconOnly }: { pr: PR; iconOnly?: boolean }) {
  const m = reviewMeta[pr.review];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn("inline-flex items-center gap-1 text-xs", m.tone)}>
          <m.icon className="size-3.5" />
          {!iconOnly && <span className="hidden lg:inline">{m.label}</span>}
          {pr.reviewers.length > 0 && (
            <span className="ml-0.5 flex -space-x-1.5">
              {pr.reviewers.slice(0, 3).map((r) => (
                <PersonAvatar key={r.login} initials={r.initials} className="size-4 text-[8px] ring-2 ring-background" />
              ))}
            </span>
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {m.label}
        {pr.reviewers.length > 0 && `: ${pr.reviewers.map((r) => `@${r.login} (${r.state})`).join(", ")}`}
      </TooltipContent>
    </Tooltip>
  );
}

export function ThreadsPill({ pr }: { pr: PR }) {
  if (pr.threads === null)
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <MessagesSquare className="size-3.5" /> –
          </span>
        </TooltipTrigger>
        <TooltipContent>{hostMeta[pr.host].name} doesn't report unresolved threads.</TooltipContent>
      </Tooltip>
    );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn("inline-flex items-center gap-1 text-xs", pr.threads > 0 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground")}>
          <MessagesSquare className="size-3.5" /> {pr.threads}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {pr.threads} unresolved thread{pr.threads === 1 ? "" : "s"} · {pr.comments} comments
      </TooltipContent>
    </Tooltip>
  );
}

export function CorevPill({ pr }: { pr: PR }) {
  const { href } = useNav();
  if (!pr.corev) return null;
  const c = pr.corev;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <a href={href("review")} className="inline-flex items-center gap-1 rounded px-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
          <Sparkles className="size-3.5 text-primary" />
          {c.state === "running" ? "reviewing…" : c.state === "queued" ? "queued" : c.findings ? `${c.findings} finding${c.findings === 1 ? "" : "s"}` : "clean"}
        </a>
      </TooltipTrigger>
      <TooltipContent>corev's review{c.when ? `, ${c.when}` : ""}. Opens it.</TooltipContent>
    </Tooltip>
  );
}

const copy = (what: string) => toast.success("Copied", { description: what });

export function PrMenu({ pr }: { pr: PR }) {
  const ref = prRef(pr);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" variant="ghost" className="size-7" aria-label="More">
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="font-mono text-xs">{ref}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => toast(`Opens ${ref} on ${hostMeta[pr.host].name}`)}>
          <ExternalLink /> Open on {hostMeta[pr.host].name}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => toast("Opens the files")}>
          <FileDiff /> Files
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => toast("Opens the checks")}>
          <ListChecks /> Checks
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => toast("Opens the commits")}>
          <GitCommitHorizontal /> Commits
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => toast("Opens New review with this PR")}>
          <Play /> Review with corev
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <FolderPlus /> Add to PR group
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {prGroups
              .filter((g) => !g.archived)
              .map((g) => (
                <DropdownMenuItem key={g.id} onSelect={() => toast.success(`Added to ${g.name}`)}>
                  <Layers /> {g.name}
                </DropdownMenuItem>
              ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => toast("New group with this PR")}>
              <FolderPlus /> New group…
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Copy /> Copy
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem onSelect={() => copy("the link")}>Link</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(`[${pr.title}](…)`)}>Markdown link</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(ref)}>
              <span className="font-mono text-xs">{ref}</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(pr.branch)}>
              <GitBranch /> Branch name
            </DropdownMenuItem>
            {pr.host === "github" && (
              <DropdownMenuItem onSelect={() => copy(`gh pr checkout ${pr.number} -R ${pr.repo}`)}>
                <Terminal /> gh pr checkout
              </DropdownMenuItem>
            )}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One pull request in a list. `select` adds the tick box; `onOpen` opens the detail sheet. */
export function PrRow({ pr, selected, onSelect, onOpen, compact }: { pr: PR; selected?: boolean; onSelect?: (v: boolean) => void; onOpen?: () => void; compact?: boolean }) {
  return (
    <li className={cn("group flex flex-col gap-2 px-3 py-2.5 sm:px-4", !compact && "@3xl:flex-row @3xl:items-center @3xl:gap-3", selected && "bg-primary/5")}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {onSelect && <Checkbox className="mt-2.5" checked={selected} onCheckedChange={(v) => onSelect(v === true)} aria-label={`Select ${prRef(pr)}`} />}
        <HostTile host={pr.host} size="sm" className="mt-0.5" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <button type="button" onClick={onOpen} className="min-w-0 truncate text-left font-medium hover:underline">
              {pr.title}
            </button>
            {pr.draft && (
              <Badge variant="outline">
                <CircleDashed /> Draft
              </Badge>
            )}
            {pr.bot && (
              <Badge variant="outline">
                <Bot /> Bot
              </Badge>
            )}
            {!compact &&
              pr.labels.map((l) => (
                <Badge key={l} variant="outline" className="hidden font-normal text-muted-foreground xl:inline-flex">
                  <Tag /> {l}
                </Badge>
              ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="font-mono">{prRef(pr)}</span>
            {pr.stackedOn ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-px font-mono">
                    <Layers className="size-3" /> on #{pr.stackedOn}
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  Stacked: its base is {pr.base}, the branch of #{pr.stackedOn}. Merge that first.
                </TooltipContent>
              </Tooltip>
            ) : null}
            {!compact && (
              <span className="inline-flex min-w-0 items-center gap-1">
                <GitBranch className="size-3 shrink-0" />
                <span className="max-w-44 truncate">{pr.branch}</span>
              </span>
            )}
            <span>@{pr.author}</span>
            <span>{pr.state === "merged" ? `merged ${pr.mergedAgo}` : pr.updated}</span>
            {!compact && (
              <span className="hidden font-mono md:inline">
                <span className="text-emerald-600 dark:text-emerald-400">+{pr.additions}</span> <span className="text-destructive">−{pr.deletions}</span>
              </span>
            )}
          </div>
        </div>
      </div>
      <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1", onSelect ? "pl-16" : "pl-9", !compact && "@3xl:flex-nowrap @3xl:pl-0")}>
        {pr.state === "open" && (
          <>
            <CiPill pr={pr} onClick={onOpen} />
            <ReviewPill pr={pr} />
            <ThreadsPill pr={pr} />
          </>
        )}
        <CorevPill pr={pr} />
        <NextBadge step={pr.next} short={compact} className={cn(!compact && "@3xl:min-w-32 @3xl:justify-start")} />
        <div className="ml-auto flex items-center">
          <PrMenu pr={pr} />
          {onOpen && (
            <Button size="icon" variant="ghost" className="size-7" aria-label="Details" onClick={onOpen}>
              <ArrowRight />
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}

export function PrSheet({ pr, onOpenChange }: { pr: PR | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={!!pr} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg">
        {pr && (
          <>
            <SheetHeader className="border-b">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <HostIcon host={pr.host} /> <span className="font-mono">{prRef(pr)}</span>
                {pr.stackedOn && (
                  <Badge variant="outline" className="font-mono">
                    <Layers /> on #{pr.stackedOn}
                  </Badge>
                )}
              </div>
              <SheetTitle className="text-base leading-snug">{pr.title}</SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>@{pr.author}</span>
                <span className="inline-flex items-center gap-1 font-mono">
                  <GitBranch className="size-3" /> {pr.branch} → {pr.base}
                </span>
                <span>opened {pr.opened} ago</span>
              </SheetDescription>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <NextBadge step={pr.next} />
                {pr.conflicts && <Badge variant="destructive">Conflicts with {pr.base}</Badge>}
              </div>
            </SheetHeader>

            <div className="space-y-6 p-4">
              <section className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-sm font-medium">
                  <ListChecks className="size-4 text-muted-foreground" /> Checks <span className="text-muted-foreground">· latest run of each</span>
                </h3>
                {pr.checks.length ? (
                  <ul className="divide-y rounded-md border">
                    {pr.checks.map((c) => (
                      <li key={c.name} className="flex items-center gap-2 px-3 py-2 text-sm">
                        {checkIcon(c.state)}
                        <span className="min-w-0 flex-1 truncate">{c.name}</span>
                        {c.required && (
                          <Badge variant="outline" className="text-[10px]">
                            Required
                          </Badge>
                        )}
                        <span className="text-xs text-muted-foreground">{c.took}</span>
                        <Button size="icon" variant="ghost" className="size-6" aria-label="Open the check">
                          <ExternalLink />
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No checks ran on this commit.</p>
                )}
                {pr.ci === "failed" && (
                  <Button size="sm" variant="outline" onClick={() => toast("Opens the review with the CI doctor's suggestions")}>
                    <Sparkles /> Ask corev's CI doctor
                  </Button>
                )}
              </section>

              <section className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-sm font-medium">
                  <MessagesSquare className="size-4 text-muted-foreground" /> Reviews
                </h3>
                {pr.reviewers.length ? (
                  <ul className="space-y-1.5">
                    {pr.reviewers.map((r) => (
                      <li key={r.login} className="flex items-center gap-2 text-sm">
                        <PersonAvatar initials={r.initials} className="size-6 text-[10px]" />
                        <span className="flex-1">@{r.login}</span>
                        <span className="text-xs text-muted-foreground">{r.state === "requested" ? "asked" : r.state === "changes" ? "asked for changes" : r.state}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">Nobody is asked to review yet.</p>
                )}
                <p className="text-sm text-muted-foreground">
                  {pr.comments} comments · {pr.threads === null ? `${hostMeta[pr.host].name} doesn't report unresolved threads` : `${pr.threads} unresolved thread${pr.threads === 1 ? "" : "s"}`}
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-sm font-medium">
                  <Sparkles className="size-4 text-primary" /> corev
                </h3>
                {pr.corev ? (
                  <p className="text-sm">{pr.corev.state === "running" ? "Reviewing now." : `Reviewed ${pr.corev.when}: ${pr.corev.findings ? `${pr.corev.findings} findings` : "nothing found"}.`}</p>
                ) : (
                  <p className="text-sm text-muted-foreground">corev hasn't reviewed this PR.</p>
                )}
                <Button size="sm" onClick={() => toast("Opens New review")}>
                  <Play /> {pr.corev ? "Review again" : "Review with corev"}
                </Button>
              </section>

              {hostGaps[pr.host] && (
                <p className="rounded-md bg-muted/60 p-3 text-xs text-muted-foreground">
                  <Info className="mr-1 inline size-3.5" />
                  {hostMeta[pr.host].name} doesn't tell corev {hostGaps[pr.host]!.join(" or ")}.
                </p>
              )}

              <Separator />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline">
                  <ExternalLink /> Open on {hostMeta[pr.host].name}
                </Button>
                <Button size="sm" variant="outline" onClick={() => copy(prRef(pr))}>
                  <Copy /> Copy reference
                </Button>
                <Button size="sm" variant="outline" onClick={() => copy(pr.branch)}>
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

export function AuthorCell({ login, className }: { login: string; className?: string }) {
  const p = people[login];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm", className)}>
      <Avatar className="size-5">
        <AvatarFallback className="text-[9px]">{p?.initials ?? login.slice(0, 2).toUpperCase()}</AvatarFallback>
      </Avatar>
      <span className="truncate">@{login}</span>
    </span>
  );
}

const ciRank = { failed: 0, running: 1, cancelled: 2, none: 3, passed: 4 } as const;
const reviewRank = { changes: 0, required: 1, commented: 2, none: 3, approved: 4 } as const;

function TitleCell({ pr, onOpen }: { pr: PR; onOpen?: () => void }) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <HostIcon host={pr.host} className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={onOpen} className="max-w-[28rem] truncate text-left font-medium hover:underline">
            {pr.title}
          </button>
          {pr.draft && (
            <Badge variant="outline" className="h-5">
              <CircleDashed /> Draft
            </Badge>
          )}
          {pr.bot && (
            <Badge variant="outline" className="h-5">
              <Bot /> Bot
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
          <span className="font-mono">{prRef(pr)}</span>
          {pr.stackedOn ? (
            <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 font-mono">
              <Layers className="size-3" /> on #{pr.stackedOn}
            </span>
          ) : null}
          <span className="inline-flex min-w-0 items-center gap-1">
            <GitBranch className="size-3 shrink-0" />
            <span className="max-w-40 truncate">{pr.branch}</span>
          </span>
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
export function prColumns(onOpen: (pr: PR) => void): Column<PR>[] {
  return [
    { id: "title", header: "Pull request", cell: (p) => <TitleCell pr={p} onOpen={() => onOpen(p)} />, sortValue: (p) => p.title, className: "max-w-0 w-full" },
    { id: "author", header: "Author", cell: (p) => <AuthorCell login={p.author} />, sortValue: (p) => p.author, hideBelow: "@3xl" },
    {
      id: "ci",
      header: "CI",
      cell: (p) => (p.state === "open" ? <CiPill pr={p} onClick={() => onOpen(p)} /> : <span className="text-xs text-muted-foreground">–</span>),
      sortValue: (p) => ciRank[p.ci],
    },
    { id: "review", header: "Review", cell: (p) => <ReviewPill pr={p} iconOnly />, sortValue: (p) => reviewRank[p.review], hideBelow: "@2xl" },
    { id: "threads", header: "Threads", cell: (p) => <ThreadsPill pr={p} />, sortValue: (p) => p.threads, align: "right", hideBelow: "@5xl" },
    { id: "corev", header: "corev", cell: (p) => <CorevPill pr={p} />, sortValue: (p) => (p.corev ? (p.corev.findings ?? -1) : null), hideBelow: "@6xl" },
    { id: "next", header: "Next step", cell: (p) => <NextBadge step={p.next} />, sortValue: (p) => nextMeta[p.next].rank },
    {
      id: "updated",
      header: "Updated",
      cell: (p) => <span className="text-xs whitespace-nowrap text-muted-foreground">{p.state === "merged" ? `merged ${p.mergedAgo}` : p.updated}</span>,
      sortValue: (p) => ageMins(p.updated),
      hideBelow: "@xl",
    },
    {
      id: "size",
      header: "Size",
      cell: (p) => (
        <span className="font-mono text-xs whitespace-nowrap">
          <span className="text-emerald-600 dark:text-emerald-400">+{p.additions}</span> <span className="text-destructive">−{p.deletions}</span>
        </span>
      ),
      sortValue: (p) => p.additions + p.deletions,
      align: "right",
      hideBelow: "@6xl",
    },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      cell: (p) => (
        <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
          <PrMenu pr={p} />
          <Button size="icon" variant="ghost" className="size-7" aria-label="Details" onClick={() => onOpen(p)}>
            <ArrowRight />
          </Button>
        </div>
      ),
    },
  ];
}

/** A pull request as a card, for the cards layout. */
export function PrCard({ pr, selected, onSelect, onOpen, extra }: { pr: PR; selected?: boolean; onSelect?: (v: boolean) => void; onOpen: () => void; extra?: ReactNode }) {
  return (
    <Card className={cn("gap-3 py-4", selected && "border-primary ring-1 ring-primary/30")}>
      <CardHeader className="flex items-center gap-2 px-4">
        {onSelect && <Checkbox checked={selected} onCheckedChange={(v) => onSelect(v === true)} aria-label={`Select ${prRef(pr)}`} />}
        <HostIcon host={pr.host} />
        <span className="font-mono text-xs text-muted-foreground">{prRef(pr)}</span>
        {pr.stackedOn ? (
          <Badge variant="outline" className="h-5 font-mono">
            <Layers /> on #{pr.stackedOn}
          </Badge>
        ) : null}
        <span className="ml-auto">
          <PrMenu pr={pr} />
        </span>
      </CardHeader>
      <CardContent className="space-y-2 px-4">
        <button type="button" onClick={onOpen} className="line-clamp-2 text-left font-medium hover:underline">
          {pr.title}
        </button>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <AuthorCell login={pr.author} className="text-xs" />
          <span>{pr.state === "merged" ? `merged ${pr.mergedAgo}` : pr.updated}</span>
          <span className="font-mono">
            <span className="text-emerald-600 dark:text-emerald-400">+{pr.additions}</span> <span className="text-destructive">−{pr.deletions}</span>
          </span>
          {pr.draft && (
            <Badge variant="outline" className="h-5">
              <CircleDashed /> Draft
            </Badge>
          )}
        </div>
        {extra}
      </CardContent>
      <CardFooter className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 pt-3 [.border-t]:pt-3">
        {pr.state === "open" && (
          <>
            <CiPill pr={pr} onClick={onOpen} />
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
