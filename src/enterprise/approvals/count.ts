import { getWorkspace, type Workspace } from "../../config";
import { HttpError } from "../../exec";
import { appReadToken, githubToken, paged, parseGitHubRef, rest } from "../../providers/github";
import type { ApprovalRule } from "../../shared/approvals";
import type { PanelApproval, PrInfo } from "../../shared/prs";
import { tenant } from "../../worker/context";
import { type People, people } from "./people";
import { askedOf, coversBranch, coversFiles, coversRepo, fromText, listRules } from "./rules";

// Counts a pull request's approvals for the rules that apply to it, from what GitHub says now. Whatever
// corev can't be sure of doesn't count: an approval of an older commit, one given while the pull request
// pointed at another branch, one from someone it can't match, an account that lost its access. An error is thrown, never counted as met.

/** GitHub's number, login and commit of an approval that stands, and when it was given. */
interface Approval {
  id: number;
  login: string;
  sha: string;
  at: number;
}

/** A pull request as GitHub lists it. */
export interface Pull {
  owner: string;
  repo: string;
  key: string;
  number: number;
  base: string;
  base_sha: string;
  head_sha: string;
  author: { id: number; login: string };
}

/** Where the facts about a PR come from: GitHub, or the development snapshot. */
export interface Source {
  approvals(p: Pull): Promise<Approval[]>;
  /** When the PR was last pointed at another branch; 0: never. What people approved before was another diff. */
  moved(p: Pull): Promise<number>;
  /** Changed files with their former names; null when GitHub doesn't list them all. */
  files(p: Pull): Promise<string[] | null>;
  canWrite(p: Pull, a: { id: number; login: string }): Promise<boolean>;
}

/** An author's approval of their own commit, kept by corev because GitHub takes none. */
interface Own {
  sha: string;
  /** The branch the PR pointed at. */
  base: string;
  login: string;
  github_id: number;
  at: number;
}
const OWN = "approvals.own:";
const OWN_MS = 180 * 86_400_000;

export const refOf = (host: string, p: Pick<Pull, "owner" | "repo" | "number">) => `${host}/${p.owner}/${p.repo}#${p.number}`.toLowerCase();

// ---------------------------------------------------------------- GitHub

export function pullOf(owner: string, repo: string, key: string, x: any): Pull {
  // A deleted account has no user: nobody can be that author, and nobody's approval is theirs.
  return { owner, repo, key, number: x.number, base: x.base.ref, base_sha: x.base.sha, head_sha: x.head.sha, author: { id: x.user?.id ?? 0, login: x.user?.login ?? "" } };
}

const REVIEW_PAGES = 50;
const EVENT_PAGES = 50;
const MOVES = ["base_ref_changed", "automatic_base_change_succeeded"];
const FILE_PAGES = 30;
const filesCache = new Map<string, string[] | null>();
const writeCache = new Map<string, { at: number; ok: boolean }>();
const WRITE_MS = 120_000;
/** Tests: a fresh worker. */
export function forgetCounts() {
  filesCache.clear();
  writeCache.clear();
}

