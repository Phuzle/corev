// Install review: the static checks and the model check of skills picked from a source or an import,
// before anything is saved. New skills are saved off unless you turn them on. Built from the mockup's
// skill-install-review.tsx; the update review (update-page.tsx) reuses the parts here.
import { type FileChange, type Finding, type FindingLevel, type InstallReview, type InstallReviewResponse, partlyChecked, type ReviewedFiles, type ReviewedOffer, reviewFlags, type SourceType } from "@shared/skill-sources";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  Ban,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleAlert,
  CircleArrowUp,
  CircleCheck,
  CircleDashed,
  EyeOff,
  FileArchive,
  FileCode,
  FileText,
  Folder,
  Pin,
  Power,
  PowerOff,
  RotateCcw,
  Scale,
  TriangleAlert,
  UserCheck,
  ShieldCheck,
  ShieldExclamationPoint,
  Trash2,
  User,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Kv, Monogram, type Severity, SeverityBadge } from "@/components/kit";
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
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api, qk, wsPath } from "@/lib/client";
import { skillPath } from "../lib";
import { shortPin, SOURCE_AREAS, useSourcePolicy } from "./api";
import { initials, SourceMark } from "./marks";
import { PlainText } from "./plain-text";

// ───────────── what is reviewed ─────────────

/** What the dialog reviews: skills picked from a source, or from a one-time import. */
export type ReviewRequest =
  | { kind: "source"; sourceId: string; source: { name: string; type: SourceType; url: string }; names: string[]; /** The checksum of the text already read on the skill's page. */ seen?: string }
  | { kind: "import"; input: Record<string, unknown>; label: string; names: string[]; pin: string; replace: string[] };

const LIMIT = 5 * 1024 * 1024;
const SCRIPT_RE = /(^|\/)scripts\/|\.(sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|ps1|bat|cmd|exe)$/i;
export const isScript = (path: string) => SCRIPT_RE.test(path);
const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

const levelSeverity: Record<FindingLevel, Severity> = { block: "critical", warn: "major", info: "minor" };

/** Findings that should make you think before turning a skill on. */
export const blockers = (r: InstallReview) => [...r.findings, ...(r.model.state === "done" ? r.model.findings : [])].filter((f) => f.level === "block");
/** Keeping it off is the main action when anything was flagged, left unread, or the model check didn't run. */
export const cautious = (r: InstallReview) => reviewFlags(r) || (r.model.state === "done" && r.model.findings.length > 0);

// ───────────── parts ─────────────

export function SkillSummary({
  name,
  version,
  fromVersion,
  source,
  author,
  publisher,
  licence,
  pin,
}: {
  name: string;
  version: number | null;
  fromVersion?: number | null;
  source: { label: string; icon: ReactNode };
  author: string | null;
  /** Whose folder the source's index files it under. */
  publisher?: string | null;
  licence: string | null;
  pin: string;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
      <Monogram text={initials(name.split("/").at(-1) ?? name)} size="lg" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-base font-semibold break-all">{name}</span>
          {fromVersion != null && version != null && fromVersion !== version ? (
            <Badge variant="outline" className="gap-1">
              v{fromVersion} <CircleArrowUp className="text-sky-700 dark:text-sky-400" /> v{version}
            </Badge>
          ) : (
            version != null && <Badge variant="outline">v{version}</Badge>
          )}
        </div>
        <div className="mt-1 grid min-w-0 grid-cols-1 gap-x-6 sm:grid-cols-2 [&>*]:min-w-0">
          <Kv k="Source">
            <span className="flex min-w-0 items-center justify-end gap-1.5 text-muted-foreground" title={source.label}>
              {source.icon}
              <span className="truncate font-mono text-xs text-foreground">{source.label}</span>
            </span>
          </Kv>
          <Kv k="Author">
            <span className="flex items-center justify-end gap-1.5">
              <User className="size-3.5 shrink-0 text-muted-foreground" />
              {author || "Not stated"}
            </span>
          </Kv>
          {publisher && (
            <Kv k="Publisher">
              <span className="flex min-w-0 items-center justify-end gap-1.5" title="As the source's index names it. corev hasn't verified it.">
                <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-mono text-xs">{publisher}</span>
                <span className="shrink-0 font-normal text-muted-foreground">unverified</span>
              </span>
            </Kv>
          )}
          <Kv k="Licence">
            {licence ? (
              <span className="flex items-center justify-end gap-1.5">
                <Scale className="size-3.5 shrink-0 text-muted-foreground" />
                {licence}
              </span>
            ) : (
              <span className="flex items-center justify-end gap-1.5 text-amber-700 dark:text-amber-400">
                <Scale className="size-3.5 shrink-0" />
                No licence stated
              </span>
            )}
          </Kv>
          <Kv k="Pinned to">
            <span className="flex min-w-0 items-center justify-end gap-1.5" title={pin}>
              <Pin className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate font-mono text-xs">{shortPin(pin)}</span>
            </span>
          </Kv>
        </div>
      </div>
    </div>
  );
}

