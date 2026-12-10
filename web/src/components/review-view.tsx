import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, FileCode2, Layers, Loader2, RotateCcw, Send, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ago, api, type Finding, type Job, type Severity, ws } from "@/lib/api";
import { useApp } from "@/lib/state";
import { cn } from "@/lib/utils";
import { useStartReview } from "./command-bar";

const SEV: Record<Severity, string> = {
  critical: "bg-red-600 text-white dark:bg-red-500",
  major: "bg-orange-500 text-white dark:bg-orange-500",
  minor: "bg-amber-200 text-amber-950 dark:bg-amber-400/80",
  nit: "bg-muted text-muted-foreground",
};

interface Draft {
  on: boolean;
  body: string;
  suggestion: string;
}

export function ReviewView({ id }: { id: string }) {
  const { wsId } = useApp();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["job", wsId, id],
    queryFn: () => api<Job>(`${ws(wsId)}/reviews/${id}`),
    refetchInterval: (q) => (q.state.data && (q.state.data.state === "done" || q.state.data.state === "error") ? false : 1500),
  });
  const job = q.data;
  const [change, setChange] = useState(0);
  const [sev, setSev] = useState<Severity[]>(["critical", "major", "minor", "nit"]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [summaries, setSummaries] = useState<Record<number, string>>({});
  const [confirm, setConfirm] = useState(false);
  const rerun = useStartReview();

  // Fresh drafts when a review finishes: everything but nits is ticked.
  useEffect(() => {
    if (job?.state !== "done") return;
    setDrafts(Object.fromEntries(job.findings.map((f) => [f.id, { on: f.severity !== "nit", body: f.body, suggestion: f.suggestion }])));
    setSummaries(Object.fromEntries(job.changes.map((c, i) => [i, job.changes.length > 1 ? [job.summary, c.summary].filter(Boolean).join("\n\n") : job.summary])));
    qc.invalidateQueries({ queryKey: ["jobs", wsId] });
  }, [job?.state, job?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setChange(0), [id]);

  const post = useMutation({
    mutationFn: () =>
      api<{ url: string | null; inline: number; failed: number }>(`${ws(wsId)}/reviews/${id}/post`, {
        body: {
          change,
          summary: summaries[change] ?? "",
          findings: job!.findings.filter((f) => f.change === change && drafts[f.id]?.on).map((f) => ({ id: f.id, body: drafts[f.id].body, suggestion: drafts[f.id].suggestion })),
        },
      }),
    onSuccess: (r) => {
      setConfirm(false);
      qc.invalidateQueries({ queryKey: ["job", wsId, id] });
      qc.invalidateQueries({ queryKey: ["jobs", wsId] });
      toast.success("Review posted", {
        description: `${r.inline} inline comment${r.inline === 1 ? "" : "s"}${r.failed ? `, ${r.failed} moved to the summary` : ""}`,
        action: r.url ? { label: "Open", onClick: () => open(r.url!, "_blank") } : undefined,
      });
    },
    onError: (e) => {
      setConfirm(false);
      toast.error("Couldn't post", { description: e.message });
    },
  });

  const remove = useMutation({
    mutationFn: () => api(`${ws(wsId)}/reviews/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["jobs", wsId] });
      location.hash = "#/";
    },
  });

  const findings = useMemo(() => (job?.findings ?? []).filter((f) => f.change === change), [job, change]);
  const shown = findings.filter((f) => sev.includes(f.severity));
  const picked = findings.filter((f) => drafts[f.id]?.on);
  const pickedInline = picked.filter((f) => f.inline).length;
  const pickedLoose = picked.length - pickedInline;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const counts = Object.fromEntries((["critical", "major", "minor", "nit"] as Severity[]).map((s) => [s, findings.filter((f) => f.severity === s).length])) as Record<Severity, number>;

  if (q.isLoading) return <Skeleton className="mx-auto h-64 max-w-5xl" />;
  if (q.error || !job)
    return (
      <Alert variant="destructive" className="mx-auto max-w-5xl">
        <AlertTitle>Couldn't load this review</AlertTitle>
        <AlertDescription>{q.error?.message}</AlertDescription>
      </Alert>
    );

  const c = job.changes[change];
  const running = job.state !== "done" && job.state !== "error";

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            {job.changes.length > 1 && (
              <Badge variant="secondary">
                <Layers /> bundle of {job.changes.length}
              </Badge>
            )}
            <span>{ago(job.created)}</span>
            {job.model && <span className="font-mono text-xs">· {job.model}</span>}
            {job.usage && <span className="text-xs">· {(job.usage.input_tokens / 1000).toFixed(0)}k in / {(job.usage.output_tokens / 1000).toFixed(1)}k out</span>}
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{job.title}</h1>
        </div>
        <div className="flex gap-2">
          {job.state === "done" && (
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                await navigator.clipboard.writeText(await api<string>(`${ws(wsId)}/reviews/${id}/markdown`, { text: true }));
                toast.success("Copied as Markdown");
              }}
            >
              <Copy /> Markdown
            </Button>
          )}
          {!running && (
            <Button variant="outline" size="sm" disabled={rerun.isPending} onClick={() => rerun.mutate(job.changes.map((x) => x.ref))}>
              <RotateCcw /> Run again
            </Button>
          )}
          {!running && (
            <Button variant="ghost" size="icon-sm" aria-label="Delete review" onClick={() => remove.mutate()}>
              <Trash2 />
            </Button>
          )}
        </div>
      </div>

      {job.changes.length > 1 && (
        <Tabs value={String(change)} onValueChange={(v) => setChange(Number(v))}>
          <TabsList>
            {job.changes.map((x, i) => (
              <TabsTrigger key={x.ref} value={String(i)} className="gap-1.5">
                <span className="font-mono text-xs">
                  {x.repo || x.ref}
                  {x.number ? `#${x.number}` : ""}
                </span>
                {job.state === "done" && <Badge variant="outline">{job.findings.filter((f) => f.change === i).length}</Badge>}
                {x.posted && <Check className="size-3.5 text-emerald-600" />}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}

      {c && c.repo && (
        <Card size="sm">
          <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span className="font-medium">{c.title}</span>
            <span className="font-mono text-xs text-muted-foreground">
              {c.repo}
              {c.number ? `${c.provider === "gitlab" ? "!" : "#"}${c.number}` : ""} · {c.head_label} → {c.base_label}
            </span>
            {c.author && <span className="text-xs text-muted-foreground">by {c.author}</span>}
            <span className="text-xs text-muted-foreground">
              <FileCode2 className="mr-1 inline size-3.5" />
              {c.files.length} files · <span className="text-emerald-600">+{c.files.reduce((n, f) => n + f.additions, 0)}</span> <span className="text-red-600">−{c.files.reduce((n, f) => n + f.deletions, 0)}</span>
            </span>
            {c.url && (
              <a className="ml-auto inline-flex items-center gap-1 text-xs hover:underline" href={c.url} target="_blank" rel="noreferrer">
                Open <ExternalLink className="size-3" />
              </a>
            )}
          </CardContent>
        </Card>
      )}

      {running && <Running job={job} />}

      {job.state === "error" && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>The review failed</AlertTitle>
          <AlertDescription>{job.error}</AlertDescription>
        </Alert>
      )}

      {job.state === "done" && (
        <>
          {job.notes.map((n) => (
            <p key={n} className="text-xs text-muted-foreground">
              ⓘ {n}
            </p>
          ))}

          {c?.posted && (
            <Alert>
              <Check />
              <AlertTitle>Posted by {c.posted.by} {ago(c.posted.at)}</AlertTitle>
              <AlertDescription>
                {c.posted.inline} inline comment{c.posted.inline === 1 ? "" : "s"}
                {c.posted.failed ? `, ${c.posted.failed} in the summary` : ""}.{" "}
                {c.posted.url && (
                  <a className="underline" href={c.posted.url} target="_blank" rel="noreferrer">
                    Open it
                  </a>
                )}
              </AlertDescription>
            </Alert>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Summary</CardTitle>
            </CardHeader>
            <CardContent>
              <Textarea className="min-h-28" value={summaries[change] ?? ""} onChange={(e) => setSummaries((s) => ({ ...s, [change]: e.target.value }))} disabled={!!c?.posted} />
            </CardContent>
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-medium">
              {findings.length} finding{findings.length === 1 ? "" : "s"} · {picked.length} selected
            </h2>
            <ToggleGroup type="multiple" variant="outline" size="sm" value={sev} onValueChange={(v) => setSev(v as Severity[])}>
              {(["critical", "major", "minor", "nit"] as Severity[]).map((s) => (
                <ToggleGroupItem key={s} value={s} className="gap-1.5 capitalize">
                  {s} <span className="text-muted-foreground">{counts[s]}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>

          {findings.length === 0 && <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">No problems found in this change.</p>}

          <div className="space-y-3">
            {shown.map((f) => (
              <FindingCard key={f.id} f={f} d={drafts[f.id]} posted={!!c?.posted} onChange={(d) => setDrafts((x) => ({ ...x, [f.id]: { ...x[f.id], ...d } }))} />
            ))}
          </div>

          {c && !c.posted && (
            <div className="sticky bottom-4 z-10 flex justify-end">
              {c.can_post ? (
                <Button size="lg" className="shadow-lg" onClick={() => setConfirm(true)} disabled={!picked.length && !(summaries[change] ?? "").trim()}>
                  <Send /> Post review{picked.length ? ` (${plural(picked.length, "finding")})` : ""}
                </Button>
              ) : (
                <p className="rounded-lg border bg-popover px-3 py-2 text-sm text-muted-foreground shadow">Local changes can't be posted. Use “Markdown” to copy the review.</p>
              )}
            </div>
          )}
        </>
      )}

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Post this review?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  It goes to <b>{c?.url ?? c?.ref}</b> as a comment-only review with {plural(pickedInline, "inline comment")}
                  {pickedLoose ? ` and ${plural(pickedLoose, "finding")} listed in the summary (not on a changed line)` : ""}. It won't approve or request changes. The first line reads:
                </p>
                <blockquote className="rounded-md border-l-4 bg-muted p-2 text-xs">🤖 AI agent review: written by an AI model ({job.model}) with corev and posted by you. It only leaves comments; it never approves or requests changes.</blockquote>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={post.isPending}
              onClick={(e) => {
                e.preventDefault();
                post.mutate();
              }}
            >
              {post.isPending && <Loader2 className="animate-spin" />} Post review
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Running({ job }: { job: Job }) {
  const label = job.state === "queued" ? "Waiting for another review to finish" : job.state === "fetching" ? "Fetching the changes and files" : "The model is reviewing";
  // Rough progress: output grows to a few thousand characters.
  const pct = job.state === "reviewing" ? Math.min(95, 30 + job.progress / 120) : job.state === "fetching" ? 15 : 5;
  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex items-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" /> {label}…
          {job.prompt_chars ? <span className="ml-auto text-xs text-muted-foreground">{(job.prompt_chars / 1000).toFixed(0)}k characters sent</span> : null}
        </div>
        <Progress value={pct} />
        <p className="text-xs text-muted-foreground">High effort on a big change can take a few minutes. You can leave this page; the review keeps running.</p>
      </CardContent>
    </Card>
  );
}

function FindingCard({ f, d, posted, onChange }: { f: Finding; d?: Draft; posted: boolean; onChange: (d: Partial<Draft>) => void }) {
  const [editing, setEditing] = useState(false);
  if (!d) return null;
  return (
    <Card className={cn("gap-3 py-4 transition-opacity", !d.on && "opacity-60")}>
      <CardHeader className="px-4">
        <div className="flex items-start gap-3">
          <Checkbox className="mt-1" checked={d.on} disabled={posted} onCheckedChange={(v) => onChange({ on: !!v })} aria-label="Include in the posted review" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase", SEV[f.severity])}>{f.severity}</span>
              <Badge variant="outline">{f.category}</Badge>
              <span className="font-medium">{f.title}</span>
            </div>
            <p className="font-mono text-xs text-muted-foreground">
              {f.path}:{f.start_line ? `${f.start_line}–` : ""}
              {f.line} {f.side === "LEFT" && "(removed line)"}
              {!f.inline && <span className="ml-2 text-amber-600">not on a changed line: goes in the summary</span>}
            </p>
          </div>
          {!posted && (
            <Button size="xs" variant="ghost" onClick={() => setEditing((e) => !e)}>
              {editing ? "Done" : "Edit"}
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-3 px-4 pl-11">
        {f.snippet.length > 0 && (
          <pre className="overflow-x-auto rounded-md border bg-muted/40 py-1.5 font-mono text-xs leading-5">
            {f.snippet.map((l, i) => (
              <div key={i} className={cn("flex px-2", l.tag === "+" && "bg-emerald-500/10", l.tag === "-" && "bg-red-500/10", l.hit && "ring-1 ring-amber-500/60 ring-inset")}>
                <span className="w-10 shrink-0 pr-2 text-right text-muted-foreground select-none">{l.new ?? l.old}</span>
                <span className="w-3 shrink-0 text-muted-foreground select-none">{l.tag}</span>
                <span className="whitespace-pre">{l.text}</span>
              </div>
            ))}
          </pre>
        )}
        {editing ? (
          <>
            <Textarea className="min-h-24" value={d.body} onChange={(e) => onChange({ body: e.target.value })} />
            {f.side === "RIGHT" && <Textarea className="min-h-16 font-mono text-xs" placeholder="Suggested replacement (optional)" value={d.suggestion} onChange={(e) => onChange({ suggestion: e.target.value })} />}
          </>
        ) : (
          <>
            <div className="prose prose-sm max-w-none text-sm dark:prose-invert [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-xs [&_p]:my-1">
              <Markdown remarkPlugins={[remarkGfm]}>{d.body}</Markdown>
            </div>
            {d.suggestion && (
              <div className="rounded-md border">
                <div className="border-b px-2 py-1 text-xs text-muted-foreground">Suggested change</div>
                <pre className="overflow-x-auto bg-emerald-500/5 p-2 font-mono text-xs">{d.suggestion}</pre>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
