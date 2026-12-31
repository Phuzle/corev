// One PR's description as corev drafted it: the author's text as it is, corev's part marked, and
// what a person can do with it. Mockup: mockups/screens/pr-description-approval.tsx.
// States: src/describe/machine.ts. API: src/api/descriptions.ts.
import type { DescriptionActionRequest, DescriptionState, DescriptionView } from "@shared/describe";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ArrowRight, BookOpen, Check, CircleAlert, CircleCheck, CircleDollarSign, CircleDot, CircleSlash, FilePen, GitCommitHorizontal, Library, Lock, type LucideIcon, Pencil, RotateCcw, Scissors, Sparkles, Trash2, UserPen, UserRound, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { useCrumb } from "@/app/crumbs";
import { HostIcon } from "@/components/kit";
import { Hint, IconTip } from "@/components/tips";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useCan } from "@/lib/can";
import { Need } from "@/lib/can-gate";
import { ago, ApiError, api, qk, shortRef, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { MemoryMarkdown } from "@/pages/memory/parts";
import { hostName, useWs } from "./lib";
import { LoadError } from "./parts";

const START = "<!-- corev:start -->";
const END = "<!-- corev:end -->";

const AMBER = "bg-amber-500/15 text-amber-700 dark:text-amber-400";
const STATE: Record<DescriptionState, { label: string; icon: LucideIcon | null; tone?: string }> = {
  writing: { label: "Writing", icon: null, tone: "bg-sky-500/15 text-sky-700 dark:text-sky-400" },
  waiting: { label: "Waiting", icon: CircleDot, tone: AMBER },
  applied: { label: "On the PR", icon: CircleCheck, tone: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
  edited: { label: "Not updating", icon: UserPen, tone: AMBER },
  kept: { label: "Not updating", icon: UserPen },
  dismissed: { label: "Dismissed", icon: X },
  removed: { label: "Removed", icon: Trash2 },
  skipped: { label: "Skipped", icon: CircleSlash },
  limit: { label: "Limit reached", icon: CircleDollarSign, tone: "bg-destructive/10 text-destructive" },
  failed: { label: "Failed", icon: CircleAlert, tone: "bg-destructive/10 text-destructive" },
};

const oneKey = (ref: string) => ["descriptions", "one", ref];

export default function DescriptionPage() {
  const ws = useWs();
  const { ref = "" } = useSearch({ strict: false }) as { ref?: string };
  // A `description` event refreshes it (lib/events.ts).
  const q = useWsQuery<DescriptionView>(ws, `/descriptions/one?ref=${encodeURIComponent(ref)}`, { key: oneKey(ref), enabled: !!ref, retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2 });
  useCrumb(ref ? shortRef(ref) : null);
  const none = !ref || (q.isError && q.error instanceof ApiError && q.error.status === 404);
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {none ? (
        <NoDraft ws={ws} prRef={ref} />
      ) : q.isPending ? (
        <Card role="status" aria-label="Loading the draft">
          <CardContent className="space-y-4">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-6 w-80 max-w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-64 w-full" />
          </CardContent>
        </Card>
      ) : q.isError ? (
        <LoadError what="this description" error={q.error} retry={() => void q.refetch()} />
      ) : (
        <Draft key={q.data.ref} ws={ws} v={q.data} />
      )}
    </div>
  );
}

/** Asks for a draft by hand; the page follows it through events. */
function useDraftNow(ws: string, ref: string) {
  return useWsMutation(ws, () => api<{ started: boolean; why?: string }>(wsPath(ws, "/descriptions/draft"), { body: { ref } }), {
    invalidate: [["descriptions"]],
    onSuccess: (r) => {
      if (!r.started) toast.info("No new draft", { description: r.why });
    },
  });
}

function NoDraft({ ws, prRef }: { ws: string; prRef: string }) {
  const draft = useDraftNow(ws, prRef);
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FilePen />
        </EmptyMedia>
        <EmptyTitle>No draft for this PR</EmptyTitle>
        <EmptyDescription>corev hasn't written anything for {prRef ? <span className="font-mono text-xs">{shortRef(prRef)}</span> : "it"} yet.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row flex-wrap justify-center">
        {prRef && (
          <Need ws={ws} perm="review.run">
            <Button size="sm" disabled={draft.isPending} onClick={() => draft.mutate()}>
              {draft.isPending ? <Spinner /> : <Sparkles />} Write a draft
            </Button>
          </Need>
        )}
        <Button asChild size="sm" variant="outline">
          <Link to="/w/$ws/prs" params={{ ws }}>
            Pull requests <ArrowRight />
          </Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

const DONE: Record<DescriptionActionRequest["action"], (host: string) => string | null> = {
  apply: (h) => `Description updated on ${h}`,
  edit: () => "Draft saved",
  remove: () => "Removed corev's part",
  keep: () => "corev leaves their words alone",
  dismiss: () => null,
  restore: () => null,
  replace: () => null,
};

function Draft({ ws, v }: { ws: string; v: DescriptionView }) {
  const qc = useQueryClient();
  const host = hostName(v.provider);
  // Which draft is being edited: a newer one arriving meanwhile is never overwritten unread.
  const [edit, setEdit] = useState<{ text: string; seen: number } | null>(null);
  const act = useWsMutation(ws, (b: Omit<DescriptionActionRequest, "ref">) => api<DescriptionView>(wsPath(ws, "/descriptions/act"), { body: { ref: v.ref, ...b } }), {
    onSuccess: (next, b) => {
      qc.setQueryData(qk(ws, ...oneKey(v.ref)), next);
      void qc.invalidateQueries({ queryKey: qk(ws, "descriptions"), exact: true });
      if (b.action === "edit") setEdit(null);
      const text = DONE[b.action](host);
      if (text) toast.success(text, b.action === "remove" ? { description: "The author's text is unchanged." } : undefined);
    },
    // Often the draft moved on while it was on screen: show where it stands now.
    onError: () => void qc.invalidateQueries({ queryKey: qk(ws, "descriptions") }),
  });
  const draft = useDraftNow(ws, v.ref);
  const busy = act.isPending || draft.isPending;
  const theirs = v.state === "edited" || v.state === "kept";
  const editing = v.state === "waiting" && !!edit;
  const showPart = !!v.text && v.state !== "removed" && !((v.state === "skipped" || v.state === "failed" || v.state === "limit") && !v.on_pr) && !(v.state === "writing" && !v.on_pr && !v.replacing);
  const personal = theirs || (v.state === "writing" && v.replacing);

  return (
    <Card>
      <CardHeader className="gap-3 border-b">
        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <HostIcon host={v.provider} /> <span className="truncate font-mono">{shortRef(v.ref)}</span>
          <span className="ml-auto" role="status">
            <StateBadge state={v.state} />
          </span>
        </div>
        <h1 className="font-heading text-lg leading-snug font-medium break-words">{v.title}</h1>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
          {v.skill && (
            <IconTip label={v.skill.source === "repo" ? `Skill, read from ${v.base_label}` : "Skill from your library"} name={`Skill: ${v.skill.name}`}>
              {v.skill.source === "repo" ? <BookOpen className="size-4" /> : <Library className="size-4" />} {v.skill.name}
            </IconTip>
          )}
          <IconTip label={v.refreshed ? "Rewritten for new commits" : "The commit it describes"} name={`Commit ${v.head_sha.slice(0, 7)}`}>
            <GitCommitHorizontal className="size-4" /> <span className="font-mono">{v.head_sha.slice(0, 7)}</span>
          </IconTip>
          <IconTip label={`Spent on this PR's description, of the limit.${v.spent_guess ? " The model has no price, so this is a high guess." : ""}`} name={`Spent ${v.spent_usd.toFixed(2)} of ${v.cap_usd.toFixed(2)} dollars`}>
            <CircleDollarSign className="size-4" />{" "}
            <span className="tabular-nums">
              {v.spent_guess && "~"}
              {v.spent_usd.toFixed(2)} / {v.cap_usd.toFixed(2)}
            </span>
          </IconTip>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        <Notice v={v} host={host}>
          {v.state === "edited" && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Need ws={ws} perm="review.edit_description" repo={v.key}>
                <Button size="sm" variant="outline" disabled={busy || !v.edit_allowed} onClick={() => act.mutate({ action: "replace" })}>
                  <Sparkles /> Replace with a new draft
                </Button>
              </Need>
              <Need ws={ws} perm="review.edit_description" repo={v.key}>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => act.mutate({ action: "keep" })}>
                  <Check /> {v.edit_kind === "gone" ? "Leave it out" : "Keep it"}
                </Button>
              </Need>
            </div>
          )}
        </Notice>

        {v.before && <AuthorText>{v.before}</AuthorText>}

        {showPart && (
          <section aria-label="corev's part" className={cn("rounded-lg border-l-4 bg-muted/30 px-4 py-4 sm:px-5", personal ? "border-l-amber-500" : "border-l-primary")}>
            <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="inline-flex items-center gap-2 text-sm font-medium">
                {personal ? <UserPen className="size-4 text-amber-600 dark:text-amber-400" /> : <Sparkles className="size-4 text-primary" />}
                {personal ? "corev's part, edited by a person" : "corev's part"}
              </h2>
              <Hint about="corev's part" className="-ml-1">
                corev only changes what's between these two markers.
              </Hint>
              {v.refreshed && v.state === "waiting" && (
                <Badge variant="secondary" className="ml-auto">
                  <GitCommitHorizontal /> New commits
                </Badge>
              )}
            </div>
            <Marker>{START}</Marker>
            <div className="py-4 text-sm">
              {editing ? (
                <Textarea aria-label="The draft, in Markdown" value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} className="min-h-80 font-mono text-xs" autoFocus />
              ) : (
                <MemoryMarkdown body={v.text} />
              )}
            </div>
            <Marker>{END}</Marker>
          </section>
        )}

        {v.after && <AuthorText>{v.after}</AuthorText>}
      </CardContent>

      <Actions ws={ws} v={v} busy={busy}>
        {v.state === "waiting" &&
          (editing ? (
            <>
              <Button variant="ghost" disabled={busy} onClick={() => setEdit(null)}>
                <X /> Cancel
              </Button>
              <Button disabled={busy || !edit.text.trim()} onClick={() => act.mutate({ action: "edit", text: edit.text, seen: edit.seen })}>
                {act.isPending ? <Spinner /> : <Check />} Save the draft
              </Button>
            </>
          ) : (
            <>
              <span className="mr-auto inline-flex items-center text-xs text-muted-foreground">
                {v.mode === "off" ? (
                  <Link to="/w/$ws/repos" params={{ ws }} search={{ repo: v.key } as never} className="underline underline-offset-4">
                    Descriptions are off for this repo
                  </Link>
                ) : (
                  <>
                    Other ways to apply
                    <Hint about="other ways to apply">Press Apply in Slack, or comment @corev apply on the PR.</Hint>
                  </>
                )}
              </span>
              <Button variant="ghost" disabled={busy} onClick={() => act.mutate({ action: "dismiss" })}>
                <X /> Dismiss
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => setEdit({ text: v.body, seen: v.updated_at })}>
                <Pencil /> Edit
              </Button>
              <Button disabled={busy || v.mode === "off"} onClick={() => act.mutate({ action: "apply", seen: v.updated_at })}>
                {act.isPending && act.variables.action === "apply" ? <Spinner /> : <FilePen />} Apply to the PR
              </Button>
            </>
          ))}
        {v.on_pr && (v.state === "applied" || v.state === "skipped" || v.state === "limit" || v.state === "failed") && (
          <Button variant="ghost" disabled={busy} onClick={() => act.mutate({ action: "remove" })}>
            <Trash2 /> Remove corev's part
          </Button>
        )}
        {v.state === "dismissed" && (
          <Button variant="outline" disabled={busy} onClick={() => act.mutate({ action: "restore" })}>
            <RotateCcw /> Bring it back
          </Button>
        )}
        {v.state === "kept" && (
          <Button variant="outline" disabled={busy} onClick={() => act.mutate({ action: "replace" })}>
            <Sparkles /> Replace with a new draft
          </Button>
        )}
        {(v.state === "removed" || v.state === "failed") && (
          <Button variant={v.state === "failed" ? "default" : "outline"} disabled={busy} onClick={() => draft.mutate()}>
            {draft.isPending ? <Spinner /> : v.state === "failed" ? <RotateCcw /> : <Sparkles />} {v.state === "failed" ? "Try again" : "Write a new one"}
          </Button>
        )}
      </Actions>
    </Card>
  );
}

