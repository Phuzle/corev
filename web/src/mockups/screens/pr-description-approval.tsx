// A description corev drafted, waiting to be applied: the author's text as it is, corev's part marked.
import { ArrowRight, BookOpen, Check, CircleCheck, CircleDashed, CircleDollarSign, CircleDot, ExternalLink, FilePen, GitCommitHorizontal, Lock, type LucideIcon, Pencil, Scissors, Sparkles, Trash2, UserPen, UserRound, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { HostIcon } from "../kit";
import { useNav } from "../lib/nav";
import { Hint, IconTip, LoadFailed, StateBar, useMockParam } from "../lib/states";

const states = [
  { value: "normal", label: "Waiting" },
  { value: "refreshed", label: "New commits" },
  { value: "applied", label: "Applied by itself" },
  { value: "edited", label: "Edited by a person" },
  { value: "shortened", label: "Shortened" },
  { value: "loading", label: "Loading" },
  { value: "empty", label: "Empty" },
  { value: "error", label: "Error" },
  { value: "viewonly", label: "No permission" },
] as const;
type State = (typeof states)[number]["value"];

const START = "<!-- corev:start -->";
const END = "<!-- corev:end -->";
const summary = "Failed webhook deliveries now wait and try again instead of being dropped.";

export default function PrDescriptionApprovalScreen() {
  const { go } = useNav();
  const state = useMockParam(states);
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <StateBar options={states} />
      {state === "loading" ? (
        <Card role="status" aria-label="Loading the draft">
          <CardContent className="space-y-4">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-6 w-80 max-w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-64 w-full" />
          </CardContent>
        </Card>
      ) : state === "error" ? (
        <LoadFailed title="Couldn't write the description">It reached the $0.50 limit for this PR. The description hasn't changed.</LoadFailed>
      ) : state === "empty" ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FilePen />
            </EmptyMedia>
            <EmptyTitle>No draft for this PR</EmptyTitle>
            <EmptyDescription>It changes the pr-walkthrough skill itself, so corev uses the new version from the next PR on.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" variant="outline" onClick={() => go("repo-pr-description")}>
              Open the setting <ArrowRight />
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <Draft key={state} state={state} />
      )}
    </div>
  );
}

