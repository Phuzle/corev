// The visible state switch of a mockup screen (?state=…), tooltips that also open on tap,
// and the failed and no-access states these screens share.
import { CircleQuestionMark, FlaskConical, Hand, Lock, RotateCw, TriangleAlert } from "lucide-react";
import { type MouseEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useNav } from "./nav";

export interface MockOption<T extends string = string> {
  value: T;
  label: string;
  icon?: ReactNode;
}

/** The option named in the address, or the first one. */
export function useMockParam<T extends string>(options: readonly MockOption<T>[], param = "state"): T {
  const { params } = useNav();
  return options.find((o) => o.value === params[param])?.value ?? options[0]!.value;
}

/** Part of the mockup, not of the screen: switches ?state= (or another param). */
export function StateBar<T extends string>({ options, param = "state", label = "Mockup state", className }: { options: readonly MockOption<T>[]; param?: string; label?: string; className?: string }) {
  const { go, screen, params } = useNav();
  const value = useMockParam(options, param);
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-dashed px-3 py-2", className)}>
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <FlaskConical className="size-3.5" /> {label}
      </span>
      <ToggleGroup type="single" size="sm" variant="outline" spacing={1} value={value} onValueChange={(v) => v && go(screen, { ...params, [param]: v === options[0]!.value ? "" : v })} className="min-w-0 flex-wrap" aria-label={label}>
        {options.map((o) => (
          <ToggleGroupItem key={o.value} value={o.value} className="h-6 px-2 text-xs">
            {o.icon}
            {o.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** An icon, avatar or short text whose meaning is in its tooltip. Opens on hover, focus and tap. */
export function IconTip({ label, children, className, name }: { label: ReactNode; children: ReactNode; className?: string; /** Accessible name, when the label isn't plain text. */ name?: string }) {
  const [open, setOpen] = useState(false);
  // Radix closes a tooltip on click; preventDefault keeps it open so a tap shows it too.
  const show = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOpen(true);
  };
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button type="button" onClick={show} aria-label={name ?? (typeof label === "string" ? label : undefined)} className={cn("inline-flex min-h-6 min-w-6 shrink-0 cursor-help items-center justify-center gap-1 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50", className)}>
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{label}</TooltipContent>
    </Tooltip>
  );
}

/** The "?" next to a title or label. */
export function Hint({ children, about, className }: { children: ReactNode; about: string; className?: string }) {
  return (
    <IconTip label={children} name={`Help: ${about}`} className={cn("text-muted-foreground hover:text-foreground", className)}>
      <CircleQuestionMark className="size-3.5" />
    </IconTip>
  );
}

/** An icon button with its tooltip. `why` turns it off and says why instead. */
export function IconAction({ label, icon, onClick, why, className }: { label: string; icon: ReactNode; onClick: () => void; why?: string | null; className?: string }) {
  if (why)
    return (
      <IconTip label={why} name={`${label}: ${why}`} className={cn("size-7 cursor-not-allowed text-muted-foreground opacity-60 [&_svg]:size-4", className)}>
        {icon}
      </IconTip>
    );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={label} onClick={onClick} className={className}>
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function LoadFailed({ title, children, onRetry }: { title: string; children: ReactNode; onRetry?: () => void }) {
  const { go, screen, params } = useNav();
  return (
    <Alert variant="destructive">
      <TriangleAlert />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p>{children}</p>
        <Button size="sm" variant="outline" className="mt-3 text-foreground" onClick={onRetry ?? (() => go(screen, { ...params, state: "" }))}>
          <RotateCw /> Try again
        </Button>
      </AlertDescription>
    </Alert>
  );
}

export function NoAccess({ title, children, need, askable = true }: { title: string; children?: ReactNode; /** The missing permission. */ need?: string; askable?: boolean }) {
  const [asked, setAsked] = useState(false);
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Lock />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {children && <EmptyDescription>{children}</EmptyDescription>}
      </EmptyHeader>
      <EmptyContent>
        {need && (
          <Badge variant="outline" className="font-mono">
            <Lock /> {need}
          </Badge>
        )}
        {askable && (
          <Button variant="outline" size="sm" disabled={asked} onClick={() => (setAsked(true), toast.success("Asked your admins"))}>
            <Hand /> {asked ? "Asked" : "Ask an admin"}
          </Button>
        )}
      </EmptyContent>
    </Empty>
  );
}
