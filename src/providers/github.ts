import { createHmac, createSign, randomBytes, timingSafeEqual } from "node:crypto";
import { type GitHubApp, type Workspace, updateWorkspace } from "../config";
import { HttpError, run } from "../exec";
import { instanceFetch } from "../policy/outbound-fetch";
import { inWorker, tenant } from "../worker/context";
import { githubPulls, githubPullsByRef } from "./github-pulls";
import { githubPanel } from "./github-panel";
import { MAX_BRANCH_COMMITS, pool, writtenAt } from "./host";
import type { BaseTree, Change, ChangeComment, CheckRun, DescriptionUpdate, ListItem, OpenChange, PostComment, PostInput, PostResult, Provider, WebhookEvent } from "./types";

/**
 * GitHub over its REST API. The token comes from the workspace's actor:
 *   gh    - a `gh` login (`gh auth token`): this computer's, or the workspace's own
 *           (`gh auth login --web` in the worker's sandbox home, see github-cli.ts)
 *   token - a pasted token
 *   app   - your own GitHub App, as `<app>[bot]` (installation tokens, cached per tenant)
 * Enterprise Server: set the host; the API is then https://<host>/api/v3.
 */

const API_VERSION = "2022-11-28";
/** GitHub refuses PR bodies over 65,536 characters. */
const MAX_BODY = 65_536;
/** Base trees longer than this are cut (and marked truncated). */
const MAX_TREE = 50_000;
const DEFAULT_LOG_BYTES = 64 * 1024;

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
  const args = ["gh", "auth", "token", `--hostname=${w.github.host}`];
  if (w.github.gh_user) args.push(`--user=${w.github.gh_user}`);
  const r = await run(args, { timeoutMs: 15_000 });
  if (r.code === 127) throw new HttpError(501, "gh isn't installed: install it (brew install gh) or pick another GitHub actor in Settings");
  if (!r.ok || !r.stdout.trim()) throw new HttpError(401, `not logged in to gh for ${w.github.host}${w.github.gh_user ? ` as ${w.github.gh_user}` : ""}: log in from Git hosts → GitHub, or run \`gh auth login\``);
  return r.stdout.trim();
}

/** Drops cached gh tokens and logins (after a gh login or logout). */
export function forgetGhLogin() {
  ghTokens.clear();
  logins.clear();
}

export function appJwt(app: Pick<GitHubApp, "id" | "pem">): string {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iat: now - 60, exp: now + 540, iss: String(app.id) })}`;
  const sig = createSign("RSA-SHA256").update(unsigned).sign(app.pem).toString("base64url");
  return `${unsigned}.${sig}`;
}

/** Installation tokens, per tenant, host and installation; refreshed two minutes before they expire. */
const installTokens = new Map<string, { token: string; expires: number }>();
/** "owner/repo" (or "owner") → installation id, for ten minutes. */
const installIds = new Map<string, { id: number; at: number }>();

function requireApp(w: Workspace): GitHubApp {
  if (!w.github.app) throw new HttpError(400, "no GitHub App in this workspace: create one in Git hosts → GitHub");
  // Whoever changes the host must not get the app's keys sent there.
  if (w.github.app.host && w.github.app.host !== w.github.host) throw new HttpError(409, `this workspace's GitHub App is on ${w.github.app.host}, not ${w.github.host}: create one there`);
  return w.github.app;
}

/** An installation token for one installation of the workspace's app. */
export async function installationToken(w: Workspace, installation: number): Promise<string> {
  const app = requireApp(w);
  const key = `${w.id}:${w.github.host}:${app.id}:${installation}`;
  const hit = installTokens.get(key);
  if (hit && hit.expires - Date.now() > 120_000) return hit.token;
  const ask = (permissions?: Record<string, string>) => rest(w.github.host, appJwt(app), "POST", `/app/installations/${installation}/access_tokens`, permissions ? { body: { permissions } } : {});
  let t = await ask();
  // The everyday token can't change the repo's rules or set checks, whatever the app was granted: scopedToken is for that.
  const given: Record<string, string> = t.permissions ?? {};
  if (given.administration || given.organization_administration || given.checks === "write" || given.statuses === "write") {
    await dropToken(w, t.token);
    const { administration: _a, organization_administration: _o, ...rest_ } = given;
    t = await ask({ ...rest_, ...(given.checks ? { checks: "read" } : {}), ...(given.statuses ? { statuses: "read" } : {}) });
  }
  installTokens.set(key, { token: t.token, expires: Date.parse(t.expires_at) || Date.now() + 3_000_000 });
  return t.token;
}

