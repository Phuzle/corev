import { createSign, randomBytes } from "node:crypto";
import { type GitHubApp, type Workspace, updateWorkspace } from "../config";
import { HttpError, run } from "../exec";
import type { Change, DescriptionUpdate, ListItem, PostInput, PostResult, Provider } from "./types";

/**
 * GitHub over its REST API. The token comes from the workspace's actor:
 *   gh    - your `gh` login (`gh auth token`), so you act as yourself
 *   token - a pasted token
 *   app   - your own GitHub App, as `<app>[bot]` (installation tokens)
 */

const API_VERSION = "2022-11-28";
/** GitHub refuses PR bodies over 65,536 characters. */
const MAX_BODY = 65_536;

export function apiBase(host: string) {
  return host === "github.com" ? "https://api.github.com" : `https://${host}/api/v3`;
}

export function webBase(host: string) {
  return `https://${host}`;
}

// ---------------------------------------------------------------- tokens

const ghTokens = new Map<string, { token: string; at: number }>();

async function ghCliToken(w: Workspace): Promise<string> {
  // `gh auth token` is a process spawn: cache it briefly so a review's many reads stay fast.
  const key = `${w.github.host}|${w.github.gh_user}`;
  const hit = ghTokens.get(key);
  if (hit && Date.now() - hit.at < 300_000) return hit.token;
  const token = await ghCliTokenUncached(w);
  ghTokens.set(key, { token, at: Date.now() });
  return token;
}

async function ghCliTokenUncached(w: Workspace): Promise<string> {
  const args = ["gh", "auth", "token", "--hostname", w.github.host];
  if (w.github.gh_user) args.push("--user", w.github.gh_user);
  const r = await run(args, { timeoutMs: 15_000 });
  if (r.code === 127) throw new HttpError(501, "gh isn't installed: install it (brew install gh) or pick another GitHub actor in Settings");
  if (!r.ok || !r.stdout.trim()) throw new HttpError(401, `not logged in to gh for ${w.github.host}${w.github.gh_user ? ` as ${w.github.gh_user}` : ""}: run \`gh auth login\``);
  return r.stdout.trim();
}

export function appJwt(app: Pick<GitHubApp, "id" | "pem">): string {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iat: now - 60, exp: now + 540, iss: String(app.id) })}`;
  const sig = createSign("RSA-SHA256").update(unsigned).sign(app.pem).toString("base64url");
  return `${unsigned}.${sig}`;
}

const installTokens = new Map<string, { token: string; expires: number }>();

async function appToken(w: Workspace, owner: string, repo?: string): Promise<string> {
  const app = w.github.app;
  if (!app) throw new HttpError(400, "no GitHub App in this workspace: create one in Settings → GitHub");
  const jwt = appJwt(app);
  const path = repo ? `/repos/${owner}/${repo}/installation` : `/users/${owner}/installation`;
  const inst = await rest(w.github.host, jwt, "GET", path).catch((e) => {
    if (e instanceof HttpError && e.status === 404) {
      throw new HttpError(403, `${app.name} isn't installed on ${repo ? `${owner}/${repo}` : owner}: install it from ${webBase(w.github.host)}/apps/${app.slug}/installations/new`);
    }
    throw e;
  });
  const key = `${w.id}:${inst.id}`;
  const hit = installTokens.get(key);
  if (hit && hit.expires - Date.now() > 120_000) return hit.token;
  const t = await rest(w.github.host, jwt, "POST", `/app/installations/${inst.id}/access_tokens`);
  installTokens.set(key, { token: t.token, expires: Date.parse(t.expires_at) });
  return t.token;
}

async function token(w: Workspace, owner?: string, repo?: string): Promise<string> {
  switch (w.github.actor) {
    case "gh":
      return ghCliToken(w);
    case "token":
      if (!w.github.token) throw new HttpError(400, "no GitHub token saved in this workspace");
      return w.github.token;
    case "app":
      if (!owner) throw new HttpError(400, "the GitHub App acts per repo: open a PR link");
      return appToken(w, owner, repo);
    default:
      throw new HttpError(400, "GitHub is off in this workspace");
  }
}

