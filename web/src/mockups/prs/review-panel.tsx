// The review panel of a pull request: what the host's rule still needs, people, corev's runs, threads.
// Read-only unless `act` is given: then a person can review, reply and resolve as themselves.
import { ArrowRight, BellDot, ChevronDown, CircleCheck, CircleDashed, CircleDot, CircleX, ExternalLink, History, LoaderCircle, Lock, type LucideIcon, MessageSquare, MessagesSquare, Play, ShieldCheck, Sparkles, UsersRound } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { hostMeta, severities } from "../data";
import { PersonAvatar, severityDot } from "../kit";
import { useNav } from "../lib/nav";
import { Hint, IconTip, LoadFailed } from "../lib/states";
import type { Act } from "../act/review-as-you";
import { RuleCount, ThreadActions } from "../act/review-as-you";
import type { CorevRun, PanelReviewer, PrReview, Rule, Thread } from "./review-data";

const good = "text-emerald-600 dark:text-emerald-400";
const warn = "text-amber-600 dark:text-amber-400";

const ruleMeta: Record<Rule["state"], { icon: LucideIcon; tone: string }> = {
  met: { icon: CircleCheck, tone: good },
  needs: { icon: CircleDot, tone: warn },
  blocked: { icon: CircleX, tone: "text-destructive" },
  unknown: { icon: CircleDashed, tone: "text-muted-foreground" },
};
const personMeta: Record<PanelReviewer["state"], { label: string; icon: LucideIcon; tone: string }> = {
  approved: { label: "Approved", icon: CircleCheck, tone: good },
  changes: { label: "Wants changes", icon: CircleX, tone: "text-destructive" },
  commented: { label: "Commented", icon: MessageSquare, tone: "text-muted-foreground" },
  requested: { label: "Asked", icon: BellDot, tone: warn },
};

