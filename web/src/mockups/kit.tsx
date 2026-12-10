// Small building blocks shared by the mockup screens. All built from shadcn parts.
import { cn } from "cn";
import { Lock } from "lucide-react";
import type { ReactNode } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type HostId, hostMeta, type RunState, type Severity } from "./data";

export function PageHeader({ title, description, actions, children }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h1 className="font-heading text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>
          {description && <p className="max-w-2xl text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

const severityClass: Record<Severity, string> = {
  critical: "bg-destructive/10 text-destructive dark:bg-destructive/20",
  major: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  minor: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  nit: "bg-muted text-muted-foreground",
};

export function SeverityBadge({ severity, className }: { severity: Severity; className?: string }) {
  return <Badge className={cn("capitalize", severityClass[severity], className)}>{severity}</Badge>;
}

export function severityDot(severity: Severity) {
  return { critical: "bg-destructive", major: "bg-amber-500", minor: "bg-sky-500", nit: "bg-muted-foreground/50" }[severity];
}

/** A small monogram tile. Brand logos aren't in lucide, so hosts and apps get initials. */
export function Monogram({ text, className, size = "default" }: { text: string; className?: string; size?: "sm" | "default" | "lg" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md border bg-muted font-mono font-semibold text-foreground/80",
        size === "sm" && "size-5 text-[9px]",
        size === "default" && "size-7 text-[10px]",
        size === "lg" && "size-10 text-xs",
        className,
      )}
    >
      {text}
    </span>
  );
}

export function HostTile({ host, size }: { host: HostId; size?: "sm" | "default" | "lg" }) {
  return <Monogram text={hostMeta[host].short} size={size} />;
}

export function StatusDot({ status, className }: { status: "ok" | "error" | "untested" | "warn"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        status === "ok" && "bg-emerald-500",
        status === "error" && "bg-destructive",
        status === "warn" && "bg-amber-500",
        status === "untested" && "bg-muted-foreground/40",
        className,
      )}
    />
  );
}

export function RunStateBadge({ state }: { state: RunState }) {
  const map: Record<RunState, string> = {
    queued: "bg-muted text-muted-foreground",
    waiting: "bg-muted text-muted-foreground",
    running: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
    done: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    failed: "bg-destructive/10 text-destructive dark:bg-destructive/20",
  };
  return <Badge className={cn("capitalize", map[state])}>{state}</Badge>;
}

export function PersonAvatar({ initials, className }: { initials: string; className?: string }) {
  return (
    <Avatar className={cn("size-7", className)}>
      <AvatarFallback className="text-[10px] font-medium">{initials}</AvatarFallback>
    </Avatar>
  );
}

/**
 * Wraps a control that a policy locked: it stays visible but disabled,
 * and the tooltip names the layer (and who set it).
 */
export function Locked({ layer, by, children, className }: { layer: string; by?: string; children: ReactNode; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className={cn("inline-flex cursor-not-allowed items-center gap-1.5", className)}>
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        Locked by {layer}
        {by ? ` · set by ${by}` : ""}
      </TooltipContent>
    </Tooltip>
  );
}

export function LockBadge({ layer, by }: { layer: string; by?: string }) {
  return (
    <Locked layer={layer} by={by}>
      <Badge variant="outline" className="gap-1 text-muted-foreground">
        <Lock /> Locked
      </Badge>
    </Locked>
  );
}

export function Meter({ value, max, className }: { value: number; max: number; className?: string }) {
  const pct = Math.min(100, Math.round((value / max) * 100));
  return (
    <div className={cn("h-2 w-full overflow-hidden rounded-full bg-muted", className)} role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}>
      <div className={cn("h-full rounded-full", pct >= 100 ? "bg-destructive" : pct >= 80 ? "bg-amber-500" : "bg-primary")} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Kv({ k, children }: { k: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <span className="text-muted-foreground">{k}</span>
      <span className="min-w-0 truncate text-right font-medium">{children}</span>
    </div>
  );
}

export function Code({ children, className }: { children: ReactNode; className?: string }) {
  return <code className={cn("rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]", className)}>{children}</code>;
}