function Draft({ state }: { state: State }) {
  const { go } = useNav();
  const [status, setStatus] = useState<"waiting" | "applied" | "dismissed">(state === "applied" ? "applied" : "waiting");
  const [taken, setTaken] = useState<"no" | "corev" | "person">("no");
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(summary);
  const azure = state === "shortened";
  const host = azure ? "azure" : "github";
  const hostName = azure ? "Azure DevOps" : "GitHub";
  const canApply = state !== "viewonly";
  const byPerson = state === "edited" && taken !== "corev";

  const apply = () => {
    setStatus("applied");
    setEditing(false);
    toast.success(`Description updated on ${hostName}`);
  };

  return (
    <Card>
      <CardHeader className="gap-3 border-b">
        <p className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <HostIcon host={host} /> <span className="truncate font-mono">{azure ? "acme/billing-svc#902" : "acme/payments#482"}</span>
          <span className="ml-auto">
            {byPerson ? (
              <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
                <UserPen /> Not updating
              </Badge>
            ) : status === "applied" ? (
              <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                <CircleCheck /> On the PR
              </Badge>
            ) : status === "dismissed" ? (
              <Badge variant="outline">
                <X /> Dismissed
              </Badge>
            ) : (
              <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
                <CircleDot /> Waiting
              </Badge>
            )}
          </span>
        </p>
        <h1 className="font-heading text-lg leading-snug font-medium">Retry webhook delivery with exponential backoff</h1>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
          <IconTip label="Skill, read from main">
            <BookOpen className="size-4" /> pr-walkthrough
          </IconTip>
          <IconTip label={state === "refreshed" ? "Rewritten for 2 new commits" : "The commit it describes"}>
            <GitCommitHorizontal className="size-4" /> <span className="font-mono">9f3c1ab</span>
          </IconTip>
          <IconTip label="Spent on this PR's description, of the limit">
            <CircleDollarSign className="size-4" /> <span className="tabular-nums">0.06 / 0.50</span>
          </IconTip>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {byPerson && taken === "no" && (
          <Alert>
            <UserPen className="text-amber-600 dark:text-amber-400" />
            <AlertTitle>@lee edited corev's part</AlertTitle>
            <AlertDescription>
              <p>corev stopped updating it, so their words stay.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={!canApply} onClick={() => setTaken("corev")}>
                  <Sparkles /> Replace with a new draft
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setTaken("person")}>
                  <Check /> Keep it
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}
        {azure && (
          <Alert>
            <Scissors className="text-amber-600 dark:text-amber-400" />
            <AlertTitle>Shortened to fit</AlertTitle>
            <AlertDescription>Azure DevOps takes 4,000 characters. The chart and 6 smaller changes are left out.</AlertDescription>
          </Alert>
        )}

        <AuthorText>Webhooks that fail are lost today. This adds retries. Closes PAY-412.</AuthorText>

        <section aria-label="corev's part" className={cn("rounded-lg border-l-4 bg-muted/30 px-4 py-4 sm:px-5", byPerson ? "border-l-amber-500" : "border-l-primary")}>
          <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-2 text-sm font-medium">
              {byPerson ? <UserPen className="size-4 text-amber-600 dark:text-amber-400" /> : <Sparkles className="size-4 text-primary" />}
              {byPerson ? "corev's part, edited by @lee" : "corev's part"}
            </span>
            <Hint about="corev's part" className="-ml-1">
              corev only changes what's between these two markers. New commits refresh it.
            </Hint>
            {state === "refreshed" && status === "waiting" && (
              <Badge variant="secondary" className="ml-auto">
                <GitCommitHorizontal /> 2 new commits
              </Badge>
            )}
          </div>
          <Marker>{START}</Marker>
          <div className="space-y-6 py-4 text-sm">
            {editing ? <Textarea aria-label="Summary" value={text} onChange={(e) => setText(e.target.value)} className="min-h-20" /> : <p>{byPerson ? "Failed deliveries are retried for about a day. Ask @lee before changing the schedule." : text}</p>}

            <Block title="Changes">
              <ul className="list-disc space-y-1.5 pl-5 marker:text-muted-foreground">
                <li>Up to 6 tries, with longer waits each time</li>
                <li>
                  A dead-letter queue for the ones that still fail
                  {state === "refreshed" && (
                    <Badge variant="secondary" className="ml-2">
                      New
                    </Badge>
                  )}
                </li>
                {!azure && <li>An attempts column on webhook_deliveries</li>}
              </ul>
            </Block>

            {!azure && (
              <Block title="Delivery states" hint="Drawn from the code. Nobody checked it with a model checker.">
                <Chart />
              </Block>
            )}

            <Block title="Ran in CI" hint="These come from the PR's checks, with a link to each.">
              <ul className="space-y-2">
                {["unit tests", "typecheck"].map((c) => (
                  <li key={c} className="flex items-center gap-2">
                    <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" />
                    <a href="#ci" onClick={(e) => (e.preventDefault(), toast.info(`Opens the ${c} run on ${hostName}`))} className="inline-flex items-center gap-1.5 underline-offset-4 hover:underline">
                      {c} <ExternalLink className="size-3.5 text-muted-foreground" />
                    </a>
                  </li>
                ))}
              </ul>
            </Block>

            <Block title="Not run" hint="corev reviews without running code.">
              <ul className="space-y-2 text-muted-foreground">
                {["The migration on real data", "A load test of the retry queue"].map((c) => (
                  <li key={c} className="flex items-start gap-2">
                    <CircleDashed className="mt-0.5 size-4 shrink-0" /> {c}
                  </li>
                ))}
              </ul>
            </Block>
          </div>
          <Marker>{END}</Marker>
        </section>

        <AuthorText>Reviewers: please look at the wait times first.</AuthorText>
      </CardContent>

      {!byPerson && (
        <CardFooter className="flex-wrap justify-end gap-2">
          {status === "waiting" ? (
            canApply ? (
              <>
                <span className="mr-auto inline-flex items-center text-xs text-muted-foreground">
                  Other ways to apply
                  <Hint about="other ways to apply">Press Apply in Slack, or comment @corev apply on the PR.</Hint>
                </span>
                <Button variant="ghost" onClick={() => setStatus("dismissed")}>
                  <X /> Dismiss
                </Button>
                <Button variant="outline" onClick={() => setEditing(!editing)}>
                  {editing ? <Check /> : <Pencil />} {editing ? "Done" : "Edit"}
                </Button>
                <Button onClick={apply}>
                  <FilePen /> Apply to the PR
                </Button>
              </>
            ) : (
              <IconTip label="Applying needs review.edit_description" className="text-sm text-muted-foreground">
                <Lock className="size-4" /> Only some roles can apply this
              </IconTip>
            )
          ) : status === "applied" ? (
            <>
              {state === "applied" && (
                <span className="mr-auto inline-flex items-center text-xs text-muted-foreground">
                  Applied by itself, 5 min ago
                  <Hint about="automatic mode">This repo's PR description setting is Automatic.</Hint>
                </span>
              )}
              <Button variant="ghost" onClick={() => (setStatus("dismissed"), toast.success("Removed corev's part", { description: "The author's text is unchanged." }))}>
                <Trash2 /> Remove corev's part
              </Button>
              <Button variant="outline" onClick={() => toast.info(`Opens the PR on ${hostName}`)}>
                <HostIcon host={host} /> Open the PR
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={() => go("repo-pr-description")}>
                Open the setting
              </Button>
              <Button variant="outline" onClick={() => setStatus("waiting")}>
                Bring it back
              </Button>
            </>
          )}
        </CardFooter>
      )}
    </Card>
  );
}

