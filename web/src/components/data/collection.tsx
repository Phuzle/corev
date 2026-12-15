// Components every collection page shares besides the table (rules: Data views): sorting cards like the
// table, a card's checkbox, and the confirm step for destructive bulk actions. Hooks: use-collection.ts.
import { ArrowDown, ArrowUp } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Column, SortState } from "./data-table";

/** For the cards view: pick one of the table's sortable columns and a direction. */
export function SortSelect<T>({ columns, sort, onSortChange, className }: { columns: Column<T>[]; sort: SortState | null; onSortChange: (s: SortState | null) => void; className?: string }) {
  const sortable = columns.filter((c) => c.sortValue);
  const label = (c: Column<T>) => (typeof c.header === "string" ? c.header : c.id);
  const dir = sort?.dir ?? "asc";
  return (
    <div className={cn("flex items-center", className)}>
      <Select value={sort?.id ?? ""} onValueChange={(id) => onSortChange({ id, dir })}>
        <SelectTrigger size="sm" className="w-36 rounded-r-none" aria-label="Sort by">
          <SelectValue placeholder="Sort" />
        </SelectTrigger>
        <SelectContent>
          {sortable.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {label(c)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        size="icon"
        variant="outline"
        className="size-8 rounded-l-none border-l-0"
        disabled={!sort}
        onClick={() => sort && onSortChange({ ...sort, dir: dir === "asc" ? "desc" : "asc" })}
        aria-label={dir === "asc" ? "Ascending, switch to descending" : "Descending, switch to ascending"}
      >
        {dir === "asc" ? <ArrowUp /> : <ArrowDown />}
      </Button>
    </div>
  );
}

/** The checkbox in a card's corner, for picking it like a table row. */
export function CardCheck({ checked, onChange, label, className }: { checked: boolean; onChange: (on: boolean) => void; label: string; className?: string }) {
  return <Checkbox checked={checked} onCheckedChange={(v) => onChange(v === true)} aria-label={`Select ${label}`} className={cn("relative z-10 bg-background", className)} onClick={(e) => e.stopPropagation()} />;
}

/** A confirm step for a destructive bulk action. Render it with `open` set while the action waits. */
export function ConfirmBulk({
  open,
  onOpenChange,
  title,
  children,
  confirm,
  onConfirm,
  destructive = true,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: ReactNode;
  children?: ReactNode;
  confirm: string;
  onConfirm: () => void;
  destructive?: boolean;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {children && <AlertDialogDescription asChild={typeof children !== "string"}>{typeof children === "string" ? children : <div>{children}</div>}</AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={destructive ? "destructive" : "default"} onClick={onConfirm}>
            {confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

