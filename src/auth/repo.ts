import type { Workspace } from "../config";
import { resolveHostRef } from "../hosts";
import { parseGitHubRef } from "../providers/github";
import { parseGitLabRef } from "../providers/gitlab";
import { repoIdOf } from "../providers/host";
import { resolveRef } from "../providers";
import { parseLocalRef } from "../providers/local";

// The repo key a team scope matches ("github:acme/web", "gitlab:group/project",
// "gitea:codeberg.org/acme/widgets", "local:/abs/path"), from a ref before anything
// is fetched. The same key as `repoKey(change)` in src/engine/setup.ts once fetched.

export function refRepoKey(w: Workspace, ref: string): string {
  const s = ref.trim();
  const { provider } = resolveRef(w, s);
  switch (provider.id) {
    case "local":
      return `local:${parseLocalRef(s)?.path ?? s}`;
    case "github": {
      const r = parseGitHubRef(s, w.github.host)!;
      return `github:${r.owner}/${r.repo}`;
    }
    case "gitlab":
      return `gitlab:${parseGitLabRef(s, w.gitlab.host)!.project}`;
    default: {
      const h = resolveHostRef(s);
      return `${provider.id}:${h ? repoIdOf(h.ref.ref) : s}`;
    }
  }
}

/** The key of a stored change (provider + repo as the change names it). */
export const changeRepoKey = (c: { provider: string; repo: string; ref: string }) =>
  c.provider === "local" ? `local:${parseLocalRef(c.ref)?.path ?? c.repo}` : `${c.provider}:${c.repo}`;
