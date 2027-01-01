import { cn } from "cn";
import { Bot, Brain, Check, CircleCheck, Copy, FileDiff, FilePlus2, History, Info, ListFilter, MoreHorizontal, Pencil, RotateCw, ShieldCheck, ThumbsUp, TriangleAlert, Undo2, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy } from "@/components/data/use-collection";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, type Finding, type Review, type Severity, useWsMutation, wsPath } from "@/lib/client";
import { useCan } from "@/lib/can";
import { CreateIssueDialog, IssueBadges } from "./issue-actions";
import { useIssueLinks } from "./issue-lib";
import { categoryIcon, defaultDraft, type Draft, plural, SEVERITIES } from "./lib";
import { FileTypeIcon, SeverityChip, SeverityIcon } from "./parts";

const mdComponents = {
  p: (p: React.ComponentProps<"p">) => <p className="my-2 leading-relaxed first:mt-0 last:mb-0" {...p} />,
  ol: (p: React.ComponentProps<"ol">) => <ol className="my-2 list-decimal space-y-1 pl-6" {...p} />,
  ul: (p: React.ComponentProps<"ul">) => <ul className="my-2 list-disc space-y-1 pl-6" {...p} />,
  code: (p: React.ComponentProps<"code">) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]" {...p} />,
  pre: (p: React.ComponentProps<"pre">) => <pre className="my-2 overflow-x-auto rounded-lg border bg-muted/40 p-2 text-xs [&_code]:bg-transparent [&_code]:p-0" {...p} />,
  a: (p: React.ComponentProps<"a">) => <a className="underline underline-offset-2" target="_blank" rel="noreferrer" {...p} />,
  h1: (p: React.ComponentProps<"h1">) => <h3 className="mt-4 mb-2 font-semibold" {...p} />,
  h2: (p: React.ComponentProps<"h2">) => <h3 className="mt-4 mb-2 font-semibold" {...p} />,
  h3: (p: React.ComponentProps<"h3">) => <h4 className="mt-3 mb-1.5 font-medium" {...p} />,
  table: (p: React.ComponentProps<"table">) => (
    <div className="my-3 overflow-x-auto rounded-lg border">
      <table className="w-full text-sm" {...p} />
    </div>
  ),
  th: (p: React.ComponentProps<"th">) => <th className="border-b bg-muted/50 px-3 py-1.5 text-left font-medium" {...p} />,
  td: (p: React.ComponentProps<"td">) => <td className="border-b px-3 py-1.5" {...p} />,
};

export function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
      {children}
    </ReactMarkdown>
  );
}

