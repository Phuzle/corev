// The full-page overlay shown while something is dragged over the app, and after
// a drop or paste: it names what corev recognised and what will happen, and
// waits for the user to confirm.
import { cn } from "cn";
import {
  ArrowDownToLine,
  Bell,
  BookOpen,
  Bot,
  Boxes,
  CircleCheck,
  CircleMinus,
  ClipboardPaste,
  Database,
  FileDiff,
  FileQuestionMark,
  FolderGit2,
  GitPullRequest,
  Info,
  Lock,
  PackageOpen,
  Plus,
  Replace,
  SlidersHorizontal,
  Upload,
  Webhook,
  Workflow,
  X,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { type BrandId, BrandIcon, guessBrand } from "@/components/brand-icon";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { gitConnectors, hostMeta, repos } from "../data";
import { HostTile, Kv } from "../kit";
import { useNav } from "../lib/nav";
import type { RunPrefill } from "../lib/run-prefill";
import { type ExportItem, exportItems, exportMeta, type ExportOutcome, type ExportType } from "../data";
import { type DemoKind, demoKinds, type PatchFile, type PrRef, type Recognised, type RepoRef } from "./classify";
import { type DropState, openDemo } from "./store";

export interface DropActions {
  openReview: (prefill: RunPrefill) => void;
  importSkills: (tab: "upload" | "convert" | "paste", name: string) => void;
  addRepo: (repo: RepoRef) => void;
  importExport: (items: ExportItem[]) => void;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ───────────── frame ─────────────

export function AnywhereOverlay({ state, onClose, actions }: { state: Exclude<DropState, { phase: "idle" }>; onClose: () => void; actions: DropActions }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  // Keep Tab inside the overlay while it's open.
  const trap = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !ref.current) return;
    const els = Array.from(ref.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex='-1'])"));
    if (els.length === 0) return;
    const first = els[0];
    const last = els[els.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const demoKind: DemoKind | undefined = state.demo ? (state.phase === "dragging" ? "drag" : state.item.kind) : undefined;
  const wide = state.phase === "ready" && state.item.kind === "export";

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onKeyDown={trap}
      className="fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-background/80 backdrop-blur-sm"
    >
      <div className="flex min-h-full flex-col items-center justify-center gap-4 px-4 pt-16 pb-24 sm:pt-10">
        {demoKind && <DemoSwitcher current={demoKind} />}
        <div className={cn("relative w-full", wide ? "max-w-2xl" : "max-w-lg")}>
          {state.phase === "dragging" ? <DragCard files={state.files} titleId={titleId} descId={descId} /> : <ReadyCard item={state.item} titleId={titleId} descId={descId} onClose={onClose} actions={actions} />}
        </div>
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="outline" size="icon" className="fixed top-4 right-4" aria-label="Close" onClick={onClose}>
            <X />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Close · Esc</TooltipContent>
      </Tooltip>
    </div>
  );
}

// ───────────── while dragging ─────────────

const canUse: { icon: typeof GitPullRequest; label: string }[] = [
  { icon: GitPullRequest, label: "PR links" },
  { icon: FolderGit2, label: "Repo URL" },
  { icon: BookOpen, label: "Skills" },
  { icon: FileDiff, label: ".patch" },
  { icon: PackageOpen, label: "corev export" },
];

function DragCard({ files, titleId, descId }: { files: number; titleId: string; descId: string }) {
  return (
    <Empty className="border-2 border-dashed border-primary/60 bg-card py-12 shadow-xl">
      <EmptyHeader>
        <EmptyMedia variant="icon" className="size-12 bg-primary/10 text-primary">
          <ArrowDownToLine className="size-6" />
        </EmptyMedia>
        <EmptyTitle id={titleId} className="text-base">
          Drop {files > 0 ? plural(files, "file") : "it"} to see what corev does with {files === 1 ? "it" : "them"}
        </EmptyTitle>
        <EmptyDescription id={descId}>Nothing happens until you confirm on the next screen.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-1.5">
          {canUse.map((c) => (
            <Badge key={c.label} variant="outline" className="gap-1 font-normal">
              <c.icon /> {c.label}
            </Badge>
          ))}
        </div>
      </EmptyContent>
    </Empty>
  );
}