export function githubSource(w: Workspace, app = false): Source {
  const host = w.github.host;
  const auth = (p: Pull) => (app ? appReadToken(w, p.owner, p.repo) : githubToken(w, p.owner, p.repo));
  return {
    async approvals(p) {
      const list = await paged(host, await auth(p), `/repos/${p.owner}/${p.repo}/pulls/${p.number}/reviews?per_page=100`, { maxPages: REVIEW_PAGES });
      // Oldest first: what takes an approval back would be on a page corev didn't read.
      if (list.length >= REVIEW_PAGES * 100) throw new Error(`more than ${REVIEW_PAGES * 100} reviews: corev can't read them all`);
      return standing(list);
    },
    async moved(p) {
      const list = await paged(host, await auth(p), `/repos/${p.owner}/${p.repo}/issues/${p.number}/events?per_page=100`, { maxPages: EVENT_PAGES });
      if (list.length >= EVENT_PAGES * 100) throw new Error(`more than ${EVENT_PAGES * 100} events: corev can't read them all`);
      // Listed a while ago: what was approved since may be for the branch it points at now.
      const now = await rest(host, await auth(p), "GET", `/repos/${p.owner}/${p.repo}/pulls/${p.number}`);
      if (now.base?.ref !== p.base || now.head?.sha !== p.head_sha) throw new HttpError(409, "the pull request changed while corev was reading it");
      // A move whose time can't be read takes every approval back.
      return list.filter((x) => MOVES.includes(x?.event)).reduce((last, x) => Math.max(last, Date.parse(x.created_at) || Number.POSITIVE_INFINITY), 0);
    },
    async files(p) {
      const key = [w.id, host, p.key.toLowerCase(), p.number, p.base, p.base_sha, p.head_sha].join("|");
      const hit = filesCache.get(key);
      if (hit !== undefined) return hit;
      const t = await auth(p);
      const now = () => rest(host, t, "GET", `/repos/${p.owner}/${p.repo}/pulls/${p.number}`);
      const pr = await now();
      const list = await paged(host, t, `/repos/${p.owner}/${p.repo}/pulls/${p.number}/files?per_page=100`, { maxPages: FILE_PAGES });
      const files = typeof pr.changed_files === "number" && list.length >= pr.changed_files ? list.flatMap((f) => [f.filename, f.previous_filename]).filter((f): f is string => typeof f === "string") : null;
      // GitHub lists the files of whatever the PR is at that moment. Only when it was the same before and
      // after are they this commit's: a push and a push back would show in updated_at.
      const after = await now();
      const at = (x: any) => JSON.stringify([x.head?.sha, x.base?.ref, x.updated_at]);
      if (at(pr) !== at(after) || pr.head?.sha !== p.head_sha || pr.base?.ref !== p.base) throw new HttpError(409, "the pull request changed while corev was reading it");
      if (filesCache.size > 2000) filesCache.clear();
      filesCache.set(key, files);
      return files;
    },
    async canWrite(p, a) {
      const key = [w.id, host, p.key.toLowerCase(), a.id].join("|");
      const hit = writeCache.get(key);
      if (hit && Date.now() - hit.at < WRITE_MS) return hit.ok;
      const r = await rest(host, await auth(p), "GET", `/repos/${p.owner}/${p.repo}/collaborators/${encodeURIComponent(a.login)}/permission`).catch((e) => {
        if (e instanceof HttpError && e.status === 404) return null;
        throw e;
      });
      // The number too: a login can have passed to someone else since they approved.
      const ok = r?.user?.id === a.id && (r.permission === "write" || r.permission === "admin");
      if (writeCache.size > 5000) writeCache.clear();
      writeCache.set(key, { at: Date.now(), ok });
      return ok;
    },
  };
}

/** Each person's last word, as far as it is an approval. A comment doesn't take one back; a dismissal does. */
export function standing(reviews: any[]): Approval[] {
  const last = new Map<number, any>();
  for (const r of reviews) {
    if (r?.user?.type !== "User" || typeof r.user.id !== "number") continue;
    if (r.state === "COMMENTED" || r.state === "PENDING") continue;
    last.set(r.user.id, r);
  }
  return [...last.values()].filter((r) => r.state === "APPROVED").map((r) => ({ id: r.user.id, login: r.user.login, sha: r.commit_id ?? "", at: Date.parse(r.submitted_at) || 0 }));
}

// ---------------------------------------------------------------- counting

export interface Counted extends PanelApproval {
  rule: string;
  /** This rule counts the author's own approval. */
  author: boolean;
  /** And this author is someone it asks for. */
  author_asked: boolean;
}

