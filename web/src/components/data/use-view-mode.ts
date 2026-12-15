import { useCallback, useState } from "react";

export type ViewMode = "cards" | "table";

/** The chosen layout for one collection, remembered in this browser per `key`. */
export function useViewMode(key: string, fallback: ViewMode = "table"): [ViewMode, (v: ViewMode) => void] {
  const storageKey = `corev-view:${key}`;
  const [mode, setMode] = useState<ViewMode>(() => {
    try {
      const v = localStorage.getItem(storageKey);
      return v === "cards" || v === "table" ? v : fallback;
    } catch {
      return fallback;
    }
  });
  const set = useCallback(
    (v: ViewMode) => {
      setMode(v);
      try {
        localStorage.setItem(storageKey, v);
      } catch {
        // private mode: keep it for this page only
      }
    },
    [storageKey],
  );
  return [mode, set];
}

/** Multi-value filters in the address: `?repo=a,b`. Empty values are dropped. */
export const listParam = (params: Record<string, string | undefined>, k: string) => (params[k] ? params[k]!.split(",").filter(Boolean) : []);
export const joinParam = (v: string[]) => v.join(",");

/** Sorts rows on a selection: the ids that are in `selected`, in row order. */
export function selectedRows<T>(rows: T[], selected: Set<string>, id: (r: T) => string) {
  return rows.filter((r) => selected.has(id(r)));
}
