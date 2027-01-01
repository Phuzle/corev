import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { Check, CircleCheck, Copy, Eye, FileDiff, FilePen, FileText, KeyRound, Lock, type LucideIcon, MessageSquarePlus, Pencil, ScanSearch, TriangleAlert, Undo2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ago, api, ApiError, type Review, type ReviewChange, shortRef, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { Markdown } from "./findings-tab";
import { lineDiff, plural } from "./lib";
import { Need } from "@/lib/can-gate";

function DiffBlock({ label, before, after }: { label: string; before: string; after: string }) {
  const rows = useMemo(() => lineDiff(before, after), [before, after]);
  const same = rows.every((r) => r.kind === "same");
  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex items-center justify-between gap-2 border-b bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{label}</span>
        {same && (
          <span className="inline-flex items-center gap-1">
            <Check className="size-3" /> No change
          </span>
        )}
      </div>
      <div className="max-h-96 overflow-y-auto font-mono text-xs leading-5">
        {rows.map((r, i) => (
          <div key={i} className={cn("flex gap-2 px-3", r.kind === "del" && "bg-destructive/10", r.kind === "add" && "bg-chart-4/10")}>
            <span aria-hidden className={cn("w-3 shrink-0 text-center select-none", r.kind === "del" && "text-destructive", r.kind === "add" && "text-chart-4")}>
              {r.kind === "del" ? "−" : r.kind === "add" ? "+" : " "}
            </span>
            {r.kind !== "same" && <span className="sr-only">{r.kind === "del" ? "Removed: " : "Added: "}</span>}
            <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
              {r.words
                ? r.words.map((w, j) =>
                    w.changed ? (
                      <span key={j} className={cn("rounded-sm", r.kind === "del" ? "bg-destructive/20 line-through decoration-destructive/70" : "bg-chart-4/25 underline decoration-chart-4 underline-offset-2")}>
                        {w.text}
                      </span>
                    ) : (
                      <span key={j}>{w.text}</span>
                    ),
                  )
                : r.text || " "}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SummaryCard({ review, change }: { review: Review; change: number }) {
  const c = review.changes[change];
  const text = [review.summary, review.changes.length > 1 ? c?.summary : ""].filter(Boolean).join("\n\n");
  const running = !["done", "error", "cancelled"].includes(review.state);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileText className="size-4 text-muted-foreground" /> Summary
        </CardTitle>
        <CardDescription>Written by Lead after Verify. Posted at the top of the review, under the AI header; edit it in the post panel.</CardDescription>
        {text && (
          <CardAction>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void navigator.clipboard.writeText(text).then(
                  () => toast.success("Copied as Markdown"),
                  () => toast.error("Couldn't copy"),
                )
              }
            >
              <Copy /> Copy
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="text-sm">{text ? <Markdown>{text}</Markdown> : <p className="text-muted-foreground">{running ? "Lead writes the summary when the agents finish." : "No summary for this run."}</p>}</CardContent>
    </Card>
  );
}

interface Block {
  icon: LucideIcon;
  text: string;
  link?: { label: string; to: "/w/$ws/policies" | "/w/$ws/git-hosts" };
}

function DescriptionCard({ ws, review, change, openFile }: { ws: string; review: Review; change: number; openFile: (path: string, line?: number) => void }) {
  const c = review.changes[change] as ReviewChange;
  const s = c.description!;
  const policy = useWsQuery<ResolvedPolicy>(ws, `/policy?repo=${encodeURIComponent(c.repo)}`, { key: ["policy", c.repo], staleTime: 30_000 });
  const [title, setTitle] = useState(s.title);
  const [body, setBody] = useState(s.description);
  const [editing, setEditing] = useState(false);
  const [view, setView] = useState<"diff" | "preview">("diff");
  const [confirm, setConfirm] = useState<{ open: boolean; kind: "comment" | "apply" }>({ open: false, kind: "comment" });
  const [error, setError] = useState<{ kind: "comment" | "apply"; err: Error } | null>(null);
  const ids = { title: useId(), body: useId() };
  const edited = title !== s.title || body !== s.description;
  const pr = shortRef(c.ref);
  const invalidate = [["reviews", review.id]];
  const post = useWsMutation(ws, () => api<{ url: string | null }>(wsPath(ws, `/reviews/${review.id}/description/post`), { body: { change, title, description: body } }), {
    invalidate,
    silentError: true,
    success: `Posted on ${pr}`,
    onSuccess: () => setConfirm((x) => ({ ...x, open: false })),
    onError: (err) => {
      setConfirm((x) => ({ ...x, open: false }));
      setError({ kind: "comment", err });
    },
  });
  const apply = useWsMutation(ws, () => api(wsPath(ws, `/reviews/${review.id}/description/apply`), { body: { change, title, description: body } }), {
    invalidate,
    silentError: true,
    success: `Applied to ${pr}`,
    onSuccess: () => setConfirm((x) => ({ ...x, open: false })),
    onError: (err) => {
      setConfirm((x) => ({ ...x, open: false }));
      setError({ kind: "apply", err });
    },
  });

  const allowEdit = policy.data?.["review.edit_description"]?.value === true;
  const postingOn = policy.data?.["posting.enabled"]?.value !== false;
  const lockedBy = policy.data?.["review.edit_description"]?.locked_by;
  const mine: Block | undefined = review.private_to ? { icon: Lock, text: "Only you see this review: post it as yourself first" } : undefined;
  const applyBlock: Block | undefined = mine ?? (!c.can_post
    ? { icon: Lock, text: "Local changes can't be updated: copy the suggestion instead" }
    : policy.data && !allowEdit
      ? { icon: Lock, text: `Editing PR descriptions is off for ${c.repo} (review.edit_description${lockedBy ? `, locked at the ${lockedBy.layer} level` : ""})`, link: { label: "Open policies", to: "/w/$ws/policies" } }
      : error?.kind === "apply" && error.err instanceof ApiError && (error.err.status === 403 || error.err.status === 401)
        ? { icon: KeyRound, text: error.err.message, link: { label: "Open git hosts", to: "/w/$ws/git-hosts" } }
        : undefined);
  const postBlock: Block | undefined = mine ?? (!c.can_post ? { icon: Lock, text: "Local changes can't be posted" } : policy.data && !postingOn ? { icon: Lock, text: "Posting is turned off by policy (posting.enabled)", link: { label: "Open policies", to: "/w/$ws/policies" } } : undefined);
  const busy = post.isPending || apply.isPending;

  return (
    <Card className="scroll-mt-20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FilePen className="size-4 text-muted-foreground" /> PR description
        </CardTitle>
        <CardDescription>
          Lead compared the title and description of {pr} with the code at {c.head_sha.slice(0, 7)} ({s.confidence} confidence, {s.model}). Nothing changes on the PR until you press Post or Apply.
        </CardDescription>
        {edited && (
          <CardAction>
            <Badge variant="outline">
              <Pencil /> Edited
            </Badge>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {s.mismatches.length > 0 && (
          <section className="space-y-2" aria-label="Mismatches with the code">
            <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <ScanSearch className="size-3.5" /> {plural(s.mismatches.length, "mismatch", "mismatches")} with the code
            </h3>
            <ul className="space-y-1.5">
              {s.mismatches.map((m, i) => (
                <li key={i} className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-sm">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-label="Mismatch" />
                  <p className="min-w-0 leading-relaxed">
                    Says <strong>{m.claim}</strong>;{" "}
                    {m.path && (
                      <>
                        <button type="button" onClick={() => openFile(m.path!, m.line ?? undefined)} className="font-mono text-xs break-all text-foreground underline decoration-muted-foreground/50 underline-offset-2 hover:decoration-foreground">
                          {m.path}
                          {m.line ? `:${m.line}` : ""}
                        </button>{" "}
                      </>
                    )}
                    {m.actual}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <ToggleGroup type="single" size="sm" variant="outline" value={editing ? "" : view} onValueChange={(v) => v && (setView(v as typeof view), setEditing(false))} aria-label="View">
            <ToggleGroupItem value="diff">
              <FileDiff /> Changes
            </ToggleGroupItem>
            <ToggleGroupItem value="preview">
              <Eye /> Preview
            </ToggleGroupItem>
          </ToggleGroup>
          {editing ? (
            <Button size="sm" onClick={() => setEditing(false)}>
              <Check /> Done
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setEditing(true)} disabled={!!s.applied}>
              <Pencil /> Edit suggestion
            </Button>
          )}
        </div>

        {editing ? (
          <div className="space-y-3">
            <Field>
              <FieldLabel htmlFor={ids.title}>Suggested title</FieldLabel>
              <Input id={ids.title} value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor={ids.body}>Suggested description (Markdown)</FieldLabel>
              <Textarea id={ids.body} rows={10} className="font-mono text-xs" value={body} onChange={(e) => setBody(e.target.value)} />
            </Field>
            {edited && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setTitle(s.title);
                  setBody(s.description);
                }}
              >
                <Undo2 /> Reset to corev's suggestion
              </Button>
            )}
          </div>
        ) : view === "diff" ? (
          <div className="space-y-3">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <span className="font-mono text-destructive">−</span> now on the PR
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="font-mono text-chart-4">+</span> suggested{edited ? " (edited by you)" : " by corev"}
              </span>
            </p>
            <DiffBlock label="Title" before={c.title} after={title || c.title} />
            <DiffBlock label="Description" before={c.body ?? ""} after={body} />
          </div>
        ) : (
          <div className="rounded-lg border p-3 text-sm">
            <div className="font-heading text-base font-semibold">{title || c.title}</div>
            <Markdown>{body}</Markdown>
          </div>
        )}

        <Separator />
        {(s.posted || s.applied) && (
          <div className="space-y-1.5" role="status">
            {s.posted && (
              <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-400">
                <CircleCheck className="size-4 shrink-0" /> Posted as a comment by {s.posted.by} {ago(s.posted.at)}.
                {s.posted.url && (
                  <a href={s.posted.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                    Open it
                  </a>
                )}
              </div>
            )}
            {s.applied && (
              <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-400">
                <CircleCheck className="size-4 shrink-0" /> Applied to {pr} by {s.applied.by} {ago(s.applied.at)}. The host keeps the old text in its edit history.
              </div>
            )}
          </div>
        )}
        {error && !(error.kind === "apply" && applyBlock) && (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertTitle>{error.kind === "apply" ? "Couldn't apply the description" : "Couldn't post the suggestion"}</AlertTitle>
            <AlertDescription>{error.err.message}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {postBlock ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className="inline-flex cursor-not-allowed">
                  <Button variant="outline" disabled>
                    <postBlock.icon /> Post as comment
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{postBlock.text}</TooltipContent>
            </Tooltip>
          ) : (
            <Need ws={ws} perm="review.post">
              <Button variant="outline" disabled={!!s.posted || busy} onClick={() => setConfirm({ open: true, kind: "comment" })}>
                <MessageSquarePlus /> {s.posted ? "Posted" : "Post as comment"}
              </Button>
            </Need>
          )}
          {applyBlock ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className="inline-flex cursor-not-allowed" aria-describedby="apply-blocked">
                  <Button disabled>
                    <applyBlock.icon /> Apply to PR
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{applyBlock.text}</TooltipContent>
            </Tooltip>
          ) : (
            <Need ws={ws} perm="review.edit_description">
              <Button disabled={!!s.applied || busy || policy.isPending} onClick={() => setConfirm({ open: true, kind: "apply" })}>
                <FilePen /> {s.applied ? "Applied" : "Apply to PR"}
              </Button>
            </Need>
          )}
        </div>
        {(applyBlock ?? postBlock) && (
          <p id="apply-blocked" className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <Lock className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {(applyBlock ?? postBlock)!.text}.{" "}
              {(applyBlock ?? postBlock)!.link && (
                <Link to={(applyBlock ?? postBlock)!.link!.to} params={{ ws }} className="underline underline-offset-2 hover:text-foreground">
                  {(applyBlock ?? postBlock)!.link!.label}
                </Link>
              )}
            </span>
          </p>
        )}
      </CardContent>

      <AlertDialog open={confirm.open} onOpenChange={(open) => !busy && setConfirm((x) => ({ ...x, open }))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>{confirm.kind === "apply" ? <FilePen /> : <MessageSquarePlus />}</AlertDialogMedia>
            <AlertDialogTitle>{confirm.kind === "apply" ? `Replace the title and description of ${pr}?` : `Post the suggestion on ${pr}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm.kind === "apply"
                ? `corev, with this workspace's sign-in, replaces ${c.author ? `${c.author}'s` : "the"} title and description with the suggestion${edited ? " as you edited it" : ""}. The host keeps the old text in its edit history${c.author ? `, and ${c.author} gets a notification` : ""}.`
                : "corev, with this workspace's sign-in, posts one comment with the suggested title and description under the AI header. The PR's own title and description don't change."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                setError(null);
                if (confirm.kind === "apply") apply.mutate();
                else post.mutate();
              }}
            >
              {busy ? <Spinner /> : confirm.kind === "apply" ? <FilePen /> : <MessageSquarePlus />} {confirm.kind === "apply" ? "Apply to PR" : "Post comment"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

export function SummaryTab({ ws, review, change, openFile }: { ws: string; review: Review; change: number; openFile: (path: string, line?: number) => void }) {
  const c = review.changes[change];
  const d = c?.description;
  return (
    <div className="space-y-6">
      <SummaryCard review={review} change={change} />
      {d && !d.current_ok && <DescriptionCard key={`${review.id}/${change}`} ws={ws} review={review} change={change} openFile={openFile} />}
      {d?.current_ok && (
        <Alert>
          <CircleCheck />
          <AlertTitle>The PR description matches the code</AlertTitle>
          <AlertDescription>Lead checked the title and description against the diff and found nothing to change.</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
