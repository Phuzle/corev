import { cn } from "cn";
import {
  BadgeCheck,
  Ban,
  CircleCheck,
  ClipboardPaste,
  Clock,
  FileArchive,
  FileCode,
  FileText,
  Globe,
  Power,
  Scissors,
  Send,
  ShieldCheck,
  ShieldExclamationPoint,
  Sparkles,
  Trash2,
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cleanInstallReview, type Edition, importedSkillMeta, installReview, installReviewHighlights, marketSkillDetail, registrySkills, skillRegistries } from "../data";
import { Kv, Monogram, PageHeader, SeverityBadge } from "../kit";
import { useNav } from "../lib/nav";

type Variant = "flagged" | "clean";
type Finding = (typeof installReview.findings)[number];

interface Resolved {
  variant: Variant;
  name: string;
  version: string;
  source: string;
  author: string;
  verified: boolean;
  files: { path: string; detail: string; script?: boolean }[];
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
    files: installReview.files.map((f) => ({ path: f.path, detail: `${f.lines} lines`, script: f.script })),
  };
}

const admins = "Maya Chen and Arjun Mehta";
const criticalCount = installReview.findings.filter((f) => f.severity === "critical").length;
const saved = installReview.tokens.before - installReview.tokens.afterTrim;

/** Review state shared by the dialog and the page. */
function useReview(r: Resolved, edition: Edition, onDone?: () => void) {
  const [trimmed, setTrimmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const enable = () => {
    if (r.variant === "flagged" && criticalCount > 0 && !confirm) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    toast.success(`${r.name} enabled`, { description: "Agents can load it from the next run." });
    onDone?.();
  };
  const request = () => {
    if (edition !== "enterprise") return;
    setPending(true);
    toast.success("Sent to admins", { description: `${admins} can approve ${r.name}. It stays off until one does.` });
  };
  const discard = () => {
    toast.success(`Discarded ${r.name}`, { description: "Nothing was saved." });
    onDone?.();
  };
  const trim = () => {
    setTrimmed(true);
    toast.success("Filler trimmed", { description: `${saved.toLocaleString()} fewer tokens on every run.` });
  };
  return { trimmed, pending, confirm, setConfirm, enable, request, discard, trim };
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
  if (/\(marketplace\)$/.test(source)) {
    // Marketplace skills come from a registry: show its git host.
    const reg = skillRegistries.find((r) => source.startsWith(`${r.name} `));
    if (reg && /github/i.test(reg.url)) return <BrandIcon brand="github" tone="mono" className={cls} />;
    return <Globe className={cn(cls, "shrink-0")} />;
  }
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
          <Badge variant="outline">{r.version}</Badge>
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
        </div>
      </div>
    </div>
  );
}

function CheckStatus({ r, trimmed }: { r: Resolved; trimmed: boolean }) {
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

function ReviewBody({ r, s }: { r: Resolved; s: ReviewState }) {
  return (
    <div className="space-y-5">
      <SkillSummary r={r} />
      <CheckStatus r={r} trimmed={s.trimmed} />
      {s.pending && (
        <Alert>
          <Clock />
          <AlertTitle>Waiting for an admin</AlertTitle>
          <AlertDescription>
            {admins} can approve it. {r.name} stays off until then.
          </AlertDescription>
        </Alert>
      )}
      <Files r={r} />
      {r.variant === "flagged" && <Findings s={s} />}
    </div>
  );
}

function ReviewActions({ r, s, wrap }: { r: Resolved; s: ReviewState; wrap: (children: ReactNode) => ReactNode }) {
  const { edition } = useNav();
  const flagged = r.variant === "flagged";
  const approval =
    edition === "enterprise" ? (
      <Button variant="outline" onClick={s.request} disabled={s.pending}>
        {s.pending ? (
          <>
            <Clock /> Waiting for approval
          </>
        ) : (
          <>
            <Send /> Enable after admin approval
          </>
        )}
      </Button>
    ) : (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="inline-flex cursor-not-allowed">
            <Button variant="outline" disabled className="w-full">
              <Send /> Enable after admin approval
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>Personal has no admins</TooltipContent>
      </Tooltip>
    );
  return (
    <>
      {wrap(
        <>
          <Button variant="ghost" onClick={s.discard}>
            <Trash2 /> Discard
          </Button>
          {flagged && approval}
          <Button variant={flagged ? "destructive" : "default"} onClick={s.enable} disabled={s.pending}>
            <Power /> Enable
          </Button>
        </>,
      )}
      <AlertDialog open={s.confirm} onOpenChange={s.setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia className="bg-destructive/10 text-destructive dark:bg-destructive/20">
              <ShieldExclamationPoint />
            </AlertDialogMedia>
            <AlertDialogTitle>Enable with {criticalCount} critical findings?</AlertDialogTitle>
            <AlertDialogDescription>
              {r.name} tries to override corev's instructions and asks for secrets. Agents would load it as written.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={s.enable}>
              <Power /> Enable anyway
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
        <DialogDescription>No agent can load a skill until you enable it here.</DialogDescription>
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
  const { params, edition, go } = useNav();
  const r = resolve(params.skill);
  const s = useReview(r, edition, () => go("skills"));
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Install review" description="corev's Security and unslop agents read every imported skill. No agent can load it until you enable it." />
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
            <span className="hidden flex-1 text-xs text-muted-foreground sm:block">{r.variant === "flagged" ? `${criticalCount} critical findings` : "Ready to enable"}</span>
            {c}
          </div>
        )}
      />
    </div>
  );
}
