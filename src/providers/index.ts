import { checkScope, type Workspace } from "../config";
import { HttpError } from "../exec";
import { HOSTS, hostProviderFor, isV2Kind, resolveHostRef, resolveHostRepo } from "../hosts";
import { github, parseGitHubRef } from "./github";
import { gitlab, parseGitLabRef } from "./gitlab";
import { local, parseLocalRef, repoRoot } from "./local";
import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { EDITION } from "../edition";
import { inWorker, policy } from "../worker/context";
import type { ChangeComment, CheckRun, OpenChange, Provider, ProviderId, WebhookEvent } from "./types";

/** The v1 providers (workspace-configured). v2 hosts (host.ts) are per account: see providerFor. */
export const providers: Record<Extract<ProviderId, "github" | "gitlab" | "local">, Provider> = { github, gitlab, local };

/** Works out which provider a typed or pasted reference belongs to. */
export function resolveRef(w: Workspace, input: string): { provider: Provider; owner: string } {
  const s = input.trim();
  if (s.startsWith("local:") || /^(~|\/|[A-Za-z]:\\)/.test(s)) {
    if (!parseLocalRef(s)) throw new HttpError(400, "use an absolute path to a git repository");
    return { provider: local, owner: "" };
  }
  // Gitea / Forgejo, Bitbucket and Azure DevOps first: their links are unambiguous, and their
  // short forms (host/owner/repo#n) only match known hosts or a saved account's host.
  const v2 = resolveHostRef(s);
  if (v2) return { provider: v2.provider, owner: v2.ref.owner };
  const gl = parseGitLabRef(s, w.gitlab.host);
  // A bare host/path!n or owner/repo#n: GitLab uses "!", GitHub uses "#".
  if (gl && (s.includes("/-/merge_requests/") || s.includes("!"))) return { provider: gitlab, owner: gl.project };
  const gh = parseGitHubRef(s, w.github.host);
  if (gh) return { provider: github, owner: gh.owner };
  throw new HttpError(400, "paste a PR or MR link (GitHub, GitLab, Gitea/Forgejo, Bitbucket, Azure DevOps), owner/repo#123 (GitHub), group/project!123 (GitLab), or a local repo path");
}

/** The provider that posts for a stored change: v1 by id, a v2 host bound to the account for the change's host. */
export function providerFor(id: ProviderId, ref: string): Provider | undefined {
  return isV2Kind(id) ? hostProviderFor(id, ref) : v1(id);
}

/** Fetches a change after checking the workspace may touch it. */
export async function fetchChange(w: Workspace, input: string) {
  const { provider, owner } = resolveRef(w, input);
  if (owner) checkScope(w, owner);
  if (provider === local) await checkLocalRepo(w, parseLocalRef(input.trim())!.path);
  return provider.fetch(w, input);
}

/**
 * A local repo must be one this workspace added. Both sides are resolved with
 * realpath, so `..` and symlinks can't reach a repo outside the list.
 */
export async function checkLocalRepo(w: Workspace, path: string) {
  await checkLocalAllowed(path);
  const root = real(await repoRoot(path));
  if (root) await checkLocalAllowed(root);
  const allowed = w.local_repos.map(real).filter(Boolean);
  if (!root || !allowed.includes(root)) throw new HttpError(403, `${path} isn't one of this workspace's local repos: add it in Settings → Local first`);
}

// ---- M5 dispatch. Triggers and CI call these, never a provider directly, so v2 hosts
// (Gitea, Bitbucket, Azure DevOps) can join here without touching their callers.

function v1(id: ProviderId): Provider | undefined {
  return (providers as Record<string, Provider>)[id];
}

/** A v2 repo is named with its host ("codeberg.org/acme/widgets"); the workspace's org scope applies to its owner. */
function v2Repo(w: Workspace, kind: "gitea" | "bitbucket" | "azure", repo: string): Provider {
  const { ref, provider } = resolveHostRepo(kind, repo);
  checkScope(w, ref.owner);
  return provider;
}

