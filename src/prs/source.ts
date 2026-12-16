import { checkScope, getWorkspace, type Workspace } from "../config";
import { IS_DEV } from "../edition";
import { HttpError } from "../exec";
import { bindAccount, isV2Kind, resolveHostRef, resolveHostRepo, tenantAccounts } from "../hosts";
import { hostLoginsOf, refreshHostMembers } from "../auth/hosts";
import { currentWho, visible } from "../auth/worker";
import { providers, resolveRef } from "../providers";
import { ghRef, parseGitHubRef } from "../providers/github";
import { glRef, parseGitLabRef } from "../providers/gitlab";
import { azure } from "../providers/azure";
import { bitbucket } from "../providers/bitbucket";
import { gitea } from "../providers/gitea";
import { pool, repoIdOf } from "../providers/host";
import type { Provider, PullQuery } from "../providers/types";
import { listJobs } from "../review";
import type { HostGap, PrCorevState, PrHost, PrInfo, PrRepo, PrSourceError, PrState, PrView } from "../shared/prs";
import { triggerStore } from "../triggers";
import { tenant } from "../worker/context";
import { loginKey, viewsOf } from "./next";
import { PrGroupStore } from "./store";

// Where the PR pages' data comes from: the hosts, read through their providers (read only),
// with a short cache in this tenant worker. Which PRs: every open PR (and the latest merged
// ones) of the repositories corev reads (Repositories page setups, repos with triggers, repos
// added to the PR pages), plus the host accounts' own PRs and review requests. PR group
// members are read by ref, any state, any repo. Enterprise: what a member sees is cut down to
// their teams' repos when views are built (`visible`), never at fetch time.

const TTL_MS = 60_000;
const OPEN_LIMIT = 300;
const DONE_LIMIT = 30;
const ME_TTL_MS = 10 * 60_000;
/** kv key of a dev snapshot (src/dev/seed.ts); read only in source checkouts. */
export const FIXTURE_KEY = "prs.fixture";

export interface PrFixture {
  /** ms since epoch when it was written: every time in it moves forward by (now - seeded_at). */
  seeded_at: number;
  me: string[];
  prs: PrInfo[];
}

export interface Gathered {
  prs: PrInfo[];
  errors: PrSourceError[];
  fetched_at: number;
}

export const groupStore = () => new PrGroupStore(tenant().store);

// ---------------------------------------------------------------- hosts and repos

/** The provider and its repo name for a repo key ("github:acme/api", "gitea:codeberg.org/acme/w"). */
export function providerForKey(key: string): { provider: Provider; repo: string; host: PrHost } {
  const colon = key.indexOf(":");
  const kind = key.slice(0, colon);
  const repo = key.slice(colon + 1);
  if (kind === "github") return { provider: providers.github, repo, host: "github" };
  if (kind === "gitlab") return { provider: providers.gitlab, repo, host: "gitlab" };
  if (isV2Kind(kind)) return { provider: resolveHostRepo(kind, repo).provider, repo, host: kind };
  throw new HttpError(400, `not a hosted repository: ${key}`);
}

/** Every host account the tenant reads PRs as: GitHub and GitLab when on, each v2 account. */
function accounts(w: Workspace): { host: PrHost; label: string; provider: Provider }[] {
  const out: { host: PrHost; label: string; provider: Provider }[] = [];
  if (w.github.actor !== "off") out.push({ host: "github", label: w.github.host, provider: providers.github });
  if (w.gitlab.actor !== "off") out.push({ host: "gitlab", label: w.gitlab.host, provider: providers.gitlab });
  const all = tenantAccounts();
  for (const acc of all) out.push({ host: acc.kind as PrHost, label: acc.host, provider: bindAccount(acc, all) });
  return out;
}

const hosted = (key: string) => /^(github|gitlab|gitea|bitbucket|azure):./.test(key);