const dropToken = (w: Workspace, token: string) => rest(w.github.host, token, "DELETE", "/installation/token").catch(() => {});

/**
 * Runs `fn` with an app token for one repo that carries only `permissions`, then cancels the token.
 * GitHub answers 422 when the installation doesn't have one of them.
 */
export async function withScopedToken<T>(w: Workspace, owner: string, repo: string, permissions: Record<string, string>, fn: (token: string) => Promise<T>): Promise<T> {
  const id = await installationId(w, owner, repo);
  const t = await rest(w.github.host, appJwt(requireApp(w)), "POST", `/app/installations/${id}/access_tokens`, { body: { repositories: [repo], permissions } });
  try {
    return await fn(t.token);
  } finally {
    await dropToken(w, t.token);
  }
}

/** A token of the app's for reading this repo, whatever the workspace's actor is now. */
export const appReadToken = (w: Workspace, owner: string, repo: string) => appToken(w, owner, repo);

const appToken = async (w: Workspace, owner: string, repo?: string) => installationToken(w, await installationId(w, owner, repo));

async function installationId(w: Workspace, owner: string, repo?: string): Promise<number> {
  const app = requireApp(w);
  const what = repo ? `${owner}/${repo}` : owner;
  const key = `${w.id}:${w.github.host}:${app.id}:${what.toLowerCase()}`;
  let id = installIds.get(key);
  if (!id || Date.now() - id.at > 600_000) {
    const path = repo ? `/repos/${owner}/${repo}/installation` : `/users/${owner}/installation`;
    const inst = await rest(w.github.host, appJwt(app), "GET", path).catch((e) => {
      if (e instanceof HttpError && e.status === 404) {
        throw new HttpError(403, `${app.name} isn't installed on ${what}: install it from ${webBase(w.github.host)}/apps/${app.slug}/installations/new`);
      }
      throw e;
    });
    id = { id: inst.id, at: Date.now() };
    installIds.set(key, id);
  }
  return id.id;
}

/** Forgets cached installation tokens (the app was removed or replaced). */
export function forgetAppTokens() {
  installTokens.clear();
  installIds.clear();
}

/** The token the workspace's GitHub actor uses (for an app: the installation's for `owner`). */
export async function githubToken(w: Workspace, owner?: string, repo?: string): Promise<string> {
  return token(w, owner, repo);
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

export interface RestOpts {
  accept?: string;
  body?: unknown;
  raw?: boolean;
  headers?: Record<string, string>;
}

/** One request. Returns the response whatever its status; throws only when the host can't be reached. */
export async function send(host: string, auth: string | null, method: string, pathOrUrl: string, opts: RestOpts & { redirect?: "follow" | "manual" | "error" } = {}): Promise<Response> {
  const headers: Record<string, string> = {
    Accept: opts.accept ?? "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION,
    "User-Agent": "corev",
    ...opts.headers,
  };
  if (auth) headers.Authorization = `Bearer ${auth}`;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const url = /^https?:\/\//.test(pathOrUrl) ? sameOrigin(host, pathOrUrl) : apiBase(host) + pathOrUrl;
  try {
    return await instanceFetch(url, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), redirect: opts.redirect, signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, `can't reach ${host}: ${(e as Error).message}`);
  }
}

/** A full URL (a Link header, a GraphQL endpoint) only when it's on the configured host's API: the token goes with it. */
function sameOrigin(host: string, url: string): string {
  const want = new URL(apiBase(host)).origin;
  let got: string;
  try {
    got = new URL(url).origin;
  } catch {
    throw new HttpError(502, `GitHub (${host}) sent a link corev can't read`);
  }
  if (got !== want) throw new HttpError(502, `GitHub (${host}) sent a link to ${got}; corev only sends the token to ${want}`);
  return url;
}

export async function failure(res: Response, method: string, path: string): Promise<HttpError> {
  let msg = res.statusText;
  try {
    const j: any = await res.json();
    msg = [j.message, ...(j.errors ?? []).map((e: any) => (typeof e === "string" ? e : e.message ?? e.code))].filter(Boolean).join(": ");
  } catch {}
  const status = res.status === 401 ? 401 : [403, 404, 409, 410, 422].includes(res.status) ? res.status : 502;
  return new HttpError(status, `GitHub ${method} ${path.replace(/^https?:\/\/[^/]+/, "").split("?")[0]}: ${msg}`);
}

