// The review panel of a pull request: what the host's rule still needs, people,
// corev's runs, threads. Each part of the answer (@shared/prs PrPanelResponse) says itself
// when it couldn't be read, so one that fails leaves the others on screen. Reviewing, replying and
// resolving as the person looking is ./act.tsx.
import type { PanelApproval, PanelList, PanelPart, PanelReviewer, PanelRule, PanelRun, PanelThread, PrPanelResponse, PrView } from "@shared/prs";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Ban,
  BellDot,
  Bot,
  ChevronDown,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleX,
  Clock,
  ExternalLink,
  History,
  LoaderCircle,
  Lock,
  type LucideIcon,
  MessageSquare,
  MessagesSquare,
  RotateCw,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  UsersRound,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { PersonAvatar, severityDot } from "@/components/kit";
import { Hint, IconTip } from "@/components/tips";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, qk, useWsQuery, wsPath } from "@/lib/client";
import { useServerEvent } from "@/lib/events";
import { sentence } from "@/lib/utils";
import { type Acting, ThreadActions, useActing } from "./act";
import { ago, hostName, initialsOf, plural } from "./lib";

const good = "text-emerald-600 dark:text-emerald-400";
const warn = "text-amber-600 dark:text-amber-400";
const muted = "text-muted-foreground";

const ruleMeta: Record<PanelRule["state"], { icon: LucideIcon; tone: string; says: string }> = {
  met: { icon: CircleCheck, tone: good, says: "Met" },
  needs: { icon: CircleDot, tone: warn, says: "Still needed" },
  blocked: { icon: CircleX, tone: "text-destructive", says: "Blocks the merge" },
  unknown: { icon: CircleDashed, tone: muted, says: "Not known" },
  none: { icon: CircleDashed, tone: muted, says: "" },
};
const personMeta: Record<PanelReviewer["state"], { label: string; icon: LucideIcon; tone: string }> = {
  approved: { label: "Approved", icon: CircleCheck, tone: good },
  changes: { label: "Wants changes", icon: CircleX, tone: "text-destructive" },
  commented: { label: "Commented", icon: MessageSquare, tone: muted },
  requested: { label: "Asked", icon: BellDot, tone: warn },
};
const runMeta: Record<PanelRun["state"], { label: string; icon: LucideIcon; tone: string }> = {
  queued: { label: "Waiting", icon: Clock, tone: muted },
  running: { label: "Reviewing", icon: LoaderCircle, tone: "animate-spin text-sky-600 dark:text-sky-400" },
  done: { label: "Nothing found", icon: CircleCheck, tone: good },
  failed: { label: "Failed", icon: CircleX, tone: "text-destructive" },
  cancelled: { label: "Cancelled", icon: Ban, tone: muted },
};
const SEVERITIES = ["critical", "major", "minor", "nit"] as const;

// ---------------------------------------------------------------- data

/** The panel of one PR. Runs change with live events; the host's parts come from the server's short cache. */
function usePanel(ws: string, ref: string) {
  const qc = useQueryClient();
  const key = ["prs", "panel", ref];
  const path = `/prs/pr/panel?ref=${encodeURIComponent(ref)}`;
  const q = useWsQuery<PrPanelResponse>(ws, path, { key, staleTime: 30_000, retry: (n, e) => ![403, 404].includes((e as { status?: number }).status ?? 0) && n < 2 });
  const [retrying, setRetrying] = useState(false);
  useServerEvent("review", (s) => {
    if (s.refs.some((r) => r.toLowerCase() === ref.toLowerCase())) void qc.invalidateQueries({ queryKey: qk(ws, ...key) });
  });
  /** Reads the host again, past the cache. */
  const again = async (): Promise<PrPanelResponse | null> => {
    setRetrying(true);
    try {
      const now = await api<PrPanelResponse>(wsPath(ws, `${path}&refresh=1`));
      qc.setQueryData(qk(ws, ...key), now);
      return now;
    } catch (e) {
      toast.error("Couldn't load reviews", { description: (e as Error).message });
      return null;
    } finally {
      setRetrying(false);
    }
  };
  return { q, again, retrying };
}