/** The repositories the PR pages read, and why (the asker's visible ones only). */
export async function prRepos(): Promise<PrRepo[]> {
  const t = tenant();
  const out = new Map<string, PrRepo>();
  const add = (key: string, source: PrRepo["sources"][number]) => {
    if (!hosted(key)) return;
    const k = key.toLowerCase();
    const r = out.get(k) ?? { key, host: key.slice(0, key.indexOf(":")) as PrHost, repo: key.slice(key.indexOf(":") + 1), sources: [] };
    if (!r.sources.includes(source)) r.sources.push(source);
    out.set(k, r);
  };
  for (const key of await groupStore().trackedRepos()) add(key, "tracked");
  for (const r of t.store.db.query("SELECT key FROM kv WHERE key LIKE 'repo_setup:%'").all() as { key: string }[]) add(r.key.slice("repo_setup:".length), "setup");
  for (const r of triggerStore().list()) add(r.key, "triggers");
  return [...out.values()].filter((r) => visible(r.key)).sort((a, b) => a.key.localeCompare(b.key));
}

/** Checks a repo before it is tracked: hosted, in the workspace's org scope, and known to a provider. Returns its key. */
export function trackableKey(host: string, repo: string): string {
  const r = repo.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!r || r.length > 300) throw new HttpError(400, "name the repository: owner/repo");
  const key = `${host}:${r}`;
  if (!hosted(key)) throw new HttpError(400, `${host} isn't a git host corev reads PRs from (github, gitlab, gitea, bitbucket, azure)`);
  const { provider } = providerForKey(key);
  if (!provider.pulls) throw new HttpError(501, `${host} can't list pull requests yet`);
  const w = getWorkspace(tenant().id);
  const owner = host === "github" || host === "gitlab" ? r.split("/").slice(0, host === "github" ? 1 : -1).join("/") : resolveHostRepo(host as "gitea", r).ref.owner;
  checkScope(w, owner);
  return key;
}

// ---------------------------------------------------------------- refs

/**
 * A GitHub- or GitLab-shaped ref must be on the host the workspace reads for that kind. Any other
 * host (a Gitea or GitHub Enterprise server with no connection, say) is refused: its kind can't
 * be told from the ref, and `github:` / `gitlab:` keys carry no host, so filing it there would
 * match a team scope for a different repository.
 */
function onConfiguredHost(w: Workspace, kind: "github" | "gitlab", host: string) {
  const want = kind === "github" ? w.github.host : w.gitlab.host;
  if (host.toLowerCase() === want.toLowerCase()) return;
  const other = kind === "github" ? w.gitlab.host : w.github.host;
  if (host.toLowerCase() === other.toLowerCase()) {
    throw new HttpError(400, kind === "github" ? `${host} is this workspace's GitLab: write a merge request as group/project!12` : `${host} is this workspace's GitHub: write a pull request as owner/repo#12`);
  }
  throw new HttpError(
    400,
    `${host} isn't a git host this workspace reads (GitHub is ${w.github.host}, GitLab is ${w.gitlab.host}): for Gitea/Forgejo, Bitbucket or Azure DevOps, add an account for ${host} in Connectors → Git hosts`,
  );
}

/** corev's ref for a typed PR (owner/repo#12, a link, group/project!3), and its repo key. Local diffs and hosts without a connection are refused. */
export function canonicalRef(w: Workspace, input: string): { ref: string; repo_key: string } {
  const s = input.trim();
  const { provider, owner } = resolveRef(w, s);
  if (owner) checkScope(w, owner);
  switch (provider.id) {
    case "github": {
      const r = parseGitHubRef(s, w.github.host)!;
      onConfiguredHost(w, "github", r.host);
      return { ref: ghRef(r.host, r.owner, r.repo, r.number), repo_key: `github:${r.owner}/${r.repo}` };
    }
    case "gitlab": {
      const r = parseGitLabRef(s, w.gitlab.host)!;
      onConfiguredHost(w, "gitlab", r.host);
      return { ref: glRef(r.host, r.project, r.iid), repo_key: `gitlab:${r.project}` };
    }
    case "local":
      throw new HttpError(400, `${s} is a local repository, not a pull request`);
    default: {
      const h = resolveHostRef(s)!;
      return { ref: h.ref.ref, repo_key: `${provider.id}:${repoIdOf(h.ref.ref)}` };
    }
  }
}

