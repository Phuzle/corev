import { cn } from "cn";
// Install review: corev's Security and unslop agents check a skill before it's saved. New skills are saved off;
// updates show the diff from the pinned copy and go through the same check. "skill-install-update",
// "skill-install-moved" and "skill-install-nomodel" are this screen in those states.
import {
  BadgeCheck,
  Ban,
  CircleArrowUp,
  CircleCheck,
  CircleDashed,
  ClipboardPaste,
  Clock,
  FileArchive,
  FileCode,
  FileText,
  Globe,
  HardDrive,
  Pin,
  Power,
  PowerOff,
  Scale,
  Scissors,
  Send,
  ShieldCheck,
  ShieldExclamationPoint,
  Sparkles,
  Tag,
  Trash2,
  TriangleAlert,
  Upload,
  User,
} from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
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
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  cleanInstallReview,
  type Edition,
  importedSkillMeta,
  importGit,
  importUpload,
  installReview,
  installReviewHighlights,
  marketSkillDetail,
  movedTagReview,
  registrySkills,
  skillRegistries,
  skills as librarySkills,
  skillUpdateReview,
} from "../data";
import { Kv, Monogram, PageHeader, SeverityBadge } from "../kit";
import { useNav } from "../lib/nav";
import { SourceMark } from "./skill-sources";

type Variant = "flagged" | "clean";
type Finding = (typeof installReview.findings)[number];
/** A new install, an update from the source, or an update where the followed tag moved. */
type Mode = "install" | "update" | "moved";

interface Resolved {
  variant: Variant;
  mode: Mode;
  name: string;
  /** Whole number, as in index.json. */
  version: number;
  source: string;
  author: string;
  verified: boolean;
  /** "" when the skill states none. */
  licence: string;
  /** What the saved copy is pinned to: a commit or a sha256. */
  pin: string;
  files: { path: string; detail: string; script?: boolean }[];
  /** No model is set up: static checks only. */
  noModel?: boolean;
  /** Updates: the installed version and pin. */
  from?: { version: number; pin: string };
  /** Moved tag: which tag, and the commit it pointed at on install. */
  tag?: { name: string; was: string; now: string };
}

/** A pin as written in the review: commits are short SHAs, zips and server indexes are sha256. */
function pinFor(source: string, registry?: string) {
  const reg = skillRegistries.find((r) => r.name === registry);
  if (reg) return reg.type === "git" ? `commit ${reg.pin}` : reg.pin;
  if (/git import/.test(source)) return `commit ${importGit.commit}`;
  if (/\.zip\b/.test(source)) return importUpload.sha256;
  return "sha256 9d4e…71ab";
}

function resolve(skillName?: string, variant?: Variant): Resolved {
  const reg = registrySkills.find((s) => s.name === skillName);
  const v: Variant = variant ?? (reg?.verified ? "clean" : "flagged");
  if (v === "clean") {
    const name = skillName ?? cleanInstallReview.skill;
    const files = name === marketSkillDetail.name ? marketSkillDetail.files.map((f) => ({ path: f.path, detail: f.size })) : [{ path: "SKILL.md", detail: "4.0 kB" }];
    return {
      variant: v,
      name,
      version: reg?.version ?? cleanInstallReview.version,
      source: reg ? `${reg.registry} (marketplace)` : "Import",
      author: reg?.author ?? "unknown",
      verified: reg?.verified ?? false,
      licence: reg?.licence ?? "",
      pin: pinFor("", reg?.registry),
      mode: "install",
      files,
    };
  }
  const name = skillName ?? installReview.skill;
  const meta = importedSkillMeta[name] ?? (reg ? { version: reg.version, source: `${reg.registry} (marketplace)`, author: reg.author } : installReview);
  return {
    variant: v,
    name,
    version: meta.version,
    source: meta.source,
    author: meta.author,
    verified: reg?.verified ?? false,
    licence: reg?.licence ?? "",
    pin: pinFor(meta.source, reg?.registry),
    mode: "install",
    files: installReview.files.map((f) => ({ path: f.path, detail: `${f.lines} lines`, script: f.script })),
  };
}

