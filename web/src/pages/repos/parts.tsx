// Small parts for the Repositories page: stack chips, language bar, setup status.
import type { RepoLanguageShare, RepoSetupState, RepoTech } from "@shared/connections";
import { cn } from "cn";
import { CircleCheck, CircleDot, Database, FileCode2, Package, ScanSearch, UserPen } from "lucide-react";
import { type ReactElement, useMemo } from "react";
import { BrandIcon } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { brandOf, kindLabel, langLabel } from "./lib";

export function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function LangIcon({ id, className }: { id: string; className?: string }) {
  return <BrandIcon brand={brandOf(undefined, langLabel(id))} tone="mono" fallback={id === "sql" ? Database : FileCode2} className={className} />;
}

/** A compact chip: mark, name, version. Hover shows where it was detected. */
export function TechChip({ tech, tone = "mono" }: { tech: RepoTech; tone?: "color" | "mono" }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" tabIndex={0} className="h-6 gap-1.5 px-2 font-normal">
          <BrandIcon brand={brandOf(tech.brand, tech.label)} fallback={Package} tone={tone} className="size-3.5" />
          <span>{tech.label}</span>
          {tech.version && <span className="font-mono text-muted-foreground">{tech.version}</span>}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-72">
        <span className="block">{kindLabel(tech.kind)}</span>
        {tech.evidence.length > 0 && <span className="block opacity-80">Detected from {tech.evidence.join(", ")}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

const shareColor = ["bg-chart-1", "bg-chart-2", "bg-chart-3", "bg-chart-4", "bg-chart-5"];

/** Share bar plus a legend. Top five get chart colours; the rest share one muted segment. */
export function LanguageBar({ languages, total }: { languages: RepoLanguageShare[]; total: number }) {
  const rows = useMemo(() => {
    const bySize = languages.some((l) => l.byteShare !== undefined);
    return languages
      .map((l) => ({ ...l, pct: Math.round((bySize ? (l.byteShare ?? 0) : l.share) * 1000) / 10 }))
      .filter((l) => l.pct > 0 || l.files > 0)
      .sort((a, b) => b.pct - a.pct);
  }, [languages]);
  if (!rows.length) return <p className="text-xs text-muted-foreground">No source files with a known language.</p>;
  const other = rows.slice(5).reduce((s, l) => s + l.pct, 0);
  const label = rows.map((l) => `${langLabel(l.id)} ${l.pct}%`).join(", ");
  return (
    <div className="space-y-3">
      <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`Languages: ${label}`}>
        {rows.slice(0, 5).map((l, i) => (
          <div key={l.id} className={cn("h-full", shareColor[i])} style={{ width: `${l.pct}%` }} />
        ))}
        {other > 0 && <div className="h-full bg-muted-foreground/40" style={{ width: `${other}%` }} />}
      </div>
      <ul className="grid gap-x-8 gap-y-1.5 sm:grid-cols-2">
        {rows.slice(0, 8).map((l, i) => (
          <li key={l.id} className="flex min-w-0 items-center gap-2 text-sm">
            <span aria-hidden className={cn("size-2 shrink-0 rounded-full", shareColor[i] ?? "bg-muted-foreground/40")} />
            <LangIcon id={l.id} />
            <span className="min-w-0 flex-1 truncate">{langLabel(l.id)}</span>
            <span className="text-xs text-muted-foreground tabular-nums">{l.files.toLocaleString()} files</span>
            <span className="w-12 text-right font-medium tabular-nums">{l.pct}%</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Across {total.toLocaleString()} files on the base branch. Generated, vendored and lock files are skipped.</p>
    </div>
  );
}

/** Detected / suggestions waiting / not detected yet. */
export function SetupBadge({ state }: { state: RepoSetupState | null }) {
  if (!state)
    return (
      <Badge variant="outline" className="gap-1 text-muted-foreground">
        <ScanSearch /> Not detected
      </Badge>
    );
  if (state.pending.length)
    return (
      <Badge variant="outline" className="gap-1 border-amber-500/30 text-amber-700 dark:text-amber-400">
        <CircleDot /> {state.pending.length} {state.pending.length === 1 ? "suggestion" : "suggestions"}
      </Badge>
    );
  return (
    <Badge variant="outline" className="gap-1 border-emerald-500/30 text-emerald-700 dark:text-emerald-400">
      <CircleCheck /> Set up
    </Badge>
  );
}

export function EditedBadge() {
  return (
    <Tip label="A person changed this. corev won't change it again without asking.">
      <Badge variant="outline" tabIndex={0} className="gap-1 text-muted-foreground">
        <UserPen /> Edited
      </Badge>
    </Tip>
  );
}

