// Small parts shared by the repo setup screen and the repo profile card.
import { cn } from "cn";
import { CircleCheck, CircleDot, Lock, type LucideIcon, ScanSearch, UserPen } from "lucide-react";
import type { ReactNode } from "react";
import { BrandIcon } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { RedetectState } from "./redetect";
import { type Language, markOf, type PolicyLock } from "./stack";

/** A product's mark, or its lucide icon when there's no mark (never a letter avatar). */
export function TechMark({ mark, icon, tone = "color", className }: { mark?: string; icon: LucideIcon; tone?: "color" | "mono"; className?: string }) {
  return <BrandIcon brand={markOf(mark)} fallback={icon} tone={tone} className={className} />;
}

/** A compact chip: mark, name, version. Hover shows where it was detected. */
export function TechChip({ name, version, mark, icon, from, note, tone = "mono", isNew, was }: { name: string; version?: string; mark?: string; icon: LucideIcon; from: string | string[]; note?: string; tone?: "color" | "mono"; isNew?: boolean; was?: string }) {
  const sources = Array.isArray(from) ? from : [from];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" tabIndex={0} className={cn("h-6 gap-1.5 px-2 font-normal", isNew && "border-primary/40 bg-primary/5")}>
          <TechMark mark={mark} icon={icon} tone={tone} className="size-3.5" />
          <span>{name}</span>
          {version && <span className="font-mono text-muted-foreground">{version}</span>}
          {was && <span className="font-mono text-muted-foreground line-through">{was}</span>}
          {isNew && <span className="text-primary">new</span>}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-72">
        <span className="block">Detected from {sources.join(", ")}</span>
        {note && <span className="block opacity-80">{note}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

/** Coloured share bar plus a legend. Top five get chart colours; the rest share one muted segment. */
const shareColor = ["bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5"];

export function LanguageBar({ languages, total }: { languages: Language[]; total: number }) {
  const other = languages.slice(5).reduce((s, l) => s + l.pct, 0);
  const label = languages.map((l) => `${l.name} ${l.pct}%`).join(", ");
  return (
    <div className="space-y-3">
      <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`Languages by size: ${label}`}>
        {languages.slice(0, 5).map((l, i) => (
          <div key={l.name} className={cn("h-full", shareColor[i])} style={{ width: `${l.pct}%` }} />
        ))}
        {other > 0 && <div className="h-full bg-muted-foreground/40" style={{ width: `${other}%` }} />}
      </div>
      <ul className="grid gap-x-8 gap-y-1.5 sm:grid-cols-2">
        {languages.map((l, i) => (
          <li key={l.name} className="flex min-w-0 items-center gap-2 text-sm">
            <span aria-hidden className={cn("size-2 shrink-0 rounded-full", shareColor[i] ?? "bg-muted-foreground/40")} />
            <TechMark mark={l.mark} icon={l.icon} />
            <span className="min-w-0 flex-1 truncate">{l.name}</span>
            <span className="text-xs text-muted-foreground tabular-nums">{l.files.toLocaleString()} files</span>
            <span className="w-12 text-right font-medium tabular-nums">{l.pct}%</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">By size, across {total.toLocaleString()} files. Generated, vendored and lock files are skipped.</p>
    </div>
  );
}

export function RedetectButton({ state, onRun, size = "default", variant = "outline", className }: { state: RedetectState; onRun: () => void; size?: "default" | "sm" | "xs"; variant?: "outline" | "ghost" | "secondary"; className?: string }) {
  const running = state.phase === "running";
  return (
    <Button variant={variant} size={size} onClick={onRun} disabled={running} className={className}>
      {running ? <Spinner data-icon="inline-start" /> : <ScanSearch data-icon="inline-start" />}
      {running ? "Re-detecting…" : "Re-detect"}
    </Button>
  );
}

/** One line under the Re-detect button: running, no changes, or N changes with a link to review them. */
export function RedetectStatus({ state, branch, reviewHref, idle, className }: { state: RedetectState; branch: string; reviewHref?: string; idle?: ReactNode; className?: string }) {
  return (
    <p aria-live="polite" className={cn("flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground", className)}>
      {state.phase === "idle" && idle}
      {state.phase === "running" && (
        <>
          <Spinner className="size-3.5" /> Reading manifests, lockfiles and CI files on {branch}…
        </>
      )}
      {state.phase === "done" && state.changes === 0 && (
        <>
          <CircleCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" /> No changes. {branch} still matches what corev saw.
        </>
      )}
      {state.phase === "done" && state.changes > 0 && (
        <>
          <CircleDot className="size-3.5 text-amber-600 dark:text-amber-400" />
          <span className="text-foreground">
            {state.changes} {state.changes === 1 ? "change" : "changes"} on {branch}
          </span>
          {reviewHref && (
            <a href={reviewHref} className="font-medium text-primary underline-offset-4 hover:underline">
              Review {state.changes === 1 ? "it" : "them"}
            </a>
          )}
        </>
      )}
    </p>
  );
}

/** Visible lock line: a lock always says who set it, not only in a tooltip. */
export function LockNote({ lock, children, className }: { lock: PolicyLock; children?: ReactNode; className?: string }) {
  return (
    <p className={cn("flex items-start gap-1.5 text-xs text-muted-foreground", className)}>
      <Lock className="mt-0.5 size-3.5 shrink-0" />
      <span>
        {children} Locked by {lock.layer} · set by {lock.by}.
      </span>
    </p>
  );
}

/** A setting a person changed. corev never changes it without asking. */
export function EditedBadge({ by, when }: { by: string; when: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" tabIndex={0} className="gap-1 text-muted-foreground">
          <UserPen /> Edited by {by}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">
        {by === "you" ? "You" : by} changed this {when}. corev won't change it again without asking.
      </TooltipContent>
    </Tooltip>
  );
}