export async function rest(host: string, auth: string | null, method: string, path: string, opts: RestOpts = {}): Promise<any> {
  const res = await send(host, auth, method, path, opts);
  if (!res.ok) throw await failure(res, method, path);
  if (opts.raw) return res.text();
  return res.status === 204 ? null : res.json();
}

/** GETs every page of a list endpoint (following `Link: rel="next"`), up to `maxPages`. */
export async function paged(host: string, auth: string, path: string, opts: { key?: string; maxPages?: number } = {}): Promise<any[]> {
  const out: any[] = [];
  let url: string | null = path;
  for (let page = 0; url && page < (opts.maxPages ?? 10); page++) {
    const res = await send(host, auth, "GET", url);
    if (!res.ok) throw await failure(res, "GET", url);
    const j: any = await res.json();
    out.push(...(opts.key ? (j[opts.key] ?? []) : j));
    url = nextLink(res.headers.get("link"));
  }
  return out;
}

export function nextLink(link: string | null): string | null {
  const m = link?.match(/<([^>]+)>\s*;\s*rel="next"/);
  return m ? m[1] : null;
}

async function api(w: Workspace, method: string, path: string, opts: RestOpts & { owner?: string; repo?: string } = {}) {
  return rest(w.github.host, await token(w, opts.owner, opts.repo), method, path, opts);
}

/**
 * Keeps only the last `maxBytes` of a response body while it streams, so a huge CI log
 * never sits in memory whole. A cut first line is dropped.
 */
export async function tailText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return "";
  const parts: Uint8Array[] = [];
  let total = 0;
  let cut = false;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    parts.push(chunk);
    total += chunk.length;
    while (parts.length > 1 && total - parts[0].length >= maxBytes) {
      total -= parts.shift()!.length;
      cut = true;
    }
  }
  let buf = Buffer.concat(parts);
  if (buf.length > maxBytes) {
    buf = buf.subarray(buf.length - maxBytes);
    cut = true;
  }
  let text = new TextDecoder("utf-8", { fatal: false }).decode(buf);
  if (cut) {
    const nl = text.indexOf("\n");
    text = nl >= 0 ? text.slice(nl + 1) : text;
  }
  return text;
}

/** Removes terminal colour codes and GitHub Actions' per-line timestamps. */
export function cleanLog(text: string): string {
  return text
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "")
    .replace(/^\uFEFF/, "")
    .replace(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z ?/gm, "");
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

/** A PR ref, and the workspace pointed at its host. */
function forRef(w: Workspace, input: string) {
  const r = parseGitHubRef(input, w.github.host);
  if (!r) throw new HttpError(400, `not a GitHub PR reference: ${input}`);
  return { r, ws: onWorkspaceHost(w, r.host), o: { owner: r.owner, repo: r.repo } };
}

/** "owner/repo" or "host/owner/repo". */
function forRepo(w: Workspace, repo: string) {
  const parts = repo.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "").split("/");
  let host = w.github.host;
  if (parts.length === 3 && parts[0].includes(".")) host = parts.shift()!;
  if (parts.length !== 2 || !parts.every((p) => /^[\w.-]+$/.test(p))) throw new HttpError(400, `not a GitHub repo: ${repo} (use owner/repo)`);
  return { ws: onWorkspaceHost(w, host), owner: parts[0], repo: parts[1], o: { owner: parts[0], repo: parts[1] } };
}

/**
 * The workspace's token, gh login or app goes only to its own GitHub host: a ref naming another
 * host (https://elsewhere.example/o/r/pull/1) is refused, never sent there with those credentials.
 */
function onWorkspaceHost(w: Workspace, host: string): Workspace {
  if (host.toLowerCase() === w.github.host.toLowerCase()) return w;
  throw new HttpError(400, `${host} isn't this workspace's GitHub (${w.github.host}): corev sends its GitHub credentials only there. For another server, add it in Connectors → Git hosts`);
}

const encPath = (p: string) => encodeURIComponent(p).replace(/%2F/g, "/");

// ---------------------------------------------------------------- CI

function runState(status: string, conclusion: string | null): CheckRun["state"] {
  if (status !== "completed") return status === "in_progress" ? "running" : "queued";
  switch (conclusion) {
    case "success":
      return "passed";
    case "failure":
    case "timed_out":
    case "action_required":
    case "startup_failure":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "skipped":
      return "skipped";
    default:
      return "neutral";
  }
}

function statusState(state: string): CheckRun["state"] {
  if (state === "success") return "passed";
  if (state === "failure" || state === "error") return "failed";
  return "running";
}

