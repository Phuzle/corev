import { Link } from "@tanstack/react-router";
import { Bot, Check, CircleCheck, Copy, ExternalLink, Eye, KeyRound, Lock, MessageSquare, Send, Stethoscope, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import type { ResolvedPolicy } from "@shared/reviews";
import { HostTile } from "@/components/kit";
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
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ago, api, type PostRequest, type Review, type Severity, shortRef, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { hostOf } from "@/lib/refs";
import { ConnectDialog, useGitAccounts } from "@/pages/account/connect";
import { defaultDraft, type Draft, plural, SEVERITIES } from "./lib";
import { Need } from "@/lib/can-gate";

const sevRank = (s: Severity) => SEVERITIES.length - SEVERITIES.indexOf(s);

export function PostPanel({ ws, review, change, drafts, summary, setSummary, bare }: { ws: string; review: Review; change: number; drafts: Record<string, Draft>; summary: string; setSummary: (s: string) => void; bare?: boolean }) {
  const c = review.changes[change]!;
  const policy = useWsQuery<ResolvedPolicy>(ws, `/policy?repo=${encodeURIComponent(c.repo)}`, { key: ["policy", c.repo], staleTime: 30_000, enabled: c.can_post });
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const findings = review.findings.filter((f) => f.change === change && f.state !== "rejected");
  const picked = findings.filter((f) => (drafts[f.id] ?? defaultDraft(f)).on);
  const minSeverity = (policy.data?.["posting.min_severity"]?.value as Severity | undefined) ?? "nit";
  const maxComments = (policy.data?.["posting.max_comments"]?.value as number | undefined) ?? 50;
  const postingOn = policy.data?.["posting.enabled"]?.value !== false;
  const belowMin = picked.filter((f) => sevRank(f.severity) < sevRank(minSeverity));
  const postable = picked.filter((f) => !belowMin.includes(f));
  const inline = postable.filter((f) => f.inline).slice(0, maxComments);
  const toSummary = postable.length - inline.length;
  const done = review.state === "done";
  // Only its owner sees this review, and only they can post it, with their own account.
  const mine = !!review.private_to;
  const accounts = useGitAccounts(ws, { enabled: mine && c.can_post && !c.posted });
  const account = accounts.data?.accounts.find((a) => a.host === c.provider);
  const [connecting, setConnecting] = useState(false);
  const ask = () => {
    setError(null);
    if (mine && account?.state !== "connected") setConnecting(true);
    else setConfirm(true);
  };
  const post = useWsMutation(
    ws,
    () =>
      api<NonNullable<Review["changes"][number]["posted"]>>(wsPath(ws, `/reviews/${review.id}/${mine ? "post-as-me" : "post"}`), {
        body: { change, summary, findings: picked.map((f) => ({ id: f.id, body: (drafts[f.id] ?? defaultDraft(f)).body, suggestion: (drafts[f.id] ?? defaultDraft(f)).suggestion })) } satisfies PostRequest,
      }),
    {
      invalidate: [["reviews"]],
      silentError: true,
      success: (r) => `Posted ${plural(r.inline, "inline comment")}${r.failed ? `, ${r.failed} in the summary` : ""}`,
      onSuccess: () => setConfirm(false),
      onError: (e) => {
        setConfirm(false);
        setError(e.message);
      },
    },
  );

  let body;
  if (!c.can_post)
    body = (
      <div className="space-y-3 text-sm">
        <p className="flex items-start gap-2 text-muted-foreground">
          <Lock className="mt-0.5 size-4 shrink-0" /> {c.provider === "local" ? "Local changes can't be posted. Copy the review as Markdown and paste it anywhere." : "corev can't post to this change with the current sign-in."}
        </p>
        <Button
          variant="outline"
          size="sm"
          disabled={!done}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(await api<string>(wsPath(ws, `/reviews/${review.id}/markdown`), { text: true }));
              toast.success("Copied as Markdown");
            } catch (e) {
              toast.error("Couldn't copy", { description: (e as Error).message });
            }
          }}
        >
          <Copy /> Copy as Markdown
        </Button>
        {c.provider !== "local" && (
          <Button variant="link" size="sm" className="px-0" asChild>
            <Link to="/w/$ws/git-hosts" params={{ ws }}>
              <KeyRound /> Check the sign-in in Git hosts
            </Link>
          </Button>
        )}
      </div>
    );
  else if (c.posted)
    body = (
      <div className="flex items-start gap-2 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-400" role="status">
        <CircleCheck className="mt-0.5 size-4 shrink-0" />
        <span>
          Posted by {c.posted.by} {ago(c.posted.at)}: {plural(c.posted.inline, "inline comment")}
          {c.posted.failed ? `, ${c.posted.failed} in the summary` : ""}.{" "}
          {c.posted.url && (
            <a className="inline-flex items-center gap-0.5 underline underline-offset-2" href={c.posted.url} target="_blank" rel="noreferrer">
              Open it <ExternalLink className="size-3" />
            </a>
          )}
        </span>
      </div>
    );
  else if (mine && c.provider !== "github")
    body = (
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <Lock className="mt-0.5 size-4 shrink-0" /> Only you see this review. corev can post as you on GitHub only for now: copy the review as Markdown instead.
      </p>
    );
  else if (mine && accounts.isPending)
    body = <Skeleton className="h-32 rounded-lg" />;
  else if (mine && (!account || account.state === "no_app" || account.state === "old_app"))
    body = (
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <Lock className="mt-0.5 size-4 shrink-0" /> {accounts.error ? accounts.error.message : "Only you see this review. To post it as yourself, corev needs its own GitHub App: an admin sets it up in Git hosts."}
      </p>
    );
  else
    body = (
      <div className="space-y-4">
        <div className="space-y-1 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Inline comments</span>
            <span className="font-mono">{inline.length}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">In the summary</span>
            <span className="font-mono">{toSummary}</span>
          </div>
          {belowMin.length > 0 && (
            <div className="flex justify-between">
              <span className="text-muted-foreground">Below {minSeverity}, left out</span>
              <span className="font-mono">{belowMin.length}</span>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Findings not on a changed line go in the summary. Policy: at least {minSeverity}, at most {maxComments} comments.
          </p>
        </div>
        <Field>
          <FieldLabel htmlFor={id}>Summary</FieldLabel>
          <Textarea id={id} rows={6} value={summary} onChange={(e) => setSummary(e.target.value)} className="text-sm" />
          <FieldDescription className="text-xs">Posted under the AI header. It always says an AI model wrote the review.</FieldDescription>
        </Field>
        <ul className="space-y-1.5 text-xs text-muted-foreground">
          <li className="flex gap-2">
            <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" /> Comments only: never approves, requests changes or votes.
          </li>
          <li className="flex gap-2">
            <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" /> Anchored to head <span className="font-mono">{c.head_sha.slice(0, 7)}</span>.
          </li>
          <li className="flex gap-2">
            <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" /> Not posted before: no double posts.
          </li>
          {(c.ci?.suggestions.length ?? 0) > 0 && !c.ci?.posted && policy.data?.["ci.post_suggestions"]?.value === "with_review" && (
            <li className="flex gap-2">
              <Stethoscope className="mt-0.5 size-3.5 shrink-0" /> {plural(c.ci!.suggestions.length, "CI suggestion")} also {c.ci!.suggestions.length === 1 ? "goes" : "go"} in a separate comment.
            </li>
          )}
        </ul>
        {error && (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertTitle>Couldn't post</AlertTitle>
            <AlertDescription>
              {error}
              {/not signed in/.test(error) && (
                <Link to="/w/$ws/git-hosts" params={{ ws }} className="underline underline-offset-2">
                  Open git hosts
                </Link>
              )}
            </AlertDescription>
          </Alert>
        )}
        <Separator />
        {!postingOn ? (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <Lock className="mt-0.5 size-3.5 shrink-0" /> Posting is turned off by policy (posting.enabled).{" "}
            <Link to="/w/$ws/policies" params={{ ws }} className="underline underline-offset-2">
              Open policies
            </Link>
          </p>
        ) : (
          <Need ws={ws} perm={mine ? "review.act" : "review.post"}>
            <Button className="w-full" disabled={!done || post.isPending || (!postable.length && !summary.trim())} onClick={ask}>
              {post.isPending ? <Spinner /> : <Send />} Post {postable.length ? plural(postable.length, "finding") : "the summary"} {mine && "as yourself"}
            </Button>
          </Need>
        )}
        {!done && <p className="text-xs text-muted-foreground">You can post once the run finishes.</p>}
      </div>
    );

  return (
    <>
      {bare ? (
        body
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <HostTile host={hostOf(c.ref)} size="sm" /> Post
            </CardTitle>
            <CardDescription className="truncate font-mono">{shortRef(c.ref)}</CardDescription>
          </CardHeader>
          <CardContent>{body}</CardContent>
        </Card>
      )}
      {connecting && (
        <ConnectDialog
          ws={ws}
          onClose={() => setConnecting(false)}
          onConnected={() => {
            setConnecting(false);
            setConfirm(true);
          }}
        />
      )}
      <AlertDialog open={confirm} onOpenChange={(o) => !post.isPending && setConfirm(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <Send />
            </AlertDialogMedia>
            <AlertDialogTitle>Post this review on {shortRef(c.ref)}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  It goes to <b>{c.url ?? c.ref}</b> as a comment-only review with {plural(inline.length, "inline comment")}
                  {toSummary ? ` and ${plural(toSummary, "finding")} listed in the summary` : ""}. It won't approve or request changes.
                </p>
                <p className="flex items-center gap-1.5 rounded-md border-l-2 bg-muted p-2 text-xs">
                  <Bot className="size-3.5 shrink-0" /> AI agent review: written by an AI model ({review.model || "unknown model"}) with corev and posted by {mine ? `@${account?.login}` : "you"}.
                </p>
                {mine && (
                  <p className="flex items-center gap-1.5 text-xs">
                    <Eye className="size-3.5 shrink-0" /> After this, everyone who can see this repository sees the whole review in corev{review.changes.length > 1 ? ", with every change in this bundle" : ""}.
                  </p>
                )}
                <p className="flex items-center gap-1.5 text-xs">
                  <MessageSquare className="size-3.5" /> You can't unpost from corev; delete the comments on the host if needed.
                </p>
              </div>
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
              {post.isPending ? <Spinner /> : <Send />} Post review
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
