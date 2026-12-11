// Data hooks shared by the Models, Git hosts and Settings pages.
import type { IdentityResponse, ResolvedSetting, WorkspaceSettings } from "@shared/connections";
import { useParams } from "@tanstack/react-router";
import { api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";

export const useWs = () => useParams({ from: "/w/$ws" }).ws;

/** The workspace's settings (no secrets). */
export const useSettings = (ws: string) => useWsQuery<WorkspaceSettings>(ws, "", { key: ["settings"] });
export const useIdentity = (ws: string) => useWsQuery<IdentityResponse>(ws, "/identity", { key: ["identity"], staleTime: 60_000 });
export const usePolicy = (ws: string) => useWsQuery<Record<string, ResolvedSetting>>(ws, "/policy", { key: ["policy"] });

/** PATCH /api/w/:ws with the usual invalidations. */
export function useSaveSettings(ws: string, success: string | false = "Saved") {
  return useWsMutation(ws, (patch: object) => api<WorkspaceSettings>(wsPath(ws), { method: "PATCH", body: patch }), {
    invalidate: [["settings"], ["identity"], ["lists"], ["list"]],
    success: success || undefined,
  });
}

/** PUT a tenant-layer policy value (null clears it). */
export function useSetPolicy(ws: string) {
  return useWsMutation(ws, (v: { key: string; value: unknown }) => api(wsPath(ws, "/policy"), { method: "PUT", body: { layer: "tenant", key: v.key, value: v.value } }), { invalidate: [["policy"]] });
}