/** Check names the base branch requires (branch protection and rulesets), or null when GitHub won't say. */
async function requiredChecks(w: Workspace, owner: string, repo: string, branch: string): Promise<Set<string> | null> {
  const o = { owner, repo };
  const b = encPath(branch);
  const [prot, rules] = await Promise.all([
    api(w, "GET", `/repos/${owner}/${repo}/branches/${b}`, o).catch(() => null),
    api(w, "GET", `/repos/${owner}/${repo}/rules/branches/${b}`, o).catch(() => null),
  ]);
  if (!prot && !rules) return null;
  const names = new Set<string>();
  const rsc = prot?.protection?.required_status_checks;
  for (const c of rsc?.contexts ?? []) names.add(c);
  for (const c of rsc?.checks ?? []) if (c?.context) names.add(c.context);
  for (const r of Array.isArray(rules) ? rules : []) {
    if (r?.type !== "required_status_checks") continue;
    for (const c of r.parameters?.required_status_checks ?? []) if (c?.context) names.add(c.context);
  }
  return names;
}

/** corev's own approval check waits for people: it isn't CI, and a review that waited for it could wait for itself. */
export const ownCheck = (mine: number | undefined, name: unknown, app: unknown) => mine !== undefined && app === mine && String(name).startsWith("corev/approvals (");

async function checksOn(w: Workspace, owner: string, repo: string, sha: string, required: Set<string> | null): Promise<CheckRun[]> {
  const o = { owner, repo };
  const auth = await token(w, owner, repo);
  const [runs, statuses] = await Promise.all([
    paged(w.github.host, auth, `/repos/${owner}/${repo}/commits/${sha}/check-runs?filter=latest&per_page=100`, { key: "check_runs" }),
    api(w, "GET", `/repos/${owner}/${repo}/commits/${sha}/status?per_page=100`, o).catch((e) => {
      if (e instanceof HttpError && e.status === 404) return { statuses: [] };
      throw e;
    }),
  ]);
  const req = (name: string) => (required ? { required: required.has(name) } : {});
  const out: CheckRun[] = runs.filter((c: any) => !ownCheck(w.github.app?.id, c.name, c.app?.id)).map((c: any) => ({
    id: `check:${c.id}`,
    name: c.name,
    state: runState(c.status, c.conclusion),
    ...req(c.name),
    url: c.html_url ?? c.details_url ?? null,
    ...(c.started_at ? { started: c.started_at } : {}),
    ...(c.completed_at ? { finished: c.completed_at } : {}),
  }));
  for (const s of (statuses?.statuses ?? []) as any[]) {
    out.push({
      id: `status:${s.id}`,
      name: s.context,
      state: statusState(s.state),
      ...req(s.context),
      url: s.target_url || null,
      ...(s.created_at ? { started: s.created_at } : {}),
      ...(s.state !== "pending" && s.updated_at ? { finished: s.updated_at } : {}),
    });
  }
  return out;
}

// ---------------------------------------------------------------- provider

const logins = new Map<string, string>();

async function userLogin(w: Workspace): Promise<string> {
  const key = `${w.id}:${w.github.actor}:${w.github.gh_user}:${w.github.host}`;
  if (!logins.has(key)) logins.set(key, (await api(w, "GET", "/user")).login);
  return logins.get(key)!;
}

export const scopeQuery = (w: Workspace) => w.orgs.filter((o) => !o.includes("/")).map((o) => `user:${o}`).join(" ");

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

/** The app's installations and the repos each one covers (see github-app.ts for the picker). */
export async function appInstallations(w: Workspace): Promise<{ id: number; account: any; permissions?: Record<string, string>; repository_selection: string; html_url: string; suspended_at: string | null; app_slug?: string }[]> {
  const app = requireApp(w);
  return paged(w.github.host, appJwt(app), "/app/installations?per_page=100", { maxPages: 5 });
}

export async function installationRepos(w: Workspace, installation: number, maxPages = 10): Promise<{ repos: any[]; total: number }> {
  const auth = await installationToken(w, installation);
  const out: any[] = [];
  let total = 0;
  let url: string | null = "/installation/repositories?per_page=100";
  for (let page = 0; url && page < maxPages; page++) {
    const res = await send(w.github.host, auth, "GET", url);
    if (!res.ok) throw await failure(res, "GET", url);
    const j: any = await res.json();
    total = j.total_count ?? total;
    out.push(...(j.repositories ?? []));
    url = nextLink(res.headers.get("link"));
  }
  return { repos: out, total: Math.max(total, out.length) };
}

