import { useEffect, useSyncExternalStore } from "react";

// A page can name its last breadcrumb (e.g. "acme/payments#482") once its data loads.
let current: string | null = null;
const listeners = new Set<() => void>();
const set = (v: string | null) => {
  current = v;
  for (const l of listeners) l();
};

export function useCrumb(label: string | null | undefined) {
  useEffect(() => {
    set(label ?? null);
    return () => set(null);
  }, [label]);
}

export const usePageCrumb = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