// ---------------------------------------------------------------- rest

export async function rest(host: string, auth: string | null, method: string, path: string, opts: { accept?: string; body?: unknown; raw?: boolean } = {}): Promise<any> {
  const headers: Record<string, string> = {
    Accept: opts.accept ?? "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION,
    "User-Agent": "corev",
  };
  if (auth) headers.Authorization = `Bearer ${auth}`;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(apiBase(host) + path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    throw new HttpError(502, `can't reach ${host}: ${(e as Error).message}`);
  }
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const j: any = await res.json();
      msg = [j.message, ...(j.errors ?? []).map((e: any) => (typeof e === "string" ? e : e.message ?? e.code))].filter(Boolean).join(": ");
    } catch {}
    const status = res.status === 401 ? 401 : res.status === 403 || res.status === 404 || res.status === 422 ? res.status : 502;
    throw new HttpError(status, `GitHub ${method} ${path.split("?")[0]}: ${msg}`);
  }
  if (opts.raw) return res.text();
  return res.status === 204 ? null : res.json();
}

async function api(w: Workspace, method: string, path: string, opts: Parameters<typeof rest>[4] & { owner?: string; repo?: string } = {}) {
  return rest(w.github.host, await token(w, opts.owner, opts.repo), method, path, opts);
}

// ---------------------------------------------------------------- refs