/** Tenant kv key for the repos picked in the GitHub card ("owner/repo", lower case). */
export const PICKED_REPOS_KEY = "github.app.repos";

/** Repos picked in the GitHub card's picker; empty means "every repo the app can see". */
export async function pickedRepos(): Promise<string[]> {
  if (!inWorker()) return [];
  return (await tenant().store.get<string[]>(PICKED_REPOS_KEY)) ?? [];
}

async function baseTree(w: Workspace, owner: string, repo: string, sha: string): Promise<BaseTree | null> {
  try {
    const t = await api(w, "GET", `/repos/${owner}/${repo}/git/trees/${sha}?recursive=1`, { owner, repo });
    const blobs = ((t.tree ?? []) as any[]).filter((e) => e.type === "blob");
    const kept = blobs.slice(0, MAX_TREE);
    const sizes: Record<string, number> = {};
    for (const e of kept) if (typeof e.size === "number") sizes[e.path] = e.size;
    return { files: kept.map((e) => e.path), sizes, truncated: !!t.truncated || blobs.length > MAX_TREE };
  } catch {
    return null;
  }
}

/** Matches posted review comments back to the keys corev gave them. */
function matchIds(sent: PostComment[], got: any[]): Record<string, string> {
  const ids: Record<string, string> = {};
  const used = new Set<number>();
  for (const c of sent) {
    if (!c.key) continue;
    const i = got.findIndex((g, k) => !used.has(k) && g.path === c.path && g.body === c.body && (g.line ?? g.original_line) === c.line);
    const j = i >= 0 ? i : got.findIndex((g, k) => !used.has(k) && g.path === c.path && g.body === c.body);
    if (j < 0) continue;
    used.add(j);
    ids[c.key] = String(got[j].id);
  }
  return ids;
}

function withFailed(body: string, failed: PostComment[]): string {
  if (!failed.length) return body;
  const lines = failed.map((c) => `- \`${c.path}:${c.line}\` ${c.body.replace(/\n+/g, " ")}`);
  return `${body}\n\n**Comments that couldn't be placed on a line:**\n${lines.join("\n")}`;
}

