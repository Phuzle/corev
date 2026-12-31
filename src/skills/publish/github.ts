import { createHash } from "node:crypto";
import { IS_DEV } from "../../edition";
import { HttpError } from "../../exec";
import { instanceFetch } from "../../policy/outbound-fetch";
import { apiBase, failure } from "../../providers/github";

// GitHub's side of publishing a skill: who the token belongs to, and the fork, branch, commit and
// pull request. It acts with one person's own token and nothing else; the token goes to one API
// address, never into a message or a log. Reads and writes are apart, so a plan can't send anything.

export interface Target {
  host: string;
  /** owner/repo */
  repo: string;
  api: string;
  web: string;
}

/** Phuzle/corev-skills. Source checkouts can point $COREV_SKILLS_REPO at a fake one. */
export function publishTarget(env = IS_DEV ? process.env.COREV_SKILLS_REPO : undefined): Target {
  const u = new URL(env?.trim() || "https://github.com/Phuzle/corev-skills");
  const repo = u.pathname.replace(/^\/+|\/+$/g, "");
  return { host: u.host, repo, api: u.host === "github.com" ? apiBase(u.host) : `${u.origin}/api/v3`, web: `${u.origin}/${repo}` };
}

export interface GhUser {
  id: number;
  login: string;
  problem: string | null;
  note: string | null;
}

/** Every file of a commit: its path, and what git keeps for it ("100644 blob <sha>"). */
export type Entries = Map<string, string>;

/** What git keeps for a text file. */
export const entryOf = (text: string) => {
  const bytes = Buffer.from(text, "utf8");
  return `100644 blob ${createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex")}`;
};

