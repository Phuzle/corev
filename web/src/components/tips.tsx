// Help that opens on hover, focus and tap: an icon with a tooltip, and the "?" next to a title.
import { CircleQuestionMark } from "lucide-react";
import { type MouseEvent, type ReactNode, useState } from "react";
import { cn } from "cn";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** An icon or short text whose meaning is in its tooltip. Opens on hover, focus and tap. */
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
      <TooltipContent className="max-w-64 break-words">{label}</TooltipContent>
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