// ---------------------------------------------------------------- panel

export function ReviewPanel({ ws, pr, action, onLeave }: { ws: string; pr: PrView; /** Starts a corev review; shown next to its runs. */ action: (again: boolean) => ReactNode; /** Called when a link leaves for another page. */ onLeave: () => void }) {
  const { q, again, retrying } = usePanel(ws, pr.ref);
  const host = hostName(pr.host);
  const { acting, button, dialogs } = useActing(ws, pr, q.data, again);
  if (q.isPending) return <ReviewPanelSkeleton />;
  if (!q.data) {
    const status = (q.error as { status?: number } | null)?.status;
    if (status === 403 || status === 404)
      return (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Lock />
            </EmptyMedia>
            <EmptyTitle>You can't see this pull request's reviews</EmptyTitle>
            <EmptyDescription>{q.error?.message}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      );
    return (
      <Failed title="Couldn't load reviews" retry={() => void q.refetch()} busy={q.isFetching}>
        {q.error?.message}
      </Failed>
    );
  }

  const { open, people, rules, approvals, runs, threads } = q.data;
  const problem = { host, retry: () => void again(), busy: retrying };
  // The host didn't answer at all: say it once.
  const down = people.state === "failed" && rules.state === "failed" && threads.state === "failed";
  return (
    <div className="space-y-8">
      {down ? (
        <Failed title={`Couldn't load reviews from ${host}`} retry={problem.retry} busy={retrying}>
          <span className="break-words">{sentence(people.why)}</span> corev's own runs are below.
        </Failed>
      ) : (
        <>
          {open && (
            <Section icon={ShieldCheck} title="Needed to merge" hint={rules.state === "ok" ? rules.data.source : undefined}>
              <Part part={rules} what="this branch's rules" {...problem}>
                {(d) => (
                  <>
                    <ul className="space-y-2">
                      {d.items.map((r) => (
                        <Rule key={`${r.state} ${r.text}`} r={r} />
                      ))}
                    </ul>
                    <Cut list={d} one="rule" />
                  </>
                )}
              </Part>
              {approvals && (
                <Part part={approvals} what="corev's approval rules" {...problem}>
                  {(d) => (
                    <ul className="space-y-2">
                      {d.map((r, i) => (
                        <Approval key={`${i} ${r.name}`} r={r} />
                      ))}
                    </ul>
                  )}
                </Part>
              )}
            </Section>
          )}
          <Section icon={UsersRound} title="People" action={button}>
            <Part part={people} what="who reviewed this" {...problem}>
              {(d) => <People list={d} />}
            </Part>
          </Section>
        </>
      )}

      <Section icon={Sparkles} title="corev" hint="corev only comments. It never approves, and its reviews don't count toward the host's rules." action={open && pr.state === "open" && action(runs.state === "ok" && runs.data.items.length > 0)}>
        <Part part={runs} what="corev's runs" {...problem}>
          {(d) =>
            d.items.length ? (
              <>
                <ul className="divide-y rounded-lg border">
                  {d.items.map((r) => (
                    <Run key={r.review_id} ws={ws} r={r} onLeave={onLeave} />
                  ))}
                </ul>
                <Cut list={d} one="run" which="the latest " />
              </>
            ) : (
              <Nothing>No runs yet.</Nothing>
            )
          }
        </Part>
      </Section>

      {!down && <Threads part={threads} acting={acting} {...problem} />}
      {dialogs}
    </div>
  );
}

function Section({ icon: Icon, title, count, hint, action, children }: { icon: LucideIcon; title: string; count?: string; hint?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex min-h-7 items-center gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <Icon className="size-4 text-muted-foreground" /> {title}
          {count !== undefined && <span className="font-normal text-muted-foreground tabular-nums">{count}</span>}
        </h3>
        {hint && (
          <Hint about={title.toLowerCase()} className="-ml-1.5">
            {hint}
          </Hint>
        )}
        {action && <span className="ml-auto">{action}</span>}
      </div>
      {children}
    </section>
  );
}