const NEEDS = "make a classic token with only the public_repo scope";
const enc = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export class PublishGitHub {
  constructor(
    readonly target: Target,
    private token: string,
    private doFetch: typeof fetch = instanceFetch,
  ) {}

  private async send(method: string, path: string, body?: unknown, accept = "application/vnd.github+json", moved = false): Promise<Response> {
    const headers: Record<string, string> = { Accept: accept, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "corev", Authorization: `Bearer ${this.token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) };
    let res: Response;
    try {
      res = await this.doFetch(this.target.api + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(502, `can't reach ${this.target.host}: ${(e as Error).message}`);
    }
    if (res.status >= 300 && res.status < 400 && !moved) throw new HttpError(502, `${this.target.host} answered with a redirect: ${this.target.repo} may have moved`);
    return res;
  }

  /** The error for a refused request. Running into the rate limit isn't a missing permission. */
  private async failed(res: Response, method: string, path: string): Promise<HttpError> {
    const text = await res.clone().text().catch(() => "");
    if ((res.status === 403 || res.status === 429) && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after") || /rate limit/i.test(text))) return new HttpError(429, `${this.target.host}'s rate limit for your account is used up: try again later`);
    return failure(res, method, path);
  }

  private async json(method: string, path: string, body?: unknown): Promise<any> {
    const res = await this.send(method, path, body);
    if (!res.ok) throw await this.failed(res, method, path);
    return res.status === 204 ? null : res.json();
  }

  private async maybe(path: string): Promise<any | null> {
    const res = await this.send("GET", path);
    if (res.status === 404) return null;
    if (!res.ok) throw await this.failed(res, "GET", path);
    return res.json();
  }

  // ---- reads

  /** The person behind the token, and whether it can open a pull request in a public repo. */
  async user(): Promise<GhUser> {
    const res = await this.send("GET", "/user");
    if (res.status === 401) throw new HttpError(409, "GitHub refused the token: it was revoked or has expired");
    if (res.status === 403) {
      const e = await this.failed(res, "GET", "/user");
      // An app's installation token has no user.
      throw e.status === 429 ? e : new HttpError(409, "this token isn't a person's: a GitHub App or bot can't publish for you");
    }
    if (!res.ok) throw await this.failed(res, "GET", "/user");
    const u: any = await res.json();
    const scopes = res.headers.get("x-oauth-scopes");
    const list = (scopes ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    let problem: string | null = null;
    let note: string | null = null;
    if (u.type && u.type !== "User") problem = `${u.login} is a bot account: publish as yourself`;
    else if (scopes !== null && list.length && !list.some((s) => s === "repo" || s === "public_repo")) problem = `the token can't open pull requests: ${NEEDS}`;
    else if (scopes !== null && !list.length && !this.token.startsWith("github_pat_")) problem = `the token has no scopes: ${NEEDS}`;
    else if (this.token.startsWith("github_pat_")) note = `GitHub may not let a fine-grained token open a pull request in someone else's repo. If it refuses, ${NEEDS}.`;
    return { id: u.id, login: u.login, problem, note };
  }

  /** Organizations the person is a public member of. */
  async orgs(login: string): Promise<string[]> {
    return ((await this.json("GET", `/users/${encodeURIComponent(login)}/orgs?per_page=100`)) as any[]).map((o) => o.login);
  }

  async defaultBranch(): Promise<string> {
    return (await this.json("GET", `/repos/${this.target.repo}`)).default_branch;
  }

  async head(repo: string, branch: string): Promise<string | null> {
    return (await this.maybe(`/repos/${repo}/git/ref/heads/${enc(branch)}`))?.object.sha ?? null;
  }

  /** The commit's tree and every file in it. */
  async tree(repo: string, commit: string): Promise<{ sha: string; files: Entries }> {
    const c = await this.json("GET", `/repos/${repo}/git/commits/${commit}`);
    const t = await this.json("GET", `/repos/${repo}/git/trees/${c.tree.sha}?recursive=1`);
    if (t.truncated) throw new HttpError(502, `${repo} is too large for corev to read in one go`);
    return { sha: c.tree.sha, files: new Map(t.tree.filter((e: any) => e.type !== "tree").map((e: any) => [e.path, `${e.mode} ${e.type} ${e.sha}`])) };
  }

  /**
   * What a branch changed since it left main, and whether main has moved on since. Null when GitHub
   * can't compare them (a fork that hasn't seen main's latest commit).
   */
  async compare(repo: string, main: string, head: string): Promise<{ behind: boolean; changed: string[] } | null> {
    const c = await this.maybe(`/repos/${repo}/compare/${main}...${head}?per_page=1`);
    return c && { behind: c.behind_by > 0, changed: (c.files ?? []).map((f: any) => f.filename) };
  }

  async blob(repo: string, sha: string): Promise<string> {
    const b = await this.json("GET", `/repos/${repo}/git/blobs/${sha}`);
    return Buffer.from(b.content, b.encoding === "base64" ? "base64" : "utf8").toString("utf8");
  }

  async indexText(branch: string): Promise<string> {
    const path = `/repos/${this.target.repo}/contents/index.json?ref=${encodeURIComponent(branch)}`;
    const res = await this.send("GET", path, undefined, "application/vnd.github.raw+json");
    if (!res.ok) throw await this.failed(res, "GET", path);
    return res.text();
  }

  /** The person's fork. `last`: the one corev used before. It has the repo's own name unless they renamed it or had a repo of that name before. */
  async fork(login: string, last?: string): Promise<string | null> {
    const usual = `${login}/${this.target.repo.split("/")[1]}`;
    const mine = last?.toLowerCase().startsWith(`${login.toLowerCase()}/`) ? [last] : [];
    for (const name of new Set([...mine, usual])) {
      const path = `/repos/${name}`;
      // A renamed repo answers with a redirect; the list below has its name now.
      const res = await this.send("GET", path, undefined, undefined, true);
      if (res.status >= 400 && res.status !== 404) throw await this.failed(res, "GET", path);
      const r: any = res.ok ? await res.json() : null;
      const from = [r?.parent?.full_name, r?.source?.full_name].filter(Boolean).map((s: string) => s.toLowerCase());
      if (r?.fork && from.includes(this.target.repo.toLowerCase())) return r.full_name;
    }
    for (let page = 1; page <= 10; page++) {
      const list: any[] = await this.json("GET", `/repos/${this.target.repo}/forks?sort=newest&per_page=100&page=${page}`);
      const hit = list.find((f) => f.owner?.login?.toLowerCase() === login.toLowerCase());
      if (hit) return hit.full_name;
      if (list.length < 100) break;
    }
    return null;
  }

  /** The person's open pull request for a skill, by its branch: skill/<publisher>/<name>-<version>. */
  async openPr(login: string, prefix: string): Promise<{ number: number; url: string; branch: string; repo: string; body: string } | null> {
    for (let page = 1; page <= 10; page++) {
      const list: any[] = await this.json("GET", `/repos/${this.target.repo}/pulls?state=open&per_page=100&page=${page}`);
      const hit = list.find((p) => p.user?.login?.toLowerCase() === login.toLowerCase() && p.head?.repo?.owner?.login?.toLowerCase() === login.toLowerCase() && p.head.ref.startsWith(prefix) && /^\d+$/.test(p.head.ref.slice(prefix.length)));
      if (hit) return { number: hit.number, url: hit.html_url, branch: hit.head.ref, repo: hit.head.repo.full_name, body: hit.body ?? "" };
      if (list.length < 100) break;
    }
    return null;
  }

  async prState(number: number): Promise<{ state: "open" | "merged" | "closed"; checks: "none" | "running" | "passed" | "failed" }> {
    const p = await this.json("GET", `/repos/${this.target.repo}/pulls/${number}`);
    const state = p.merged ? "merged" : p.state === "open" ? "open" : "closed";
    const runs: any[] = (await this.json("GET", `/repos/${this.target.repo}/commits/${p.head.sha}/check-runs?per_page=100`)).check_runs ?? [];
    const checks = !runs.length ? "none" : runs.some((r) => r.status !== "completed") ? "running" : runs.every((r) => ["success", "neutral", "skipped"].includes(r.conclusion)) ? "passed" : "failed";
    return { state, checks };
  }

  // ---- writes, only from Publisher.open

  /** Makes the person's fork, or returns the one they have. */
  async makeFork(login: string): Promise<string> {
    const r = await this.json("POST", `/repos/${this.target.repo}/forks`, { default_branch_only: true });
    if (r.owner?.login?.toLowerCase() !== login.toLowerCase()) throw new HttpError(502, `GitHub made the fork under ${r.owner?.login}, not ${login}`);
    return r.full_name;
  }

  /** GitHub's "Sync fork" on the fork's main branch. It can't when that branch has commits of its own, or without the workflow scope. */
  async syncFork(repo: string, branch: string): Promise<void> {
    await this.json("POST", `/repos/${repo}/merge-upstream`, { branch }).catch((e) => {
      if (e instanceof HttpError && [403, 409, 422].includes(e.status)) throw new HttpError(409, `${repo} is behind ${this.target.repo} and corev can't update it (${e.message}): open it on GitHub and press Sync fork`);
      throw e;
    });
  }

  async makeTree(repo: string, base: string, write: Record<string, string>, remove: string[]): Promise<string> {
    const tree = [...Object.entries(write).map(([path, content]) => ({ path, mode: "100644", type: "blob", content })), ...remove.map((path) => ({ path, mode: "100644", type: "blob", sha: null }))];
    return (await this.json("POST", `/repos/${repo}/git/trees`, { base_tree: base, tree })).sha;
  }

  async commit(repo: string, a: { message: string; tree: string; parents: string[]; user: GhUser }): Promise<string> {
    // The account's no-reply address, so an email address never lands in a public repo.
    const who = { name: a.user.login, email: `${a.user.id}+${a.user.login}@users.noreply.${this.target.host.replace(/:\d+$/, "")}` };
    return (await this.json("POST", `/repos/${repo}/git/commits`, { message: a.message, tree: a.tree, parents: a.parents, author: who, committer: who })).sha;
  }

  async setBranch(repo: string, branch: string, sha: string, exists: boolean): Promise<void> {
    if (exists) await this.json("PATCH", `/repos/${repo}/git/refs/heads/${enc(branch)}`, { sha, force: false });
    else await this.json("POST", `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha });
  }

  async createPr(a: { title: string; body: string; head: string; base: string }): Promise<{ number: number; url: string }> {
    const p = await this.json("POST", `/repos/${this.target.repo}/pulls`, { ...a, maintainer_can_modify: true });
    return { number: p.number, url: p.html_url };
  }

  async editPr(number: number, a: { title: string; body?: string }): Promise<void> {
    await this.json("PATCH", `/repos/${this.target.repo}/pulls/${number}`, a);
  }
}
