import { EDITION } from "../edition";
import type { TriggerHost } from "../shared/triggers";

// PR comment commands and who may run them.

export type CommandGroup = "quick" | "standard" | "deep";

/**
 * `@corev review`, `@corev review quick|standard|deep`, on a line of its own
 * (quoted lines don't count, so replying to someone's command doesn't repeat it).
 * Returns null when the comment holds no command.
 */
export function parseCommand(body: string): { group?: CommandGroup } | null {
  for (const raw of body.split(/\r?\n/).slice(0, 200)) {
    const line = raw.trim();
    if (line.startsWith(">")) continue;
    const m = /^@corev\s+review(?:\s+(quick|standard|deep))?[\s.!]*$/i.exec(line);
    if (m) return m[1] ? { group: m[1].toLowerCase() as CommandGroup } : {};
  }
  return null;
}

/** Ref → its host and repo: `github.com/acme/app#4` → acme/app, `gitlab.com/g/p!7` → g/p. */
export function repoOfRef(ref: string): { host: string; repo: string } | null {
  const m = /^(?:https?:\/\/)?([^/]+)\/(.+?)(?:#|!)\d+$/.exec(ref.trim());
  return m ? { host: m[1], repo: m[2] } : null;
}

/** Is `ref` a change in `repo`? v2 hosts name repos with their host ("codeberg.org/acme/app"); GitHub and GitLab don't. */
export function refInRepo(ref: string, repo: string): boolean {
  const r = repoOfRef(ref);
  if (!r) return false;
  const want = repo.toLowerCase();
  return r.repo.toLowerCase() === want || `${r.host}/${r.repo}`.toLowerCase() === want;
}

export interface HostUser {
  provider: TriggerHost;
  login: string;
}

/**
 * Enterprise sets this (src/auth/hosts.ts): map the host login to a member through
 * their sign-in identities and answer `can(member, "review.run", repo)`. In Personal
 * the workspace's allowlist decides.
 */
export let canRunHook: ((who: HostUser, repo?: string) => boolean) | null = null;
export const setCanRunHook = (fn: typeof canRunHook) => {
  canRunHook = fn;
};

/** May this host user start a review with a comment command? */
export function canRun(who: HostUser, allow: string[], repo?: string): boolean {
  if (EDITION === "enterprise" && canRunHook) return canRunHook(who, repo);
  return allow.includes(`${who.provider}:${who.login.toLowerCase().replace(/^@/, "")}`);
}