export const github: Provider = {
  id: "github",

  async whoami(w) {
    if (w.github.actor === "off") return null;
    if (w.github.actor === "app") return w.github.app ? { login: `${w.github.app.slug}[bot]`, via: "GitHub App" } : null;
    try {
      return { login: await userLogin(w), via: w.github.actor === "gh" ? (process.env.COREV_HOST_CREDENTIALS === "1" ? "gh login (this computer)" : "gh login") : "token" };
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
      const picked = new Set((await pickedRepos()).map((r) => r.toLowerCase()));
      const installs = await appInstallations(w);
      const out: ListItem[] = [];
      for (const inst of installs) {
        if (inst.suspended_at) continue;
        const owner = inst.account?.login ?? "";
        if (w.orgs.length && !w.orgs.some((o) => o.toLowerCase() === owner.toLowerCase())) continue;
        const auth = await installationToken(w, inst.id);
        const { repos } = await installationRepos(w, inst.id, 3);
        const chosen = picked.size ? repos.filter((r) => picked.has(String(r.full_name).toLowerCase())) : repos.sort((a, b) => Date.parse(b.pushed_at) - Date.parse(a.pushed_at)).slice(0, 25);
        const pulls = await Promise.all(chosen.map((r) => rest(w.github.host, auth, "GET", `/repos/${r.full_name}/pulls?state=open&sort=updated&direction=desc&per_page=20`).then((ps: any[]) => ps.map((p) => item(w, p, r.full_name)))));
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
    const { r, ws, o } = forRef(w, input);
    const { owner, repo, number } = r;
    const pr = await api(ws, "GET", `/repos/${owner}/${repo}/pulls/${number}`, o);
    const diff: string = await api(ws, "GET", `/repos/${owner}/${repo}/pulls/${number}`, { ...o, accept: "application/vnd.github.diff", raw: true });
    const read = (sha: string) => async (path: string) => {
      try {
        return await api(ws, "GET", `/repos/${owner}/${repo}/contents/${encPath(path)}?ref=${sha}`, { ...o, accept: "application/vnd.github.raw", raw: true });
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
      baseTree: () => baseTree(ws, owner, repo, pr.base.sha),
    } satisfies Change;
  },

  async post(w, input: PostInput): Promise<PostResult> {
    const { r, ws, o } = forRef(w, input.ref);
    const comments = input.comments.map((c) => ({
      path: c.path,
      line: c.line,
      side: c.side,
      body: c.body,
      ...(c.start_line ? { start_line: c.start_line, start_side: c.side } : {}),
    }));
    // The event is fixed: a review that only comments.
    const path = `/repos/${r.owner}/${r.repo}/pulls/${r.number}/reviews`;
    let res: any;
    try {
      res = await api(ws, "POST", path, { ...o, body: { commit_id: input.head_sha, event: "COMMENT" as const, body: input.body, comments } });
    } catch (e) {
      // GitHub refuses the whole review when one line isn't in the diff (422). Post the
      // summary with every comment listed in it instead of losing the review.
      if (!(e instanceof HttpError && e.status === 422 && comments.length)) throw e;
      res = await api(ws, "POST", path, { ...o, body: { commit_id: input.head_sha, event: "COMMENT" as const, body: withFailed(input.body, input.comments), comments: [] } });
      return { url: res.html_url ?? null, inline: 0, failed: comments.length };
    }
    const out: PostResult = { url: res.html_url ?? null, inline: comments.length, failed: 0 };
    if (input.comments.some((c) => c.key) && res.id) {
      try {
        const got = await paged(ws.github.host, await token(ws, r.owner, r.repo), `/repos/${r.owner}/${r.repo}/pulls/${r.number}/reviews/${res.id}/comments?per_page=100`, { maxPages: 5 });
        out.ids = matchIds(input.comments, got);
      } catch {
        // The review is posted; ids only enable replies later.
      }
    }
    return out;
  },

  async updateDescription(w, ref, update: DescriptionUpdate) {
    const { r, ws, o } = forRef(w, ref);
    if (update.body.length > MAX_BODY) throw new HttpError(400, `GitHub takes PR descriptions up to ${MAX_BODY} characters; this one has ${update.body.length}`);
    const body = update.title === undefined ? { body: update.body } : { title: update.title, body: update.body };
    const pr = await api(ws, "PATCH", `/repos/${r.owner}/${r.repo}/pulls/${r.number}`, { ...o, body });
    return { url: pr?.html_url ?? null };
  },

  // ---- M5

  async open(w, repoName, opts) {
    const { ws, owner, repo } = forRepo(w, repoName);
    const auth = await token(ws, owner, repo);
    const first = `/repos/${owner}/${repo}/pulls?state=open&sort=updated&direction=desc&per_page=100`;
    const res = await send(ws.github.host, auth, "GET", first, { headers: opts?.etag ? { "If-None-Match": opts.etag } : {} });
    const etag = res.headers.get("etag") ?? opts?.etag;
    if (res.status === 304) return { items: [], etag: etag ?? undefined, notModified: true };
    if (!res.ok) throw await failure(res, "GET", first);
    const rows = (await res.json()) as any[];
    let next = nextLink(res.headers.get("link"));
    for (let page = 1; next && page < 5; page++) {
      const r2 = await send(ws.github.host, auth, "GET", next);
      if (!r2.ok) throw await failure(r2, "GET", next);
      rows.push(...((await r2.json()) as any[]));
      next = nextLink(r2.headers.get("link"));
    }
    const items: OpenChange[] = rows.map((p) => ({
      ref: ghRef(ws.github.host, owner, repo, p.number),
      number: p.number,
      title: p.title,
      author: p.user?.login ?? "",
      head_sha: p.head?.sha ?? "",
      labels: ((p.labels ?? []) as any[]).map((l) => l.name),
      draft: !!p.draft,
      updated: p.updated_at,
    }));
    return { items, ...(etag ? { etag } : {}) };
  },

  async comments(w, ref, since) {
    const { r, ws } = forRef(w, ref);
    const auth = await token(ws, r.owner, r.repo);
    const q = `since=${encodeURIComponent(since)}&per_page=100`;
    const [issue, review] = await Promise.all([
      paged(ws.github.host, auth, `/repos/${r.owner}/${r.repo}/issues/${r.number}/comments?${q}`),
      paged(ws.github.host, auth, `/repos/${r.owner}/${r.repo}/pulls/${r.number}/comments?${q}`),
    ]);
    const from = Date.parse(since) || 0;
    // `since` filters on updated_at: keep only comments written since then, not old ones edited.
    return [...issue, ...review]
      .filter((c) => Date.parse(c.created_at) >= from)
      .map((c): ChangeComment => ({ id: String(c.id), body: c.body ?? "", author: c.user?.login ?? "", at: c.created_at }))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  },

  async reply(w, ref, commentId, body) {
    const { r, ws, o } = forRef(w, ref);
    if (!/^\d+$/.test(commentId)) throw new HttpError(400, "not a GitHub review comment id");
    const c = await api(ws, "POST", `/repos/${r.owner}/${r.repo}/pulls/${r.number}/comments/${commentId}/replies`, { ...o, body: { body } });
    return { url: c?.html_url ?? null };
  },

  async checks(w, ref, sha) {
    const { r, ws, o } = forRef(w, ref);
    const pr = await api(ws, "GET", `/repos/${r.owner}/${r.repo}/pulls/${r.number}`, o);
    const required = await requiredChecks(ws, r.owner, r.repo, pr.base.ref);
    return checksOn(ws, r.owner, r.repo, sha, required);
  },

  async checkLog(w, ref, checkId, maxBytes = DEFAULT_LOG_BYTES) {
    const { r, ws, o } = forRef(w, ref);
    const m = checkId.match(/^check:(\d+)$/);
    if (!m) return null; // commit statuses have no log on GitHub
    const run = await api(ws, "GET", `/repos/${r.owner}/${r.repo}/check-runs/${m[1]}`, o);
    if (run.app?.slug === "github-actions") {
      // For Actions, the check run id is the job id. The logs answer with a redirect to
      // short-lived storage, which must not get the token.
      const auth = await token(ws, r.owner, r.repo);
      const path = `/repos/${r.owner}/${r.repo}/actions/jobs/${m[1]}/logs`;
      const res = await send(ws.github.host, auth, "GET", path, { redirect: "manual" });
      let body: Response | null = null;
      const to = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && to?.startsWith("https://")) {
        try {
          body = await instanceFetch(to, { headers: { "User-Agent": "corev" }, signal: AbortSignal.timeout(60_000) });
        } catch (e) {
          throw new HttpError(502, `can't download the log: ${(e as Error).message}`);
        }
      } else if (res.ok) body = res;
      if (body?.ok) return cleanLog(await tailText(body, maxBytes));
      // Expired or deleted logs (410/404): fall back to the check's own summary.
    }
    const text = [run.output?.title, run.output?.summary, run.output?.text].filter(Boolean).join("\n\n");
    if (!text) return null;
    const b = Buffer.from(text);
    return b.length > maxBytes ? new TextDecoder().decode(b.subarray(b.length - maxBytes)) : text;
  },

  async branchChecks(w, repoName, branch, commits) {
    const { ws, owner, repo, o } = forRepo(w, repoName);
    const n = Math.max(1, Math.min(MAX_BRANCH_COMMITS, Math.floor(commits) || 1));
    const list: any[] = await api(ws, "GET", `/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=${n}`, o);
    const required = await requiredChecks(ws, owner, repo, branch);
    return pool(list.slice(0, n), 8, async (c) => ({ sha: c.sha as string, checks: await checksOn(ws, owner, repo, c.sha, required) }));
  },

  parseWebhook(headers, body, secret) {
    return parseGitHubWebhook(headers, body, secret);
  },

  // ---- T-02 PR pages (github-pulls.ts; read only)
  pulls: (w, q) => githubPulls(w, q),
  pullsByRef: (w, refs) => githubPullsByRef(w, refs),
  panel: (w, pr) => githubPanel(w, pr),
  prGaps: [],
};

// ---------------------------------------------------------------- webhooks

const lower = (h: Record<string, string>) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));