/** github.com/owner/repo#12, owner/repo#12 or a PR link. */
export function parseGitHubRef(input: string, defaultHost: string): { host: string; owner: string; repo: string; number: number } | null {
  const s = input.trim();
  let m = s.match(/^https?:\/\/([^/]+)\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/);
  if (m) return { host: m[1], owner: m[2], repo: m[3], number: Number(m[4]) };
  m = s.match(/^([a-z0-9.-]+\.[a-z]{2,})\/([\w.-]+)\/([\w.-]+)#(\d+)$/i);
  if (m) return { host: m[1], owner: m[2], repo: m[3], number: Number(m[4]) };
  m = s.match(/^([\w.-]+)\/([\w.-]+)#(\d+)$/);
  if (m) return { host: defaultHost, owner: m[1], repo: m[2], number: Number(m[3]) };
  return null;
}

export const ghRef = (host: string, owner: string, repo: string, n: number) => `${host}/${owner}/${repo}#${n}`;

// ---------------------------------------------------------------- provider

const logins = new Map<string, string>();

async function userLogin(w: Workspace): Promise<string> {
  const key = `${w.id}:${w.github.actor}:${w.github.gh_user}:${w.github.host}`;
  if (!logins.has(key)) logins.set(key, (await api(w, "GET", "/user")).login);
  return logins.get(key)!;
}

const scopeQuery = (w: Workspace) => w.orgs.filter((o) => !o.includes("/")).map((o) => `user:${o}`).join(" ");

function item(w: Workspace, p: any, repoFull: string): ListItem {
  const [owner, repo] = repoFull.split("/");
  return {
    ref: ghRef(w.github.host, owner, repo, p.number),
    provider: "github",
    repo: repoFull,
    number: p.number,
    title: p.title,
    author: p.user?.login ?? "",
    updated: p.updated_at,
    draft: !!p.draft,
    url: p.html_url,
  };
}

export const github: Provider = {
  id: "github",

  async whoami(w) {
    if (w.github.actor === "off") return null;
    if (w.github.actor === "app") return w.github.app ? { login: `${w.github.app.slug}[bot]`, via: "GitHub App" } : null;
    try {
      return { login: await userLogin(w), via: w.github.actor === "gh" ? "gh login" : "token" };
    } catch {
      return null;
    }
  },

  lists(w) {
    if (w.github.actor === "off") return [];
    if (w.github.actor === "app") return [{ id: "open", label: "Open PRs (app repos)" }];
    return [
      { id: "requested", label: "Review requested" },
      { id: "mine", label: "Mine" },
      { id: "involved", label: "Involved" },
    ];
  },

  async list(w, list) {
    if (w.github.actor === "app") {
      if (!w.github.app) return [];
      const jwt = appJwt(w.github.app);
      const installs: any[] = await rest(w.github.host, jwt, "GET", "/app/installations?per_page=100");
      const out: ListItem[] = [];
      for (const inst of installs) {
        const owner = inst.account?.login ?? "";
        if (w.orgs.length && !w.orgs.some((o) => o.toLowerCase() === owner.toLowerCase())) continue;
        const t = await rest(w.github.host, jwt, "POST", `/app/installations/${inst.id}/access_tokens`);
        const repos: any = await rest(w.github.host, t.token, "GET", "/installation/repositories?per_page=100");
        const recent = (repos.repositories as any[]).sort((a, b) => Date.parse(b.pushed_at) - Date.parse(a.pushed_at)).slice(0, 25);
        const pulls = await Promise.all(recent.map((r) => rest(w.github.host, t.token, "GET", `/repos/${r.full_name}/pulls?state=open&sort=updated&direction=desc&per_page=20`).then((ps: any[]) => ps.map((p) => item(w, p, r.full_name)))));
        out.push(...pulls.flat());
      }
      return out.sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated)).slice(0, 100);
    }
    const me = await userLogin(w);
    const q = { requested: `review-requested:${me}`, mine: `author:${me}`, involved: `involves:${me}` }[list];
    if (!q) throw new HttpError(400, `unknown list "${list}"`);
    const query = encodeURIComponent(`is:pr is:open archived:false ${q} ${scopeQuery(w)}`.trim());
    const r = await api(w, "GET", `/search/issues?q=${query}&sort=updated&order=desc&per_page=50`);
    return (r.items as any[]).map((p) => item(w, { ...p, draft: p.draft }, p.repository_url.split("/repos/")[1]));
  },

  async fetch(w, input) {
    const r = parseGitHubRef(input, w.github.host);
    if (!r) throw new HttpError(400, "not a GitHub PR reference");
    const { owner, repo, number } = r;
    const ws = r.host === w.github.host ? w : { ...w, github: { ...w.github, host: r.host } };
    const o = { owner, repo };
    const pr = await api(ws, "GET", `/repos/${owner}/${repo}/pulls/${number}`, o);
    const diff: string = await api(ws, "GET", `/repos/${owner}/${repo}/pulls/${number}`, { ...o, accept: "application/vnd.github.diff", raw: true });
    const read = (sha: string) => async (path: string) => {
      try {
        return await api(ws, "GET", `/repos/${owner}/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g, "/")}?ref=${sha}`, { ...o, accept: "application/vnd.github.raw", raw: true });
      } catch {
        return null;
      }
    };
    return {
      ref: ghRef(r.host, owner, repo, number),
      provider: "github",
      owner,
      repo: `${owner}/${repo}`,
      number,
      title: pr.title,
      body: pr.body ?? "",
      author: pr.user?.login ?? "",
      url: pr.html_url,
      base_label: pr.base.ref,
      head_label: pr.head.ref,
      head_sha: pr.head.sha,
      base_sha: pr.base.sha,
      diff,
      can_post: true,
      readHead: read(pr.head.sha),
      readBase: read(pr.base.sha),
    } satisfies Change;
  },

  async post(w, input: PostInput): Promise<PostResult> {
    const r = parseGitHubRef(input.ref, w.github.host)!;
    const ws = r.host === w.github.host ? w : { ...w, github: { ...w.github, host: r.host } };
    const comments = input.comments.map((c) => ({
      path: c.path,
      line: c.line,
      side: c.side,
      body: c.body,
      ...(c.start_line ? { start_line: c.start_line, start_side: c.side } : {}),
    }));
    // The event is fixed: a review that only comments.
    const payload = { commit_id: input.head_sha, event: "COMMENT" as const, body: input.body, comments };
    const res = await api(ws, "POST", `/repos/${r.owner}/${r.repo}/pulls/${r.number}/reviews`, { owner: r.owner, repo: r.repo, body: payload });
    return { url: res.html_url ?? null, inline: comments.length, failed: 0 };
  },

  async updateDescription(w, ref, update: DescriptionUpdate) {
    const r = parseGitHubRef(ref, w.github.host);
    if (!r) throw new HttpError(400, "not a GitHub PR reference");
    if (update.body.length > MAX_BODY) throw new HttpError(400, `GitHub takes PR descriptions up to ${MAX_BODY} characters; this one has ${update.body.length}`);
    const ws = r.host === w.github.host ? w : { ...w, github: { ...w.github, host: r.host } };
    const body = update.title === undefined ? { body: update.body } : { title: update.title, body: update.body };
    const pr = await api(ws, "PATCH", `/repos/${r.owner}/${r.repo}/pulls/${r.number}`, { owner: r.owner, repo: r.repo, body });
    return { url: pr?.html_url ?? null };
  },
};

