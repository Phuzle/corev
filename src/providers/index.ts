import { checkScope, type Workspace } from "../config";
import { HttpError } from "../exec";
import { github, parseGitHubRef } from "./github";
import { gitlab, parseGitLabRef } from "./gitlab";
import { local, parseLocalRef } from "./local";
import type { Provider, ProviderId } from "./types";

export const providers: Record<ProviderId, Provider> = { github, gitlab, local };

/** Works out which provider a typed or pasted reference belongs to. */
export function resolveRef(w: Workspace, input: string): { provider: Provider; owner: string } {
  const s = input.trim();
  if (s.startsWith("local:") || /^(~|\/|[A-Za-z]:\\)/.test(s)) {
    if (!parseLocalRef(s)) throw new HttpError(400, "use an absolute path to a git repository");
    return { provider: local, owner: "" };
  }
  const gl = parseGitLabRef(s, w.gitlab.host);
  // A bare host/path!n or owner/repo#n: GitLab uses "!", GitHub uses "#".
  if (gl && (s.includes("/-/merge_requests/") || s.includes("!"))) return { provider: gitlab, owner: gl.project };
  const gh = parseGitHubRef(s, w.github.host);
  if (gh) return { provider: github, owner: gh.owner };
  throw new HttpError(400, "paste a PR or MR link, owner/repo#123 (GitHub), group/project!123 (GitLab), or a local repo path");
}

/** Fetches a change after checking the workspace may touch it. */
export async function fetchChange(w: Workspace, input: string) {
  const { provider, owner } = resolveRef(w, input);
  if (owner) checkScope(w, owner);
  return provider.fetch(w, input);
}