/** `X-Hub-Signature-256: sha256=<hex HMAC of the raw body>`, compared in constant time. Throws 401 on any mismatch. */
export function checkHubSignature(body: string, secret: string, given: string | undefined) {
  if (!secret) throw new HttpError(401, "no webhook secret is set: corev refuses unsigned deliveries");
  if (!given) throw new HttpError(401, "the delivery has no X-Hub-Signature-256 header");
  const want = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
  const got = Buffer.from(given.trim().toLowerCase());
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, "the webhook signature doesn't match the secret");
}

function hookRef(p: any, number: number | undefined): string | null {
  const full: string | undefined = p.repository?.full_name;
  const html: string | undefined = p.repository?.html_url;
  if (!full || !html || !number) return null;
  let host: string;
  try {
    host = new URL(html).host;
  } catch {
    return null;
  }
  const [owner, repo] = full.split("/");
  return ghRef(host, owner, repo, number);
}

export function parseGitHubWebhook(headers: Record<string, string>, body: string, secret: string): WebhookEvent | null {
  const h = lower(headers);
  checkHubSignature(body, secret, h["x-hub-signature-256"]);
  const event = h["x-github-event"] ?? "";
  let p: any;
  try {
    p = JSON.parse(body);
  } catch {
    throw new HttpError(400, "the webhook body isn't JSON");
  }
  const action: string = p.action ?? "";
  switch (event) {
    case "pull_request": {
      const ref = hookRef(p, p.number ?? p.pull_request?.number);
      if (!ref) return null;
      const draft = p.pull_request?.draft === true ? { draft: true as const } : {};
      if (action === "opened" || action === "reopened" || action === "ready_for_review") return { kind: "pr.opened", ref, ...draft };
      if (action === "synchronize") return { kind: "pr.updated", ref, ...draft };
      if (action === "labeled" && p.label?.name) return { kind: "pr.labeled", ref, label: p.label.name };
      return null;
    }
    case "issue_comment": {
      if (action !== "created" || !p.issue?.pull_request) return null;
      const ref = hookRef(p, p.issue.number);
      return ref ? { kind: "pr.comment", ref, comment: { body: p.comment?.body ?? "", author: p.comment?.user?.login ?? p.sender?.login ?? "", ...writtenAt(p.comment?.created_at) } } : null;
    }
    case "pull_request_review_comment": {
      if (action !== "created") return null;
      const ref = hookRef(p, p.pull_request?.number);
      return ref ? { kind: "pr.comment", ref, comment: { body: p.comment?.body ?? "", author: p.comment?.user?.login ?? p.sender?.login ?? "", ...writtenAt(p.comment?.created_at) } } : null;
    }
    case "check_suite":
    case "workflow_run": {
      if (action !== "completed") return null;
      const prs: any[] = (event === "check_suite" ? p.check_suite?.pull_requests : p.workflow_run?.pull_requests) ?? [];
      const ref = hookRef(p, prs[0]?.number);
      return ref ? { kind: "ci.finished", ref } : null;
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------- GitHub App (manifest flow)

const pendingApps = new Map<string, { ws: string; host: string; origin: string; at: number }>();
export const userCallback = (origin: string) => `${origin}/api/github/user/callback`;

/**
 * The manifest form the browser posts to GitHub. GitHub creates the app, then
 * sends the browser back to `redirect_url` with a one-time code.
 */
/** `enforce`: also ask for what enforcing approval rules takes (src/enterprise/approvals/enforce.ts). */
export function appManifest(w: Workspace, origin: string, org: string, enforce = false) {
  // The tenant id leads the state so main can route GitHub's callback to this worker.
  const state = `${w.id}.${randomBytes(16).toString("hex")}`;
  pendingApps.set(state, { ws: w.id, host: w.github.host, origin, at: Date.now() });
  const suffix = randomBytes(2).toString("hex");
  const manifest = {
    name: `corev ${w.name}`.slice(0, 28) + ` ${suffix}`,
    url: "https://github.com/phuzle/corev",
    description: "corev: AI code review that you run yourself. It only comments; it never approves.",
    redirect_url: `${origin}/api/github/app/callback`,
    // Where people come back to after they connect their own account (src/accounts/).
    callback_urls: [userCallback(origin)],
    setup_url: `${origin}/w/${encodeURIComponent(w.id)}/git-hosts?app=installed`,
    public: false,
    // Off until a trigger sets a public webhook URL; polling works without it.
    hook_attributes: { url: "https://example.invalid/corev-webhook", active: false },
    // Read-only CI access lets corev wait for checks and read failed logs.
    default_permissions: { pull_requests: "write", issues: "write", contents: "read", metadata: "read", checks: enforce ? "write" : "read", statuses: "read", actions: "read", ...(enforce ? { administration: "write" } : {}) },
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
    host: p.host,
    id: a.id,
    slug: a.slug,
    name: a.name,
    owner: a.owner?.login ?? "",
    client_id: a.client_id,
    pem: a.pem,
    webhook_secret: a.webhook_secret ?? "",
    ...(a.client_secret ? { client_secret: a.client_secret, user_callback: userCallback(p.origin) } : {}),
    html_url: a.html_url,
  };
  forgetAppTokens();
  await updateWorkspace(p.ws, (w) => {
    w.github.app = app;
    w.github.actor = "app";
  });
  return { ws: p.ws, install_url: `${webBase(p.host)}/apps/${app.slug}/installations/new` };
}