/** Typed refs → canonical ones; bad ones are named in the error. */
export function parseRefs(w: Workspace, list: unknown, what = "prs"): { ref: string; repo_key: string }[] {
  const raw = (Array.isArray(list) ? list : typeof list === "string" ? list.split(/[\s,]+/) : list === undefined || list === null ? [] : [list]).map((x) => String(x).trim()).filter(Boolean);
  if (raw.length > 200) throw new HttpError(400, `${what}: at most 200 at once`);
  const out: { ref: string; repo_key: string }[] = [];
  const bad: string[] = [];
  for (const r of raw) {
    try {
      out.push(canonicalRef(w, r));
    } catch (e) {
      bad.push(`${r} (${(e as Error).message})`);
    }
  }
  if (bad.length) throw new HttpError(400, `${what}: not pull requests corev can read: ${bad.join("; ")}`);
  return out;
}

// ---------------------------------------------------------------- reading

interface Cache {
  at: number;
  states: Set<PrState>;
  data: Gathered;
}
let cache: Cache | null = null;
/** PRs read by ref (group members), with when. */
const byRefCache = new Map<string, { at: number; pr: PrInfo }>();
let meCache: { at: number; me: string[] } | null = null;

/** Tests: forget everything read. */
export function forgetPrs() {
  cache = null;
  byRefCache.clear();
  meCache = null;
}

function fixture(): PrFixture | null {
  if (!IS_DEV) return null;
  const f = tenant().store.get<PrFixture>(FIXTURE_KEY);
  if (!f?.prs?.length) return null;
  const shift = Date.now() - f.seeded_at;
  const move = (iso: string | null) => (iso ? new Date(Date.parse(iso) + shift).toISOString() : iso);
  const prs = f.prs.map((p) => ({ ...p, created: move(p.created)!, updated: move(p.updated)!, merged_at: move(p.merged_at), closed_at: move(p.closed_at), ci: { ...p.ci, checks: p.ci.checks.map((c) => ({ ...c, ...(c.started ? { started: move(c.started)! } : {}), ...(c.finished ? { finished: move(c.finished)! } : {}) })) } }));
  return { ...f, prs };
}

const dedupe = (list: PrInfo[]) => {
  const m = new Map<string, PrInfo>();
  for (const p of list) m.set(p.ref.toLowerCase(), p);
  return [...m.values()];
};

