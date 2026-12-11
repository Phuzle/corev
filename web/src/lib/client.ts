// The real app's API client. Payload types come from @shared/api, which the
// server's types are checked against (test/shared/api.test.ts).
import { type QueryKey, useMutation, type UseMutationOptions, useQuery, useQueryClient, type UseQueryOptions } from "@tanstack/react-query";
import { toast } from "sonner";

export * from "@shared/api";

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Fetches JSON. Writes send `X-Corev: 1`, which the server requires (CSRF). */
export async function api<T = unknown>(path: string, init?: { method?: Method; body?: unknown; text?: boolean; signal?: AbortSignal }): Promise<T> {
  const method = init?.method ?? (init?.body !== undefined ? "POST" : "GET");
  const res = await fetch(path, {
    method,
    signal: init?.signal,
    headers: method === "GET" ? undefined : { "Content-Type": "application/json", "X-Corev": "1" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = ((await res.json()) as { error?: string }).error ?? msg;
    } catch {}
    // Locked, or the session ran out: the gate shows the unlock screen.
    if (res.status === 401 || res.status === 423) dispatchEvent(new Event("corev:locked"));
    throw new ApiError(res.status, msg);
  }
  if (res.status === 204) return undefined as T;
  return (init?.text ? res.text() : res.json()) as Promise<T>;
}

/** `/api/w/<ws><path>` */
export const wsPath = (ws: string, path = "") => `/api/w/${encodeURIComponent(ws)}${path}`;

/**
 * Query keys: everything for a workspace starts with ["w", ws, area], so an
 * event or a mutation can invalidate one area (or the whole workspace).
 */
export const qk = (ws: string, ...rest: unknown[]): QueryKey => ["w", ws, ...rest];

/** GET a workspace path. `key` defaults to the path split on "/". */
export function useWsQuery<T>(ws: string, path: string, opts?: Omit<UseQueryOptions<T>, "queryKey" | "queryFn"> & { key?: unknown[] }) {
  const { key, ...rest } = opts ?? {};
  return useQuery<T>({
    queryKey: qk(ws, ...(key ?? path.split("/").filter(Boolean))),
    queryFn: ({ signal }) => api<T>(wsPath(ws, path), { signal }),
    ...rest,
  });
}

/**
 * A write with the usual handling: on success it invalidates `invalidate`
 * (areas under this workspace) and toasts `success`; errors toast the server's message.
 */
export function useWsMutation<TVars = void, TOut = unknown>(
  ws: string,
  fn: (vars: TVars) => Promise<TOut>,
  opts?: { invalidate?: unknown[][]; success?: string | ((out: TOut, vars: TVars) => string); silentError?: boolean } & Omit<UseMutationOptions<TOut, Error, TVars>, "mutationFn">,
) {
  const qc = useQueryClient();
  const { invalidate, success, silentError, onSuccess, onError, ...rest } = opts ?? {};
  return useMutation<TOut, Error, TVars>({
    mutationFn: fn,
    ...rest,
    onSuccess: (out, vars, ctx, m) => {
      for (const k of invalidate ?? []) void qc.invalidateQueries({ queryKey: qk(ws, ...k) });
      if (success) toast.success(typeof success === "function" ? success(out, vars) : success);
      return onSuccess?.(out, vars, ctx, m);
    },
    onError: (err, vars, ctx, m) => {
      if (!silentError) toast.error(err.message);
      return onError?.(err, vars, ctx, m);
    },
  });
}

export function ago(t: number | string) {
  const s = (Date.now() - new Date(t).getTime()) / 1000;
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d ago`;
  return new Date(t).toLocaleDateString();
}

export const fmtTokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
export const fmtUsd = (n: number) => (n < 0.01 && n > 0 ? "<$0.01" : `$${n.toFixed(2)}`);
export const fmtMs = (ms: number) => (ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);

/** "owner/repo#12" from a ref; local refs show the folder and mode. */
export function shortRef(ref: string) {
  if (ref.startsWith("local:")) {
    const [p, mode = ""] = ref.slice(6).split("::");
    return `${p.split(/[\\/]/).pop()} · ${mode.startsWith("branch") ? "branch" : "uncommitted"}`;
  }
  return ref.replace(/^https?:\/\//, "").replace(/^(github|gitlab)\.com\//, "").replace(/\/(pull|-\/merge_requests)\//, "#");
}