// ───────────── after a drop or paste ─────────────

interface Shape {
  icon: ReactNode;
  title: ReactNode;
  description: ReactNode;
  body?: ReactNode;
  confirm?: { label: string; icon: ReactNode; onClick: () => void; disabled?: boolean };
}

function ReadyCard({ item, titleId, descId, onClose, actions }: { item: Recognised; titleId: string; descId: string; onClose: () => void; actions: DropActions }) {
  // Remount the per-kind state when a new thing is dropped.
  const key = `${item.kind}:${item.kind === "pr" ? item.pr.url : item.kind === "prs" ? item.prs.length : item.kind === "repo" ? item.repo.display : item.name}`;
  return <Kind key={key} item={item} titleId={titleId} descId={descId} onClose={onClose} actions={actions} />;
}

function Kind({ item, titleId, descId, onClose, actions }: { item: Recognised; titleId: string; descId: string; onClose: () => void; actions: DropActions }) {
  const { edition, go } = useNav();
  const [prs, setPrs] = useState<PrRef[]>(item.kind === "prs" ? item.prs : []);
  const [picked, setPicked] = useState<string[]>(() => exportItems.filter((x) => x.outcome !== "exists").map((x) => x.id));

  let shape: Shape;
  let what: string;
  switch (item.kind) {
    case "pr":
    case "prs": {
      const list = item.kind === "pr" ? [item.pr] : prs;
      what = item.kind === "pr" ? "1 link" : plural(item.prs.length, "link");
      if (list.length === 1) {
        const p = list[0];
        shape = {
          icon: <GitPullRequest />,
          title: (
            <>
              Opens New review for <span className="font-mono">{p.repo}{p.ref}</span>
            </>
          ),
          description: "You choose the agents and options there. Nothing runs until you press Start.",
          body: <PrRow pr={p} />,
          confirm: { label: "Open New review", icon: <GitPullRequest />, onClick: () => actions.openReview({ change: p.url }) },
        };
      } else {
        shape = {
          icon: <Boxes />,
          title: `${list.length} pull requests → one bundle review`,
          description: "corev reviews them together, so a finding can point across repos. Nothing runs until you press Start.",
          body: (
            <ul className="divide-y rounded-lg border">
              {list.map((p) => (
                <PrRow key={p.url} pr={p} as="li" onRemove={() => setPrs((xs) => xs.filter((x) => x.url !== p.url))} />
              ))}
            </ul>
          ),
          confirm: { label: "Open bundle review", icon: <Boxes />, onClick: () => actions.openReview({ change: list.map((p) => `${p.repo}${p.ref}`).join(", ") }) },
        };
      }
      break;
    }

    case "skill": {
      const n = item.skills.length;
      what = item.name;
      const converted = item.skills.find((s) => s.via)?.via;
      shape = {
        icon: <BookOpen />,
        title: n === 1 ? "Imports 1 skill; it's checked before you can enable it" : `Imports ${n} skills; each is checked before you can enable it`,
        description: `${converted ? `Converted from ${converted} rules. ` : ""}corev's Security and unslop agents read ${n === 1 ? "it" : "each one"} first. Nothing is enabled until you turn it on.`,
        body: (
          <ul className="divide-y rounded-lg border">
            {item.skills.map((s) => (
              <li key={`${s.name}-${s.detail}`} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-2.5">
                {s.via ? <BrandIcon brand={guessBrand(s.via)} fallback={BookOpen} className="text-muted-foreground" /> : <BookOpen className="size-4 shrink-0 text-muted-foreground" />}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-mono text-sm">{s.name}</div>
                  <div className="truncate text-xs text-muted-foreground">{s.detail}</div>
                </div>
                {s.script && <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">script kept as reference, never run</Badge>}
              </li>
            ))}
          </ul>
        ),
        confirm: { label: "Preview and import", icon: <Upload />, onClick: () => actions.importSkills(item.tab, item.name) },
      };
      break;
    }

    case "patch": {
      what = item.name;
      const add = item.files.reduce((s, f) => s + f.add, 0);
      const del = item.files.reduce((s, f) => s + f.del, 0);
      shape = {
        icon: <FileDiff />,
        title: item.files.length > 0 ? `Reviews a local patch: ${plural(item.files.length, "file")}, +${add} −${del}` : "Reviews a local patch",
        description: "Nothing is posted: a patch has no pull request to comment on, so findings stay in corev.",
        body: item.files.length > 0 ? <PatchFiles files={item.files} /> : <p className="text-sm text-muted-foreground">corev reads the files when the review starts.</p>,
        confirm: { label: "Review patch", icon: <FileDiff />, onClick: () => actions.openReview({ change: `${item.name} (local patch)`, mode: "review-only" }) },
      };
      break;
    }

    case "repo": {
      what = "1 link";
      const r = item.repo;
      const existing = repos.find((x) => x.name.toLowerCase() === r.repo.toLowerCase());
      if (r.added && existing) {
        shape = {
          icon: <FolderGit2 />,
          title: (
            <>
              <span className="font-mono">{existing.name}</span> is already in Repositories
            </>
          ),
          description: "Opens it so you can change its group, triggers or exclusions.",
          body: (
            <RepoRow r={r}>
              {existing.defaultGroup} · {existing.mode} · last review {existing.lastReview}
            </RepoRow>
          ),
          confirm: { label: "Open repository", icon: <FolderGit2 />, onClick: () => go("repos") },
        };
      } else {
        const conn = gitConnectors.find((c) => c.host === r.host && c.editions.includes(edition));
        shape = {
          icon: <FolderGit2 />,
          title: (
            <>
              Adds <span className="font-mono break-all">{r.display}</span> to Repositories
            </>
          ),
          description: "Reviews stay review only until you change that. Nothing runs until you start a review.",
          body: (
            <div className="space-y-3">
              <RepoRow r={r}>{conn ? `Through ${conn.name} · ${conn.account}` : `No ${hostMeta[r.host].name} connection yet: corev asks for one next.`}</RepoRow>
              <div className="rounded-lg border px-3 py-1">
                <Kv k="Agent group">Standard</Kv>
                <Kv k="Mode">Review only</Kv>
                <Kv k="Triggers">Manual</Kv>
              </div>
            </div>
          ),
          confirm: { label: "Add repository", icon: <Plus />, onClick: () => actions.addRepo(r) },
        };
      }
      break;
    }

    case "export": {
      what = item.name;
      const chosen = exportItems.filter((x) => picked.includes(x.id));
      shape = {
        icon: <PackageOpen />,
        title: (
          <>
            Import from <span className="font-mono break-all">{item.name}</span>
          </>
        ),
        description: (
          <>
            Exported from {exportMeta.from[edition]} by {exportMeta.by[edition]} on {exportMeta.exportedAt} · {exportMeta.version}. Pick what to bring in; nothing changes until you press Import.
          </>
        ),
        body: <ExportPreview picked={picked} setPicked={setPicked} />,
        confirm: { label: chosen.length > 0 ? `Import ${plural(chosen.length, "item")}` : "Import", icon: <Upload />, disabled: chosen.length === 0, onClick: () => actions.importExport(chosen) },
      };
      break;
    }

    case "unknown":
      what = item.name;
      shape = {
        icon: <FileQuestionMark />,
        title: (
          <>
            corev can't use <span className="font-mono break-all">{item.name}</span>
          </>
        ),
        description: "Nothing was opened or imported. Here's what you can drop or paste:",
        body: <WhatWorks />,
      };
      break;
  }

  const ignored = item.ignored?.filter((n) => n !== what) ?? [];

  return (
    <Card className="shadow-xl">
      <CardHeader className="gap-3">
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {item.source === "paste" ? <ClipboardPaste className="size-3.5 shrink-0" /> : <ArrowDownToLine className="size-3.5 shrink-0" />}
          <span className="shrink-0">{item.source === "paste" ? "Pasted" : "Dropped"}</span>
          <span className="min-w-0 truncate font-mono">{what}</span>
        </div>
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary [&_svg]:size-5">{shape.icon}</span>
          <div className="min-w-0 flex-1 space-y-1">
            <CardTitle id={titleId} className="text-base leading-snug">
              {shape.title}
            </CardTitle>
            <CardDescription id={descId}>{shape.description}</CardDescription>
          </div>
        </div>
      </CardHeader>
      {(shape.body || ignored.length > 0) && (
        <CardContent className="space-y-3">
          {shape.body}
          {ignored.length > 0 && (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <CircleMinus className="mt-px size-3.5 shrink-0" />
              <span className="min-w-0">
                Left out, corev can't use {ignored.length === 1 ? "it" : "them"}: <span className="font-mono break-all">{ignored.join(", ")}</span>
              </span>
            </p>
          )}
        </CardContent>
      )}
      <CardFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {shape.confirm ? (
          <>
            <Button variant="outline" className="w-full sm:w-auto" onClick={onClose}>
              Cancel
            </Button>
            <Button className="w-full sm:w-auto" autoFocus disabled={shape.confirm.disabled} onClick={shape.confirm.onClick}>
              {shape.confirm.icon} {shape.confirm.label}
            </Button>
          </>
        ) : (
          <Button variant="outline" className="w-full sm:w-auto" autoFocus onClick={onClose}>
            <X /> Close
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}

// ───────────── rows ─────────────

function PrRow({ pr, as = "div", onRemove }: { pr: PrRef; as?: "div" | "li"; onRemove?: () => void }) {
  const Tag = as;
  return (
    <Tag className={cn("flex items-start gap-3", as === "div" ? "rounded-lg border px-3 py-2.5" : "px-3 py-2.5")}>
      <HostTile host={pr.host} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="truncate font-mono text-sm font-medium">
            {pr.repo}
            {pr.ref}
          </span>
          <span className="text-xs text-muted-foreground">{hostMeta[pr.host].name}</span>
        </div>
        <div className="truncate text-sm text-muted-foreground">{pr.title ?? "Title and changes load when New review opens."}</div>
        {pr.files !== undefined && (
          <div className="mt-0.5 flex flex-wrap gap-x-2 font-mono text-xs text-muted-foreground">
            <span>{plural(pr.files, "file")}</span>
            <span className="text-emerald-700 dark:text-emerald-400">+{pr.additions}</span>
            <span className="text-red-700 dark:text-red-400">−{pr.deletions}</span>
          </div>
        )}
      </div>
      {onRemove && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Leave out ${pr.repo}${pr.ref}`} onClick={onRemove}>
              <X />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Leave out of the bundle</TooltipContent>
        </Tooltip>
      )}
    </Tag>
  );
}

function RepoRow({ r, children }: { r: RepoRef; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border px-3 py-2.5">
      <HostTile host={r.host} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-mono text-sm font-medium">{r.repo}</div>
        <div className="text-xs text-muted-foreground">{children}</div>
      </div>
    </div>
  );
}

/** Language mark for a file path, by extension. */
const extBrand: Record<string, BrandId> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  py: "python",
  go: "go",
  rs: "rust",
  kt: "kotlin",
  java: "java",
  rb: "ruby",
  swift: "swift",
  css: "css",
  sh: "gnubash",
  tf: "terraform",
  yml: "yaml",
  yaml: "yaml",
  json: "json",
  md: "markdown",
};

function FileMark({ path }: { path: string }) {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return <BrandIcon brand={extBrand[ext]} tone="mono" fallback={ext === "sql" ? Database : FileDiff} className="text-muted-foreground" />;
}

function PatchFiles({ files }: { files: PatchFile[] }) {
  return (
    <ul className="divide-y rounded-lg border">
      {files.map((f) => (
        <li key={f.path} className="flex items-center gap-2.5 px-3 py-2">
          <FileMark path={f.path} />
          <span className="min-w-0 flex-1 truncate font-mono text-xs">{f.path}</span>
          <span className="shrink-0 font-mono text-xs tabular-nums">
            <span className="text-emerald-700 dark:text-emerald-400">+{f.add}</span> <span className="text-red-700 dark:text-red-400">−{f.del}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function WhatWorks() {
  const rows: { icon: ReactNode; what: string; then: string }[] = [
    { icon: <GitPullRequest />, what: "A pull request link", then: "opens New review; several links make one bundle review" },
    { icon: <FolderGit2 />, what: "A repository URL", then: "adds it to Repositories" },
    { icon: <BookOpen />, what: "Skills: a folder, .zip, SKILL.md or rules file (.mdc, AGENTS.md, CLAUDE.md)", then: "imports them after a security check" },
    { icon: <FileDiff />, what: "A .patch or .diff file", then: "reviews it locally; nothing is posted" },
    { icon: <PackageOpen />, what: "A corev export (.zip)", then: "imports agents, groups, skills, policies and alert rules you pick" },
  ];
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.what} className="flex items-start gap-2.5 text-sm">
          <span className="mt-0.5 text-muted-foreground [&_svg]:size-4">{r.icon}</span>
          <span className="min-w-0">
            <span className="font-medium">{r.what}</span> <span className="text-muted-foreground">{r.then}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

// ───────────── corev export ─────────────

const typeMeta: Record<ExportType, { label: string; icon: typeof Bot }> = {
  agents: { label: "Agents", icon: Bot },
  groups: { label: "Agent groups", icon: Workflow },
  skills: { label: "Skills", icon: BookOpen },
  policies: { label: "Policies", icon: SlidersHorizontal },
  alerts: { label: "Alert rules", icon: Bell },
};

const outcomeMeta: Record<ExportOutcome, { label: string; icon: typeof Plus; className: string }> = {
  new: { label: "New", icon: Plus, className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
  replaces: { label: "Replaces yours", icon: Replace, className: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  exists: { label: "Skipped: exists", icon: CircleMinus, className: "bg-muted text-muted-foreground" },
};

function ExportPreview({ picked, setPicked }: { picked: string[]; setPicked: (f: (p: string[]) => string[]) => void }) {
  const { edition } = useNav();
  const types = Object.keys(typeMeta) as ExportType[];
  const count = (o: ExportOutcome) => exportItems.filter((x) => x.outcome === o).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {(["new", "replaces", "exists"] as ExportOutcome[]).map((o) => {
          const m = outcomeMeta[o];
          return (
            <Badge key={o} className={cn("gap-1", m.className)}>
              <m.icon /> {count(o)} {o === "new" ? "new" : o === "replaces" ? "replace yours" : "skipped"}
            </Badge>
          );
        })}
        <Badge variant="outline" className="gap-1 font-normal text-muted-foreground">
          <CircleCheck /> {exportMeta.checksum}
        </Badge>
      </div>

      {types.map((t) => {
        const rows = exportItems.filter((x) => x.type === t);
        const pickable = rows.filter((x) => x.outcome !== "exists");
        const on = pickable.filter((x) => picked.includes(x.id)).length;
        const meta = typeMeta[t];
        return (
          <section key={t} className="space-y-1.5">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <meta.icon className="size-4 text-muted-foreground" /> {meta.label}
              <span className="font-normal text-muted-foreground tabular-nums">
                {on} of {rows.length}
              </span>
            </h3>
            <ul className="divide-y rounded-lg border">
              {rows.map((x) => (
                <ExportRow key={x.id} x={x} checked={picked.includes(x.id)} onCheck={(v) => setPicked((p) => (v ? [...p, x.id] : p.filter((id) => id !== x.id)))} />
              ))}
            </ul>
          </section>
        );
      })}

      <Alert>
        <Info />
        <AlertDescription>
          Exports carry no keys, tokens or webhook secrets: add them again after importing. Skills are checked by the Security and unslop agents before you can enable them.
        </AlertDescription>
      </Alert>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Lock className="mt-px size-3.5 shrink-0" />
        {edition === "enterprise"
          ? "Policies come in at the org layer and keep their locks. The import is recorded in the audit log."
          : "Locked policies come in as plain workspace settings: Personal has no locks."}
      </p>
    </div>
  );
}

function ExportRow({ x, checked, onCheck }: { x: ExportItem; checked: boolean; onCheck: (v: boolean) => void }) {
  const skipped = x.outcome === "exists";
  const o = outcomeMeta[x.outcome];
  const id = `export-${x.id}`;
  return (
    <li className={cn("flex items-start gap-3 px-3 py-2.5", skipped && "opacity-70")}>
      <Checkbox id={id} className="mt-0.5" checked={!skipped && checked} disabled={skipped} onCheckedChange={(v) => onCheck(v === true)} />
      <label htmlFor={id} className={cn("min-w-0 flex-1", !skipped && "cursor-pointer")}>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn("truncate text-sm font-medium", x.type === "skills" && "font-mono")}>{x.name}</span>
          <Badge className={cn("gap-1", o.className)}>
            <o.icon /> {o.label}
          </Badge>
        </span>
        <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          {x.model && (
            <span className="flex items-center gap-1 font-mono">
              <BrandIcon brand={guessBrand(x.model)} tone="mono" className="size-3.5" /> {x.model}
            </span>
          )}
          {x.channel && (
            <span className="flex items-center gap-1">
              {x.channel === "Webhook" ? <Webhook className="size-3.5" /> : <BrandIcon brand={guessBrand(x.channel)} tone="mono" className="size-3.5" />} {x.channel}
            </span>
          )}
          {(x.model || x.channel) && <span aria-hidden>·</span>}
          <span className="min-w-0 truncate">{x.detail}</span>
          {x.change && (
            <>
              <span aria-hidden>·</span>
              <span className="text-foreground/80">{x.change}</span>
            </>
          )}
        </span>
      </label>
    </li>
  );
}

// ───────────── mockup switcher ─────────────

const demoMeta: Record<DemoKind, { label: string; icon: typeof Bot }> = {
  pr: { label: "PR link", icon: GitPullRequest },
  prs: { label: "PR links", icon: Boxes },
  skill: { label: "Skills", icon: BookOpen },
  patch: { label: ".patch", icon: FileDiff },
  repo: { label: "Repo URL", icon: FolderGit2 },
  export: { label: "Export", icon: PackageOpen },
  unknown: { label: "Unknown", icon: FileQuestionMark },
  drag: { label: "Dragging", icon: ArrowDownToLine },
};

/** Mockup only: pick which state of the overlay to show. */
export function DemoSwitcher({ current, className }: { current?: DemoKind; className?: string }) {
  const { href } = useNav();
  return (
    <nav aria-label="Overlay state (mockup)" className={cn("flex max-w-full flex-wrap items-center justify-center gap-0.5 rounded-2xl border bg-background/95 p-1 shadow-sm", className)}>
      <span className="px-2 text-xs text-muted-foreground">Mockup</span>
      {demoKinds.map((k) => {
        const m = demoMeta[k];
        return (
          <Tooltip key={k}>
            <TooltipTrigger asChild>
              <Button asChild size="sm" variant={k === current ? "secondary" : "ghost"} className="rounded-xl">
                <a href={href("drop-anywhere", { kind: k })} aria-label={m.label} aria-current={k === current ? "true" : undefined} onClick={() => openDemo(k)}>
                  <m.icon />
                  <span className="hidden lg:inline">{m.label}</span>
                </a>
              </Button>
            </TooltipTrigger>
            <TooltipContent>{m.label}</TooltipContent>
          </Tooltip>
        );
      })}
    </nav>
  );
}
