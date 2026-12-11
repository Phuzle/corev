import { useVirtualizer } from "@tanstack/react-virtual";
import { cn } from "cn";
import { ChevronDown, ChevronRight, FileDiff, Folder, ListTree, Lock, RotateCw, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReviewDiff } from "@shared/reviews";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, type ChangedFile, type Finding, type Review, useWsQuery } from "@/lib/client";
import { FindingCard } from "./findings-tab";
import { type DiffRow, type Draft, languageOf, parseDiff, plural } from "./lib";
import { FileTypeIcon } from "./parts";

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
  // Collapse single-child folders: src/webhooks
  const squash = (n: TreeNode): TreeNode => {
    while (n.children.length === 1 && n.children[0]!.children.length) n = { ...n.children[0]!, name: `${n.name}/${n.children[0]!.name}` };
    return { ...n, children: n.children.map(squash) };
  };
  return root.children.map(squash);
}

function FileTree({ nodes, files, file, setFile, findings, selected, toggle, depth = 0 }: { nodes: TreeNode[]; files: ChangedFile[]; file: string; setFile: (p: string) => void; findings: Finding[]; selected: string[]; toggle: (p: string, on: boolean) => void; depth?: number }) {
  const [closed, setClosed] = useState<string[]>([]);
  return (
    <ul>
      {nodes.map((n) => {
        if (n.children.length) {
          const open = !closed.includes(n.path);
          return (
            <li key={n.path}>
              <button
                type="button"
                aria-expanded={open}
                className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-left text-xs text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                style={{ paddingLeft: depth * 12 + 6 }}
                onClick={() => setClosed((c) => (open ? [...c, n.path] : c.filter((x) => x !== n.path)))}
              >
                {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                <Folder className="size-3.5" />
                <span className="truncate">{n.name}</span>
              </button>
              {open && <FileTree nodes={n.children} files={files} file={file} setFile={setFile} findings={findings} selected={selected} toggle={toggle} depth={depth + 1} />}
            </li>
          );
        }
        const meta = files.find((f) => f.path === n.path);
        const nf = findings.filter((f) => f.path === n.path).length;
        return (
          <li key={n.path} className="flex items-center gap-1">
            <button
              type="button"
              aria-current={file === n.path ? "true" : undefined}
              className={cn("flex min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring", file === n.path && "bg-muted font-medium")}
              style={{ paddingLeft: depth * 12 + 20 }}
              onClick={() => setFile(n.path)}
            >
              <FileTypeIcon path={n.path} />
              <span className="min-w-0 flex-1 truncate">{n.name}</span>
              {nf > 0 && (
                <Badge className="h-4 gap-0.5 bg-amber-500/15 px-1.5 text-[10px] text-amber-700 dark:text-amber-400" title={plural(nf, "finding")}>
                  <TriangleAlert /> {nf}
                </Badge>
              )}
              {meta && (
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                  <span className="text-emerald-600 dark:text-emerald-400">+{meta.additions}</span> <span className="text-destructive">−{meta.deletions}</span>
                </span>
              )}
            </button>
            <Checkbox className="mr-1" checked={selected.includes(n.path)} onCheckedChange={(v) => toggle(n.path, !!v)} aria-label={`Select ${n.path} for a rerun`} />
          </li>
        );
      })}
    </ul>
  );
}

type Item = { kind: "row"; row: DiffRow } | { kind: "finding"; f: Finding } | { kind: "loose"; f: Finding };

/** Diff rows with each finding placed after the line it's anchored to; the rest go first. */
function itemsFor(rows: DiffRow[], findings: Finding[]): Item[] {
  const placed = new Set<string>();
  const out: Item[] = [];
  for (const row of rows) {
    out.push({ kind: "row", row });
    if (row.kind === "hunk" || row.kind === "meta") continue;
    for (const f of findings) {
      if (placed.has(f.id)) continue;
      const hit = f.side === "LEFT" ? row.kind === "del" && row.old === f.line : row.kind !== "del" && row.new === f.line;
      if (hit) {
        placed.add(f.id);
        out.push({ kind: "finding", f });
      }
    }
  }
  const loose = findings.filter((f) => !placed.has(f.id)).map((f): Item => ({ kind: "loose", f }));
  return [...loose, ...out];
}

function DiffLine({ row }: { row: DiffRow }) {
  if (row.kind === "hunk") return <div className="bg-sky-500/10 px-3 py-1 font-mono text-[11px] text-muted-foreground">{row.text}</div>;
  if (row.kind === "meta") return <div className="px-3 py-0.5 font-mono text-[11px] text-muted-foreground italic">{row.text}</div>;
  const bg = row.kind === "add" ? "bg-emerald-500/10" : row.kind === "del" ? "bg-destructive/10" : "";
  const num = row.kind === "add" ? "bg-emerald-500/15" : row.kind === "del" ? "bg-destructive/15" : "";
  return (
    <div className={cn("grid grid-cols-[2.5rem_2.5rem_1.25rem_minmax(0,1fr)] font-mono text-xs leading-5 sm:grid-cols-[3rem_3rem_1.25rem_minmax(0,1fr)]", bg)}>
      <span className={cn("border-r px-1.5 text-right text-[11px] text-muted-foreground select-none", num)}>{row.old ?? ""}</span>
      <span className={cn("border-r px-1.5 text-right text-[11px] text-muted-foreground select-none", num)}>{row.new ?? ""}</span>
      <span aria-hidden className={cn("text-center select-none", row.kind === "add" ? "text-emerald-600 dark:text-emerald-400" : row.kind === "del" ? "text-destructive" : "")}>
        {row.kind === "add" ? "+" : row.kind === "del" ? "-" : " "}
      </span>
      {row.kind !== "ctx" && <span className="sr-only">{row.kind === "add" ? "Added: " : "Removed: "}</span>}
      <span className="pr-3 break-all whitespace-pre-wrap">{row.text || " "}</span>
    </div>
  );
}

const NO_FILES: ChangedFile[] = [];

export function FilesTab({
  ws,
  review,
  change,
  focus,
  setFocus,
  selected,
  setSelected,
  onRerunFiles,
  drafts,
  setDraft,
}: {
  ws: string;
  review: Review;
  change: number;
  focus: { path: string; line?: number; n: number } | null;
  setFocus: (f: { path: string; line?: number }) => void;
  selected: string[];
  setSelected: (fn: (s: string[]) => string[]) => void;
  onRerunFiles: () => void;
  drafts: Record<string, Draft>;
  setDraft: (id: string, d: Partial<Draft>) => void;
}) {
  const c = review.changes[change];
  const files = c?.files ?? NO_FILES;
  const running = !["done", "error", "cancelled"].includes(review.state);
  const diffQ = useWsQuery<ReviewDiff>(ws, `/reviews/${review.id}/diff?change=${change}`, { key: ["reviews", review.id, "diff", change], staleTime: running ? 0 : Infinity, retry: false, enabled: files.length > 0 || !running });
  const parsed = useMemo(() => (diffQ.data ? parseDiff(diffQ.data.diff) : null), [diffQ.data]);
  const paths = useMemo(() => [...new Set([...files.map((f) => f.path), ...(parsed?.keys() ?? [])])], [files, parsed]);
  const tree = useMemo(() => buildTree(paths), [paths]);
  const file = focus?.path && paths.includes(focus.path) ? focus.path : (paths[0] ?? "");
  const meta = files.find((f) => f.path === file);
  const diffFile = parsed?.get(file);
  const findings = review.findings.filter((f) => f.change === change);
  const here = findings.filter((f) => f.path === file);
  const items = useMemo(() => (diffFile ? itemsFor(diffFile.rows, review.findings.filter((f) => f.change === change && f.path === file)) : []), [diffFile, review.findings, change, file]);
  const toggle = (p: string, on: boolean) => setSelected((s) => (on ? [...new Set([...s, p])] : s.filter((x) => x !== p)));
  const posted = !!c?.posted;

  const scrollRef = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (items[i]?.kind === "row" ? 20 : 220),
    overscan: 30,
  });

  // Jump to a line when a finding or mismatch asks for it.
  useEffect(() => {
    if (!focus?.line || focus.path !== file || !items.length) return;
    const at = items.findIndex((it) => it.kind === "finding" && it.f.line === focus.line);
    const row = at >= 0 ? at : items.findIndex((it) => it.kind === "row" && "new" in it.row && it.row.new === focus.line);
    if (row >= 0) v.scrollToIndex(row, { align: "center" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n, file, items.length]);

  const rerunSelected = (
    <Button size="xs" variant="outline" disabled={selected.length === 0 || running} onClick={onRerunFiles}>
      <RotateCw /> Rerun on {plural(selected.length, "file")}
    </Button>
  );

  if (!paths.length && !diffQ.isPending)
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileDiff />
          </EmptyMedia>
          <EmptyTitle>{running ? "Fetching the changes" : "No files"}</EmptyTitle>
          <EmptyDescription>{running ? "Files show up once the diff is fetched." : (diffQ.error?.message ?? "This change has no files to show.")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );

  return (
    <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <Card size="sm" className="hidden self-start lg:flex">
        <CardContent className="space-y-1.5 px-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <ListTree className="size-3.5" /> {plural(paths.length, "file")}
            </span>
            {rerunSelected}
          </div>
          <nav aria-label="Changed files" className="max-h-[70vh] overflow-y-auto">
            <FileTree nodes={tree} files={files} file={file} setFile={(p) => setFocus({ path: p })} findings={findings} selected={selected} toggle={toggle} />
          </nav>
        </CardContent>
      </Card>
      <div className="flex flex-col gap-2 lg:hidden">
        <Select value={file} onValueChange={(p) => setFocus({ path: p })}>
          <SelectTrigger className="w-full font-mono text-xs" aria-label="File">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {paths.map((p) => (
              <SelectItem key={p} value={p} className="font-mono text-xs">
                <FileTypeIcon path={p} /> {p}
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
          <span className="min-w-0 basis-full truncate font-mono text-xs font-medium" title={file}>{file}</span>
          {meta && (
            <span className="font-mono text-xs">
              <span className="text-emerald-600 dark:text-emerald-400">+{meta.additions}</span> <span className="text-destructive">−{meta.deletions}</span>
            </span>
          )}
          {languageOf(file) && (
            <Badge variant="outline" className="gap-1">
              <FileTypeIcon path={file} className="size-3" /> {languageOf(file)}
            </Badge>
          )}
          {here.length > 0 && (
            <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
              <TriangleAlert /> {plural(here.length, "finding")}
            </Badge>
          )}
          <Label className="text-xs font-normal">
            <Checkbox checked={selected.includes(file)} onCheckedChange={(on) => toggle(file, !!on)} /> Select for rerun
          </Label>
        </div>
        {diffQ.isPending ? (
          <div className="space-y-1.5 p-3" aria-busy="true" aria-label="Loading the diff">
            {Array.from({ length: 10 }, (_, i) => (
              <Skeleton key={i} className="h-4" style={{ width: `${40 + ((i * 37) % 55)}%` }} />
            ))}
          </div>
        ) : diffQ.error ? (
          <div className="flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground">
            <FileDiff className="size-5" />
            {diffQ.error instanceof ApiError && diffQ.error.status === 404 ? `The code isn't shown: ${diffQ.error.message}.` : `Couldn't load the diff: ${diffQ.error.message}`}
          </div>
        ) : diffFile?.leftOut ? (
          <div className="flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground">
            <Lock className="size-5" />
            Left out by the never-send rule <code className="font-mono">{diffFile.leftOut}</code>. It was not sent to any agent.
          </div>
        ) : diffFile?.binary ? (
          <p className="p-6 text-center text-sm text-muted-foreground">Binary file: no text diff.</p>
        ) : !items.length ? (
          <p className="p-6 text-center text-sm text-muted-foreground">No changed lines in this file.</p>
        ) : (
          <div ref={scrollRef} className="max-h-[70vh] min-h-48 overflow-y-auto" role="region" aria-label={`Diff of ${file}`} tabIndex={0}>
            <div className="relative w-full" style={{ height: v.getTotalSize() }}>
              {v.getVirtualItems().map((vi) => {
                const it = items[vi.index]!;
                return (
                  <div key={vi.key} data-index={vi.index} ref={v.measureElement} className="absolute top-0 left-0 w-full" style={{ transform: `translateY(${vi.start}px)` }}>
                    {it.kind === "row" ? (
                      <DiffLine row={it.row} />
                    ) : (
                      <div className={cn("border-y bg-muted/40 p-3", it.kind === "loose" && "border-t-0")}>
                        {it.kind === "loose" && <p className="mb-2 text-xs text-muted-foreground">Not on a changed line: posted in the summary.</p>}
                        <div className="max-w-3xl">
                          <FindingCard ws={ws} review={review} f={it.f} draft={drafts[it.f.id]} setDraft={(d) => setDraft(it.f.id, d)} compact locked={running || posted} />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {!diffQ.isPending && !items.length && here.length > 0 && (
          <ul className="space-y-3 border-t bg-muted/40 p-3" aria-label={`Findings in ${file}`}>
            {here.map((f) => (
              <li key={f.id} className="max-w-3xl">
                <FindingCard ws={ws} review={review} f={f} draft={drafts[f.id]} setDraft={(d) => setDraft(f.id, d)} compact locked={running || posted} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
