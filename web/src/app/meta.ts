import { queryOptions, useQuery } from "@tanstack/react-query";
import type { BlockedOrg } from "@shared/signin";
import { api } from "@/lib/client";

export interface Meta {
  version: string;
  edition: "personal" | "enterprise";
  copyright: string;
  /** corev's site, with the docs under /docs/. */
  site_url: string;
  tenant_word: string;
  config_dir: string | null;
  vault: { mode: "env" | "passphrase" | "file"; locked: boolean; passphrase: boolean; signed_in: boolean };
  anthropic_models: string[];
  efforts: string[];
  workspaces: { id: string; name: string; host_credentials: boolean }[];
  /** Enterprise: who is signed in (null in Personal, or before signing in). */
  me?: {
    id: string;
    name: string;
    email: string | null;
    kind: string;
    instance_admin: boolean;
    method?: string;
    /** Orgs the person belongs to but can't open from here (left out of `workspaces`). */
    blocked_orgs?: BlockedOrg[];
  } | null;
}

export const metaQuery = queryOptions({ queryKey: ["meta"], queryFn: () => api<Meta>("/api/meta"), staleTime: 30_000 });

export const useMeta = () => useQuery(metaQuery).data;

const LAST = "corev.ws";
export const lastWorkspace = () => {
  try {
    return localStorage.getItem(LAST);
  } catch {
    return null;
  }
};
export const rememberWorkspace = (id: string) => {
  try {
    localStorage.setItem(LAST, id);
  } catch {}
};

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";