/** The static checks that passed, said plainly when the model didn't read the skill. */
function staticPassed(files: { path: string; bytes: number }[]) {
  const total = files.reduce((n, f) => n + f.bytes, 0);
  const scripts = files.filter((f) => isScript(f.path)).length;
  return [
    "No symbolic links, absolute paths or paths outside the skill",
    `${kb(total)} of the 5 MB limit`,
    ...(scripts ? [`${scripts} ${scripts === 1 ? "script" : "scripts"} kept as reference, never run`] : []),
  ];
}

export function CheckStatus({ ws, review, files }: { ws: string; review: InstallReview; files: { path: string; bytes: number }[] }) {
  const m = review.model;
  if (m.state !== "done") {
    const noModel = m.state === "skipped";
    return (
      <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 dark:bg-amber-500/10">
        <div className="flex items-start gap-3">
          <CircleDashed className="mt-0.5 size-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="min-w-0 flex-1 space-y-1">
            <span className="font-medium">{noModel ? "Static checks only. The model check was skipped." : "Static checks only. The model check failed."}</span>
            <p className="text-sm text-muted-foreground">
              {noModel ? (
                <>
                  {m.why[0]!.toUpperCase() + m.why.slice(1)}. Instructions aimed at the reviewer or requests for secrets can only be found by a model.{" "}
                  <Link to="/w/$ws/connectors" params={{ ws }} className="underline underline-offset-4">
                    Set up a model
                  </Link>{" "}
                  and review it again.
                </>
              ) : (
                <>
                  {m.model}: {m.error}
                </>
              )}
            </p>
          </div>
        </div>
        <ul className="space-y-1 pl-8 text-sm">
          {staticPassed(files).map((c) => (
            <li key={c} className="flex items-start gap-1.5">
              <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" /> {c}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const unread = m.unchecked ?? [];
  const partly = partlyChecked(m);
  const flagged = m.findings.length > 0 || review.findings.some((f) => f.level !== "info") || partly;
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-lg border p-3",
        flagged ? "border-destructive/30 bg-destructive/5 dark:bg-destructive/10" : "border-emerald-500/30 bg-emerald-500/5 dark:bg-emerald-500/10",
      )}
    >
      {flagged ? <ShieldExclamationPoint className="mt-0.5 size-5 shrink-0 text-destructive" /> : <ShieldCheck className="mt-0.5 size-5 shrink-0 text-emerald-600 dark:text-emerald-400" />}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium">{partly ? `Partly checked by ${m.model}` : `Checked by ${m.model}`}</span>
        </div>
        {flagged ? (
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <Badge variant="destructive">
              <ShieldExclamationPoint /> Flagged
            </Badge>
            <span className="text-muted-foreground">
              {m.findings.length} from the model · {review.findings.length} from the static checks
              {partly && ` · ${unread.length ? `${unread.length} not read` : "some text not read"}`}
            </span>
          </div>
        ) : (
          <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
            <CircleCheck /> Nothing flagged
          </Badge>
        )}
        {m.summary && <p className="text-sm text-muted-foreground">{m.summary}</p>}
        {partly && (
          <div className="space-y-1 pt-1 text-sm">
            <p className="flex items-start gap-1.5 text-muted-foreground">
              <EyeOff className="mt-0.5 size-3.5 shrink-0" />
              The model didn't read {unread.length ? "these files" : "all of it"}, so nothing in them can be flagged. Read them yourself before turning it on.
            </p>
            {unread.length > 0 && (
              <ul className="space-y-0.5 pl-5">
                {unread.map((u) => (
                  <li key={u.path} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-mono text-xs break-all">{u.path}</span>
                    <span className="text-xs text-muted-foreground">{u.why === "never-send" ? "a never-send path: it isn't sent to models" : "cut to fit the model's limit"}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** One file: its row, which opens to its text. The text is shown as is: no Markdown, HTML, images or links. */
function FileItem({ file, open, onOpenChange, text }: { file: { path: string; bytes: number }; open: boolean; onOpenChange: (v: boolean) => void; text: UseQueryResult<Map<string, string>> }) {
  const script = isScript(file.path);
  const body = text.data?.get(file.path);
  return (
    <Collapsible asChild open={open} onOpenChange={onOpenChange}>
      <li className="text-sm">
        <CollapsibleTrigger className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-left outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset">
          <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
          {script ? <FileCode className="size-4 shrink-0 text-muted-foreground" /> : <FileText className="size-4 shrink-0 text-muted-foreground" />}
          <span className="min-w-32 flex-1 truncate font-mono text-xs" title={file.path}>
            <PlainText text={file.path} />
          </span>
          {script && (
            <Badge className="bg-amber-500/15 text-amber-700 max-sm:order-last dark:text-amber-400">
              <Ban /> kept as reference, never run
            </Badge>
          )}
          <span className="font-mono text-xs text-muted-foreground">{kb(file.bytes)}</span>
        </CollapsibleTrigger>
        <CollapsibleContent className="border-t bg-muted/30">
          {body !== undefined ? (
            body === "" ? (
              <p className="px-3 py-2 text-xs text-muted-foreground">Empty file.</p>
            ) : (
              <pre dir="ltr" tabIndex={0} role="region" aria-label={`Text of ${file.path}`} className="max-h-96 overflow-auto px-3 py-2 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset">
                <PlainText text={body} />
              </pre>
            )
          ) : text.isFetching ? (
            <p className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground" role="status">
              <Spinner /> Reading the text…
            </p>
          ) : (
            <div className="space-y-2 px-3 py-2" role="alert">
              <p className="text-xs text-destructive">Couldn't show the text: {text.error?.message ?? "the file is missing from the answer"}</p>
              <Button size="xs" variant="outline" onClick={() => void text.refetch()}>
                <RotateCcw /> Try again
              </Button>
            </div>
          )}
        </CollapsibleContent>
      </li>
    </Collapsible>
  );
}

/** A reviewed skill's files. The text is fetched when the first file is opened, for the checksum under review. */
function Files({ ws, request, skill }: { ws: string; request: ReviewRequest; skill: ReviewedOffer }) {
  const { files, checksum, name } = skill;
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const text = useQuery({
    queryKey: qk(ws, "skill-review-text", request.kind === "source" ? request.sourceId : request.pin, name, checksum),
    queryFn: () =>
      request.kind === "source"
        ? api<ReviewedFiles>(wsPath(ws, `/skill-sources/${encodeURIComponent(request.sourceId)}/files`), { body: { name, checksum } })
        : api<ReviewedFiles>(wsPath(ws, "/skill-imports/files"), { body: { ...request.input, name, checksum } }),
    select: (r) => new Map(r.files.map((f) => [f.path, f.text])),
    enabled: open.size > 0,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  const all = open.size === files.length;
  const toggle = (path: string, on: boolean) =>
    setOpen((was) => {
      const next = new Set(was);
      if (on) next.add(path);
      else next.delete(path);
      return next;
    });
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Files</h3>
        {files.length > 1 && (
          <Button size="xs" variant="ghost" onClick={() => setOpen(all ? new Set() : new Set(files.map((f) => f.path)))}>
            {all ? <ChevronsDownUp /> : <ChevronsUpDown />} {all ? "Close all" : "Open all"}
          </Button>
        )}
      </div>
      <ul className="divide-y overflow-hidden rounded-lg border">
        {files.map((f) => (
          <FileItem key={f.path} file={f} open={open.has(f.path)} onOpenChange={(v) => toggle(f.path, v)} text={text} />
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        Open a file to read exactly what agents would get.{files.some((f) => isScript(f.path)) && " Agents can read a skill's scripts but corev never runs them."}
      </p>
    </section>
  );
}

function FindingRow({ f }: { f: Finding }) {
  return (
    <li className="space-y-1.5 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={levelSeverity[f.level]} />
        <span className="flex items-center gap-1 font-mono text-xs text-muted-foreground">
          <FileText className="size-3.5 shrink-0" />
          <PlainText text={f.path} />
        </span>
      </div>
      <p className="text-sm text-muted-foreground">{f.message}</p>
    </li>
  );
}

export function Findings({ review }: { review: InstallReview }) {
  const model = review.model.state === "done" ? review.model.findings : [];
  const groups = [
    { id: "model", label: review.model.state === "done" ? `Model · ${review.model.model}` : "Model", items: model, icon: <ShieldExclamationPoint className="size-4 text-destructive" /> },
    { id: "static", label: "Static checks", items: review.findings, icon: <CircleAlert className="size-4 text-amber-600 dark:text-amber-400" /> },
  ].filter((g) => g.items.length);
  if (!groups.length) return null;
  return (
    <section className="space-y-4">
      {groups.map((g) => (
        <div key={g.id} className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            {g.icon}
            {g.label}
            <span className="font-normal text-muted-foreground">· {g.items.length}</span>
          </h3>
          <ul className="divide-y rounded-lg border">
            {g.items.map((f, i) => (
              <FindingRow key={`${f.path}-${i}`} f={f} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** Line diff of two texts (LCS), for the update review. */
export function lineDiff(before: string, after: string): { kind: "add" | "del" | "ctx"; text: string }[] {
  const a = before.split("\n");
  const b = after.split("\n");
  if (a.length * b.length > 4_000_000) return [...a.map((text) => ({ kind: "del" as const, text })), ...b.map((text) => ({ kind: "add" as const, text }))];
  const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: { kind: "add" | "del" | "ctx"; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: "ctx", text: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) out.push({ kind: "del", text: a[i++]! });
    else out.push({ kind: "add", text: b[j++]! });
  }
  while (i < a.length) out.push({ kind: "del", text: a[i++]! });
  while (j < b.length) out.push({ kind: "add", text: b[j++]! });
  return out;
}

/** A change as diff lines. A new or removed file shows its whole text, so nothing in an update goes unread. */
function changeLines(c: FileChange): ReturnType<typeof lineDiff> {
  if (c.change === "changed") return lineDiff(c.before, c.after);
  const [kind, text] = c.change === "added" ? (["add", c.after] as const) : (["del", c.before] as const);
  return text ? text.replace(/\n$/, "").split("\n").map((t) => ({ kind, text: t })) : [];
}

/** What an update changes, against the pinned copy. */
export function Changes({ changes, from, to }: { changes: FileChange[]; from: string; to: string }) {
  const mark = { add: "+", del: "-", ctx: " " } as const;
  const diffs = changes.map((c) => ({ c, lines: changeLines(c) }));
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">
        What changed{" "}
        <span className="font-normal text-muted-foreground">
          · {shortPin(from)} → {shortPin(to)}
        </span>
      </h3>
      {changes.length === 0 ? (
        <p className="text-sm text-muted-foreground">No file changed; only the pin moved.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {diffs.map(({ c, lines }) => (
            <li key={c.path} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-sm">
              <FileText className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-32 flex-1 truncate font-mono text-xs"><PlainText text={c.path} /></span>
              {c.change === "changed" ? (
                <>
                  <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400">+{lines.filter((l) => l.kind === "add").length}</span>
                  <span className="font-mono text-xs text-destructive">-{lines.filter((l) => l.kind === "del").length}</span>
                </>
              ) : (
                <Badge variant="outline">{c.change}</Badge>
              )}
            </li>
          ))}
        </ul>
      )}
      {diffs
        .filter((d) => d.lines.length)
        .map(({ c, lines }) => (
          <div key={c.path} className="overflow-hidden rounded-lg border">
            <div className="border-b bg-muted/50 px-3 py-1.5 font-mono text-xs text-muted-foreground"><PlainText text={c.path} /></div>
            <pre className="max-h-96 overflow-auto py-1 font-mono text-xs leading-relaxed">
              {lines.map((l, i) => (
                <div
                  key={i}
                  className={cn("px-3 whitespace-pre-wrap", l.kind === "add" && "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300", l.kind === "del" && "bg-destructive/10 text-destructive")}
                >
                  <span className="mr-2 text-muted-foreground select-none" aria-hidden>
                    {mark[l.kind]}
                  </span>
                  <span className="sr-only">{l.kind === "add" ? "Added: " : l.kind === "del" ? "Removed: " : ""}</span>
                  <PlainText text={l.text} />
                </div>
              ))}
            </pre>
          </div>
        ))}
    </section>
  );
}

/** Asks before turning on a skill with critical findings. */
export function ConfirmTurnOn({ open, onOpenChange, name, count, onConfirm, verb = "Turn on" }: { open: boolean; onOpenChange: (v: boolean) => void; name: string; count: number; onConfirm: () => void; verb?: string }) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-destructive/10 text-destructive dark:bg-destructive/20">
            <ShieldExclamationPoint />
          </AlertDialogMedia>
          <AlertDialogTitle>
            {verb} with {count} critical {count === 1 ? "finding" : "findings"}?
          </AlertDialogTitle>
          <AlertDialogDescription>Agents would load {name} as written.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            <Power /> {verb} anyway
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ───────────── dialog ─────────────

export function InstallReviewDialog({ ws, request, onOpenChange, onSaved }: { ws: string; request: ReviewRequest | null; onOpenChange: (v: boolean) => void; onSaved?: () => void }) {
  return (
    <Dialog open={request !== null} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl">
        {/* Remounts on each open, so the review starts fresh. */}
        {request && (
          <InstallReviewBody
            ws={ws}
            request={request}
            onDone={() => {
              onOpenChange(false);
              onSaved?.();
            }}
            onCancel={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Where saving stands. */
type SaveState = { s: "idle" } | { s: "confirm" } | { s: "saving"; how: "off" | "on" };

function InstallReviewBody({ ws, request, onDone, onCancel }: { ws: string; request: ReviewRequest; onDone: () => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const pol = useSourcePolicy(ws);
  const [save, setSave] = useState<SaveState>({ s: "idle" });
  const key = request.kind === "source" ? ["source", request.sourceId] : ["import", request.pin];
  const q = useQuery({
    queryKey: qk(ws, "skill-review", ...key, request.names.join(",")),
    queryFn: () =>
      request.kind === "source"
        ? api<InstallReviewResponse>(wsPath(ws, `/skill-sources/${encodeURIComponent(request.sourceId)}/review`), { body: { names: request.names } })
        : api<InstallReviewResponse>(wsPath(ws, "/skill-imports/review"), { body: { ...request.input, names: request.names, pin: request.pin } }),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  const skills = q.data?.skills ?? [];
  const reviews = skills.map((s) => s.review);
  const careful = reviews.some(cautious);
  const critical = reviews.reduce((n, r) => n + blockers(r).length, 0);
  // skills.require_approval (Enterprise): only an admin can turn a skill on; they approve it as they do.
  const needsAdmin = pol.enterprise && pol.requireApproval;
  const canTurnOn = !needsAdmin || pol.canManage;
  const label = skills.length === 1 ? skills[0]!.ref : `${skills.length} skills`;
  const sourceLabel = request.kind === "source" ? request.source.name : request.label;
  const sourceIcon = request.kind === "source" ? <SourceMark source={request.source} tone="mono" className="size-3.5" /> : <FileArchive className="size-3.5 shrink-0" />;

  const run = async (how: "off" | "on") => {
    if (!q.data) return;
    if (how === "on" && critical > 0 && save.s !== "confirm") {
      setSave({ s: "confirm" });
      return;
    }
    setSave({ s: "saving", how });
    try {
      let refs: string[];
      if (request.kind === "source") {
        const res = await api<{ installed: string[] }>(wsPath(ws, `/skill-sources/${encodeURIComponent(request.sourceId)}/install`), { body: { names: request.names, pin: q.data.pin } });
        refs = res.installed;
      } else {
        const res = await api<{ installed: string[] }>(wsPath(ws, "/skill-imports/save"), { body: { ...request.input, names: request.names, pin: request.pin, replace: request.replace } });
        refs = res.installed;
      }
      const it = refs.length === 1 ? "it" : "them";
      if (how === "on") {
        for (const ref of refs) {
          if (needsAdmin) await api(wsPath(ws, "/skill-installs/approve"), { body: { ref } });
          await api(wsPath(ws, `${skillPath(ref)}/enabled`), { method: "PUT", body: { enabled: true } });
        }
        toast.success(`${label} saved and on`, { description: `Agents can load ${it} from the next run.` });
      } else {
        toast.success(`Saved ${label}, off`, {
          description: needsAdmin && !pol.canManage ? `An admin approves ${it} in Skills. corev tells them if there's an alert for it; otherwise, let them know.` : `No agent loads ${it} until someone turns ${it} on in Skills.`,
        });
      }
      for (const k of SOURCE_AREAS) void qc.invalidateQueries({ queryKey: qk(ws, ...k) });
      onDone();
    } catch (e) {
      toast.error(`Couldn't save ${label}`, { description: (e as Error).message });
      for (const k of SOURCE_AREAS) void qc.invalidateQueries({ queryKey: qk(ws, ...k) });
      setSave({ s: "idle" });
    }
  };
  const busy = save.s === "saving";

  const turnOn = (primary: boolean) =>
    canTurnOn ? (
      <Button variant={primary ? "default" : "outline"} className={critical ? "text-destructive" : undefined} onClick={() => void run("on")} disabled={busy}>
        {busy && save.how === "on" ? <Spinner /> : <Power />} {needsAdmin ? "Save, approve and turn on" : "Save and turn on"}
      </Button>
    ) : (
      <Button variant={primary ? "default" : "outline"} onClick={() => void run("off")} disabled={busy}>
        {busy ? <Spinner /> : <UserCheck />} Save for an admin
      </Button>
    );

  return (
    <>
      <DialogHeader className="border-b p-4 pr-12">
        <DialogTitle>Install review</DialogTitle>
        <DialogDescription>Saved off unless you turn it on. No agent loads a skill that's off.</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-4" aria-busy={q.isLoading}>
        {q.isLoading ? (
          <div className="space-y-4">
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Spinner /> Fetching {request.names.length === 1 ? request.names[0] : `${request.names.length} skills`} and checking {request.names.length === 1 ? "it" : "them"}…
            </p>
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : q.error ? (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertTitle>Couldn't review it</AlertTitle>
            <AlertDescription className="space-y-2">
              <p>{q.error.message}</p>
              <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
                <RotateCcw /> Try again
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <div className="space-y-8">
            {skills.map((s) => (
              <ReviewedSkill key={s.ref} ws={ws} request={request} s={s} pin={q.data!.pin} source={{ label: sourceLabel, icon: sourceIcon }} />
            ))}
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="mt-px size-3.5 shrink-0" />
              Saving keeps exactly what was checked here. If the source changed since, corev asks you to review it again.
            </p>
          </div>
        )}
      </div>
      <DialogFooter className="m-0">
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          <Trash2 /> Discard
        </Button>
        {/* A member under require_approval saves off either way: one button, which says who turns it on. */}
        {q.data && !canTurnOn && turnOn(true)}
        {q.data && canTurnOn && careful && turnOn(false)}
        {q.data && canTurnOn && (
          <Button variant={careful ? "default" : "outline"} onClick={() => void run("off")} disabled={busy}>
            {busy && save.how === "off" ? <Spinner /> : <PowerOff />} Save, keep off
          </Button>
        )}
        {q.data && canTurnOn && !careful && turnOn(true)}
      </DialogFooter>
      <ConfirmTurnOn open={save.s === "confirm"} onOpenChange={(o) => !o && setSave({ s: "idle" })} name={label} count={critical} onConfirm={() => void run("on")} />
    </>
  );
}

function ReviewedSkill({ ws, request, s, pin, source }: { ws: string; request: ReviewRequest; s: ReviewedOffer; pin: string; source: { label: string; icon: ReactNode } }) {
  return (
    <div className="space-y-5">
      <SkillSummary name={s.ref} version={s.version} source={source} author={s.author} publisher={s.publisher} licence={s.licence} pin={pin} />
      {request.kind === "source" && request.seen && request.seen !== s.checksum && (
        <Alert className="border-amber-500/30 bg-amber-500/5 dark:bg-amber-500/10">
          <TriangleAlert className="text-amber-600 dark:text-amber-400" />
          <AlertTitle>It changed since you opened its page</AlertTitle>
          <AlertDescription>The files below are the new ones, and they are what gets saved. Read them again.</AlertDescription>
        </Alert>
      )}
      <CheckStatus ws={ws} review={s.review} files={s.files} />
      <Files ws={ws} request={request} skill={s} />
      <Findings review={s.review} />
      {s.files.reduce((n, f) => n + f.bytes, 0) > LIMIT && <p className="text-xs text-destructive">Larger than the 5 MB limit.</p>}
    </div>
  );
}
