// Cards or table, for any collection (rules: Data views), and the floating bar for acting on a selection.
import { LayoutGrid, Rows3, X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ViewMode } from "./use-view-mode";

export function ViewToggle({ value, onChange, className }: { value: ViewMode; onChange: (v: ViewMode) => void; className?: string }) {
  return (
    <ToggleGroup type="single" size="sm" variant="outline" value={value} onValueChange={(v) => v && onChange(v as ViewMode)} className={className}>
      <Tooltip>
        <TooltipTrigger asChild>
          <ToggleGroupItem value="cards" aria-label="Cards">
            <LayoutGrid />
          </ToggleGroupItem>
        </TooltipTrigger>
        <TooltipContent>Cards</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <ToggleGroupItem value="table" aria-label="Table">
            <Rows3 />
          </ToggleGroupItem>
        </TooltipTrigger>
        <TooltipContent>Table</TooltipContent>
      </Tooltip>
    </ToggleGroup>
  );
}

/** A responsive grid of cards. */
export function CardGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid gap-3 sm:grid-cols-2 2xl:grid-cols-3", className)}>{children}</div>;
}

/** Floats at the bottom of the page while rows are selected. Put the bulk actions in `children`. */
export function BulkBar({ count, onClear, children, noun = "selected" }: { count: number; onClear: () => void; children: ReactNode; noun?: string }) {
  if (count === 0) return null;
  return (
    <div
      role="toolbar"
      aria-label="Selection"
      className="sticky bottom-4 z-10 mx-auto mt-4 flex w-fit max-w-full flex-wrap items-center justify-center gap-2 rounded-full border bg-popover px-3 py-1.5 shadow-lg"
    >
      <span className="px-1 text-sm tabular-nums">
        {count} {noun}
      </span>
      {children}
      <Button size="icon" variant="ghost" className="size-7 rounded-full" onClick={onClear} aria-label="Clear the selection">
        <X />
      </Button>
    </div>
  );
}