function Section({ icon: Icon, title, count, hint, action, children }: { icon: LucideIcon; title: string; count?: number; hint?: ReactNode; action?: ReactNode; children: ReactNode }) {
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

export function ReviewPanel({ review, failed, act }: { review: PrReview; /** The host didn't answer. corev's own runs still show. */ failed?: boolean; /** What the person looking can do as themselves. */ act?: Act }) {
  const { go } = useNav();
  const host = hostMeta[review.host].name;
  const open = review.threads.filter((t) => !t.resolved);
  const resolved = review.threads.filter((t) => t.resolved);
  return (
    <div className="space-y-8">
      {failed ? (
        <LoadFailed title={`Couldn't load reviews from ${host}`}>It didn't answer. corev's own runs are below.</LoadFailed>
      ) : (
        <>
          {review.rules.length > 0 && (
            <Section icon={ShieldCheck} title="Needed to merge" hint={review.rules[0]?.source}>
              <ul className="space-y-2">
                {review.rules.map((r) => {
                  const M = ruleMeta[r.state];
                  return (
                    <li key={r.text} className={cn("flex items-start gap-2 text-sm", r.state === "unknown" ? "text-muted-foreground" : "font-medium")}>
                      <M.icon className={cn("mt-0.5 size-4 shrink-0", M.tone)} /> {r.text}
                    </li>
                  );
                })}
                {act?.rules.map((r) => (
                  <RuleCount key={r.name} r={r} />
                ))}
              </ul>
            </Section>
          )}

          <Section icon={UsersRound} title="People" action={act?.button}>
            {review.reviewers.length ? (
              <ul className="space-y-3">
                {review.reviewers.map((r) => (
                  <Person key={r.login} r={r} />
                ))}
              </ul>
            ) : (
              <Nothing>Nobody is asked yet.</Nothing>
            )}
          </Section>
        </>
      )}

      <Section
        icon={Sparkles}
        title="corev"
        hint="corev only comments. It never approves, and its review doesn't count for the rule above."
        action={
          act?.run ?? (
            <Button size="xs" variant="outline" onClick={() => go("new-review")}>
              <Play /> {review.runs.length ? "Review again" : "Review"}
            </Button>
          )
        }
      >
        {review.runs.length ? (
          <ul className="divide-y rounded-lg border">
            {review.runs.map((r) => (
              <Run key={r.n} r={r} onOpen={() => go("review")} />
            ))}
          </ul>
        ) : (
          <Nothing>No runs yet.</Nothing>
        )}
      </Section>

      {!failed && (
        <Section icon={MessagesSquare} title="Threads" count={review.threads.length} hint={review.knowsResolved ? undefined : `${host} doesn't tell corev which threads are resolved, so all of them show here.`}>
          {review.threads.length === 0 ? (
            <Nothing>No threads.</Nothing>
          ) : review.knowsResolved ? (
            <div className="space-y-2">
              <ThreadGroup key={`o${open.length}`} title="Open" icon={CircleDot} tone={warn} threads={open} host={host} act={act} startOpen />
              <ThreadGroup title="Resolved" icon={CircleCheck} tone={good} threads={resolved} host={host} act={act} />
            </div>
          ) : (
            <ul className="divide-y rounded-lg border">
              {review.threads.map((t) => (
                <ThreadRow key={t.id} t={t} host={host} act={act} />
              ))}
            </ul>
          )}
        </Section>
      )}
    </div>
  );
}

function Person({ r }: { r: PanelReviewer }) {
  const M = personMeta[r.state];
  return (
    <li className="flex min-w-0 items-center gap-3 text-sm">
      <PersonAvatar initials={r.initials} className="size-7 text-[10px]" />
      <span className="min-w-0 truncate">@{r.login}</span>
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

function Run({ r, onOpen }: { r: CorevRun; onOpen: () => void }) {
  const counts = severities.filter((s) => r.findings[s]);
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full min-w-0 items-center gap-3 px-3 py-2.5 text-left text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50">
        {r.state === "running" ? <LoaderCircle className="size-4 shrink-0 animate-spin text-sky-600 dark:text-sky-400" /> : r.state === "failed" ? <CircleX className="size-4 shrink-0 text-destructive" /> : <CircleCheck className={cn("size-4 shrink-0", good)} />}
        <span className="shrink-0 font-medium tabular-nums">Run {r.n}</span>
        {r.private && (
          <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            <Lock className="size-3.5" /> Only you
          </span>
        )}
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {r.when} · <span className="font-mono">{r.commit}</span>
        </span>
        <span className="ml-auto inline-flex shrink-0 items-center gap-2.5 text-xs text-muted-foreground tabular-nums">
          {r.state === "running" ? (
            "Reviewing"
          ) : r.state === "failed" ? (
            "Failed"
          ) : counts.length ? (
            counts.map((s) => (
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
          ) : (
            "Nothing found"
          )}
          <ArrowRight className="size-4" />
        </span>
      </button>
    </li>
  );
}

function ThreadGroup({ title, icon: Icon, tone, threads, host, act, startOpen }: { title: string; icon: LucideIcon; tone: string; threads: Thread[]; host: string; act?: Act; startOpen?: boolean }) {
  const [open, setOpen] = useState(!!startOpen && threads.length > 0);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-lg border">
      <CollapsibleTrigger disabled={!threads.length} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm outline-none enabled:hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50">
        <Icon className={cn("size-4", threads.length ? tone : "text-muted-foreground")} /> {title}
        <span className="text-muted-foreground tabular-nums">{threads.length}</span>
        {threads.length > 0 && <ChevronDown className={cn("ml-auto size-4 text-muted-foreground transition-transform", open && "rotate-180")} />}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="divide-y border-t">
          {threads.map((t) => (
            <ThreadRow key={t.id} t={t} host={host} act={act} />
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

function ThreadRow({ t, host, act }: { t: Thread; host: string; act?: Act }) {
  return (
    <li className="flex min-w-0 items-start gap-3 px-3 py-3">
      {t.initials ? (
        <PersonAvatar initials={t.initials} className="size-6 text-[9px]" />
      ) : (
        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Sparkles aria-label="corev" className="size-3.5" />
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <p className={cn("line-clamp-2 text-sm", t.resolved && "text-muted-foreground")}>{t.text}</p>
        <p className="truncate font-mono text-xs text-muted-foreground">
          {t.file}:{t.line}
        </p>
        {act?.threads && <ThreadActions t={t} act={act.threads} />}
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label={`Open the thread on ${t.file} line ${t.line}`} onClick={() => toast.info(`Opens the thread on ${host}`)}>
            <ExternalLink />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Open on {host}</TooltipContent>
      </Tooltip>
    </li>
  );
}

export function ReviewPanelSkeleton() {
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
