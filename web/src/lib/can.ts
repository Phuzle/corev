// What the signed-in person may do in an org, for hiding or disabling actions.
// Personal: everything (the person at this computer). Enterprise: their role's
// permissions and their teams' repos, from GET /api/w/:ws/access. The server checks
// every call anyway; this only keeps the UI from offering what would be refused.
import type { MyAccess } from "@shared/orgs";
import { useMeta } from "@/app/meta";
import { useWsQuery } from "./client";

export type { MyAccess };

/** "github:acme/*" style glob over a repo key (same rules as src/auth/rbac.ts repoMatches). */
export function repoMatches(pattern: string, repo: string): boolean {
  const lit = (x: string) => x.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const esc = pattern
    .split("**")
    .map((part) =>
      part
        .split("*")
        .map((seg) => seg.split("?").map(lit).join("."))
        .join("[^/]*"),
    )
    .join(".*");
  return new RegExp(`^${esc}$`, "i").test(repo);
}

/** Pure check against an access record; null access = Personal (everything). */
export function canWith(access: MyAccess | null, perm: string, repo?: string): boolean {
  if (!access) return true;
  if (!access.perms.includes(perm)) return false;
  return !repo || !access.repos || access.repos.some((p) => repoMatches(p, repo));
}

/** The caller's access in this org (Enterprise only; undefined while loading or in Personal). */
export function useAccess(ws: string) {
  const meta = useMeta();
  const enterprise = meta?.edition === "enterprise";
  const q = useWsQuery<MyAccess>(ws, "/access", { enabled: enterprise, staleTime: 60_000, key: ["access"] });
  return { enterprise, access: enterprise ? (q.data ?? null) : null, loading: enterprise && q.isPending };
}

/**
 * `const can = useCan(ws); can("members.manage")`. While Enterprise access is loading
 * it answers false, so nothing flashes on and then off.
 */
export function useCan(ws: string) {
  const { enterprise, access, loading } = useAccess(ws);
  return (perm: string, repo?: string) => (enterprise ? !loading && !!access && canWith(access, perm, repo) : true);
}

/** Why an action is off, for its tooltip: which permission is missing, or the repo scope. */
export function missingReason(access: MyAccess | null, perm: string, repo?: string): string | null {
  if (canWith(access, perm, repo)) return null;
  if (access && !access.perms.includes(perm)) return `You need the ${perm} permission${access.role ? ` (your role: ${access.role})` : ""}`;
  return `${repo} isn't in your teams' repos`;
}
