// A table with sortable headers, row checkboxes and optional group rows. Every table in the app uses it
// (rules: Data views). Selection is controlled by the caller so a BulkBar can act on it.
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { cn } from "cn";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { sortRows } from "./use-collection";

export type SortDir = "asc" | "desc";
export interface SortState {
  id: string;
  dir: SortDir;
}

export interface Column<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Makes the header sortable. Strings sort with the locale, numbers numerically; null/undefined go last. */
  sortValue?: (row: T) => string | number | null | undefined;
  align?: "left" | "right";
  /** Hidden below this container width (Tailwind container-query prefix, e.g. "@3xl"). */
  hideBelow?: "@xl" | "@2xl" | "@3xl" | "@4xl" | "@5xl" | "@6xl";
  className?: string;
}

export interface DataTableProps<T> {
  rows: T[];
  columns: Column<T>[];
  rowId: (row: T) => string;
  /** Omit to hide the checkboxes. */
  selected?: Set<string>;
  onSelectedChange?: (next: Set<string>) => void;
  sort?: SortState | null;
  onSortChange?: (next: SortState | null) => void;
  defaultSort?: SortState | null;
  /** Rows are kept in sort order inside groups; groups come in the order they first appear. */
  groupBy?: (row: T) => string;
  onRowClick?: (row: T) => void;
  empty?: ReactNode;
  className?: string;
  /** Accessible name for the table. */
  label?: string;
  /** What a row is called, for its checkbox and (with onRowClick) the row itself: "acme/api". Defaults to its id. */
  rowLabel?: (row: T) => string;
}

const hidden: Record<NonNullable<Column<unknown>["hideBelow"]>, string> = {
  "@xl": "hidden @xl:table-cell",
  "@2xl": "hidden @2xl:table-cell",
  "@3xl": "hidden @3xl:table-cell",
  "@4xl": "hidden @4xl:table-cell",
  "@5xl": "hidden @5xl:table-cell",
  "@6xl": "hidden @6xl:table-cell",
};


/** asc → desc → off. */
function nextSort(cur: SortState | null | undefined, id: string): SortState | null {
  if (!cur || cur.id !== id) return { id, dir: "asc" };
  return cur.dir === "asc" ? { id, dir: "desc" } : null;
}

export function DataTable<T>({ rows, columns, rowId, selected, onSelectedChange, sort: sortProp, onSortChange, defaultSort = null, groupBy, onRowClick, empty, className, label, rowLabel }: DataTableProps<T>) {
  const [own, setOwn] = useState<SortState | null>(defaultSort);
  const sort = sortProp === undefined ? own : sortProp;
  const setSort = (s: SortState | null) => (onSortChange ? onSortChange(s) : setOwn(s));

  const sorted = useMemo(() => sortRows(rows, columns, sort), [rows, columns, sort]);

  const groups = useMemo(() => {
    if (!groupBy) return [{ key: "", rows: sorted }];
    const m = new Map<string, T[]>();
    for (const r of sorted) {
      const k = groupBy(r);
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m].map(([key, rows]) => ({ key, rows }));
  }, [sorted, groupBy]);

  const selectable = !!selected && !!onSelectedChange;
  const ids = sorted.map(rowId);
  const picked = selectable ? ids.filter((id) => selected!.has(id)).length : 0;
  const all = picked > 0 && picked === ids.length;
  const toggleAll = (on: boolean) => {
    const next = new Set(selected);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onSelectedChange!(next);
  };
  const toggle = (id: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    onSelectedChange!(next);
  };
  const span = columns.length + (selectable ? 1 : 0);

  return (
    <div className={cn("@container", className)}>
      <Table aria-label={label}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {selectable && (
              <TableHead className="w-10 pr-0">
                <Checkbox checked={all ? true : picked > 0 ? "indeterminate" : false} onCheckedChange={(v) => toggleAll(v === true)} aria-label="Select all shown" disabled={ids.length === 0} />
              </TableHead>
            )}
            {columns.map((c) => {
              const on = sort?.id === c.id ? sort.dir : null;
              return (
                <TableHead
                  key={c.id}
                  className={cn(c.align === "right" && "text-right", c.hideBelow && hidden[c.hideBelow], c.className)}
                  aria-sort={on === "asc" ? "ascending" : on === "desc" ? "descending" : c.sortValue ? "none" : undefined}
                >
                  {c.sortValue ? (
                    <button
                      type="button"
                      onClick={() => setSort(nextSort(sort, c.id))}
                      className={cn(
                        "-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-muted hover:text-foreground",
                        on && "text-foreground",
                        c.align === "right" && "flex-row-reverse",
                      )}
                    >
                      {c.header}
                      {on === "asc" ? <ArrowUp className="size-3.5" /> : on === "desc" ? <ArrowDown className="size-3.5" /> : <ChevronsUpDown className="size-3.5 opacity-40" />}
                    </button>
                  ) : (
                    c.header
                  )}
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.length === 0 && (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={span} className="h-24 text-center text-muted-foreground">
                {empty ?? "Nothing to show."}
              </TableCell>
            </TableRow>
          )}
          {groups.map((g) => (
            <Fragment key={g.key}>
              {groupBy && (
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableCell colSpan={span} className="py-1.5 text-xs font-medium text-muted-foreground">
                    {g.key} <span className="font-normal">· {g.rows.length}</span>
                  </TableCell>
                </TableRow>
              )}
              {g.rows.map((r) => {
                const id = rowId(r);
                const on = selectable && selected!.has(id);
                const name = rowLabel?.(r) ?? id;
                return (
                  <TableRow
                    key={id}
                    data-state={on ? "selected" : undefined}
                    className={cn(onRowClick && "cursor-pointer focus-visible:bg-muted/50 focus-visible:outline-none")}
                    onClick={onRowClick ? () => onRowClick(r) : undefined}
                    tabIndex={onRowClick ? 0 : undefined}
                    aria-label={onRowClick ? `Open ${name}` : undefined}
                    onKeyDown={
                      onRowClick
                        ? (e) => {
                            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                              e.preventDefault();
                              onRowClick(r);
                            }
                          }
                        : undefined
                    }
                  >
                    {selectable && (
                      <TableCell className="w-10 pr-0" onClick={(e) => e.stopPropagation()}>
                        <Checkbox checked={on} onCheckedChange={(v) => toggle(id, v === true)} aria-label={`Select ${name}`} />
                      </TableCell>
                    )}
                    {columns.map((c) => (
                      <TableCell key={c.id} className={cn(c.align === "right" && "text-right", c.hideBelow && hidden[c.hideBelow], c.className)}>
                        {c.cell(r)}
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })}
            </Fragment>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