/** Every rule that applies to a PR, with what counts for it. Empty: no rule applies. */
export async function countPull(p: Pull, rules: ApprovalRule[], who: People, from: Source, own: Own[]): Promise<Counted[]> {
  const near = rules.filter((r) => coversRepo(r, p.key, who) && coversBranch(r, p.base));
  if (!near.length) return [];
  const files = near.some((r) => r.paths.length) ? await from.files(p) : null;
  const mine = near.filter((r) => coversFiles(r, files));
  if (!mine.length) return [];
  // By member: two accounts of one person are one approval, and an author's other account is the author.
  const memberOf = (id: number) => who.people.filter((m) => m.github.includes(id)).map((m) => m.id);
  const authors = memberOf(p.author.id);
  const approvals = (await from.approvals(p)).filter((a) => a.id !== p.author.id && !memberOf(a.id).some((m) => authors.includes(m)));
  const ours = own.filter((o) => o.github_id === p.author.id);
  const moved = mine.some((r) => r.fresh && (approvals.length || (r.author && ours.length))) ? await from.moved(p) : 0;
  const all = approvals.map((a) => ({ ...a, moved: moved > 0 && a.at <= moved }));
  const owns = ours.map((o) => ({ id: o.github_id, login: o.login, sha: o.sha, moved: o.base !== p.base || o.at <= moved }));
  const asked = async (r: ApprovalRule, a: { id: number; login: string }): Promise<{ ok: boolean; as: string[] }> => {
    const set = askedOf(r.who, who);
    const as = memberOf(a.id);
    return set ? { ok: as.some((m) => set.has(m)), as } : { ok: await from.canWrite(p, a), as };
  };
  return Promise.all(
    mine.map(async (r): Promise<Counted> => {
      const seen = new Set<string>();
      const approved: string[] = [];
      const ignored: PanelApproval["ignored"] = [];
      for (const a of [...all, ...(r.author ? owns : [])]) {
        if (r.fresh && (a.sha !== p.head_sha || a.moved)) {
          ignored.push({ login: a.login, why: a.sha !== p.head_sha ? "old" : "moved" });
          continue;
        }
        const { ok, as } = await asked(r, a);
        if (!ok) {
          ignored.push({ login: a.login, why: r.who.kind === "anyone" ? "no_write" : "not_asked" });
          continue;
        }
        const ids = [`github:${a.id}`, ...as];
        if (ids.some((i) => seen.has(i))) continue;
        for (const i of ids) seen.add(i);
        approved.push(a.login);
      }
      return { rule: r.id, name: r.name, have: approved.length, need: r.need, from: fromText(r.who, who), approved, ignored, author: r.author, author_asked: r.author && p.author.id > 0 && (await asked(r, p.author)).ok };
    }),
  );
}

export const isMet = (c: Counted[]) => c.every((r) => r.have >= r.need);

/** An author's own approvals of a PR, from people who can still approve. */
export async function ownApprovals(ref: string, who: People): Promise<Own[]> {
  const rows = await tenant().store.entries<Own>(`${OWN}${ref}:`);
  return rows.filter((r) => who.people.some((p) => p.id === r.key.slice(r.key.lastIndexOf(":") + 1))).map((r) => r.value);
}

export async function keepOwn(ref: string, person: string, o: Omit<Own, "at">) {
  const { store } = tenant();
  const now = Date.now();
  for (const e of await store.entries<Own>(OWN)) if (now - e.value.at > OWN_MS) await store.delete(e.key);
  await store.set(`${OWN}${ref}:${person}`, { ...o, at: now });
}

/** One PR, read and counted now. */
export async function countRef(ref: string, key: string): Promise<{ pull: Pull; counted: Counted[] } | null> {
  const rules = await listRules();
  if (!rules.some((r) => r.on)) return null;
  const w = await getWorkspace(tenant().id);
  const r = parseGitHubRef(ref, w.github.host);
  if (!r || r.host.toLowerCase() !== w.github.host.toLowerCase()) return null;
  const who = await people(w);
  if (!rules.some((x) => coversRepo(x, key, who))) return null;
  const x = await rest(w.github.host, await githubToken(w, r.owner, r.repo), "GET", `/repos/${r.owner}/${r.repo}/pulls/${r.number}`);
  const pull = pullOf(r.owner, r.repo, key, x);
  return { pull, counted: await countPull(pull, rules, who, githubSource(w), await ownApprovals(ref.toLowerCase(), who)) };
}

// ---------------------------------------------------------------- the development snapshot

/** `corev dev seed` has reviewers by login only: made-up numbers stand for them. */
export async function countSeeded(pr: PrInfo, reviewers: { login: string; state: string; stale?: boolean }[]): Promise<Counted[]> {
  const w = await getWorkspace(tenant().id);
  const who = await people(w);
  const [owner, repo] = pr.repo.split("/") as [string, string];
  const num = (login: string) => -1 - [...login].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 1_000_003, 7);
  const pull: Pull = { owner, repo, key: pr.key, number: pr.number, base: pr.base, base_sha: "", head_sha: pr.head_sha, author: { id: num(pr.author), login: pr.author } };
  const from: Source = {
    approvals: async () => reviewers.filter((r) => r.state === "approved").map((r) => ({ id: num(r.login), login: r.login, sha: r.stale ? "" : pr.head_sha, at: 1 })),
    moved: async () => 0,
    files: async () => null,
    canWrite: async () => true,
  };
  return countPull(pull, await listRules(), who, from, []);
}