function StateBadge({ state }: { state: DescriptionState }) {
  const s = STATE[state];
  return (
    <Badge variant={s.tone ? "default" : "outline"} className={s.tone}>
      {s.icon ? <s.icon /> : <Spinner />} {s.label}
    </Badge>
  );
}

/** What the person has to know before the text: who changed it, what's missing, what went wrong. */
function Notice({ v, host, children }: { v: DescriptionView; host: string; children: ReactNode }) {
  const amber = "text-amber-600 dark:text-amber-400";
  const still = v.replacing ? "What the person wrote stays on the PR until someone applies it." : v.on_pr ? "The last version is still on the PR." : "The description hasn't changed.";
  return (
    <>
      {v.state === "writing" && (
        <Alert role="status">
          <Spinner />
          <AlertTitle>corev is writing {v.on_pr ? "a new version" : "a draft"}</AlertTitle>
          <AlertDescription>{still} This page updates by itself.</AlertDescription>
        </Alert>
      )}
      {v.state === "edited" && (
        <Alert>
          <UserPen className={amber} />
          <AlertTitle>{v.edit_kind === "gone" ? "Someone took corev's part out" : "Someone edited corev's part"}</AlertTitle>
          <AlertDescription>
            {v.error && <p>A new draft didn't work out: {v.error}</p>}
            <p>{v.edit_kind === "gone" ? "corev stopped updating it, so it stays out." : "corev stopped updating it, so their words stay."}</p>
            {children}
          </AlertDescription>
        </Alert>
      )}
      {v.state === "skipped" && (
        <Alert>
          <CircleSlash />
          <AlertTitle>No draft for this PR</AlertTitle>
          <AlertDescription>
            {v.error} {v.on_pr && still}
          </AlertDescription>
        </Alert>
      )}
      {(v.state === "failed" || v.state === "limit") && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Couldn't write the description</AlertTitle>
          <AlertDescription>
            {v.error} {still}
          </AlertDescription>
        </Alert>
      )}
      {v.state === "waiting" && v.replacing && (
        <Alert>
          <UserPen className={amber} />
          <AlertTitle>This replaces what a person did</AlertTitle>
          <AlertDescription>Someone changed or took out corev's part. Applying this draft puts it in place of what they left.</AlertDescription>
        </Alert>
      )}
      {v.shortened && (v.state === "waiting" || v.state === "applied") && (
        <Alert>
          <Scissors className={amber} />
          <AlertTitle>Shortened to fit</AlertTitle>
          <AlertDescription>
            {host} takes {v.shortened.limit.toLocaleString()} characters. {v.shortened.left_out}
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}

/** The footer: the state's actions for someone who may use them, or why they can't. */
function Actions({ ws, v, busy, children }: { ws: string; v: DescriptionView; busy: boolean; children: ReactNode }) {
  const role = useCan(ws)("review.edit_description", v.key);
  if (v.state === "edited") return null;
  const setting = v.state === "dismissed" || v.state === "skipped" || v.state === "limit" || v.state === "failed";
  return (
    <CardFooter className="flex-wrap justify-end gap-2" aria-busy={busy}>
      {v.state === "applied" && v.on_pr && (
        <span className="mr-auto inline-flex items-center text-xs text-muted-foreground">
          {v.on_pr.auto ? "Applied by itself" : `Applied by ${v.on_pr.by === "user" ? "you" : v.on_pr.by.replace(/^(github|gitlab|gitea|bitbucket|azure):/, "")}`}, {ago(v.on_pr.at)}
          {v.on_pr.auto && <Hint about="automatic mode">This repo's PR description setting is Automatic.</Hint>}
        </span>
      )}
      {setting && (
        <Button asChild variant="ghost">
          <Link to="/w/$ws/repos" params={{ ws }} search={{ repo: v.key } as never}>
            Open the setting
          </Link>
        </Button>
      )}
      {v.edit_allowed ? (
        children
      ) : (
        <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
          <Lock className="size-4" /> {role ? "Policy keeps corev from changing descriptions here" : "Only some roles can apply this"}
          <Hint about="who can change it">{role ? "An admin can allow it with the review.edit_description setting." : "Changing it needs review.edit_description."}</Hint>
        </span>
      )}
      {v.url && v.state !== "waiting" && (
        <Button asChild variant="outline">
          <a href={v.url} target="_blank" rel="noreferrer">
            <HostIcon host={v.provider} /> Open the PR
          </a>
        </Button>
      )}
    </CardFooter>
  );
}

function AuthorText({ children }: { children: string }) {
  return (
    <div className="flex items-start gap-3 px-1">
      <IconTip label="The author's text. corev never changes it." className="-mt-0.5 text-muted-foreground">
        <UserRound className="size-4" />
      </IconTip>
      <MemoryMarkdown body={children} className="flex-1 text-muted-foreground" />
    </div>
  );
}

const Marker = ({ children }: { children: string }) => <p className="font-mono text-xs break-all text-muted-foreground">{children}</p>;