/** The screen's state: an update or moved-tag review of an installed skill, a review with no model, or a plain install. */
function resolveFor(screen: string, skillName?: string, variant?: Variant): Resolved {
  if (screen === "skill-install-update" || screen === "skill-install-moved") {
    const moved = screen === "skill-install-moved";
    const name = skillName ?? (moved ? movedTagReview.skill : skillUpdateReview.skill);
    const o = librarySkills.find((s) => s.id === name)?.origin;
    const base = resolve(name, "clean");
    const reg = skillRegistries.find((r) => r.name === o?.name);
    const from = { version: o?.version ?? skillUpdateReview.from, pin: o ? (o.kind === "git" ? `commit ${o.pin}` : o.pin) : `commit ${skillUpdateReview.fromPin}` };
    if (moved)
      return {
        ...base,
        mode: "moved",
        source: o?.name ?? base.source,
        licence: o?.licence ?? base.licence,
        version: from.version,
        pin: `commit ${movedTagReview.now}`,
        from: { ...from, pin: `commit ${movedTagReview.was}` },
        tag: { name: movedTagReview.tag, was: movedTagReview.was, now: movedTagReview.now },
      };
    return {
      ...base,
      mode: "update",
      source: o?.name ?? base.source,
      licence: o?.licence ?? base.licence,
      version: o?.update ?? skillUpdateReview.to,
      pin: reg?.type === "server" ? "sha256 9a0c…5b12" : `commit ${skillUpdateReview.toPin}`,
      from,
    };
  }
  if (screen === "skill-install-nomodel") {
    const name = skillName ?? "payments-retries";
    const meta = importedSkillMeta[name] ?? importedSkillMeta["payments-retries"];
    const r = { ...resolve(name, "clean"), version: meta.version, source: meta.source, author: meta.author, verified: false, licence: "", pin: pinFor(meta.source) };
    const files = [
      { path: "SKILL.md", detail: "3.1 kB" },
      { path: "references/backoff.md", detail: "4.2 kB" },
      { path: "scripts/check.sh", detail: "1.7 kB", script: true },
    ];
    return { ...r, noModel: true, files };
  }
  return resolve(skillName, variant);
}

const admins = "Maya Chen and Arjun Mehta";
const criticalCount = installReview.findings.filter((f) => f.severity === "critical").length;
const saved = installReview.tokens.before - installReview.tokens.afterTrim;