function unsupported(id: string, what: string): never {
  throw new HttpError(501, `${id} can't ${what} yet`);
}

/** Open PRs/MRs of a repo ("owner/repo"), for polling. */
export async function openChanges(w: Workspace, provider: ProviderId, repo: string, opts?: { etag?: string }): Promise<{ items: OpenChange[]; etag?: string; notModified?: boolean }> {
  const p = isV2Kind(provider) ? v2Repo(w, provider, repo) : v1(provider);
  return p?.open ? p.open(w, repo, opts) : unsupported(provider, "list open changes");
}

/** Comments on a change since an ISO time, oldest first. */
export async function changeComments(w: Workspace, ref: string, since: string): Promise<ChangeComment[]> {
  const { provider } = resolveRef(w, ref);
  return provider.comments ? provider.comments(w, ref, since) : unsupported(provider.id, "read comments");
}

/** A reply under one of corev's own comments. */
export async function replyTo(w: Workspace, ref: string, commentId: string, body: string): Promise<{ url: string | null }> {
  const { provider } = resolveRef(w, ref);
  return provider.reply ? provider.reply(w, ref, commentId, body) : unsupported(provider.id, "reply to comments");
}

/** CI checks on a commit of a change. */
export async function changeChecks(w: Workspace, ref: string, sha: string): Promise<CheckRun[]> {
  const { provider } = resolveRef(w, ref);
  return provider.checks ? provider.checks(w, ref, sha) : unsupported(provider.id, "read CI checks");
}

/** The tail of a failed check's log. */
export async function checkLog(w: Workspace, ref: string, checkId: string, maxBytes?: number): Promise<string | null> {
  const { provider } = resolveRef(w, ref);
  return provider.checkLog ? provider.checkLog(w, ref, checkId, maxBytes) : unsupported(provider.id, "read CI logs");
}

/** Check results on a branch's latest commits, newest first. */
export async function branchChecks(w: Workspace, provider: ProviderId, repo: string, branch: string, commits: number): Promise<{ sha: string; checks: CheckRun[] }[]> {
  const p = isV2Kind(provider) ? v2Repo(w, provider, repo) : v1(provider);
  return p?.branchChecks ? p.branchChecks(w, repo, branch, commits) : unsupported(provider, "read branch CI history");
}

/** Verifies and maps a webhook delivery for a provider; throws on a bad signature. */
export function parseWebhook(provider: ProviderId, headers: Record<string, string>, body: string, secret: string): WebhookEvent | null {
  const p = isV2Kind(provider) ? HOSTS[provider] : v1(provider);
  return p?.parseWebhook ? p.parseWebhook(headers, body, secret) : unsupported(provider, "receive webhooks");
}

// native: on Windows it also expands 8.3 short names (RUNNER~1), as git prints the long ones.
const real = (p: string) => {
  try {
    return realpathSync.native(p);
  } catch {
    return null;
  }
};

/**
 * Enterprise: a local repo must sit under a folder an instance admin listed in repos.local_paths
 * (none: local repos are off), so an org member can't read any repo the server's user can.
 * Checked before anything touches the path, with the same answer whether it exists or not.
 * Personal: any path.
 */
export async function checkLocalAllowed(path: string): Promise<void> {
  if (EDITION !== "enterprise") return;
  const listed = inWorker() ? await policy<string[]>("repos.local_paths") : [];
  const folders = listed.filter((f) => isAbsolute(f)).map((f) => real(f) ?? resolve(f));
  if (!folders.length) throw new HttpError(403, "local repos are off on this server: an instance admin can allow folders for them (Local repo folders, repos.local_paths)");
  const p = real(path) ?? resolve(path);
  const inside = folders.some((f) => {
    const rel = relative(f, p);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  });
  if (!inside) throw new HttpError(403, `${path} isn't under a folder this server allows for local repos`);
}
