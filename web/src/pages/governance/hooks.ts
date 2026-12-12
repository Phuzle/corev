// Data hooks and value helpers shared by the governance pages.

import type { AlertChannelType, PolicyEntry, PolicyRegistry, PolicyScopes, PolicyWrite, ResolvedSetting, SettingMeta } from "@shared/governance";
import { useParams } from "@tanstack/react-router";
import { api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";

export const useWs = () => useParams({ from: "/w/$ws" }).ws;

// ───────────────────────── data ─────────────────────────

export const useRegistry = (ws: string) => useWsQuery<PolicyRegistry>(ws, "/policies/registry", { key: ["policy", "registry"], staleTime: Infinity });
export const useScopes = (ws: string) => useWsQuery<PolicyScopes>(ws, "/policies/scopes", { key: ["policy", "scopes"] });

/** Every setting after every layer; with a repo, after its repo layer too. */
export const useResolved = (ws: string, repo?: string) =>
  useWsQuery<Record<string, ResolvedSetting>>(ws, repo ? `/policy?repo=${encodeURIComponent(repo)}` : "/policy", { key: repo ? ["policy", "repo", repo] : ["policy"] });

/** What one layer itself sets. */
export const useLayer = (ws: string, layer: "tenant" | "team" | "repo", scope = "", enabled = true) =>
  useWsQuery<Record<string, PolicyEntry>>(ws, layer === "tenant" ? "/policy/tenant" : `/policy/${layer}?scope=${encodeURIComponent(scope)}`, { key: ["policy", "layer", layer, scope], enabled });

export function usePolicyWrite(ws: string) {
  return useWsMutation(ws, (w: PolicyWrite) => api(wsPath(ws, "/policy"), { method: "PUT", body: w }), { invalidate: [["policy"], ["usage"]], silentError: true });
}

/**
 * One workspace-layer setting as the Limits page edits it: the value runs get,
 * whether a higher layer locked it, and a setter that keeps this layer's own lock.
 */
export function useTenantSetting(ws: string, key: string) {
  const resolved = useResolved(ws);
  const layer = useLayer(ws, "tenant");
  const write = usePolicyWrite(ws);
  const r = resolved.data?.[key];
  const entry = layer.data?.[key];
  const lockedAbove = r?.locked_by && r.locked_by.layer !== "tenant" ? r.locked_by : undefined;
  return {
    value: r?.value,
    entry,
    lockedAbove,
    loading: resolved.isLoading || layer.isLoading,
    pending: write.isPending,
    set: (value: unknown, opts?: { onSuccess?: () => void; onError?: (e: Error) => void }) =>
      write.mutate({ layer: "tenant", key, value, locked: entry?.locked ?? false }, opts),
  };
}

// ───────────────────────── values ─────────────────────────

const LAYER_WORD: Record<string, string> = { instance: "instance", tenant: "workspace", team: "team", repo: "repo", run: "run", default: "corev default" };
export const layerWord = (l: string) => LAYER_WORD[l] ?? l;

export function formatValue(def: SettingMeta | undefined, v: unknown): string {
  if (v === null || v === undefined) return def?.nullable ? "No limit" : "—";
  if (typeof v === "boolean") return v ? "On" : "Off";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "None";
  if (typeof v === "string") return v.trim() ? (v.length > 60 ? `${v.slice(0, 57)}…` : v) : "—";
  if (typeof v === "number") return v.toLocaleString();
  return String(v);
}

export const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);


export const plural = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString()} ${n === 1 ? word : many}`;

export const TYPE_LABEL: Record<AlertChannelType, string> = { email: "Email", webhook: "Webhook", slack: "Slack", teams: "Microsoft Teams", discord: "Discord", googlechat: "Google Chat", mattermost: "Mattermost" };
