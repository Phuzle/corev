import type { HostPanel } from "../prs/panel";
import type { PrInfo } from "../shared/prs";
import type { Change, ChangeComment, CheckRun, DescriptionUpdate, ListInfo, ListItem, OpenChange, PostInput, PostResult, PullQuery, WebhookEvent } from "./types";

export type { WebhookEvent } from "./types";

// Git host providers, v2. A tenant can connect several accounts on several hosts
// (e.g. Codeberg and a self-hosted Forgejo). Each provider gets the account it
// should act as, and a fetch it must use for every HTTP call (tests pass a fake
// that replays recorded responses; workers pass one with timeouts).
//
// Posting rules every provider keeps:
//   - comments only: never approve, request changes, vote or merge (the one edit is
//     `updateDescription`, which sends only the title and description);
//   - the body it is given starts with the AI-agent line; keep it first;
//   - inline comments that the host refuses are counted in `failed`, never dropped silently.

export type HostKind = "github" | "gitlab" | "gitea" | "bitbucket" | "azure" | "local";

export interface HostAccount {
  /** Stable id within the tenant, e.g. "codeberg" or "forgejo-internal". */
  id: string;
  kind: HostKind;
  /** e.g. "codeberg.org", "git.example.com:3000", "bitbucket.org", "dev.azure.com". */
  host: string;
  /** API base when it isn't the default for the host (self-managed, Data Center, Azure DevOps Server). */
  api_base?: string;
  auth:
    | { type: "token"; token: string }
    | { type: "basic"; username: string; password: string };
  /** Free text the UI shows, e.g. "acme (Forgejo)". */
  label?: string;
}

/** A change reference, parsed. `ref` is the canonical string corev stores. */
export interface HostRef {
  kind: HostKind;
  host: string;
  /** Owner/workspace/organization/project path, as the host names it. */
  owner: string;
  repo: string;
  number: number;
  ref: string;
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface HostProvider {
  kind: HostKind;
  label: string;
  /** Understands links and short forms for this host; null when it isn't one. */
  parseRef(input: string, accounts: HostAccount[]): HostRef | null;
  whoami(acc: HostAccount, f: Fetch): Promise<{ login: string; via: string }>;
  lists(acc: HostAccount): ListInfo[];
  list(acc: HostAccount, list: string, f: Fetch): Promise<ListItem[]>;
  fetch(acc: HostAccount, ref: HostRef, f: Fetch): Promise<Change>;
  post(acc: HostAccount, input: PostInput, f: Fetch): Promise<PostResult>;
  /** Replaces the title (when given) and description. Never touches reviewers, votes, state or labels. */
  updateDescription?(acc: HostAccount, ref: string, update: DescriptionUpdate, f: Fetch): Promise<{ url: string | null }>;
  /** Verifies the signature with `secret`, then maps the payload; null for events corev ignores. */
  parseWebhook?(headers: Record<string, string>, body: string, secret: string): WebhookEvent | null;

  // ---- M5 (optional; same meaning as on Provider in types.ts)
  open?(acc: HostAccount, repo: string, f: Fetch, opts?: { etag?: string }): Promise<{ items: OpenChange[]; etag?: string; notModified?: boolean }>;
  comments?(acc: HostAccount, ref: string, since: string, f: Fetch): Promise<ChangeComment[]>;
  reply?(acc: HostAccount, ref: string, commentId: string, body: string, f: Fetch): Promise<{ url: string | null }>;
  checks?(acc: HostAccount, ref: string, sha: string, f: Fetch): Promise<CheckRun[]>;
  checkLog?(acc: HostAccount, ref: string, checkId: string, f: Fetch, maxBytes?: number): Promise<string | null>;
  branchChecks?(acc: HostAccount, repo: string, branch: string, commits: number, f: Fetch): Promise<{ sha: string; checks: CheckRun[] }[]>;

  // ---- T-02 PR pages (optional; same meaning as on Provider in types.ts; read only)
  pulls?(acc: HostAccount, q: PullQuery, f: Fetch): Promise<PrInfo[]>;
  pullsByRef?(acc: HostAccount, refs: string[], f: Fetch): Promise<PrInfo[]>;
  panel?(acc: HostAccount, pr: PrInfo, f: Fetch): Promise<HostPanel>;
  prGaps?: string[];
}

/** How a v2 change names its repo: its ref without "#n" ("codeberg.org/acme/widgets", "dev.azure.com/org/project/repo"). */
export const repoIdOf = (ref: string) => ref.slice(0, ref.lastIndexOf("#"));

/** The last `max` bytes of a body (CI logs can be large; the end says what failed). */
export async function readTail(res: Response, max: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  let parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    total += value.byteLength;
    // Drop whole chunks from the front once they're past the window.
    while (parts.length > 1 && total - parts[0].byteLength >= max) total -= parts.shift()!.byteLength;
  }
  const all = Buffer.concat(parts);
  parts = [];
  const cut = all.byteLength > max ? all.subarray(all.byteLength - max) : all;
  // Start at a line boundary when one is near, so the first line isn't half a line.
  const text = new TextDecoder().decode(cut);
  const nl = all.byteLength > max ? text.indexOf("\n") : -1;
  return nl >= 0 && nl < 512 ? text.slice(nl + 1) : text;
}

/** Most base branch commits one branchChecks call reads the checks of. */
export const MAX_BRANCH_COMMITS = 50;

/** Runs `fn` over `items`, at most `n` at a time, keeping their order. */
export async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/** base tree listings stop here (the Change.baseTree contract). */
export const MAX_TREE_FILES = 50_000;

/** Picks the account whose host matches a parsed ref (the first, when several do). */
export function accountFor(accounts: HostAccount[], kind: HostKind, host: string): HostAccount | undefined {
  const h = host.toLowerCase();
  return accounts.find((a) => a.kind === kind && a.host.toLowerCase() === h);
}

/** A comment's time from a payload, as ISO, when it makes sense. GitLab writes "2026-05-01 10:00:00 UTC", Data Center milliseconds. */
export function writtenAt(v: unknown): { at?: string } {
  const t = typeof v === "number" ? v : Date.parse(typeof v === "string" ? v.replace(" UTC", "Z") : "");
  return Number.isFinite(t) && Math.abs(t) < 8e15 ? { at: new Date(t).toISOString() } : {};
}
