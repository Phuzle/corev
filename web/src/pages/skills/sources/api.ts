// Data for third-party skill sources: the workspace's sources, what they offer, installs and updates.
import type { ResolvedSetting } from "@shared/governance";
import type { GitAccount, InstallInfo, SourceOffers, SourcesPolicy, SourceView, UpdateView } from "@shared/skill-sources";
import { useMeta } from "@/app/meta";
import { useCan } from "@/lib/can";
import { useWsQuery } from "@/lib/client";

export const useSources = (ws: string) => useWsQuery<{ sources: SourceView[] }>(ws, "/skill-sources", { key: ["skill-sources"] });
export const useOffers = (ws: string) => useWsQuery<{ sources: SourceOffers[] }>(ws, "/skill-sources/offers", { key: ["skill-sources", "offers"] });
export const useAccounts = (ws: string, enabled = true) => useWsQuery<{ accounts: GitAccount[] }>(ws, "/skill-sources/accounts", { key: ["skill-sources", "accounts"], enabled });
export const useInstalls = (ws: string) => useWsQuery<{ installs: InstallInfo[] }>(ws, "/skill-installs", { key: ["skill-installs"] });
export const useUpdates = (ws: string) => useWsQuery<{ updates: UpdateView[] }>(ws, "/skill-updates", { key: ["skill-updates"] });

/** Everything a write here can change. */
export const SOURCE_AREAS = [["skill-sources"], ["skill-installs"], ["skill-updates"], ["skills"]];

/** The two policies the Sources view shows, and who may change them. */
export function useSourcePolicy(ws: string) {
  const q = useWsQuery<Record<string, ResolvedSetting>>(ws, "/policy", { key: ["policy"] });
  const meta = useMeta();
  const can = useCan(ws);
  const sources = q.data?.["skills.sources"];
  const approval = q.data?.["skills.require_approval"];
  return {
    loading: q.isLoading,
    error: q.error,
    policy: (sources?.value as SourcesPolicy | undefined) ?? "any",
    lockedBy: sources?.locked_by && sources.locked_by.layer !== "tenant" ? sources.locked_by : undefined,
    requireApproval: approval?.value === true,
    approvalLockedBy: approval?.locked_by && approval.locked_by.layer !== "tenant" ? approval.locked_by : undefined,
    canManage: can("policy.manage"),
    enterprise: meta?.edition === "enterprise",
    instanceAdmin: !!meta?.me?.instance_admin,
    orgName: meta?.workspaces.find((w) => w.id === ws)?.name ?? ws,
  };
}

/** A pin as people read it: a short commit, or the first and last of a sha256. */
export function shortPin(pin: string | null | undefined) {
  if (!pin) return null;
  const m = pin.match(/^sha256:([0-9a-f]{64})$/);
  if (m) return `sha256 ${m[1]!.slice(0, 4)}…${m[1]!.slice(-4)}`;
  return /^[0-9a-f]{40}$/.test(pin) ? pin.slice(0, 7) : pin;
}