/** Every PR the tenant reads, in `states` (open and merged by default), from the cache when fresh. */
export async function gather(opts: { refresh?: boolean; states?: PrState[] } = {}): Promise<Gathered> {
  const states = new Set<PrState>(opts.states ?? ["open", "merged"]);
  const fx = fixture();
  if (fx) return { prs: fx.prs.filter((p) => states.has(p.state)), errors: [], fetched_at: Date.now() };
  if (!opts.refresh && cache && Date.now() - cache.at < TTL_MS && [...states].every((s) => cache!.states.has(s))) {
    return { ...cache.data, prs: cache.data.prs.filter((p) => states.has(p.state)) };
  }
  const w = getWorkspace(tenant().id);
  const jobs: { where: string; run: () => Promise<PrInfo[]> }[] = [];
  // Every repo, not only the asker's: the cache is shared by the tenant's members.
  const t = tenant();
  const keys = new Set<string>();
  for (const key of await new PrGroupStore(t.store).trackedRepos()) keys.add(key);
  for (const r of t.store.db.query("SELECT key FROM kv WHERE key LIKE 'repo_setup:%'").all() as { key: string }[]) keys.add(r.key.slice("repo_setup:".length));
  for (const r of triggerStore().list()) keys.add(r.key);
  for (const key of keys) {
    if (!hosted(key)) continue;
    for (const state of states) {
      jobs.push({
        where: key,
        run: async () => {
          const { provider, repo } = providerForKey(key);
          if (!provider.pulls) return [];
          return provider.pulls(w, { repo, state, limit: state === "open" ? OPEN_LIMIT : DONE_LIMIT });
        },
      });
    }
  }
  for (const acc of accounts(w)) {
    if (!acc.provider.pulls) continue;
    for (const who of ["mine", "requested"] as const) {
      for (const state of states) {
        if (who === "requested" && state !== "open") continue;
        const q: PullQuery = { who, state, limit: state === "open" ? OPEN_LIMIT : DONE_LIMIT };
        jobs.push({ where: `${acc.host} (${acc.label})`, run: () => acc.provider.pulls!(w, q) });
      }
    }
  }
  const errors: PrSourceError[] = [];
  const lists = await pool(jobs, 4, (j) =>
    j.run().catch((e: Error) => {
      if (!errors.some((x) => x.where === j.where)) errors.push({ where: j.where, message: e.message });
      return [] as PrInfo[];
    }),
  );
  const data: Gathered = { prs: dedupe(lists.flat()), errors, fetched_at: Date.now() };
  cache = { at: Date.now(), states, data };
  return data;
}

/** PRs by canonical ref, any state: from what was gathered or read recently, else from the hosts. */
export async function readRefs(refs: string[], opts: { refresh?: boolean } = {}): Promise<{ found: Map<string, PrInfo>; missing: Map<string, string> }> {
  const found = new Map<string, PrInfo>();
  const missing = new Map<string, string>();
  const want = [...new Set(refs.map((r) => r.toLowerCase()))];
  const fx = fixture();
  if (fx) {
    for (const p of fx.prs) if (want.includes(p.ref.toLowerCase())) found.set(p.ref.toLowerCase(), p);
    for (const r of want) if (!found.has(r)) missing.set(r, "not in the dev snapshot");
    return { found, missing };
  }
  const now = Date.now();
  if (!opts.refresh) {
    for (const p of cache && now - cache.at < TTL_MS ? cache.data.prs : []) if (want.includes(p.ref.toLowerCase())) found.set(p.ref.toLowerCase(), p);
    for (const r of want) {
      const hit = byRefCache.get(r);
      if (!found.has(r) && hit && now - hit.at < TTL_MS) found.set(r, hit.pr);
    }
  }
  const left = want.filter((r) => !found.has(r));
  if (!left.length) return { found, missing };
  const w = getWorkspace(tenant().id);
  // One batch per provider (and per account on v2 hosts).
  const batches = new Map<Provider, string[]>();
  for (const r of left) {
    try {
      const { provider } = resolveRef(w, r);
      // A stored member on a host with no connection (added before refs were checked) isn't sent to GitHub or GitLab.
      if (provider.id === "github") onConfiguredHost(w, "github", parseGitHubRef(r, w.github.host)!.host);
      if (provider.id === "gitlab") onConfiguredHost(w, "gitlab", parseGitLabRef(r, w.gitlab.host)!.host);
      if (!provider.pullsByRef) {
        missing.set(r, `${provider.id} can't read pull requests yet`);
        continue;
      }
      batches.set(provider, [...(batches.get(provider) ?? []), r]);
    } catch (e) {
      missing.set(r, (e as Error).message);
    }
  }
  // v2 providers come back bound per call: group them by their id + host instead of identity.
  const merged = new Map<string, { provider: Provider; refs: string[] }>();
  for (const [p, list] of batches) {
    const k = `${p.id}|${list[0].split("/")[0]}`;
    const m = merged.get(k) ?? { provider: p, refs: [] };
    m.refs.push(...list);
    merged.set(k, m);
  }
  await pool([...merged.values()], 4, async ({ provider, refs: list }) => {
    try {
      const prs = await provider.pullsByRef!(w, list);
      for (const p of prs) {
        found.set(p.ref.toLowerCase(), p);
        byRefCache.set(p.ref.toLowerCase(), { at: Date.now(), pr: p });
      }
      for (const r of list) if (!found.has(r)) missing.set(r, "not found, or the account can't see it");
    } catch (e) {
      for (const r of list) missing.set(r, (e as Error).message);
    }
  });
  if (byRefCache.size > 2000) byRefCache.clear();
  return { found, missing };
}

