// Hooks and helpers for collection pages (rules: Data views); the components are in collection.tsx.
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { qk } from "@/lib/client";
import type { Column, SortState } from "./data-table";

/** Selected ids, kept to the rows in `ids` (what's shown now), so a filter or a delete never leaves a hidden row selected. */
export function useSelection(ids: string[]) {
  const [raw, setRaw] = useState<Set<string>>(() => new Set());
  const selected = useMemo(() => new Set(ids.filter((id) => raw.has(id))), [raw, ids]);
  const toggle = useCallback(
    (id: string, on: boolean) =>
      setRaw((s) => {
        const n = new Set(s);
        if (on) n.add(id);
        else n.delete(id);
        return n;
      }),
    [],
  );
  const clear = useCallback(() => setRaw(new Set()), []);
  return { selected, setSelected: setRaw, toggle, clear };
}

/** A multi-value filter in the address, comma-joined: `?host=github,gitlab`. */
export function useUrlList(key: string): [string[], (next: string[]) => void] {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const raw = search[key];
  const value = useMemo(() => (raw == null || raw === "" ? [] : Array.isArray(raw) ? raw.map(String) : String(raw).split(",").filter(Boolean)), [raw]);
  const set = useCallback(
    (next: string[]) => void navigate({ to: ".", search: (s: Record<string, unknown>) => ({ ...s, [key]: next.length ? next.join(",") : undefined }), replace: true } as never),
    [navigate, key],
  );
  return [value, set];
}

/** Clears several address filters at once (useUrlList's setters each navigate, so calling two in a row loses one). */
export function useClearUrl() {
  const navigate = useNavigate();
  return useCallback(
    (keys: string[]) => void navigate({ to: ".", search: (s: Record<string, unknown>) => Object.fromEntries(Object.entries(s).filter(([k]) => !keys.includes(k))), replace: true } as never),
    [navigate],
  );
}

/**
 * Runs one API call per selected item (each call is checked against its own rule in src/auth/methods.ts),
 * then toasts how many worked and refreshes `invalidate`. Resolves to the items that failed.
 */
export function useBulk(ws: string) {
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const run = useCallback(
    async <T,>(items: T[], fn: (item: T) => Promise<unknown>, opts: { done: (n: number) => string; invalidate?: unknown[][]; name?: (item: T) => string }) => {
      setPending(true);
      const res = await Promise.allSettled(items.map(fn));
      setPending(false);
      for (const k of opts.invalidate ?? []) void qc.invalidateQueries({ queryKey: qk(ws, ...k) });
      const failed = items.filter((_, i) => res[i]!.status === "rejected");
      const ok = items.length - failed.length;
      if (ok) toast.success(opts.done(ok));
      if (failed.length) {
        const first = res.find((r) => r.status === "rejected") as PromiseRejectedResult;
        const names = opts.name ? failed.slice(0, 3).map(opts.name).join(", ") + (failed.length > 3 ? "…" : "") : `${failed.length}`;
        toast.error(`${failed.length} failed: ${names}`, { description: first.reason instanceof Error ? first.reason.message : String(first.reason) });
      }
      return failed;
    },
    [qc, ws],
  );
  return { run, pending };
}

function compare(a: string | number | null | undefined, b: string | number | null | undefined) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

/** Rows in the order a column's header sorts them; cards use it so both views agree. Nulls go last both ways. */
export function sortRows<T>(rows: T[], columns: Column<T>[], sort: SortState | null | undefined): T[] {
  const col = sort && columns.find((c) => c.id === sort.id);
  if (!col?.sortValue) return rows;
  const get = col.sortValue;
  const flip = sort!.dir === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const va = get(a);
    const vb = get(b);
    return va == null || vb == null ? compare(va, vb) : flip * compare(va, vb);
  });
}

/** "3 repositories" / "1 repository". */
export const countOf = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Options' counts: how many rows have each value. */
export function countBy<T>(rows: T[], key: (r: T) => string | string[] | null | undefined) {
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = key(r);
    for (const v of Array.isArray(k) ? k : k == null ? [] : [k]) m.set(v, (m.get(v) ?? 0) + 1);
  }
  return m;
}