// ---------------------------------------------------------------- GitHub App (manifest flow)

const pendingApps = new Map<string, { ws: string; host: string; at: number }>();

/**
 * The manifest form the browser posts to GitHub. GitHub creates the app, then
 * sends the browser back to `redirect_url` with a one-time code.
 */
export function appManifest(w: Workspace, origin: string, org: string) {
  // The tenant id leads the state so main can route GitHub's callback to this worker.
  const state = `${w.id}.${randomBytes(16).toString("hex")}`;
  pendingApps.set(state, { ws: w.id, host: w.github.host, at: Date.now() });
  const suffix = randomBytes(2).toString("hex");
  const manifest = {
    name: `corev ${w.name}`.slice(0, 28) + ` ${suffix}`,
    url: "https://github.com/phuzle/corev",
    description: "corev: AI code review that you run yourself. It only comments; it never approves.",
    redirect_url: `${origin}/api/github/app/callback`,
    setup_url: `${origin}/w/${encodeURIComponent(w.id)}/git-hosts?app=installed`,
    public: false,
    // corev reviews when you click Review, so the webhook is off.
    hook_attributes: { url: "https://example.invalid/corev-webhook", active: false },
    default_permissions: { pull_requests: "write", contents: "read", metadata: "read" },
    default_events: [],
  };
  const base = webBase(w.github.host);
  const action = org ? `${base}/organizations/${encodeURIComponent(org)}/settings/apps/new?state=${state}` : `${base}/settings/apps/new?state=${state}`;
  return { action, manifest: JSON.stringify(manifest), state };
}

/** Exchanges the one-time code for the app's id and private key, and saves them to the workspace. */
export async function finishAppManifest(code: string, state: string): Promise<{ ws: string; install_url: string }> {
  const p = pendingApps.get(state);
  pendingApps.delete(state);
  if (!p || Date.now() - p.at > 3_600_000) throw new HttpError(400, "this GitHub App setup link expired: start again from Settings");
  if (!/^[\w-]+$/.test(code)) throw new HttpError(400, "bad code");
  const a = await rest(p.host, null, "POST", `/app-manifests/${code}/conversions`);
  const app: GitHubApp = {
    id: a.id,
    slug: a.slug,
    name: a.name,
    owner: a.owner?.login ?? "",
    client_id: a.client_id,
    pem: a.pem,
    webhook_secret: a.webhook_secret ?? "",
    html_url: a.html_url,
  };
  updateWorkspace(p.ws, (w) => {
    w.github.app = app;
    w.github.actor = "app";
  });
  return { ws: p.ws, install_url: `${webBase(p.host)}/apps/${app.slug}/installations/new` };
}
