import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Copy,
  ExternalLink,
  FileCode2,
  FileMinus2,
  Folder,
  GitBranch,
  ListFilter,
  Lock,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Send,
  ShieldCheck,
  Ticket,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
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
import { agentLog, changedFiles, type DiffLine, diffs, type Finding, findings as allFindings, type LogEntry, postPreview, review, reviewSummary, type Severity, severities, taskMeta, timeline } from "../data";
import { Code, HostTile, Meter, SeverityBadge, severityDot } from "../kit";
import { useNav } from "../lib/nav";

/** Renders `code` and **bold** inside short strings. */
function Inline({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("`") ? <Code key={i}>{p.slice(1, -1)}</Code> : p.startsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>,
      )}
    </>
  );
}

export default function Review() {
  const { edition } = useNav();
  const [tab, setTab] = useState("findings");
  const [postOpen, setPostOpen] = useState(false);
  const [list, setList] = useState(allFindings);
  const [file, setFile] = useState("src/webhooks/retry.ts");

  const kept = list.filter((f) => f.status !== "dropped" && f.status !== "rejected");
  const included = kept.filter((f) => f.included);
  const counts = Object.fromEntries(severities.map((s) => [s, kept.filter((f) => f.severity === s).length])) as Record<Severity, number>;

  const openFile = (path: string) => {
    setFile(path);
    setTab("files");
  };

  const update = (id: string, patch: Partial<Finding>) => setList((l) => l.map((f) => (f.id === id ? { ...f, ...patch } : f)));

  return (
    <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-6">
        <ReviewHeader counts={counts} onPost={() => setPostOpen(true)} included={included.length} />
        <AgentTimeline />
        <Tabs value={tab} onValueChange={setTab}>
          <div className="-mx-1 overflow-x-auto px-1">
            <TabsList variant="line">
              <TabsTrigger value="findings">
                Findings <Badge variant="secondary">{kept.length}</Badge>
              </TabsTrigger>
              <TabsTrigger value="files">
                Files <Badge variant="secondary">{changedFiles.length}</Badge>
              </TabsTrigger>
              <TabsTrigger value="summary">Summary</TabsTrigger>
              <TabsTrigger value="log">Agent log</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="findings" className="pt-4">
            <FindingsTab list={list} update={update} openFile={openFile} onPost={() => setPostOpen(true)} active={tab === "findings"} />
          </TabsContent>
          <TabsContent value="files" className="pt-4">
            <FilesTab file={file} setFile={setFile} list={list} />
          </TabsContent>
          <TabsContent value="summary" className="pt-4">
            <SummaryTab />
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
            <SheetTitle>Post to GitHub</SheetTitle>
            <SheetDescription>acme/payments#482 · head a41c9e2</SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-6">
            <PostPanel list={list} edition={edition} bare />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function ReviewHeader({ counts, onPost, included }: { counts: Record<Severity, number>; onPost: () => void; included: number }) {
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
            <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-400">{review.status}</Badge>
          </div>
          <h1 className="font-heading text-xl font-semibold tracking-tight sm:text-2xl">{review.title}</h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <GitBranch className="size-3" />
              <span className="font-mono">
                {review.branch} → {review.base}
              </span>
            </span>
            <span>@{review.author}</span>
            <span className="font-mono">head {review.head}</span>
            <span>Started by {review.startedBy}</span>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => toast("Re-run queued", { description: "Same options, head a41c9e2" })}>
            <RotateCcw /> Re-run
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href={review.url} target="_blank" rel="noreferrer">
              <ExternalLink /> GitHub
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
            <div className="truncate text-sm font-medium">{review.group}</div>
            <div className="truncate text-xs text-muted-foreground">
              effort {review.effort} · {review.mode.toLowerCase()}
            </div>
          </div>
          <div className="col-span-2 space-y-1.5 sm:col-span-1">
            <div className="text-xs text-muted-foreground">Findings</div>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {severities.map((s) => (
                <span key={s} className="inline-flex items-center gap-1 text-sm">
                  <span className={`size-2 rounded-full ${severityDot(s)}`} />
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
          <Badge key={g} variant="outline" className="gap-1 font-normal text-muted-foreground">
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
        <CardTitle>Agent timeline</CardTitle>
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
                    {r.agent} · {r.end - r.start}s · {r.tokens} tokens · {r.cost} · {r.model}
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
      <div className="border-b bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">Suggested change</div>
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

function FindingCard({ f, selected, onSelect, update, openFile, compact }: { f: Finding; selected?: boolean; onSelect?: () => void; update: (id: string, p: Partial<Finding>) => void; openFile?: (p: string) => void; compact?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(f.body);
  const dropped = f.status === "dropped";
  const rejected = f.status === "rejected";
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
              <SeverityBadge severity={f.severity} />
              <span className="text-xs text-muted-foreground">{f.category}</span>
              {f.status === "edited" && <Badge variant="outline">Edited</Badge>}
              {rejected && <Badge variant="outline">Rejected</Badge>}
            </div>
            <div className={cn("font-medium leading-snug", dropped && "line-through")}>
              <Inline text={f.title} />
            </div>
            {!compact && (
              <button type="button" className="font-mono text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={(e) => (e.stopPropagation(), openFile?.(f.file))}>
                {f.file}:{f.line}
              </button>
            )}
          </div>
          {!dropped && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="More" onClick={(e) => e.stopPropagation()}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setEditing(true)}>
                  <Pencil /> Edit <Kbd className="ml-auto">E</Kbd>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => toast("Jira issue SEC-1182 created", { description: f.title })}>
                  <Ticket /> File a Jira issue
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => toast("Copied as markdown")}>
                  <Copy /> Copy as markdown
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => update(f.id, { status: rejected ? "open" : "rejected", included: rejected })}>
                  <X /> {rejected ? "Restore" : "Reject (false positive)"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <div className={cn("space-y-3", !dropped && "sm:pl-7")}>
          {editing ? (
            <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
              <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} />
              <div className="flex gap-2">
                <Button size="sm" onClick={() => (update(f.id, { body, status: "edited" }), setEditing(false))}>
                  Save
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
              <Badge variant="outline" className="font-mono">
                {f.skill}
              </Badge>
            )}
            <span className={cn("inline-flex items-center gap-1", dropped ? "text-muted-foreground" : "text-emerald-700 dark:text-emerald-400")}>
              {dropped ? <X className="size-3" /> : <CircleCheck className="size-3" />} {f.verify}
            </span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function FindingsTab({ list, update, openFile, onPost, active }: { list: Finding[]; update: (id: string, p: Partial<Finding>) => void; openFile: (p: string) => void; onPost: () => void; active: boolean }) {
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
                <span className={`size-2 rounded-full ${severityDot(s)}`} /> {s}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Select value={groupBy} onValueChange={setGroupBy}>
            <SelectTrigger size="sm" className="w-40">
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
          <h3 className={cn("text-xs font-medium text-muted-foreground", groupBy === "file" ? "font-mono" : "capitalize")}>
            {g} · {fs.length}
          </h3>
          {fs.map((f) => (
            <FindingCard key={f.id} f={f} selected={shown.indexOf(f) === sel} onSelect={() => setSel(shown.indexOf(f))} update={update} openFile={openFile} />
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

function FileTree({ nodes, file, setFile, list, depth = 0 }: { nodes: TreeNode[]; file: string; setFile: (p: string) => void; list: Finding[]; depth?: number }) {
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
              {open && <FileTree nodes={n.children} file={file} setFile={setFile} list={list} depth={depth + 1} />}
            </li>
          );
        }
        const meta = changedFiles.find((f) => f.path === n.path)!;
        const nf = list.filter((f) => f.file === n.path && f.status !== "dropped").length;
        return (
          <li key={n.path}>
            <button
              type="button"
              className={cn("flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs hover:bg-muted", file === n.path && "bg-muted font-medium", meta.status === "excluded" && "text-muted-foreground")}
              style={{ paddingLeft: depth * 12 + 20 }}
              onClick={() => setFile(n.path)}
            >
              {meta.status === "excluded" ? <FileMinus2 className="size-3.5 shrink-0" /> : <FileCode2 className="size-3.5 shrink-0" />}
              <span className={cn("min-w-0 flex-1 truncate", meta.status === "excluded" && "line-through")}>{n.name}</span>
              {nf > 0 && <Badge className="h-4 bg-amber-500/15 px-1.5 text-[10px] text-amber-700 dark:text-amber-400">{nf}</Badge>}
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                <span className="text-emerald-600 dark:text-emerald-400">+{meta.additions}</span> <span className="text-destructive">−{meta.deletions}</span>
              </span>
            </button>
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

function FilesTab({ file, setFile, list }: { file: string; setFile: (p: string) => void; list: Finding[] }) {
  const tree = useMemo(() => buildTree(changedFiles.map((f) => f.path)), []);
  const meta = changedFiles.find((f) => f.path === file)!;
  const lines = diffs[file];
  const inline = list.filter((f) => f.file === file && f.status !== "dropped");
  const [, force] = useState(0);
  const noop = () => force((x) => x + 1);

  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <Card size="sm" className="hidden self-start lg:flex">
        <CardContent className="px-1.5">
          <div className="mb-1 flex items-center justify-between px-1.5 text-xs text-muted-foreground">
            <span>14 files · 1 excluded</span>
          </div>
          <FileTree nodes={tree} file={file} setFile={setFile} list={list} />
        </CardContent>
      </Card>
      <div className="lg:hidden">
        <Select value={file} onValueChange={setFile}>
          <SelectTrigger className="w-full font-mono text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {changedFiles.map((f) => (
              <SelectItem key={f.path} value={f.path} className="font-mono text-xs">
                {f.path}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Card className="min-w-0 gap-0 py-0">
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
          <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium">{file}</span>
          <span className="font-mono text-xs">
            <span className="text-emerald-600 dark:text-emerald-400">+{meta.additions}</span> <span className="text-destructive">−{meta.deletions}</span>
          </span>
          <Badge variant="outline">{meta.language}</Badge>
          <Label className="text-xs font-normal">
            <Checkbox /> Viewed
          </Label>
        </div>
        {meta.status === "excluded" ? (
          <div className="p-6 text-center text-sm text-muted-foreground">Excluded by the repo policy (bun.lock). It was not sent to any agent.</div>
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
            <p>Only three diffs are filled in for the mockup. In the app, long diffs are virtualized and highlighted on demand.</p>
            <div className="flex flex-wrap justify-center gap-2">
              {Object.keys(diffs).map((p) => (
                <Button key={p} size="xs" variant="outline" className="font-mono" onClick={() => setFile(p)}>
                  {p.split("/").pop()}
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
        <CardTitle>Summary</CardTitle>
        <CardDescription>Written by Lead after Verify. Posted as the top of the review, under the AI header.</CardDescription>
      </CardHeader>
      <CardContent className="text-sm">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={md}>
          {reviewSummary}
        </ReactMarkdown>
        <div className="mt-4 flex gap-2">
          <Button size="sm" variant="outline">
            <Pencil /> Edit summary
          </Button>
          <Button size="sm" variant="ghost" onClick={() => toast("Copied as markdown")}>
            <Copy /> Copy
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

const kindClass: Record<LogEntry["kind"], string> = {
  plan: "text-violet-600 dark:text-violet-400",
  tool: "text-muted-foreground",
  finding: "text-amber-700 dark:text-amber-400",
  guardrail: "text-emerald-700 dark:text-emerald-400",
  model: "text-sky-700 dark:text-sky-400",
  verify: "text-violet-600 dark:text-violet-400",
  info: "text-foreground",
  error: "text-destructive",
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
          <SelectTrigger size="sm" className="w-48">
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
            {["tool", "finding", "verify", "guardrail"].map((k) => (
              <ToggleGroupItem key={k} value={k} className="capitalize">
                {k}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <span className="ml-auto text-xs text-muted-foreground">{rows.length} events</span>
      </div>
      <div className="max-h-[32rem] overflow-auto">
        <ol className="min-w-[36rem] divide-y font-mono text-xs">
          {rows.map((l, i) => (
            <li key={i} className={cn("grid grid-cols-[4rem_10rem_5rem_1fr] gap-3 px-3 py-2", l.kind === "guardrail" && "bg-emerald-500/5")}>
              <span className="text-muted-foreground">{l.t}</span>
              <span className="truncate font-sans font-medium">{l.agent}</span>
              <span className={kindClass[l.kind]}>{l.kind}</span>
              <span className="break-words">{l.text}</span>
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}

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
            <div className="text-xs text-muted-foreground">
              {inline.length} inline comments · <MessageSquare className="inline size-3" />
            </div>
          </div>
          {first && (
            <div className="border-t p-3">
              <div className="mb-1.5 font-mono text-[11px] text-muted-foreground">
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
          <CircleCheck className="size-4" /> Posted {inline.length} comments and the summary.
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Button
            onClick={() => {
              setPosted(true);
              toast.success("Posted to acme/payments#482", { description: `${inline.length} inline comments + summary` });
            }}
          >
            <Send /> Approve & post {inline.length} comments
          </Button>
          <Button variant="ghost" size="sm" onClick={() => toast("Marked as reviewed. Nothing posted.")}>
            Keep in corev, don't post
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
