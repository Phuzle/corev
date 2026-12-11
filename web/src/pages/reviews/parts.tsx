// Small components shared by the reviews pages: severity, run state, file icons.
import { cn } from "cn";
import { Ban, CircleAlert, CircleCheck, CircleDashed, CircleX, Clock, Database, Eye, FileCode2, FileMinus2, LoaderCircle, type LucideIcon, MessageCircle, OctagonAlert, Send, TriangleAlert } from "lucide-react";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import type { NodeState, Severity } from "@/lib/client";
import { languageOf, type Outcome } from "./lib";

// ───────────────────────── severity (icon + colour + text) ─────────────────────────

const severityStyle: Record<Severity, { icon: LucideIcon; chip: string; text: string }> = {
  critical: { icon: OctagonAlert, chip: "bg-destructive/10 text-destructive dark:bg-destructive/20", text: "text-destructive" },
  major: { icon: TriangleAlert, chip: "bg-amber-500/15 text-amber-700 dark:text-amber-400", text: "text-amber-600 dark:text-amber-400" },
  minor: { icon: CircleAlert, chip: "bg-sky-500/15 text-sky-700 dark:text-sky-400", text: "text-sky-600 dark:text-sky-400" },
  nit: { icon: MessageCircle, chip: "bg-muted text-muted-foreground", text: "text-muted-foreground" },
};

export function SeverityChip({ severity, className }: { severity: Severity; className?: string }) {
  const s = severityStyle[severity];
  return (
    <Badge className={cn("capitalize", s.chip, className)}>
      <s.icon aria-hidden /> {severity}
    </Badge>
  );
}

export function SeverityIcon({ severity, className }: { severity: Severity; className?: string }) {
  const s = severityStyle[severity];
  return <s.icon aria-hidden className={cn("size-3.5 shrink-0", s.text, className)} />;
}

// ───────────────────────── files ─────────────────────────

export function FileTypeIcon({ path, excluded, className }: { path: string; excluded?: boolean; className?: string }) {
  if (excluded) return <FileMinus2 aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground", className)} />;
  const lang = languageOf(path);
  if (lang === "SQL") return <Database aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground", className)} />;
  return <BrandIcon brand={guessBrand(lang)} tone="mono" fallback={FileCode2} className={cn("size-3.5 shrink-0 text-muted-foreground", className)} />;
}

// ───────────────────────── run and review states ─────────────────────────

const nodeState: Record<NodeState, { icon: LucideIcon; className: string; spin?: boolean }> = {
  queued: { icon: Clock, className: "bg-muted text-muted-foreground" },
  running: { icon: LoaderCircle, className: "bg-sky-500/15 text-sky-700 dark:text-sky-400", spin: true },
  done: { icon: CircleCheck, className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
  failed: { icon: CircleX, className: "bg-destructive/10 text-destructive dark:bg-destructive/20" },
  skipped: { icon: CircleDashed, className: "bg-muted text-muted-foreground" },
};

export function NodeStateBadge({ state }: { state: NodeState }) {
  const s = nodeState[state];
  return (
    <Badge className={cn("capitalize", s.className)}>
      <s.icon aria-hidden className={cn(s.spin && "motion-safe:animate-spin")} /> {state}
    </Badge>
  );
}

const outcomeMeta: Record<Outcome, { className: string; icon: LucideIcon; spin?: boolean }> = {
  running: { className: "bg-sky-500/15 text-sky-700 dark:text-sky-400", icon: LoaderCircle, spin: true },
  posted: { className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400", icon: Send },
  "ready to post": { className: "bg-sky-500/15 text-sky-700 dark:text-sky-400", icon: Clock },
  "review only": { className: "bg-muted text-muted-foreground", icon: Eye },
  failed: { className: "bg-destructive/10 text-destructive dark:bg-destructive/20", icon: CircleX },
  cancelled: { className: "bg-muted text-muted-foreground", icon: Ban },
};

export function OutcomeBadge({ outcome, className }: { outcome: Outcome; className?: string }) {
  const m = outcomeMeta[outcome];
  return (
    <Badge className={cn(m.className, className)}>
      <m.icon aria-hidden className={cn(m.spin && "motion-safe:animate-spin")} /> {outcome[0]!.toUpperCase() + outcome.slice(1)}
    </Badge>
  );
}