function AuthorText({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 px-1 text-sm text-muted-foreground">
      <IconTip label="The author's text. corev never changes it." className="-mt-0.5">
        <UserRound className="size-4" />
      </IconTip>
      <p className="min-w-0">{children}</p>
    </div>
  );
}

const Marker = ({ children }: { children: string }) => <p className="font-mono text-xs break-all text-muted-foreground">{children}</p>;

function Block({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <h2 className="flex min-h-6 items-center font-medium">
        {title}
        {hint && <Hint about={title.toLowerCase()}>{hint}</Hint>}
      </h2>
      {children}
    </div>
  );
}

const steps: { from: string; to: string; when: string; icon: LucideIcon; tone: string }[] = [
  { from: "Sending", to: "Delivered", when: "2xx", icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400" },
  { from: "Sending", to: "Waiting", when: "5xx or timeout", icon: CircleDot, tone: "text-amber-600 dark:text-amber-400" },
  { from: "Waiting", to: "Sending", when: "next try is due", icon: CircleDot, tone: "text-sky-600 dark:text-sky-400" },
  { from: "Waiting", to: "Dead letter", when: "after 6 tries", icon: X, tone: "text-destructive" },
];

function Chart() {
  return (
    <ul className="space-y-2 rounded-lg border bg-background p-3" aria-label="How a delivery moves between states">
      {steps.map((s) => (
        <li key={s.from + s.to} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="rounded-md border px-2 py-1">{s.from}</span>
          <ArrowRight aria-label="to" className="size-3.5 text-muted-foreground" />
          <span className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1">
            <s.icon className={cn("size-3.5", s.tone)} /> {s.to}
          </span>
          <span className="text-muted-foreground">{s.when}</span>
        </li>
      ))}
    </ul>
  );
}