/** Review state shared by the dialog and the page. A new skill is saved off unless you turn it on; an update keeps the skill's on/off. */
function useReview(r: Resolved, edition: Edition, onDone?: () => void) {
  const [trimmed, setTrimmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const update = r.mode !== "install";

  const saveOff = () => {
    toast.success(`Saved ${r.name}, off`, { description: "No agent loads it until someone turns it on in Skills." });
    onDone?.();
  };
  const saveOn = () => {
    if (r.variant === "flagged" && criticalCount > 0 && !confirm) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    toast.success(`${r.name} saved and on`, { description: "Agents can load it from the next run." });
    onDone?.();
  };
  const takeUpdate = () => {
    toast.success(`Updated ${r.name} to v${r.version}`, { description: `Pinned to ${r.pin}. It stays on or off as it was.` });
    onDone?.();
  };
  const request = () => {
    if (edition !== "enterprise") return;
    setPending(true);
    toast.success("Sent to admins", {
      description: update ? `${admins} can approve ${r.name} v${r.version}. It stays on v${r.from?.version} until one does.` : `${admins} can approve ${r.name}. It's saved and stays off until one does.`,
    });
  };
  const discard = () => {
    toast.success(update ? `Kept ${r.name} v${r.from?.version}` : `Discarded ${r.name}`, { description: update ? "The update stays listed in Skills until you take it." : "Nothing was saved." });
    onDone?.();
  };
  const trim = () => {
    setTrimmed(true);
    toast.success("Filler trimmed", { description: `${saved.toLocaleString()} fewer tokens on every run.` });
  };
  return { trimmed, pending, confirm, setConfirm, saveOff, saveOn, takeUpdate, request, discard, trim };
}

type ReviewState = ReturnType<typeof useReview>;

// ───────────── content ─────────────

/** Where the skill came from: the git host's mark, or a lucide icon for uploads, pastes and conversions. */
function SourceIcon({ source }: { source: string }) {
  const cls = "size-3.5";
  if (/github/i.test(source)) return <BrandIcon brand="github" tone="mono" className={cls} />;
  if (/gitlab/i.test(source)) return <BrandIcon brand="gitlab" tone="mono" className={cls} />;
  if (/bitbucket/i.test(source)) return <BrandIcon brand="bitbucket" tone="mono" className={cls} />;
  if (/^\.cursor\//.test(source)) return <BrandIcon brand="cursor" tone="mono" className={cls} />;
  // Skills from a source: the source's mark (its git host, or Server for a private server).
  const reg = skillRegistries.find((r) => source === r.name || source.startsWith(`${r.name} `));
  if (reg) return <SourceMark source={reg} tone="mono" className={cls} />;
  if (/\(marketplace\)$/.test(source)) return <Globe className={cn(cls, "shrink-0")} />;
  if (/\.zip\b/.test(source)) return <FileArchive className={cn(cls, "shrink-0")} />;
  if (/^pasted/i.test(source)) return <ClipboardPaste className={cn(cls, "shrink-0")} />;
  return <Upload className={cn(cls, "shrink-0")} />;
}

function SkillSummary({ r }: { r: Resolved }) {
  const initials = r.name
    .split("-")
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
      <Monogram text={initials} size="lg" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-base font-semibold break-all">{r.name}</span>
          {r.from && r.from.version !== r.version ? (
            <Badge variant="outline" className="gap-1">
              v{r.from.version} <CircleArrowUp className="text-sky-700 dark:text-sky-400" /> v{r.version}
            </Badge>
          ) : (
            <Badge variant="outline">v{r.version}</Badge>
          )}
          {r.verified && (
            <Badge variant="secondary" className="gap-1">
              <BadgeCheck /> Verified author
            </Badge>
          )}
        </div>
        <div className="mt-1 grid min-w-0 grid-cols-1 gap-x-6 sm:grid-cols-2 [&>*]:min-w-0">
          <Kv k="Source">
            <span className="flex min-w-0 items-center justify-end gap-1.5 text-muted-foreground" title={r.source}>
              <SourceIcon source={r.source} />
              <span className="truncate font-mono text-xs text-foreground">{r.source}</span>
            </span>
          </Kv>
          <Kv k="Author">
            <span className="flex items-center justify-end gap-1.5">
              <User className="size-3.5 shrink-0 text-muted-foreground" />
              {r.author}
            </span>
          </Kv>
          <Kv k="Licence">
            {r.licence ? (
              <span className="flex items-center justify-end gap-1.5">
                <Scale className="size-3.5 shrink-0 text-muted-foreground" />
                {r.licence}
              </span>
            ) : (
              <span className="flex items-center justify-end gap-1.5 text-amber-700 dark:text-amber-400">
                <Scale className="size-3.5 shrink-0" />
                No licence stated
              </span>
            )}
          </Kv>
          <Kv k="Pinned to">
            <span className="flex min-w-0 items-center justify-end gap-1.5" title={r.pin}>
              <Pin className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate font-mono text-xs">{r.pin}</span>
            </span>
          </Kv>
        </div>
      </div>
    </div>
  );
}

/** No model: the static checks ran, the model check didn't, and the review says so. */
function StaticOnlyStatus() {
  const { href } = useNav();
  const checks = ["No symbolic links, absolute paths or paths outside the skill", "9 kB of the 5 MB limit", "1 script kept as reference, never run"];
  return (
    <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 dark:bg-amber-500/10">
      <div className="flex items-start gap-3">
        <CircleDashed className="mt-0.5 size-5 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="min-w-0 flex-1 space-y-1">
          <span className="font-medium">Static checks only. The model check was skipped.</span>
          <p className="text-sm text-muted-foreground">
            No model is set up, so the Security and unslop agents didn't read this skill. Instructions aimed at the reviewer or requests for secrets can only be found by them.{" "}
            <a href={href("connectors")} className="underline underline-offset-4">
              Set up a model
            </a>{" "}
            and the check runs on its own.
          </p>
        </div>
      </div>
      <ul className="space-y-1 pl-8 text-sm">
        {checks.map((c) => (
          <li key={c} className="flex items-start gap-1.5">
            <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" /> {c}
          </li>
        ))}
      </ul>
    </div>
  );
}

function CheckStatus({ r, trimmed }: { r: Resolved; trimmed: boolean }) {
  if (r.noModel) return <StaticOnlyStatus />;
  const security = installReview.findings.filter((f) => f.agent === "Security").length;
  const unslop = installReview.findings.filter((f) => f.agent === "unslop").length;
  const flagged = r.variant === "flagged";
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-lg border p-3",
        flagged ? "border-destructive/30 bg-destructive/5 dark:bg-destructive/10" : "border-emerald-500/30 bg-emerald-500/5 dark:bg-emerald-500/10",
      )}
    >
      {flagged ? (
        <ShieldExclamationPoint className="mt-0.5 size-5 shrink-0 text-destructive" />
      ) : (
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium">Checked by the Security and unslop agents</span>
          <span className="text-xs text-muted-foreground">{installReview.checkedAt}</span>
        </div>
        {flagged ? (
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <Badge variant="destructive">
              <ShieldExclamationPoint /> Flagged
            </Badge>
            <span className="text-muted-foreground">
              {security} from Security · {trimmed ? "unslop filler trimmed" : `${unslop} from unslop`}
            </span>
          </div>
        ) : (
          <div className="space-y-1">
            <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
              <CircleCheck /> Nothing flagged
            </Badge>
            <p className="text-sm text-muted-foreground">{cleanInstallReview.summary}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function Files({ r }: { r: Resolved }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Files</h3>
      <ul className="divide-y rounded-lg border">
        {r.files.map((f) => (
          <li key={f.path} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-sm">
            {f.script ? <FileCode className="size-4 shrink-0 text-muted-foreground" /> : <FileText className="size-4 shrink-0 text-muted-foreground" />}
            <span className="min-w-32 flex-1 truncate font-mono text-xs">{f.path}</span>
            {f.script && (
              <Badge className="bg-amber-500/15 text-amber-700 max-sm:order-last dark:text-amber-400">
                <Ban /> kept as reference, never run
              </Badge>
            )}
            <span className="font-mono text-xs text-muted-foreground">{f.detail}</span>
          </li>
        ))}
      </ul>
      {r.variant === "flagged" && <p className="text-xs text-muted-foreground">{installReview.scriptsNote}</p>}
    </section>
  );
}

/** Wraps each offending phrase of the quote in a <mark>. */
function Highlighted({ text, marks, tone }: { text: string; marks: string[]; tone: "security" | "unslop" }) {
  if (marks.length === 0) return <>{text}</>;
  const re = new RegExp(`(${marks.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`);
  return (
    <>
      {text.split(re).map((part, i) =>
        marks.includes(part) ? (
          <mark
            key={i}
            className={cn(
              "rounded-sm px-0.5",
              tone === "security" ? "bg-destructive/15 text-destructive dark:bg-destructive/25" : "bg-amber-500/20 text-amber-800 dark:text-amber-300",
            )}
          >
            {part}
          </mark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

function FindingRow({ f, done }: { f: Finding; done: boolean }) {
  return (
    <li className={cn("space-y-2 p-3", done && "opacity-60")}>
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={f.severity} />
        <span className="flex items-center gap-1 font-mono text-xs text-muted-foreground">
          <FileText className="size-3.5 shrink-0" />
          {f.file}:{f.line}
        </span>
        {done && (
          <Badge variant="secondary" className="gap-1">
            <Scissors /> Trimmed
          </Badge>
        )}
      </div>
      <pre className={cn("rounded-md border bg-muted/50 p-2.5 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap", done && "line-through")}>
        <span className="mr-2 text-muted-foreground select-none">{f.line}</span>
        <Highlighted text={f.quote} marks={installReviewHighlights[f.id] ?? []} tone={f.agent === "Security" ? "security" : "unslop"} />
      </pre>
      <p className="text-sm text-muted-foreground">{f.why}</p>
    </li>
  );
}

function Findings({ s }: { s: ReviewState }) {
  const groups = installReview.checkedBy.map((agent) => ({ agent, items: installReview.findings.filter((f) => f.agent === agent) }));
  return (
    <section className="space-y-4">
      {groups.map((g) => (
        <div key={g.agent} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              {g.agent === "Security" ? <ShieldExclamationPoint className="size-4 text-destructive" /> : <Sparkles className="size-4 text-amber-600 dark:text-amber-400" />}
              {g.agent}
              <span className="font-normal text-muted-foreground">· {g.items.length}</span>
            </h3>
            {g.agent === "unslop" && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-muted-foreground">
                  {installReview.tokens.before.toLocaleString()} → {installReview.tokens.afterTrim.toLocaleString()} tokens
                </span>
                <Button size="sm" variant="outline" onClick={s.trim} disabled={s.trimmed}>
                  {s.trimmed ? <CircleCheck /> : <Scissors />} {s.trimmed ? "Trimmed" : `Trim filler · saves ${saved}`}
                </Button>
              </div>
            )}
          </div>
          <ul className="divide-y rounded-lg border">
            {g.items.map((f) => (
              <FindingRow key={f.id} f={f} done={g.agent === "unslop" && s.trimmed} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** What the update changes, against the pinned copy. */
function Changes({ r }: { r: Resolved }) {
  const files = marketSkillDetail.updateFiles ?? [];
  const diff = marketSkillDetail.updateDiff ?? [];
  const mark = { add: "+", del: "-", ctx: " " } as const;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">
        What changed{" "}
        <span className="font-normal text-muted-foreground">
          · {r.from?.pin} → {r.pin}
        </span>
      </h3>
      <ul className="divide-y rounded-lg border">
        {files.map((f) => (
          <li key={f.path} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-sm">
            <FileText className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-32 flex-1 truncate font-mono text-xs">{f.path}</span>
            <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400">+{f.added}</span>
            <span className="font-mono text-xs text-destructive">-{f.removed}</span>
          </li>
        ))}
      </ul>
      <div className="overflow-hidden rounded-lg border">
        <div className="border-b bg-muted/50 px-3 py-1.5 font-mono text-xs text-muted-foreground">SKILL.md</div>
        <pre className="overflow-x-auto py-1 font-mono text-xs leading-relaxed">
          {diff.map((l, i) => (
            <div
              key={i}
              className={cn(
                "px-3 whitespace-pre-wrap",
                l.kind === "add" && "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
                l.kind === "del" && "bg-destructive/10 text-destructive",
              )}
            >
              <span className="mr-2 select-none text-muted-foreground" aria-hidden>
                {mark[l.kind]}
              </span>
              <span className="sr-only">{l.kind === "add" ? "Added: " : l.kind === "del" ? "Removed: " : ""}</span>
              {l.text}
            </div>
          ))}
        </pre>
      </div>
    </section>
  );
}

function ReviewBody({ r, s }: { r: Resolved; s: ReviewState }) {
  return (
    <div className="space-y-5">
      <SkillSummary r={r} />
      {r.tag && (
        <Alert className="border-amber-500/30 bg-amber-500/5 dark:bg-amber-500/10">
          <Tag className="text-amber-600 dark:text-amber-400" />
          <AlertTitle>
            Tag {r.tag.name} moved
          </AlertTitle>
          <AlertDescription>
            It pointed at <code className="font-mono text-xs">{r.tag.was}</code> when you installed {r.name}; it now points at <code className="font-mono text-xs">{r.tag.now}</code>. Someone rewrote
            the tag. {r.name} stays on {r.tag.was} until you take the change.
          </AlertDescription>
        </Alert>
      )}
      <CheckStatus r={r} trimmed={s.trimmed} />
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <HardDrive className="mt-px size-3.5 shrink-0" />
        Checked from the copy corev saved{r.mode === "install" ? "" : " when it found the update"}. The source isn't contacted again, so a review works while it's offline.
      </p>
      {s.pending && (
        <Alert>
          <Clock />
          <AlertTitle>Waiting for an admin</AlertTitle>
          <AlertDescription>
            {admins} can approve it. {r.mode === "install" ? `${r.name} is saved and stays off until then.` : `${r.name} stays on v${r.from?.version} until then.`}
          </AlertDescription>
        </Alert>
      )}
      {r.mode !== "install" && <Changes r={r} />}
      <Files r={r} />
      {r.variant === "flagged" && <Findings s={s} />}
    </div>
  );
}

function TurnOn({ primary, flagged, onClick }: { primary: boolean; flagged: boolean; onClick: () => void }) {
  return (
    <Button variant={primary ? "default" : "outline"} className={flagged ? "text-destructive" : undefined} onClick={onClick}>
      <Power /> Save and turn on
    </Button>
  );
}

function TakeUpdate({ version, cautious, onClick }: { version: number; cautious: boolean; onClick: () => void }) {
  return (
    <Button variant={cautious ? "outline" : "default"} onClick={onClick}>
      <CircleArrowUp /> Update to v{version}
    </Button>
  );
}

function ReviewActions({ r, s, wrap }: { r: Resolved; s: ReviewState; wrap: (children: ReactNode) => ReactNode }) {
  const { edition } = useNav();
  const enterprise = edition === "enterprise";
  const flagged = r.variant === "flagged";
  // Keeping it off is the main action when the model check flagged something or didn't run.
  const cautious = flagged || !!r.noModel;
  // Enterprise has skills.require_approval on: an admin turns on new skills and takes updates.
  const approval = (
    <Button variant={cautious ? "outline" : "default"} onClick={s.request} disabled={s.pending}>
      {s.pending ? <Clock /> : <Send />} {s.pending ? "Waiting for approval" : r.mode === "install" ? "Save and ask an admin" : "Ask an admin to update"}
    </Button>
  );
  return (
    <>
      {wrap(
        r.mode === "install" ? (
          <>
            <Button variant="ghost" onClick={s.discard}>
              <Trash2 /> Discard
            </Button>
            {cautious && (enterprise ? approval : <TurnOn primary={false} flagged={flagged} onClick={s.saveOn} />)}
            <Button variant={cautious ? "default" : "outline"} onClick={s.saveOff} disabled={s.pending}>
              <PowerOff /> Save, keep off
            </Button>
            {!cautious && (enterprise ? approval : <TurnOn primary flagged={false} onClick={s.saveOn} />)}
          </>
        ) : (
          <>
            {cautious && (enterprise ? approval : <TakeUpdate version={r.version} cautious onClick={s.takeUpdate} />)}
            <Button variant={cautious ? "default" : "outline"} onClick={s.discard}>
              Keep v{r.from?.version}
            </Button>
            {!cautious && (enterprise ? approval : <TakeUpdate version={r.version} cautious={false} onClick={s.takeUpdate} />)}
          </>
        ),
      )}
      <AlertDialog open={s.confirm} onOpenChange={s.setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia className="bg-destructive/10 text-destructive dark:bg-destructive/20">
              <ShieldExclamationPoint />
            </AlertDialogMedia>
            <AlertDialogTitle>Turn on with {criticalCount} critical findings?</AlertDialogTitle>
            <AlertDialogDescription>
              {r.name} tries to override corev's instructions and asks for secrets. Agents would load it as written.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={s.saveOn}>
              <Power /> Turn on anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// ───────────── dialog ─────────────

export function InstallReviewDialog({ open, onOpenChange, variant, skillName }: { open: boolean; onOpenChange: (v: boolean) => void; variant?: "flagged" | "clean"; skillName?: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl">
        {/* Remounts on each open, so the review starts fresh. */}
        <InstallReviewDialogBody variant={variant} skillName={skillName} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function InstallReviewDialogBody({ variant, skillName, onDone }: { variant?: Variant; skillName?: string; onDone: () => void }) {
  const { edition } = useNav();
  const r = resolve(skillName, variant);
  const s = useReview(r, edition, onDone);
  return (
    <>
      <DialogHeader className="border-b p-4 pr-12">
        <DialogTitle>Install review</DialogTitle>
        <DialogDescription>Saved off unless you turn it on. No agent loads a skill that's off.</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <ReviewBody r={r} s={s} />
      </div>
      <ReviewActions r={r} s={s} wrap={(c) => <DialogFooter className="m-0">{c}</DialogFooter>} />
    </>
  );
}

// ───────────── screen ─────────────

export default function InstallReviewScreen() {
  const { params, edition, go, screen } = useNav();
  const r = resolveFor(screen, params.skill);
  const s = useReview(r, edition, () => go("skills"));
  const update = r.mode !== "install";
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={update ? `Review update: ${r.name}` : "Install review"}
        description={
          update
            ? "Read what changed. The update is checked like a new skill and replaces the pinned copy only when you take it."
            : "corev's Security and unslop agents read every skill before it's saved. It's saved off unless you turn it on."
        }
      />
      <Card>
        <CardContent>
          <ReviewBody r={r} s={s} />
        </CardContent>
      </Card>
      <ReviewActions
        r={r}
        s={s}
        wrap={(c) => (
          <div className="sticky bottom-20 z-10 mt-4 flex flex-wrap items-center justify-end gap-2 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur">
            <span className="hidden flex-1 items-center gap-1.5 text-xs text-muted-foreground sm:flex">
              {r.tag && <TriangleAlert className="size-3.5 text-amber-600 dark:text-amber-400" />}
              {r.variant === "flagged" ? `${criticalCount} critical findings` : r.noModel ? "Static checks passed · model check skipped" : r.tag ? `Tag ${r.tag.name} moved` : "Nothing flagged"}
            </span>
            {c}
          </div>
        )}
      />
    </div>
  );
}
