import {
  Archive,
  BookOpen,
  BookText,
  Bot,
  BrainCircuit,
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleX,
  Copy,
  Database,
  Eraser,
  ExternalLink,
  Eye,
  FileDiff,
  FilePen,
  FileText,
  FlaskConical,
  Folder,
  Gauge,
  GitBranch,
  History,
  Info,
  KeyRound,
  ListChecks,
  ListFilter,
  ListTree,
  Lock,
  type LucideIcon,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  RotateCw,
  ScanSearch,
  ScrollText,
  Send,
  ServerCrash,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Split,
  TriangleAlert,
  Undo2,
  Workflow,
  Wrench,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { cn } from "cn";
import { type BrandId, BrandIcon, guessBrand } from "@/components/brand-icon";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { agentLog, changedFiles, type DiffLine, diffs, type Edition, type Finding, findings as allFindings, type LogEntry, postPreview, review, reviewSummary, type Severity, severities, taskMeta, timeline } from "../data";
import { Code, HostTile, Meter } from "../kit";
import { MemoryUsedChip } from "../memory";
import { useNav } from "../lib/nav";
import type { RunPrefill } from "../lib/run-prefill";
import { FileTypeIcon, NewReviewDialog, SeverityChip, SeverityIcon } from "./new-review-dialog";
import { findingMemory, pr482Description, rerunOf, run2 } from "../data";

/** Renders `code` and **bold** inside short strings. */
export function Inline({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("`") ? <Code key={i}>{p.slice(1, -1)}</Code> : p.startsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>,
      )}
    </>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Model id → the maker's mark; local models without a known maker show the Ollama mark they ran on. */
const modelBrand = (model: string): BrandId | undefined => guessBrand(model) ?? (model.includes("local") ? "ollama" : undefined);

const categoryIcon: Record<string, LucideIcon> = {
  Security: ShieldAlert,
  Correctness: Bug,
  Concurrency: Split,
  "Data migration": Database,
  Performance: Gauge,
  Testing: FlaskConical,
  "Error handling": ServerCrash,
  Docs: BookText,
  Unslop: Eraser,
};

export default function Review() {
  return <ReviewScreen />;
}

/**
 * The review page. `rerun` opens the run dialog prefilled (the `rerun` screen);
 * `initialTab` + `focusPrDescription` open the Summary tab at the PR description card.
 */
export function ReviewScreen({ initialTab, rerun, focusPrDescription }: { initialTab?: string; rerun?: RunPrefill; focusPrDescription?: boolean }) {
  const { edition, params } = useNav();
  const [tab, setTab] = useState(initialTab ?? params.tab ?? "findings");
  const [postOpen, setPostOpen] = useState(false);
  const [list, setList] = useState(allFindings);
  const [file, setFile] = useState("src/webhooks/retry.ts");
  const [selected, setSelected] = useState<string[]>(["src/webhooks/retry.ts", "src/webhooks/deliver.ts"]);
  const [run, setRun] = useState<{ open: boolean; prefill?: RunPrefill }>({ open: !!rerun, prefill: rerun });

  const kept = list.filter((f) => f.status !== "dropped" && f.status !== "rejected");
  const included = kept.filter((f) => f.included);
  const counts = Object.fromEntries(severities.map((s) => [s, kept.filter((f) => f.severity === s).length])) as Record<Severity, number>;

  const openFile = (path: string) => {
    setFile(path);
    setTab("files");
  };
  const openRun = (prefill: RunPrefill) => setRun({ open: true, prefill });
  const recheck = (f: Finding) => openRun(rerunOf({ findingId: f.id, agents: f.agents, files: [f.file] }));

  const update = (id: string, patch: Partial<Finding>) => setList((l) => l.map((f) => (f.id === id ? { ...f, ...patch } : f)));

  return (
    <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-6">
        <ReviewHeader counts={counts} onPost={() => setPostOpen(true)} included={included.length} onRerun={openRun} selectedFiles={selected} />
        <AgentTimeline />
        <Tabs value={tab} onValueChange={setTab}>
          <div className="-mx-1 overflow-x-auto px-1">
            <TabsList variant="line">
              <TabsTrigger value="findings">
                <ListChecks /> Findings <Badge variant="secondary">{kept.length}</Badge>
              </TabsTrigger>
              <TabsTrigger value="files">
                <FileDiff /> Files <Badge variant="secondary">{changedFiles.length}</Badge>
              </TabsTrigger>
              <TabsTrigger value="summary">
                <FileText /> Summary
              </TabsTrigger>
              <TabsTrigger value="log">
                <ScrollText /> Agent log
              </TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="findings" className="pt-4">
            <FindingsTab list={list} update={update} openFile={openFile} onPost={() => setPostOpen(true)} onRecheck={recheck} active={tab === "findings"} />
          </TabsContent>
          <TabsContent value="files" className="pt-4">
            <FilesTab file={file} setFile={setFile} list={list} selected={selected} setSelected={setSelected} onRerun={openRun} />
          </TabsContent>
          <TabsContent value="summary" className="space-y-6 pt-4">
            <SummaryTab />
            <PrDescriptionCard openFile={openFile} focus={focusPrDescription} edition={edition} />
          </TabsContent>
          <TabsContent value="log" className="pt-4">
            <LogTab />
          </TabsContent>
        </Tabs>
      </div>

      <aside className="hidden 2xl:block">
        <div className="sticky top-20">
          <PostPanel list={list} edition={edition} />
        </div>
      </aside>
      <Sheet open={postOpen} onOpenChange={setPostOpen}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <HostTile host="github" size="sm" /> Post to GitHub
            </SheetTitle>
            <SheetDescription>acme/payments#482 · head a41c9e2</SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-6">
            <PostPanel list={list} edition={edition} bare />
          </div>
        </SheetContent>
      </Sheet>
      <NewReviewDialog open={run.open} onOpenChange={(open) => setRun((r) => ({ ...r, open }))} prefill={run.prefill} />
    </div>
  );
}

function RerunMenu({ onRerun, selectedFiles }: { onRerun: (p: RunPrefill) => void; selectedFiles: string[] }) {
  const { href } = useNav();
  const reviewers = timeline.filter((t) => t.task === "review");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm">
          <RotateCw /> Rerun <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{run2.label} · head {review.head}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => toast.info("Rerun queued", { description: `Same options as Run 2 · head ${review.head}` })}>
          <RotateCw /> Rerun with the same options
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onRerun(rerunOf({}))}>
          <SlidersHorizontal /> Rerun with edits…
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Bot /> Rerun one agent
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-60">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Verify re-checks its findings; the rest of Run 2 is kept</DropdownMenuLabel>
            {reviewers.map((t) => {
              const name = t.agent.replace(/\s*×\d+$/, "");
              return (
                <DropdownMenuItem key={t.agent} onSelect={() => onRerun(rerunOf({ agents: [name] }))}>
                  <Bot /> <span className="truncate">{name}</span>
                  <DropdownMenuShortcut className="tracking-normal">{plural(t.findings, "finding")}</DropdownMenuShortcut>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem disabled={selectedFiles.length === 0} onSelect={() => onRerun(rerunOf({ files: selectedFiles }))}>
          <FileDiff /> Rerun on selected files
          <DropdownMenuShortcut className="tracking-normal">{selectedFiles.length}</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href={href("review-followup")}>
            <History /> Run history
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ReviewHeader({ counts, onPost, included, onRerun, selectedFiles }: { counts: Record<Severity, number>; onPost: () => void; included: number; onRerun: (p: RunPrefill) => void; selectedFiles: string[] }) {
  const { href } = useNav();
  const cost = Number(review.cost.slice(1));
  const budget = Number(review.budget.slice(1));
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <HostTile host={review.host} size="sm" />
            <span className="font-mono text-sm text-muted-foreground">
              {review.repo}
              {review.ref}
            </span>
            <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-400">
              <Send /> {review.status}
            </Badge>
            <Badge variant="outline" asChild>
              <a href={href("review-followup")} className="text-muted-foreground hover:text-foreground">
                <History /> Run 2 of 3
              </a>
            </Badge>
          </div>
          <h1 className="font-heading text-xl font-semibold tracking-tight sm:text-2xl">{review.title}</h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex min-w-0 items-center gap-1">
              <GitBranch className="size-3 shrink-0" />
              <span className="truncate font-mono">
                {review.branch} → {review.base}
              </span>
            </span>
            <span>@{review.author}</span>
            <span className="font-mono">head {review.head}</span>
            <span className="inline-flex items-center gap-1">
              <BrandIcon brand="slack" tone="mono" className="size-3" /> Started by {review.startedBy}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <RerunMenu onRerun={onRerun} selectedFiles={selectedFiles} />
          <Button variant="outline" size="sm" asChild>
            <a href={review.url} target="_blank" rel="noreferrer">
              <BrandIcon brand="github" tone="mono" /> GitHub <ExternalLink />
            </a>
          </Button>
          <Button size="sm" onClick={onPost} className="2xl:hidden">
            <Send /> Post {included}
          </Button>
        </div>
      </div>

      <Card size="sm" className="py-0">
        <div className="grid grid-cols-2 divide-x divide-y sm:grid-cols-3 sm:divide-y-0 xl:grid-cols-5 [&>*]:p-3">
          <div className="space-y-1.5">
            <div className="text-xs text-muted-foreground">Cost</div>
            <div className="font-mono text-sm font-medium">
              {review.cost} <span className="text-muted-foreground">/ {review.budget}</span>
            </div>
            <Meter value={cost} max={budget} className="h-1.5" />
          </div>
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground">Tokens</div>
            <div className="font-mono text-sm font-medium">{review.tokensIn} in</div>
            <div className="font-mono text-xs text-muted-foreground">{review.tokensOut} out</div>
          </div>
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground">Time</div>
            <div className="font-mono text-sm font-medium">{review.duration}</div>
            <div className="text-xs text-muted-foreground">10 agent runs</div>
          </div>
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground">Run</div>
            <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
              <Workflow className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{review.group}</span>
            </div>
            <div className="truncate text-xs text-muted-foreground">
              effort {review.effort} · {review.mode.toLowerCase()}
            </div>
          </div>
          <div className="col-span-2 space-y-1.5 sm:col-span-1">
            <div className="text-xs text-muted-foreground">Findings</div>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {severities.map((s) => (
                <span key={s} className="inline-flex items-center gap-1 text-sm">
                  <SeverityIcon severity={s} />
                  <span className="font-mono font-medium">{counts[s]}</span>
                  <span className="text-xs text-muted-foreground">{s}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      </Card>
      <div className="flex flex-wrap gap-1.5">
        {review.guardrails.map((g) => (
          <Badge key={g} variant="outline" className="h-auto min-h-5 gap-1 whitespace-normal font-normal text-muted-foreground">
            <ShieldCheck /> {g}
          </Badge>
        ))}
      </div>
    </div>
  );
}

function AgentTimeline() {
  const total = 192;
  const ticks = [0, 30, 60, 90, 120, 150, 180];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bot className="size-4 text-muted-foreground" /> Agent timeline
        </CardTitle>
        <CardDescription>Specialists ran in parallel after the plan; Verify waited for all of them.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="space-y-1.5">
          <div className="grid grid-cols-[7rem_1fr] gap-3 text-[10px] text-muted-foreground sm:grid-cols-[12rem_1fr]">
            <span />
            <div className="relative h-3">
              {ticks.map((t) => (
                <span key={t} className="absolute -translate-x-1/2 font-mono first:translate-x-0" style={{ left: `${(t / total) * 100}%` }}>
                  {t === 0 ? "0s" : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`}
                </span>
              ))}
            </div>
          </div>
          {timeline.map((r, i) => (
            <div key={i} className="grid grid-cols-[7rem_1fr] items-center gap-3 sm:grid-cols-[12rem_1fr]">
              <div className="flex min-w-0 items-center gap-1.5">
                <BrandIcon brand={modelBrand(r.model)} tone="mono" fallback={Bot} title={r.model} className="size-3.5 text-muted-foreground" />
                <span className="truncate text-xs font-medium sm:text-sm">{r.agent}</span>
                <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">{taskMeta[r.task].label}</span>
              </div>
              <div className="relative h-5 rounded bg-muted/50">
                {ticks.slice(1).map((t) => (
                  <span key={t} className="absolute inset-y-0 w-px bg-border" style={{ left: `${(t / total) * 100}%` }} />
                ))}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className={cn(
                        "absolute inset-y-0.5 flex items-center justify-end rounded-sm px-1.5 font-mono text-[10px] text-white",
                        r.task === "verify" ? "bg-violet-500" : r.task === "plan" || r.task === "summarize" ? "bg-foreground/70 dark:bg-foreground/50" : r.model.includes("local") ? "bg-emerald-600" : "bg-sky-500",
                      )}
                      style={{ left: `${(r.start / total) * 100}%`, width: `${((r.end - r.start) / total) * 100}%` }}
                      aria-label={`${r.agent}: ${r.end - r.start}s`}
                    >
                      <span className="hidden sm:inline">{r.findings > 0 && r.task !== "verify" ? r.findings : ""}</span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {r.agent} · {r.end - r.start}s · {r.tokens} tokens · {r.cost} ·
                    <BrandIcon brand={modelBrand(r.model)} tone="mono" fallback={Bot} className="size-3" /> {r.model}
                    {r.findings ? ` · ${r.findings} ${r.task === "verify" ? "kept" : "found"}` : ""}
                  </TooltipContent>
                </Tooltip>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-foreground/70 dark:bg-foreground/50" /> Lead</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-sky-500" /> Hosted model</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-emerald-600" /> Local model</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-violet-500" /> Verify</span>
        </div>
      </CardContent>
    </Card>
  );
}

function Suggestion({ s }: { s: NonNullable<Finding["suggestion"]> }) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex items-center gap-1.5 border-b bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">
        <FileDiff className="size-3.5" /> Suggested change
      </div>
      <pre className="overflow-x-auto font-mono text-xs leading-5">
        {s.remove.map((l, i) => (
          <div key={`r${i}`} className="bg-destructive/10 px-3">
            <span className="mr-2 select-none text-destructive">-</span>
            {l}
          </div>
        ))}
        {s.add.map((l, i) => (
          <div key={`a${i}`} className="bg-emerald-500/10 px-3">
            <span className="mr-2 select-none text-emerald-600 dark:text-emerald-400">+</span>
            {l}
          </div>
        ))}
      </pre>
    </div>
  );
}

function FindingCard({
  f,
  selected,
  onSelect,
  update,
  openFile,
  onRecheck,
  compact,
}: {
  f: Finding;
  selected?: boolean;
  onSelect?: () => void;
  update: (id: string, p: Partial<Finding>) => void;
  openFile?: (p: string) => void;
  onRecheck?: (f: Finding) => void;
  compact?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(f.body);
  const dropped = f.status === "dropped";
  const rejected = f.status === "rejected";
  const Cat = categoryIcon[f.category] ?? Info;
  return (
    <Card
      size="sm"
      onClick={onSelect}
      className={cn("transition-shadow", selected && "ring-2 ring-ring", (dropped || rejected) && "opacity-60", !f.included && !dropped && !rejected && "bg-muted/30")}
    >
      <CardContent className="space-y-3">
        <div className="flex items-start gap-3">
          {!dropped && (
            <Checkbox
              className="mt-0.5"
              checked={f.included && !rejected}
              disabled={rejected}
              onCheckedChange={(v) => update(f.id, { included: !!v })}
              aria-label="Include when posting"
              onClick={(e) => e.stopPropagation()}
            />
          )}
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <SeverityChip severity={f.severity} />
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Cat className="size-3" /> {f.category}
              </span>
              {f.status === "edited" && (
                <Badge variant="outline">
                  <Pencil /> Edited
                </Badge>
              )}
              {rejected && (
                <Badge variant="outline">
                  <X /> Rejected
                </Badge>
              )}
            </div>
            <div className={cn("font-medium leading-snug", dropped && "line-through")}>
              <Inline text={f.title} />
            </div>
            {!compact && (
              <button type="button" className="max-w-full truncate font-mono text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={(e) => (e.stopPropagation(), openFile?.(f.file))}>
                {f.file}:{f.line}
              </button>
            )}
          </div>
          {!dropped && (
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="More actions" onClick={(e) => e.stopPropagation()}>
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>More actions</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onSelect={() => setEditing(true)}>
                  <Pencil /> Edit <Kbd className="ml-auto">E</Kbd>
                </DropdownMenuItem>
                {onRecheck && (
                  <DropdownMenuItem onSelect={() => onRecheck(f)}>
                    <RotateCw /> Re-check this finding
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => toast.info("Jira issue SEC-1182 created", { description: f.title.replace(/`/g, "") })}>
                  <BrandIcon brand="jira" tone="mono" /> File a Jira issue
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => toast.success("Copied as markdown")}>
                  <Copy /> Copy as markdown
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => update(f.id, { status: rejected ? "open" : "rejected", included: rejected })}>
                  {rejected ? <Undo2 /> : <X />} {rejected ? "Restore" : "Reject (false positive)"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <div className={cn("space-y-3", !dropped && "sm:pl-7")}>
          {editing ? (
            <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
              <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} aria-label="Finding text" />
              <div className="flex gap-2">
                <Button size="sm" onClick={() => (update(f.id, { body, status: "edited" }), setEditing(false))}>
                  <Check /> Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-sm leading-relaxed text-foreground/90">
              <Inline text={f.body} />
            </p>
          )}
          {f.suggestion && !dropped && <Suggestion s={f.suggestion} />}
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {f.agents.map((a) => (
              <Badge key={a} variant="secondary" className="gap-1">
                <Bot /> {a}
              </Badge>
            ))}
            {f.skill && (
              <Badge variant="outline" className="gap-1 font-mono">
                <BookOpen /> {f.skill}
              </Badge>
            )}
            {findingMemory[f.id] && <MemoryUsedChip entry={findingMemory[f.id]} />}
            <span className={cn("inline-flex items-center gap-1", dropped ? "text-muted-foreground" : "text-emerald-700 dark:text-emerald-400")}>
              {dropped ? <X className="size-3" /> : <CircleCheck className="size-3" />} {f.verify}
            </span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function FindingsTab({
  list,
  update,
  openFile,
  onPost,
  onRecheck,
  active,
}: {
  list: Finding[];
  update: (id: string, p: Partial<Finding>) => void;
  openFile: (p: string) => void;
  onPost: () => void;
  onRecheck: (f: Finding) => void;
  active: boolean;
}) {
  const [sev, setSev] = useState<"all" | Severity>("all");
  const [groupBy, setGroupBy] = useState("severity");
  const [showDropped, setShowDropped] = useState(false);
  const shown = list.filter((f) => (sev === "all" || f.severity === sev) && (showDropped || f.status !== "dropped"));
  const [sel, setSel] = useState(0);

  // j/k move, x include, p post
  useEffect(() => {
    if (!active) return;
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, [contenteditable], [role=dialog]") || e.metaKey || e.ctrlKey) return;
      if (e.key === "j") setSel((s) => Math.min(shown.length - 1, s + 1));
      if (e.key === "k") setSel((s) => Math.max(0, s - 1));
      if (e.key === "x" && shown[sel]) update(shown[sel].id, { included: !shown[sel].included });
      if (e.key === "p") onPost();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [active, shown, sel, update, onPost]);

  const groups = useMemo(() => {
    const key = (f: Finding) => (groupBy === "severity" ? f.severity : groupBy === "file" ? f.file : f.agents[0]);
    const m = new Map<string, Finding[]>();
    for (const f of shown) m.set(key(f), [...(m.get(key(f)) ?? []), f]);
    return [...m.entries()];
  }, [shown, groupBy]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="-mx-1 overflow-x-auto px-1">
          <ToggleGroup type="single" size="sm" variant="outline" value={sev} onValueChange={(v) => v && setSev(v as typeof sev)}>
            <ToggleGroupItem value="all">All</ToggleGroupItem>
            {severities.map((s) => (
              <ToggleGroupItem key={s} value={s} className="capitalize">
                <SeverityIcon severity={s} /> {s}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Select value={groupBy} onValueChange={setGroupBy}>
            <SelectTrigger size="sm" className="w-40" aria-label="Group findings">
              <ListFilter />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="severity">By severity</SelectItem>
              <SelectItem value="file">By file</SelectItem>
              <SelectItem value="agent">By agent</SelectItem>
            </SelectContent>
          </Select>
          <Label className="text-xs font-normal">
            <Switch size="sm" checked={showDropped} onCheckedChange={setShowDropped} /> Show dropped (1)
          </Label>
        </div>
      </div>
      <div className="hidden flex-wrap items-center gap-3 text-xs text-muted-foreground md:flex">
        <span className="inline-flex items-center gap-1"><Kbd>J</Kbd><Kbd>K</Kbd> move</span>
        <span className="inline-flex items-center gap-1"><Kbd>X</Kbd> include</span>
        <span className="inline-flex items-center gap-1"><Kbd>E</Kbd> edit</span>
        <span className="inline-flex items-center gap-1"><Kbd>P</Kbd> post</span>
      </div>
      {groups.map(([g, fs]) => (
        <section key={g} className="space-y-2">
          <h3 className={cn("flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground", groupBy === "file" ? "font-mono" : "capitalize")}>
            {groupBy === "severity" ? (
              <SeverityIcon severity={g as Severity} />
            ) : groupBy === "file" ? (
              <FileTypeIcon language={changedFiles.find((c) => c.path === g)?.language ?? ""} />
            ) : (
              <Bot className="size-3.5 shrink-0" />
            )}
            <span className="truncate">
              {g} · {fs.length}
            </span>
          </h3>
          {fs.map((f) => (
            <FindingCard key={f.id} f={f} selected={shown.indexOf(f) === sel} onSelect={() => setSel(shown.indexOf(f))} update={update} openFile={openFile} onRecheck={onRecheck} />
          ))}
        </section>
      ))}
    </div>
  );
}

interface TreeNode {
  name: string;
  path: string;
  children: TreeNode[];
}

function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", children: [] };
  for (const p of paths) {
    let cur = root;
    p.split("/").forEach((part, i, arr) => {
      const path = arr.slice(0, i + 1).join("/");
      let n = cur.children.find((c) => c.name === part);
      if (!n) cur.children.push((n = { name: part, path, children: [] }));
      cur = n;
    });
  }
  // collapse single-child folders: src/webhooks
  const squash = (n: TreeNode): TreeNode => {
    while (n.children.length === 1 && n.children[0].children.length) n = { ...n.children[0], name: `${n.name}/${n.children[0].name}` };
    return { ...n, children: n.children.map(squash) };
  };
  return root.children.map(squash);
}

function FileTree({
  nodes,
  file,
  setFile,
  list,
  selected,
  toggle,
  depth = 0,
}: {
  nodes: TreeNode[];
  file: string;
  setFile: (p: string) => void;
  list: Finding[];
  selected: string[];
  toggle: (p: string, on: boolean) => void;
  depth?: number;
}) {
  const [closed, setClosed] = useState<string[]>([]);
  return (
    <ul>
      {nodes.map((n) => {
        if (n.children.length) {
          const open = !closed.includes(n.path);
          return (
            <li key={n.path}>
              <button type="button" className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-left text-xs text-muted-foreground hover:bg-muted" style={{ paddingLeft: depth * 12 + 6 }} onClick={() => setClosed((c) => (open ? [...c, n.path] : c.filter((x) => x !== n.path)))}>
                {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                <Folder className="size-3.5" />
                <span className="truncate">{n.name}</span>
              </button>
              {open && <FileTree nodes={n.children} file={file} setFile={setFile} list={list} selected={selected} toggle={toggle} depth={depth + 1} />}
            </li>
          );
        }
        const meta = changedFiles.find((f) => f.path === n.path)!;
        const nf = list.filter((f) => f.file === n.path && f.status !== "dropped").length;
        const excluded = meta.status === "excluded";
        return (
          <li key={n.path} className="flex items-center gap-1">
            <button
              type="button"
              className={cn("flex min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs hover:bg-muted", file === n.path && "bg-muted font-medium", excluded && "text-muted-foreground")}
              style={{ paddingLeft: depth * 12 + 20 }}
              onClick={() => setFile(n.path)}
            >
              <FileTypeIcon language={meta.language} excluded={excluded} />
              <span className={cn("min-w-0 flex-1 truncate", excluded && "line-through")}>{n.name}</span>
              {nf > 0 && (
                <Badge className="h-4 gap-0.5 bg-amber-500/15 px-1.5 text-[10px] text-amber-700 dark:text-amber-400" title={plural(nf, "finding")}>
                  <TriangleAlert /> {nf}
                </Badge>
              )}
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                <span className="text-emerald-600 dark:text-emerald-400">+{meta.additions}</span> <span className="text-destructive">−{meta.deletions}</span>
              </span>
            </button>
            {!excluded && <Checkbox className="mr-1" checked={selected.includes(n.path)} onCheckedChange={(v) => toggle(n.path, !!v)} aria-label={`Select ${n.path} for a rerun`} />}
          </li>
        );
      })}
    </ul>
  );
}

function DiffRow({ l }: { l: DiffLine }) {
  if (l.kind === "hunk")
    return (
      <tr className="bg-sky-500/10 text-muted-foreground">
        <td colSpan={3} className="px-3 py-1 font-mono text-[11px]">
          {l.text}
        </td>
      </tr>
    );
  const bg = l.kind === "add" ? "bg-emerald-500/10" : l.kind === "del" ? "bg-destructive/10" : "";
  const num = l.kind === "add" ? "bg-emerald-500/15" : l.kind === "del" ? "bg-destructive/15" : "";
  return (
    <tr className={bg}>
      <td className={cn("w-10 select-none border-r px-2 text-right font-mono text-[11px] text-muted-foreground", num)}>{l.old ?? ""}</td>
      <td className={cn("w-10 select-none border-r px-2 text-right font-mono text-[11px] text-muted-foreground", num)}>{l.new ?? ""}</td>
      <td className="whitespace-pre px-3 font-mono text-xs leading-5">
        <span className={cn("mr-2 inline-block w-2 select-none", l.kind === "add" ? "text-emerald-600 dark:text-emerald-400" : l.kind === "del" ? "text-destructive" : "")}>{l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}</span>
        {l.text}
      </td>
    </tr>
  );
}

function FilesTab({
  file,
  setFile,
  list,
  selected,
  setSelected,
  onRerun,
}: {
  file: string;
  setFile: (p: string) => void;
  list: Finding[];
  selected: string[];
  setSelected: (fn: (s: string[]) => string[]) => void;
  onRerun: (p: RunPrefill) => void;
}) {
  const tree = useMemo(() => buildTree(changedFiles.map((f) => f.path)), []);
  const meta = changedFiles.find((f) => f.path === file)!;
  const lines = diffs[file];
  const inline = list.filter((f) => f.file === file && f.status !== "dropped");
  const [, force] = useState(0);
  const noop = () => force((x) => x + 1);
  const toggle = (p: string, on: boolean) => setSelected((s) => (on ? [...new Set([...s, p])] : s.filter((x) => x !== p)));
  const rerunSelected = (
    <Button size="xs" variant="outline" disabled={selected.length === 0} onClick={() => onRerun(rerunOf({ files: selected }))}>
      <RotateCw /> Rerun on {plural(selected.length, "file")}
    </Button>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <Card size="sm" className="hidden self-start lg:flex">
        <CardContent className="space-y-1.5 px-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <ListTree className="size-3.5" /> 14 files · 1 excluded
            </span>
            {rerunSelected}
          </div>
          <FileTree nodes={tree} file={file} setFile={setFile} list={list} selected={selected} toggle={toggle} />
        </CardContent>
      </Card>
      <div className="flex flex-col gap-2 lg:hidden">
        <Select value={file} onValueChange={setFile}>
          <SelectTrigger className="w-full font-mono text-xs" aria-label="File">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {changedFiles.map((f) => (
              <SelectItem key={f.path} value={f.path} className="font-mono text-xs">
                <FileTypeIcon language={f.language} excluded={f.status === "excluded"} /> {f.path}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{plural(selected.length, "file")} selected for a rerun</span>
          {rerunSelected}
        </div>
      </div>
      <Card className="min-w-0 gap-0 py-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-2">
          <span className="min-w-0 flex-1 basis-full truncate font-mono text-xs font-medium sm:basis-0">{file}</span>
          <span className="font-mono text-xs">
            <span className="text-emerald-600 dark:text-emerald-400">+{meta.additions}</span> <span className="text-destructive">−{meta.deletions}</span>
          </span>
          <Badge variant="outline" className="gap-1">
            <FileTypeIcon language={meta.language} excluded={meta.status === "excluded"} className="size-3" /> {meta.language}
          </Badge>
          {meta.status !== "excluded" && (
            <Label className="text-xs font-normal">
              <Checkbox checked={selected.includes(file)} onCheckedChange={(v) => toggle(file, !!v)} /> Select for rerun
            </Label>
          )}
          <Label className="text-xs font-normal">
            <Checkbox /> <Eye className="size-3.5 text-muted-foreground" /> Viewed
          </Label>
        </div>
        {meta.status === "excluded" ? (
          <div className="flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground">
            <Lock className="size-5" />
            Excluded by the repo policy (bun.lock). It was not sent to any agent.
          </div>
        ) : lines ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <tbody>
                {lines.map((l, i) => {
                  const here = l.kind !== "hunk" && l.kind !== "del" ? inline.filter((f) => f.line === l.new) : [];
                  return (
                    <InlineRow key={i} l={l}>
                      {here.map((f) => (
                        <div key={f.id} className="max-w-3xl">
                          <FindingCard f={f} update={noop} compact />
                        </div>
                      ))}
                    </InlineRow>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="space-y-2 p-6 text-center text-sm text-muted-foreground">
            <FileDiff className="mx-auto size-5" />
            <p>Only three diffs are filled in for the mockup. In the app, long diffs are virtualized and highlighted on demand.</p>
            <div className="flex flex-wrap justify-center gap-2">
              {Object.keys(diffs).map((p) => (
                <Button key={p} size="xs" variant="outline" className="font-mono" onClick={() => setFile(p)}>
                  <FileDiff /> {p.split("/").pop()}
                </Button>
              ))}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

function InlineRow({ l, children }: { l: DiffLine; children: ReactNode[] }) {
  return (
    <>
      <DiffRow l={l} />
      {children.length > 0 && (
        <tr>
          <td colSpan={3} className="border-y bg-muted/40 p-3">
            <div className="sticky left-3 w-[calc(100vw-4rem)] max-w-3xl space-y-2 sm:w-auto">{children}</div>
          </td>
        </tr>
      )}
    </>
  );
}

const md = {
  p: (p: React.ComponentProps<"p">) => <p className="my-3 leading-relaxed" {...p} />,
  ol: (p: React.ComponentProps<"ol">) => <ol className="my-3 list-decimal space-y-1.5 pl-6" {...p} />,
  ul: (p: React.ComponentProps<"ul">) => <ul className="my-3 list-disc space-y-1.5 pl-6" {...p} />,
  code: (p: React.ComponentProps<"code">) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]" {...p} />,
  table: (p: React.ComponentProps<"table">) => (
    <div className="my-4 overflow-x-auto rounded-lg border">
      <table className="w-full text-sm" {...p} />
    </div>
  ),
  th: (p: React.ComponentProps<"th">) => <th className="border-b bg-muted/50 px-3 py-1.5 text-left font-medium" {...p} />,
  td: (p: React.ComponentProps<"td">) => <td className="border-b px-3 py-1.5 last:border-b-0" {...p} />,
  strong: (p: React.ComponentProps<"strong">) => <strong className="font-semibold" {...p} />,
};

function SummaryTab() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileText className="size-4 text-muted-foreground" /> Summary
        </CardTitle>
        <CardDescription>Written by Lead after Verify. Posted as the top of the review, under the AI header.</CardDescription>
      </CardHeader>
      <CardContent className="text-sm">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={md}>
          {reviewSummary}
        </ReactMarkdown>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button size="sm" variant="outline">
            <Pencil /> Edit summary
          </Button>
          <Button size="sm" variant="ghost" onClick={() => toast.success("Copied as markdown")}>
            <Copy /> Copy
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ───────────────────────── PR description suggestion ─────────────────────────

type Op = "same" | "del" | "add";
interface DiffRowData {
  kind: Op;
  text: string;
  /** Word-level detail when the line pairs with a similar line on the other side. */
  words?: { text: string; changed: boolean }[];
}

/** Longest-common-subsequence diff of two token lists. */
function diffSeq(a: string[], b: string[]): { kind: Op; value: string }[] {
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: { kind: Op; value: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", value: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ kind: "del", value: a[i++] });
    else out.push({ kind: "add", value: b[j++] });
  }
  while (i < n) out.push({ kind: "del", value: a[i++] });
  while (j < m) out.push({ kind: "add", value: b[j++] });
  return out;
}

function wordDiff(before: string, after: string) {
  const tok = (s: string) => s.split(/(\s+)/).filter(Boolean);
  const seq = diffSeq(tok(before), tok(after));
  const same = seq.filter((s) => s.kind === "same" && s.value.trim()).length;
  const words = Math.max(tok(before).filter((t) => t.trim()).length, tok(after).filter((t) => t.trim()).length, 1);
  if (same / words < 0.35) return null;
  return {
    score: same / words,
    del: seq.filter((s) => s.kind !== "add").map((s) => ({ text: s.value, changed: s.kind === "del" && !!s.value.trim() })),
    add: seq.filter((s) => s.kind !== "del").map((s) => ({ text: s.value, changed: s.kind === "add" && !!s.value.trim() })),
  };
}

function lineDiff(before: string, after: string): DiffRowData[] {
  const rows: DiffRowData[] = diffSeq(before.split("\n"), after.split("\n")).map((s) => ({ kind: s.kind, text: s.value }));
  // Pair a run of removed lines with the run of added lines after it, for word highlights.
  for (let i = 0; i < rows.length; ) {
    if (rows[i].kind !== "del") {
      i++;
      continue;
    }
    let d = i;
    while (d < rows.length && rows[d].kind === "del") d++;
    let a = d;
    while (a < rows.length && rows[a].kind === "add") a++;
    // Each removed line pairs with the most similar added line that's still free.
    const used = new Set<number>();
    for (let k = i; k < d; k++) {
      let best: { j: number; w: NonNullable<ReturnType<typeof wordDiff>> } | undefined;
      for (let j = d; j < a; j++) {
        if (used.has(j)) continue;
        const w = wordDiff(rows[k].text, rows[j].text);
        if (w && (!best || w.score > best.w.score)) best = { j, w };
      }
      if (best) {
        used.add(best.j);
        rows[k].words = best.w.del;
        rows[best.j].words = best.w.add;
      }
    }
    i = a;
  }
  return rows;
}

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
      <div className="font-mono text-xs leading-5">
        {rows.map((r, i) => (
          <div key={i} className={cn("flex gap-2 px-3", r.kind === "del" && "bg-destructive/10", r.kind === "add" && "bg-chart-4/10")}>
            <span aria-hidden className={cn("w-3 shrink-0 select-none text-center", r.kind === "del" && "text-destructive", r.kind === "add" && "text-chart-4")}>
              {r.kind === "del" ? "−" : r.kind === "add" ? "+" : " "}
            </span>
            {r.kind !== "same" && <span className="sr-only">{r.kind === "del" ? "Removed: " : "Added: "}</span>}
            <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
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

function blockReason(kind: "policy" | "permission", edition: Edition): { icon: LucideIcon; text: string; link: string; to: string } {
  if (kind === "policy")
    return {
      icon: Lock,
      text: edition === "enterprise" ? "Editing PR descriptions is off for acme/payments · set by Maya Chen" : "Editing PR descriptions is off for acme/payments · set by you",
      link: "Open policies",
      to: "policies",
    };
  return {
    icon: KeyRound,
    text: edition === "personal" ? "The GitHub token can't edit pull requests: it needs pull_requests: write" : "The corev GitHub App can't edit pull requests: it needs Pull requests: write",
    link: edition === "personal" ? "Update the token" : "Open git hosts",
    to: "connectors",
  };
}

function PrDescriptionCard({ openFile, focus, edition }: { openFile: (p: string) => void; focus?: boolean; edition: Edition }) {
  const { params, href } = useNav();
  const ref = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState(pr482Description.suggestedTitle);
  const [body, setBody] = useState(pr482Description.suggested);
  const [editing, setEditing] = useState(false);
  const [view, setView] = useState<"diff" | "preview">("diff");
  const [confirm, setConfirm] = useState<{ open: boolean; kind: "comment" | "apply" }>({ open: false, kind: "comment" });
  const [posted, setPosted] = useState(false);
  const [applied, setApplied] = useState(false);
  const blocked = params.blocked === "policy" || params.blocked === "permission" ? blockReason(params.blocked, edition) : undefined;
  const edited = title !== pr482Description.suggestedTitle || body !== pr482Description.suggested;
  const pr = `${review.repo}${review.ref}`;
  const actor = edition === "enterprise" ? "corev-acme[bot]" : "corev, with your GitHub token,";

  useEffect(() => {
    if (focus) ref.current?.scrollIntoView({ block: "start" });
  }, [focus]);

  const act = () => {
    if (confirm.kind === "apply") {
      setApplied(true);
      toast.success(`Applied to ${pr}`, { description: "Title and description replaced. GitHub keeps the old text in the edit history." });
    } else {
      setPosted(true);
      toast.success(`Posted on ${pr}`, { description: "One comment with the suggested title and description" });
    }
  };

  return (
    <Card ref={ref} className="scroll-mt-20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FilePen className="size-4 text-muted-foreground" /> PR description
        </CardTitle>
        <CardDescription>
          Lead compared the title and description of {pr} with the code at {review.head}. Nothing changes on GitHub until you press Post or Apply.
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
        <section className="space-y-2">
          <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <ScanSearch className="size-3.5" /> {plural(pr482Description.mismatches.length, "mismatch")} with the code
          </h3>
          <ul className="space-y-1.5">
            {pr482Description.mismatches.map((m) => (
              <li key={m.file} className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 text-sm">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-label="Mismatch" />
                <p className="min-w-0 leading-relaxed">
                  Says <strong>{m.says}</strong>;{" "}
                  <button type="button" onClick={() => openFile(m.file)} className="break-all font-mono text-xs text-foreground underline decoration-muted-foreground/50 underline-offset-2 hover:decoration-foreground">
                    {m.file}:{m.line}
                  </button>{" "}
                  <Inline text={m.does} />.
                </p>
              </li>
            ))}
          </ul>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <ToggleGroup type="single" size="sm" variant="outline" value={editing ? "" : view} onValueChange={(v) => v && (setView(v as typeof view), setEditing(false))}>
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
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              <Pencil /> Edit suggestion
            </Button>
          )}
        </div>

        {editing ? (
          <div className="space-y-3">
            <Field>
              <FieldLabel htmlFor="pr-title">Suggested title</FieldLabel>
              <Input id="pr-title" value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="pr-body">Suggested description (markdown)</FieldLabel>
              <Textarea id="pr-body" rows={10} className="font-mono text-xs" value={body} onChange={(e) => setBody(e.target.value)} />
            </Field>
            {edited && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setTitle(pr482Description.suggestedTitle);
                  setBody(pr482Description.suggested);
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
                <span className="font-mono text-destructive">−</span> now on GitHub
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="font-mono text-chart-4">+</span> suggested{edited ? " (edited by you)" : " by corev"}
              </span>
            </p>
            <DiffBlock label="Title" before={pr482Description.currentTitle} after={title} />
            <DiffBlock label="Description" before={pr482Description.current} after={body} />
          </div>
        ) : (
          <div className="rounded-lg border p-3 text-sm">
            <div className="font-heading text-base font-semibold">{title}</div>
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={md}>
              {body}
            </ReactMarkdown>
          </div>
        )}

        <Separator />
        {(posted || applied) && (
          <div className="space-y-1.5">
            {posted && (
              <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-400">
                <CircleCheck className="size-4 shrink-0" /> Posted as a comment on {pr}.
              </div>
            )}
            {applied && (
              <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-400">
                <CircleCheck className="size-4 shrink-0" /> Applied to {pr}. GitHub keeps the old text in the edit history.
              </div>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" disabled={posted} onClick={() => setConfirm({ open: true, kind: "comment" })}>
            <MessageSquarePlus /> {posted ? "Posted" : "Post as comment"}
          </Button>
          {blocked ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className="inline-flex cursor-not-allowed" aria-describedby="apply-blocked">
                  <Button disabled>
                    <blocked.icon /> Apply to PR
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{blocked.text}</TooltipContent>
            </Tooltip>
          ) : (
            <Button disabled={applied} onClick={() => setConfirm({ open: true, kind: "apply" })}>
              <FilePen /> {applied ? "Applied" : "Apply to PR"}
            </Button>
          )}
        </div>
        {blocked && (
          <p id="apply-blocked" className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <blocked.icon className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {blocked.text}.{" "}
              <a href={href(blocked.to)} className="underline underline-offset-2 hover:text-foreground">
                {blocked.link}
              </a>
            </span>
          </p>
        )}
      </CardContent>

      <AlertDialog open={confirm.open} onOpenChange={(open) => setConfirm((c) => ({ ...c, open }))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>{confirm.kind === "apply" ? <FilePen /> : <MessageSquarePlus />}</AlertDialogMedia>
            <AlertDialogTitle>{confirm.kind === "apply" ? `Replace the title and description of ${pr}?` : `Post the suggestion on ${pr}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm.kind === "apply"
                ? `${actor} replaces Sofia's title and description with the suggestion${edited ? " as you edited it" : ""}. GitHub keeps the old text in the edit history, and Sofia gets a notification.`
                : `${actor} posts one comment with the suggested title and description, under the AI header. The PR's own title and description don't change.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={act}>
              {confirm.kind === "apply" ? <FilePen /> : <MessageSquarePlus />} {confirm.kind === "apply" ? "Apply to PR" : "Post comment"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

// ───────────────────────── agent log ─────────────────────────

const kindMeta: Record<LogEntry["kind"], { className: string; icon: LucideIcon }> = {
  plan: { className: "text-violet-600 dark:text-violet-400", icon: ListTree },
  tool: { className: "text-muted-foreground", icon: Wrench },
  finding: { className: "text-amber-700 dark:text-amber-400", icon: TriangleAlert },
  guardrail: { className: "text-emerald-700 dark:text-emerald-400", icon: ShieldCheck },
  model: { className: "text-sky-700 dark:text-sky-400", icon: BrainCircuit },
  verify: { className: "text-violet-600 dark:text-violet-400", icon: ScanSearch },
  info: { className: "text-foreground", icon: Info },
  error: { className: "text-destructive", icon: CircleX },
};

function LogTab() {
  const agentsInLog = [...new Set(agentLog.map((l) => l.agent))];
  const [agent, setAgent] = useState("all");
  const [kinds, setKinds] = useState<string[]>([]);
  const rows = agentLog.filter((l) => (agent === "all" || l.agent === agent) && (kinds.length === 0 || kinds.includes(l.kind)));
  return (
    <Card className="gap-0 py-0">
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        <Select value={agent} onValueChange={setAgent}>
          <SelectTrigger size="sm" className="w-48" aria-label="Agent">
            <Bot />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All agents</SelectItem>
            {agentsInLog.map((a) => (
              <SelectItem key={a} value={a}>
                {a}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="-mx-1 max-w-full overflow-x-auto px-1">
          <ToggleGroup type="multiple" size="sm" variant="outline" value={kinds} onValueChange={setKinds}>
            {(["tool", "finding", "verify", "guardrail"] as const).map((k) => {
              const K = kindMeta[k].icon;
              return (
                <ToggleGroupItem key={k} value={k} className="capitalize">
                  <K /> {k}
                </ToggleGroupItem>
              );
            })}
          </ToggleGroup>
        </div>
        <span className="ml-auto text-xs text-muted-foreground">{plural(rows.length, "event")}</span>
      </div>
      <div className="max-h-[32rem] overflow-auto">
        <ol className="min-w-[38rem] divide-y font-mono text-xs">
          {rows.map((l, i) => {
            const K = kindMeta[l.kind].icon;
            return (
              <li key={i} className={cn("grid grid-cols-[4rem_10rem_6rem_1fr] gap-3 px-3 py-2", l.kind === "guardrail" && "bg-emerald-500/5")}>
                <span className="text-muted-foreground">{l.t}</span>
                <span className="truncate font-sans font-medium">{l.agent}</span>
                <span className={cn("inline-flex items-center gap-1", kindMeta[l.kind].className)}>
                  <K className="size-3 shrink-0" /> {l.kind}
                </span>
                <span className="break-words">{l.text}</span>
              </li>
            );
          })}
        </ol>
      </div>
    </Card>
  );
}

// ───────────────────────── posting ─────────────────────────

function PostPanel({ list, edition, bare }: { list: Finding[]; edition: string; bare?: boolean }) {
  const [posted, setPosted] = useState(false);
  const inc = list.filter((f) => f.included && f.status !== "dropped" && f.status !== "rejected");
  const inline = inc.filter((f) => f.severity !== "nit");
  const toSummary = inc.filter((f) => f.severity === "nit");
  const first = inline[0];

  const body = (
    <div className="space-y-4">
      <div className="space-y-1 text-sm">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Inline comments</span>
          <span className="font-mono">{inline.length}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">In the summary</span>
          <span className="font-mono">{toSummary.length}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          Nits are below the minimum severity to post ({postPreview.minSeverity}), so they're listed in the summary. Cap: {postPreview.cap} comments per PR.
        </p>
      </div>

      <div className="space-y-2">
        <div className="text-xs font-medium text-muted-foreground">Preview</div>
        <div className="overflow-hidden rounded-lg border bg-background text-sm">
          <div className="flex items-center gap-2 border-b bg-muted/50 px-3 py-2 text-xs">
            <span className="flex size-5 items-center justify-center rounded-full bg-foreground text-background">
              <Bot className="size-3" />
            </span>
            <span className="font-medium">corev-acme[bot]</span>
            <span className="text-muted-foreground">commented</span>
          </div>
          <div className="space-y-2 p-3">
            <div className="rounded-md border-l-2 border-foreground/40 bg-muted/60 p-2.5 text-xs leading-relaxed">
              <div className="mb-1 flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                <Lock className="size-3" /> AI header · always on
              </div>
              <Inline text={postPreview.header} />
              <div className="mt-1 text-muted-foreground">{postPreview.agentsLine}</div>
            </div>
            <p className="text-xs leading-relaxed">
              <strong>Adds retries with idempotency keys to webhook deliveries.</strong> Four things should change before merging: the idempotency key, an infinite loop when retries are off, double claims, and migration 0042…
            </p>
            <div className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <MessageSquare className="size-3" /> {plural(inline.length, "inline comment")}
            </div>
          </div>
          {first && (
            <div className="border-t p-3">
              <div className="mb-1.5 truncate font-mono text-[11px] text-muted-foreground">
                {first.file}:{first.line}
              </div>
              <div className="rounded-md bg-muted/40 p-2.5 text-xs leading-relaxed">
                <div className="mb-1 text-[11px] text-muted-foreground">AI review by corev · {first.agents.join(", ")} · {first.severity}</div>
                <div className="font-medium">
                  <Inline text={first.title} />
                </div>
                <p className="mt-1 line-clamp-3">
                  <Inline text={first.body} />
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      <ul className="space-y-1.5 text-xs text-muted-foreground">
        <li className="flex gap-2">
          <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600" /> Comments only: never approves, requests changes or votes.
        </li>
        <li className="flex gap-2">
          <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600" /> Head is still a41c9e2, so every anchor matches.
        </li>
        <li className="flex gap-2">
          <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600" /> Not posted before: no double posts.
        </li>
        {edition === "enterprise" && (
          <li className="flex gap-2">
            <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600" /> You have review.post on acme/payments.
          </li>
        )}
      </ul>

      <Separator />
      {posted ? (
        <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-400">
          <CircleCheck className="size-4" /> Posted {plural(inline.length, "comment")} and the summary.
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Button
            onClick={() => {
              setPosted(true);
              toast.success("Posted to acme/payments#482", { description: `${plural(inline.length, "inline comment")} + summary` });
            }}
          >
            <Send /> Approve & post {plural(inline.length, "comment")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => toast.success("Marked as reviewed. Nothing posted.")}>
            <Archive /> Keep in corev, don't post
          </Button>
        </div>
      )}
    </div>
  );

  if (bare) return body;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <HostTile host="github" size="sm" /> Post to GitHub
        </CardTitle>
        <CardDescription>acme/payments#482 · mode: post after approval</CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}