const Nothing = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;

function Failed({ title, retry, busy, children }: { title: string; retry: () => void; busy: boolean; children: ReactNode }) {
  return (
    <Alert variant="destructive">
      <TriangleAlert />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p>{children}</p>
        <Button size="sm" variant="outline" className="mt-3 text-foreground" disabled={busy} onClick={retry}>
          <RotateCw className={cn(busy && "animate-spin")} /> Try again
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/** A part's content, or why there is none. */
function Part<T>({ part, what, host, retry, busy, children }: { part: PanelPart<T>; what: string; host: string; retry: () => void; busy: boolean; children: (data: T) => ReactNode }) {
  switch (part.state) {
    case "ok":
      return <>{children(part.data)}</>;
    case "failed":
      return (
        <Failed title={`Couldn't load ${what}`} retry={retry} busy={busy}>
          <span className="break-words">{sentence(part.why)}</span>
        </Failed>
      );
    case "cannot":
      return <Why icon={CircleDashed}>{part.why}</Why>;
    case "denied":
      return (
        <Why icon={Lock}>
          <span className="block text-foreground">
            corev's {host} account may not see {what}.
          </span>
          {sentence(part.why)}
        </Why>
      );
  }
}

function Why({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 text-sm text-muted-foreground">
      <Icon className="mt-0.5 size-4 shrink-0" />
      <p className="min-w-0 break-words">{children}</p>
    </div>
  );
}

/** Says when a list stops before the host's, and anything it lacks. */
function Cut({ list, one, which = "" }: { list: PanelList<unknown>; one: string; which?: string }) {
  if (!list.cut && !list.note) return null;
  const shown = list.items.length;
  return (
    <p className="text-xs text-muted-foreground">
      {list.cut && (list.total !== null && list.total > shown ? `Showing ${which}${shown} of ${plural(list.total, one)}.` : `There are more than the ${plural(shown, one)} shown here.`)} {list.note}
    </p>
  );
}

// ---------------------------------------------------------------- rows

function Rule({ r }: { r: PanelRule }) {
  const M = ruleMeta[r.state];
  return (
    <li className={cn("flex items-start gap-2 text-sm", M.tone === muted ? "text-muted-foreground" : "font-medium")}>
      <M.icon className={cn("mt-0.5 size-4 shrink-0", M.tone)} />
      <span className="min-w-0 break-words">
        {M.says && <span className="sr-only">{M.says}: </span>}
        {r.text}
      </span>
    </li>
  );
}

const notCounted: Record<PanelApproval["ignored"][number]["why"], string> = {
  old: "approved an older commit",
  not_asked: "isn't someone this rule asks",
  moved: "approved it for another branch",
  no_write: "can't write to this repository",
};

/** One of corev's own approval rules: "1 of 2 approvals from Payments", with who approved. */
function Approval({ r }: { r: PanelApproval }) {
  const M = ruleMeta[r.have >= r.need ? "met" : "needs"];
  return (
    <li className="flex items-start gap-2 text-sm font-medium">
      <M.icon className={cn("mt-0.5 size-4 shrink-0", M.tone)} />
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 break-words">
          <span className="sr-only">{M.says}: </span>
          {r.have} of {plural(r.need, "approval")} from {r.from}
        </span>
        {r.approved.length > 0 && (
          <span className="flex -space-x-1.5" role="img" aria-label={`Approved by ${r.approved.join(" and ")}`}>
            {r.approved.map((a) => (
              <PersonAvatar key={a} initials={initialsOf(a)} className="size-5 ring-2 ring-background [&_[data-slot=avatar-fallback]]:text-[8px]" />
            ))}
          </span>
        )}
        <Hint about={`the rule ${r.name}`} className="-ml-1">
          corev's rule "{r.name}".{r.ignored.map((i) => ` @${i.login} ${notCounted[i.why]}, so that approval doesn't count.`).join("")}
        </Hint>
      </span>
    </li>
  );
}

function People({ list }: { list: PanelList<PanelReviewer> }) {
  const people = list.items.filter((r) => !r.bot);
  const bots = list.items.filter((r) => r.bot);
  return (
    <div className="space-y-3">
      {people.length ? (
        <ul className="space-y-3">
          {people.map((r) => (
            <Person key={`${r.team ? "team" : "user"}:${r.login}`} r={r} />
          ))}
        </ul>
      ) : (
        !list.cut && <Nothing>Nobody is asked yet.</Nothing>
      )}
      {bots.length > 0 && (
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <Bot className="size-3.5 shrink-0 translate-y-px" />
          <span className="min-w-0 break-words">
            {bots.length === 1 ? "A bot" : "Bots"} too: {bots.map((r) => `@${r.login} (${personMeta[r.state].label.toLowerCase()})`).join(", ")}
          </span>
        </p>
      )}
      <Cut list={list} one="reviewer" />
    </div>
  );
}

function Person({ r }: { r: PanelReviewer }) {
  const M = personMeta[r.state];
  return (
    <li className="flex min-w-0 items-center gap-3 text-sm">
      <span aria-hidden>
        <PersonAvatar initials={initialsOf(r.login)} className="size-7 text-[10px]" />
      </span>
      <span className="min-w-0 truncate">
        @{r.login}
        {r.team && <span className="text-muted-foreground"> (team)</span>}
      </span>
      {r.required && (
        <IconTip label="Required reviewer" className="-mx-1.5 text-muted-foreground">
          <Lock className="size-3.5" />
        </IconTip>
      )}
      <span className="ml-auto inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        {r.stale && (
          <IconTip label="Approved an older commit" className={warn}>
            <History className="size-3.5" />
          </IconTip>
        )}
        <M.icon className={cn("size-4", M.tone)} /> {M.label}
      </span>
    </li>
  );
}

function Run({ ws, r, onLeave }: { ws: string; r: PanelRun; onLeave: () => void }) {
  const M = runMeta[r.state];
  const counts = r.state === "done" ? SEVERITIES.filter((s) => r.findings[s]) : [];
  return (
    <li>
      <Link
        to="/w/$ws/reviews/$id"
        params={{ ws, id: r.review_id }}
        onClick={onLeave}
        className="flex w-full min-w-0 items-center gap-3 px-3 py-2.5 text-left text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <M.icon className={cn("size-4 shrink-0", M.tone)} />
        <span className="shrink-0 font-medium tabular-nums">Run {r.n}</span>
        {r.private && (
          <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            <Lock className="size-3.5" /> Only you
          </span>
        )}
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {ago(r.at)}
          {r.commit && (
            <span className="hidden sm:inline">
              {" "}
              · <span className="font-mono">{r.commit}</span>
            </span>
          )}
        </span>
        <span className="ml-auto inline-flex shrink-0 items-center gap-2.5 text-xs text-muted-foreground tabular-nums">
          {counts.length
            ? counts.map((s) => (
                <Tooltip key={s}>
                  <TooltipTrigger asChild>
                    <span className="inline-flex items-center gap-1">
                      <span className={cn("size-2 rounded-full", severityDot(s))} /> {r.findings[s]}
                      <span className="sr-only">{s}</span>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    {r.findings[s]} {s}
                  </TooltipContent>
                </Tooltip>
              ))
            : M.label}
          <ArrowRight className="size-4" />
        </span>
      </Link>
    </li>
  );
}

// ---------------------------------------------------------------- threads

function Threads({ part, acting, ...problem }: { part: PanelPart<PanelList<PanelThread>>; acting: Acting | null; host: string; retry: () => void; busy: boolean }) {
  const { host } = problem;
  const all = part.state === "ok" ? part.data.items : [];
  const of = (s: PanelThread["state"]) => all.filter((t) => t.state === s);
  const [open, resolved, unknown] = [of("open"), of("resolved"), of("unknown")];
  const count = part.state !== "ok" ? undefined : part.data.total !== null ? String(part.data.total) : `${all.length}+`;
  return (
    <Section icon={MessagesSquare} title="Threads" count={count} hint={unknown.length ? `${host} doesn't tell corev which of these threads are resolved.` : undefined}>
      <Part part={part} what="this pull request's threads" {...problem}>
        {(d) => (
          <>
            {!all.length ? (
              !d.cut && <Nothing>No threads.</Nothing>
            ) : unknown.length === all.length ? (
              <ul className="divide-y rounded-lg border">
                {all.map((t) => (
                  <ThreadRow key={t.id} t={t} host={host} acting={acting} />
                ))}
              </ul>
            ) : (
              <div className="space-y-2">
                <ThreadGroup title="Open" icon={CircleDot} tone={warn} threads={open} host={host} acting={acting} startOpen />
                <ThreadGroup title="Resolved" icon={CircleCheck} tone={good} threads={resolved} host={host} acting={acting} />
                {unknown.length > 0 && <ThreadGroup title="Not known" icon={CircleDashed} tone={muted} threads={unknown} host={host} acting={acting} />}
              </div>
            )}
            <Cut list={d} one="thread" />
          </>
        )}
      </Part>
    </Section>
  );
}

function ThreadGroup({ title, icon: Icon, tone, threads, host, acting, startOpen }: { title: string; icon: LucideIcon; tone: string; threads: PanelThread[]; host: string; acting: Acting | null; startOpen?: boolean }) {
  const [wanted, setOpen] = useState(!!startOpen);
  const open = wanted && threads.length > 0;
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-lg border">
      <CollapsibleTrigger disabled={!threads.length} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm outline-none enabled:hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50">
        <Icon className={cn("size-4", threads.length ? tone : muted)} /> {title}
        <span className="text-muted-foreground tabular-nums">{threads.length}</span>
        {threads.length > 0 && <ChevronDown className={cn("ml-auto size-4 text-muted-foreground transition-transform", open && "rotate-180")} />}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="divide-y border-t">
          {threads.map((t) => (
            <ThreadRow key={t.id} t={t} host={host} acting={acting} />
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

function ThreadRow({ t, host, acting }: { t: PanelThread; host: string; acting: Acting | null }) {
  const who = t.corev ? "corev" : `@${t.author || "unknown"}`;
  const where = t.file ? `${t.file}${t.line ? `:${t.line}` : ""}` : "the whole pull request";
  return (
    <li className="flex min-w-0 items-start gap-3 px-3 py-3">
      <span aria-hidden>
        {t.corev ? (
          <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Sparkles className="size-3.5" />
          </span>
        ) : (
          <PersonAvatar initials={initialsOf(t.author || "?")} className="size-6 text-[9px]" />
        )}
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className={cn("line-clamp-2 text-sm break-words", t.state === "resolved" && "text-muted-foreground")}>{t.text || "No text"}</p>
        <p className="text-xs break-words text-muted-foreground">
          {who} · <span className={cn(t.file && "font-mono")}>{where}</span>
        </p>
        {acting && <ThreadActions t={t} acting={acting} />}
      </div>
      {t.url && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon-sm" variant="ghost" asChild>
              <a href={t.url} target="_blank" rel="noreferrer" aria-label={`Open ${who}'s thread on ${where} on ${host}`}>
                <ExternalLink />
              </a>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Open on {host}</TooltipContent>
        </Tooltip>
      )}
    </li>
  );
}

function ReviewPanelSkeleton() {
  return (
    <div className="space-y-8" role="status" aria-label="Loading reviews">
      <Skeleton className="h-5 w-48" />
      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="size-7 rounded-full" />
            <Skeleton className="h-4 w-28" />
            <Skeleton className="ml-auto h-4 w-20" />
          </div>
        ))}
      </div>
      <Skeleton className="h-20 rounded-lg" />
      <Skeleton className="h-28 rounded-lg" />
    </div>
  );
}