// ---------------------------------------------------------------- who is asking

/** The asker's host logins ("github:octocat"): their sign-in identities in Enterprise, the accounts' own in Personal. */
export async function myLogins(): Promise<string[]> {
  const fx = fixture();
  if (fx) return fx.me;
  const who = currentWho();
  if (who && who.kind !== "personal" && who.kind !== "system") {
    await refreshHostMembers().catch(() => {});
    return hostLoginsOf(who.id);
  }
  if (meCache && Date.now() - meCache.at < ME_TTL_MS) return meCache.me;
  const w = getWorkspace(tenant().id);
  const me = new Set<string>();
  await Promise.all(
    accounts(w).map(async (a) => {
      const r = await a.provider.whoami(w).catch(() => null);
      if (r?.login) me.add(loginKey(a.host, r.login.replace(/\[bot\]$/, "")));
    }),
  );
  meCache = { at: Date.now(), me: [...me] };
  return meCache.me;
}

/** What each host the tenant reads can't tell corev. */
export function hostGaps(prs: PrInfo[]): HostGap[] {
  const hosts = new Set<PrHost>(prs.map((p) => p.host));
  const GAPS = gapsOf();
  const out: HostGap[] = [];
  for (const host of hosts) {
    const cannot = GAPS[host];
    if (cannot.length) out.push({ host, cannot });
  }
  return out.sort((a, b) => a.host.localeCompare(b.host));
}

/** Each provider declares its own (Provider.prGaps), read here so the dev snapshot shows them without accounts. */
const gapsOf = (): Record<PrHost, string[]> => ({
  github: providers.github.prGaps ?? [],
  gitlab: providers.gitlab.prGaps ?? [],
  gitea: gitea.prGaps ?? [],
  bitbucket: bitbucket.prGaps ?? [],
  azure: azure.prGaps ?? [],
});

// ---------------------------------------------------------------- views

const COREV_STATE: Record<string, PrCorevState["state"]> = { queued: "queued", fetching: "queued", waiting_ci: "queued", reviewing: "running", done: "reviewed", error: "error" };

/** corev's latest review of each ref (lower-cased), from the reviews the asker can see. */
async function corevStates(): Promise<Map<string, PrCorevState>> {
  const out = new Map<string, PrCorevState>();
  for (const j of await listJobs(tenant().id)) {
    // listJobs is newest first: the first review that names a ref is its latest.
    for (const ref of j.refs) {
      const k = ref.toLowerCase();
      if (!out.has(k)) out.set(k, { review_id: j.id, state: COREV_STATE[j.state] ?? "queued", findings: j.findings, at: j.created });
    }
  }
  return out;
}

/** PrInfo → what the asker sees: their teams' repos only, with next step, mine, stacked-on, groups and corev's review. */
export async function views(prs: PrInfo[]): Promise<{ views: PrView[]; me: string[] }> {
  const me = await myLogins();
  const seen = prs.filter((p) => visible(p.key));
  const groups = groupStore();
  const visibleGroups = new Set((await groups.list()).map((g) => g.id));
  const byRef = await groups.groupsByRef();
  const corev = await corevStates();
  const out = viewsOf(
    seen,
    new Set(me),
    (ref) => (byRef.get(ref) ?? []).filter((id) => visibleGroups.has(id)),
    (ref) => corev.get(ref.toLowerCase()) ?? null,
  );
  return { views: out, me };
}