const asMarkdown = (f: Finding, d?: Draft) =>
  `**${f.severity} · ${f.category}: ${f.title}**\n\n\`${f.path}:${f.line}\`\n\n${d?.body ?? f.body}${(d?.suggestion ?? f.suggestion) ? `\n\n\`\`\`suggestion\n${d?.suggestion ?? f.suggestion}\n\`\`\`` : ""}`;

function Snippet({ f }: { f: Finding }) {
  if (!f.snippet.length) return null;
  return (
    <pre className="overflow-x-auto rounded-lg border bg-muted/30 py-1.5 font-mono text-xs leading-5">
      {f.snippet.map((l, i) => (
        <div key={i} className={cn("flex px-2", l.tag === "+" && "bg-emerald-500/10", l.tag === "-" && "bg-destructive/10", l.hit && "ring-1 ring-amber-500/60 ring-inset")}>
          <span className="w-10 shrink-0 pr-2 text-right text-muted-foreground select-none">{l.new ?? l.old}</span>
          <span className="w-3 shrink-0 text-muted-foreground select-none">{l.tag}</span>
          <span className="whitespace-pre">{l.text}</span>
        </div>
      ))}
    </pre>
  );
}

function Suggestion({ text }: { text: string }) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex items-center gap-1.5 border-b bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">
        <FileDiff className="size-3.5" /> Suggested change
      </div>
      <pre className="overflow-x-auto font-mono text-xs leading-5">
        {text.replace(/\n$/, "").split("\n").map((l, i) => (
          <div key={i} className="bg-emerald-500/10 px-3">
            <span className="mr-2 text-emerald-600 select-none dark:text-emerald-400">+</span>
            {l}
          </div>
        ))}
      </pre>
    </div>
  );
}

function RejectDialog({ f, open, onOpenChange, onReject, busy }: { f: Finding; open: boolean; onOpenChange: (o: boolean) => void; onReject: (reason: string) => void; busy: boolean }) {
  const [reason, setReason] = useState("");
  const id = useId();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            onReject(reason);
          }}
        >
          <DialogHeader>
            <DialogTitle>Reject this finding?</DialogTitle>
            <DialogDescription className="line-clamp-2">{f.title}</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor={id}>Why (optional)</FieldLabel>
            <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000} placeholder="e.g. The caller already checks for null." autoFocus />
            <FieldDescription>corev remembers rejections on this repo, so later runs don't raise it again. Repeated reasons become memory proposals.</FieldDescription>
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={busy}>
              {busy ? <Spinner /> : <X />} Reject
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function FindingCard({
  ws,
  review,
  f,
  draft,
  setDraft,
  selected,
  openFile,
  onRecheck,
  compact,
  locked,
}: {
  ws: string;
  review: Review;
  f: Finding;
  draft?: Draft;
  setDraft: (d: Partial<Draft>) => void;
  selected?: boolean;
  openFile?: (path: string, line: number) => void;
  onRecheck?: (f: Finding) => void;
  compact?: boolean;
  /** Running or already posted: no state changes. */
  locked?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [filing, setFiling] = useState(false);
  const can = useCan(ws);
  const change = review.changes[f.change];
  const repo = change ? `${change.provider}:${change.repo}` : undefined;
  const canFile = review.state === "done" && !review.private_to && f.state !== "rejected" && can("review.post", repo);
  const issues = useIssueLinks(ws, review.id).byFinding.get(f.id) ?? [];
  const d = draft ?? defaultDraft(f);
  const [body, setBody] = useState(d.body);
  const [suggestion, setSuggestion] = useState(d.suggestion);
  const ids = { body: useId(), suggestion: useId() };
  const rejected = f.state === "rejected";
  const accepted = f.state === "accepted";
  const posted = f.state === "posted";
  const edited = d.body !== f.body || d.suggestion !== f.suggestion;
  const setState = useWsMutation(ws, (v: { state: "open" | "accepted" | "rejected"; reason?: string }) => api<Finding>(wsPath(ws, `/reviews/${review.id}/findings/${encodeURIComponent(f.id)}`), { method: "PUT", body: v }), {
    invalidate: [["reviews", review.id]],
    onSuccess: (_, v) => {
      setRejecting(false);
      if (v.state === "rejected") setDraft({ on: false });
      if (v.state === "accepted") setDraft({ on: true });
      toast.success(v.state === "rejected" ? "Finding rejected" : v.state === "accepted" ? "Finding accepted" : "Finding restored");
    },
  });
  const Cat = categoryIcon[f.category] ?? Info;
  const memory = review.memory_used?.filter((m) => f.memory?.includes(m.id)) ?? [];

  useEffect(() => {
    if (!selected || compact || locked) return;
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, [contenteditable], [role=dialog], [role=menu]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "e") {
        e.preventDefault();
        setEditing(true);
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [selected, compact, locked]);

  return (
    <Card size="sm" data-finding={f.id} className={cn("scroll-mt-20 transition-shadow", selected && "ring-2 ring-ring", rejected && "opacity-60", !d.on && !rejected && "bg-muted/30")}>
      <CardContent className="space-y-3">
        <div className="flex items-start gap-3">
          <Checkbox className="mt-0.5" checked={d.on && !rejected} disabled={rejected || posted || locked} onCheckedChange={(v) => setDraft({ on: !!v })} aria-label={`Include “${f.title}” when posting`} />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <SeverityChip severity={f.severity} />
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground capitalize">
                <Cat className="size-3" /> {f.category}
              </span>
              {accepted && (
                <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                  <ThumbsUp /> Accepted
                </Badge>
              )}
              {rejected && (
                <Badge variant="outline">
                  <X /> Rejected
                </Badge>
              )}
              {posted && (
                <Badge variant="secondary">
                  <Check /> Posted
                </Badge>
              )}
              {edited && (
                <Badge variant="outline">
                  <Pencil /> Edited
                </Badge>
              )}
              <IssueBadges links={issues} />
              {f.carried && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Badge variant="outline" tabIndex={0}>
                      <History /> {f.carried.status === "still_present" ? "Still present" : "Carried"}
                    </Badge>
                  </TooltipTrigger>
                  <TooltipContent>Raised in an earlier run of this PR ({f.carried.from})</TooltipContent>
                </Tooltip>
              )}
              {!f.inline && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Badge variant="outline" tabIndex={0} className="text-muted-foreground">
                      Summary only
                    </Badge>
                  </TooltipTrigger>
                  <TooltipContent>Not on a changed line, so it goes in the summary instead of an inline comment.</TooltipContent>
                </Tooltip>
              )}
            </div>
            <div className={cn("leading-snug font-medium", rejected && "line-through")}>{f.title}</div>
            {!compact && (
              <button type="button" className="max-w-full truncate rounded-sm font-mono text-xs text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring" onClick={() => openFile?.(f.path, f.line)}>
                {f.path}:{f.start_line ? `${f.start_line}–` : ""}
                {f.line}
                {f.side === "LEFT" ? " (removed line)" : ""}
              </button>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!locked && !posted && !rejected && !accepted && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={`Accept “${f.title}”`} disabled={setState.isPending} onClick={() => setState.mutate({ state: "accepted" })}>
                    <ThumbsUp />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Accept</TooltipContent>
              </Tooltip>
            )}
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={`More actions for “${f.title}”`}>
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>More actions</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" className="w-56">
                {!posted && (
                  <DropdownMenuItem onSelect={() => setEditing(true)}>
                    <Pencil /> Edit for posting {!compact && <Kbd className="ml-auto">E</Kbd>}
                  </DropdownMenuItem>
                )}
                {onRecheck && (
                  <DropdownMenuItem onSelect={() => onRecheck(f)}>
                    <RotateCw /> Re-check this finding…
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onSelect={() =>
                    void navigator.clipboard.writeText(asMarkdown(f, d)).then(
                      () => toast.success("Copied as Markdown"),
                      () => toast.error("Couldn't copy"),
                    )
                  }
                >
                  <Copy /> Copy as Markdown
                </DropdownMenuItem>
                {canFile && (
                  <DropdownMenuItem onSelect={() => setFiling(true)}>
                    <FilePlus2 /> {issues.length ? "Create another issue…" : "Create issue…"}
                  </DropdownMenuItem>
                )}
                {!locked && !posted && (
                  <>
                    <DropdownMenuSeparator />
                    {accepted && (
                      <DropdownMenuItem onSelect={() => setState.mutate({ state: "open" })}>
                        <Undo2 /> Undo accept
                      </DropdownMenuItem>
                    )}
                    {rejected ? (
                      <DropdownMenuItem onSelect={() => setState.mutate({ state: "open" })}>
                        <Undo2 /> Restore
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem variant="destructive" onSelect={() => setRejecting(true)}>
                        <X /> Reject (false positive)…
                      </DropdownMenuItem>
                    )}
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <div className="space-y-3 sm:pl-7">
          {f.reason && rejected && <p className="text-xs text-muted-foreground">Rejected: {f.reason}</p>}
          {editing ? (
            <div className="space-y-2">
              <Field>
                <FieldLabel htmlFor={ids.body} className="text-xs">
                  Comment text
                </FieldLabel>
                <Textarea id={ids.body} value={body} onChange={(e) => setBody(e.target.value)} rows={4} autoFocus />
              </Field>
              {f.side === "RIGHT" && (
                <Field>
                  <FieldLabel htmlFor={ids.suggestion} className="text-xs">
                    Suggested replacement (optional)
                  </FieldLabel>
                  <Textarea id={ids.suggestion} value={suggestion} onChange={(e) => setSuggestion(e.target.value)} rows={3} className="font-mono text-xs" />
                </Field>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    setDraft({ body, suggestion });
                    setEditing(false);
                  }}
                >
                  <Check /> Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
                {edited && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setBody(f.body);
                      setSuggestion(f.suggestion);
                      setDraft({ body: f.body, suggestion: f.suggestion });
                      setEditing(false);
                    }}
                  >
                    <Undo2 /> Reset to corev's text
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">Edits change what gets posted. The finding itself stays as the agents wrote it.</p>
            </div>
          ) : (
            <>
              <div className="text-sm text-foreground/90">
                <Markdown>{d.body}</Markdown>
              </div>
              {!compact && <Snippet f={f} />}
              {d.suggestion && <Suggestion text={d.suggestion} />}
            </>
          )}
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {f.agents.map((a) => (
              <Badge key={a} variant="secondary" className="gap-1">
                <Bot /> {a}
              </Badge>
            ))}
            {memory.map((m) => (
              <Badge key={m.id} variant="outline" className="gap-1">
                <Brain /> Memory · {m.tab_name}
              </Badge>
            ))}
            {f.verified && (
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                <CircleCheck className="size-3" /> Verified by {f.verified.by.join(", ")}
                {f.verified.note ? `: ${f.verified.note}` : ""}
              </span>
            )}
          </div>
        </div>
      </CardContent>
      <RejectDialog f={f} open={rejecting} onOpenChange={setRejecting} busy={setState.isPending} onReject={(reason) => setState.mutate({ state: "rejected", reason })} />
      {filing && <CreateIssueDialog ws={ws} review={review} findings={[f]} open={filing} onOpenChange={setFiling} />}
    </Card>
  );
}

type GroupBy = "severity" | "category" | "file" | "agent";

export function FindingsTab({
  ws,
  review,
  change,
  drafts,
  setDraft,
  openFile,
  onRecheck,
  onPost,
  active,
}: {
  ws: string;
  review: Review;
  change: number;
  drafts: Record<string, Draft>;
  setDraft: (id: string, d: Partial<Draft>) => void;
  openFile: (path: string, line: number) => void;
  onRecheck: (f: Finding) => void;
  onPost?: () => void;
  active: boolean;
}) {
  const [sevs, setSevs] = useState<string[]>([]);
  const [cats, setCats] = useState<string[]>([]);
  const [agents, setAgents] = useState<string[]>([]);
  const [groupBy, setGroupBy] = useState<GroupBy>("severity");
  const [showRejected, setShowRejected] = useState(true);
  const [showDropped, setShowDropped] = useState(false);
  const [sel, setSel] = useState(0);
  const [filing, setFiling] = useState(false);
  const can = useCan(ws);
  const running = !["done", "error", "cancelled"].includes(review.state);
  const posted = !!review.changes[change]?.posted;
  const all = review.findings.filter((f) => f.change === change);
  const shown = all.filter(
    (f) =>
      (!sevs.length || sevs.includes(f.severity)) &&
      (!cats.length || cats.includes(f.category)) &&
      (!agents.length || f.agents.some((a) => agents.includes(a))) &&
      (showRejected || f.state !== "rejected"),
  );
  const dropped = (review.dropped ?? []).filter((d) => d.finding.change === change);
  const sevOpts: FilterOption[] = SEVERITIES.map((s) => ({ value: s, label: s[0]!.toUpperCase() + s.slice(1), icon: <SeverityIcon severity={s} />, count: all.filter((f) => f.severity === s).length }));
  const catOpts: FilterOption[] = [...countBy(all, (f) => f.category)].map(([c, n]) => {
    const Icon = categoryIcon[c as Finding["category"]] ?? Info;
    return { value: c, label: c[0]!.toUpperCase() + c.slice(1), icon: <Icon />, count: n };
  });
  const agentOpts: FilterOption[] = [...countBy(all, (f) => f.agents)].map(([a, n]) => ({ value: a, label: a, icon: <Bot />, count: n }));
  const filtered = !!(sevs.length || cats.length || agents.length);
  const c = review.changes[change];
  // The bulk action files the findings ticked for posting.
  const picked = all.filter((f) => f.state !== "rejected" && (drafts[f.id] ?? defaultDraft(f)).on);
  const canFile = review.state === "done" && !review.private_to && !!c && can("review.post", `${c.provider}:${c.repo}`);

  const keyOf = (f: Finding) => (groupBy === "severity" ? f.severity : groupBy === "category" ? f.category : groupBy === "file" ? f.path : (f.agents[0] ?? "unknown"));
  const groups = new Map<string, Finding[]>();
  for (const f of shown) groups.set(keyOf(f), [...(groups.get(keyOf(f)) ?? []), f]);
  const ordered = groupBy === "severity" ? SEVERITIES.filter((s) => groups.has(s)).map((s) => [s, groups.get(s)!] as const) : [...groups.entries()];
  const flat = ordered.flatMap(([, fs]) => fs);

  // j/k move, x include, p post
  useEffect(() => {
    if (!active) return;
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, [contenteditable], [role=dialog], [role=menu], [role=listbox]") || e.metaKey || e.ctrlKey || e.altKey) return;
      const cur = flat[sel];
      if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        const next = e.key === "j" ? Math.min(flat.length - 1, sel + 1) : Math.max(0, sel - 1);
        setSel(next);
        document.querySelector(`[data-finding="${CSS.escape(flat[next]?.id ?? "")}"]`)?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "x" && cur && !posted && cur.state !== "rejected") {
        e.preventDefault();
        setDraft(cur.id, { on: !(drafts[cur.id] ?? defaultDraft(cur)).on });
      } else if (e.key === "p" && onPost) {
        e.preventDefault();
        onPost();
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [active, flat, sel, drafts, setDraft, onPost, posted]);

  if (!all.length && !dropped.length)
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">{running ? <Spinner /> : <ShieldCheck />}</EmptyMedia>
          <EmptyTitle>{running ? "No findings yet" : review.state === "done" ? "No problems found" : "No findings"}</EmptyTitle>
          <EmptyDescription>{running ? "Findings show up here as agents finish; Verify re-checks them before the run ends." : review.state === "done" ? "The agents found nothing worth raising in this change." : "The run stopped before any agent finished."}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <MultiSelectFilter label="Severity" icon={TriangleAlert} options={sevOpts} value={sevs} onChange={setSevs} />
          {catOpts.length > 1 && <MultiSelectFilter label="Category" icon={Info} options={catOpts} value={cats} onChange={setCats} />}
          {agentOpts.length > 1 && <MultiSelectFilter label="Agent" icon={Bot} options={agentOpts} value={agents} onChange={setAgents} />}
          {filtered && (
            <Button size="sm" variant="ghost" className="h-8" onClick={() => (setSevs([]), setCats([]), setAgents([]))}>
              Reset
            </Button>
          )}
          <span className="text-xs text-muted-foreground tabular-nums">
            {shown.length} of {all.length}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Select value={groupBy} onValueChange={(v) => setGroupBy(v as GroupBy)}>
            <SelectTrigger size="sm" className="w-40" aria-label="Group findings">
              <ListFilter />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="severity">By severity</SelectItem>
              <SelectItem value="category">By category</SelectItem>
              <SelectItem value="file">By file</SelectItem>
              <SelectItem value="agent">By agent</SelectItem>
            </SelectContent>
          </Select>
          <Label className="text-xs font-normal">
            <Switch size="sm" checked={showRejected} onCheckedChange={setShowRejected} /> Show rejected
          </Label>
          {dropped.length > 0 && (
            <Label className="text-xs font-normal">
              <Switch size="sm" checked={showDropped} onCheckedChange={setShowDropped} /> Show dropped by Verify ({dropped.length})
            </Label>
          )}
          {canFile && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={picked.length ? -1 : 0} className="inline-flex">
                  <Button variant="outline" size="sm" disabled={!picked.length} onClick={() => setFiling(true)}>
                    <FilePlus2 /> Create issues{picked.length ? ` (${picked.length})` : ""}
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{picked.length ? `File the ${plural(picked.length, "ticked finding")} in an issue tracker` : "Tick findings to file them as issues"}</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>
      <div className="hidden flex-wrap items-center gap-3 text-xs text-muted-foreground md:flex">
        <span className="inline-flex items-center gap-1">
          <Kbd>J</Kbd>
          <Kbd>K</Kbd> move
        </span>
        <span className="inline-flex items-center gap-1">
          <Kbd>X</Kbd> include
        </span>
        <span className="inline-flex items-center gap-1">
          <Kbd>E</Kbd> edit
        </span>
        {onPost && (
          <span className="inline-flex items-center gap-1">
            <Kbd>P</Kbd> post
          </span>
        )}
      </div>
      {ordered.map(([g, fs]) => (
        <section key={g} className="space-y-2" aria-label={`${g}: ${plural(fs.length, "finding")}`}>
          <h3 className={cn("flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground", groupBy === "file" ? "font-mono" : "capitalize")}>
            {groupBy === "severity" ? <SeverityIcon severity={g as Severity} /> : groupBy === "file" ? <FileTypeIcon path={g} /> : groupBy === "agent" ? <Bot className="size-3.5 shrink-0" /> : null}
            <span className="truncate">
              {g} · {fs.length}
            </span>
          </h3>
          {fs.map((f) => (
            <div key={f.id} onFocusCapture={() => setSel(flat.indexOf(f))}>
              <FindingCard ws={ws} review={review} f={f} draft={drafts[f.id]} setDraft={(d) => setDraft(f.id, d)} selected={active && flat.indexOf(f) === sel} openFile={openFile} onRecheck={running ? undefined : onRecheck} locked={running || posted} />
            </div>
          ))}
        </section>
      ))}
      {filing && <CreateIssueDialog ws={ws} review={review} findings={picked} open={filing} onOpenChange={setFiling} />}
      {showDropped && dropped.length > 0 && (
        <section className="space-y-2" aria-label="Dropped by Verify">
          <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <X className="size-3.5" /> Dropped by Verify · {dropped.length}
          </h3>
          {dropped.map((d) => (
            <Card key={d.finding.id} size="sm" className="opacity-70">
              <CardContent className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <SeverityChip severity={d.finding.severity} />
                  <span className="font-mono text-xs text-muted-foreground">
                    {d.finding.path}:{d.finding.line}
                  </span>
                </div>
                <div className="font-medium line-through">{d.finding.title}</div>
                <p className="text-xs text-muted-foreground">
                  {d.by}: {d.reason}
                </p>
              </CardContent>
            </Card>
          ))}
        </section>
      )}
    </div>
  );
}
