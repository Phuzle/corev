import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "../exec";
import { type Fetch, type HostAccount, type HostProvider, type HostRef, MAX_BRANCH_COMMITS, MAX_TREE_FILES, pool, readTail, repoIdOf, type WebhookEvent, writtenAt } from "./host";
import { ciOf, isBot } from "../prs/next";
import type { PrInfo, PrReviewer } from "../shared/prs";
import { bitbucketPanel } from "./bitbucket-panel";
import type { BaseTree, Change, ChangeComment, CheckRun, DescriptionUpdate, ListItem, OpenChange, PostComment, PostInput, PostResult } from "./types";

/**
 * Bitbucket Cloud (`api.bitbucket.org/2.0`) and Bitbucket Data Center / Server
 * (`/rest/api/1.0`).
 *
 * Cloud auth: a workspace, project or repository access token (`token`, sent as
 * a bearer token), or `basic` with an Atlassian account email + API token, or a
 * user name + app password.
 * Data Center auth: an HTTP access token (`token`, bearer), or `basic` user name
 * + password or token.
 *
 * Data Center is used when the account sets an `api_base` (other than
 * api.bitbucket.org) or its host isn't bitbucket.org. `api_base` for Data Center
 * is the server's base URL (`https://git.example.com/bitbucket`); `/rest/api/1.0`
 * is added when missing.
 *
 * Bitbucket has no review object: corev posts inline comments, then one summary
 * comment. It never approves, requests changes or sets a participant status.
 */

const CLOUD_HOST = "bitbucket.org";
const TIMEOUT_MS = 60_000;
const MAX_JSON = 10 << 20;
const MAX_DIFF = 20 << 20;
/** readHead/readBase answer null past this: guideline files are small. */
const MAX_FILE = 1 << 20;
const AI_TAG = "🤖 _AI agent comment (corev)_";
/** Pages read per list (open PRs, comments, statuses). */
const MAX_PAGES = 5;
/** Pages read for a base tree (Cloud: 100 entries a page; Data Center: 1,000). */
const TREE_PAGES = { cloud: 200, dc: 60 };
export const SCOPE = {
  cloud: {
    user: `"Account: Read" (account, or read:user:bitbucket for API tokens)`,
    read: `"Pull requests: Read" (pullrequest, or read:pullrequest:bitbucket for API tokens)`,
    src: `"Repositories: Read" (repository, or read:repository:bitbucket for API tokens)`,
    admin: `"Repositories: Admin" (repository:admin, or admin:repository:bitbucket for API tokens)`,
    write: `"Pull requests: Write" (pullrequest:write, or write:pullrequest:bitbucket for API tokens)`,
  },
  dc: {
    user: `the "Repository read" permission`,
    read: `the "Repository read" permission (or "Project read")`,
    src: `the "Repository read" permission (or "Project read")`,
    write: `the "Repository read" permission (commenting on a pull request needs read access)`,
    edit: `the "Repository write" permission, or to be the pull request's author`,
  },
};

const enc = encodeURIComponent;
const dec = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const normHost = (h: string) => h.replace(/^[^/]+/, (x) => x.toLowerCase()).replace(/\/+$/, "");
/** "." and ".." would make the URL resolve to another API endpoint (also as %2e). */
const dotSegment = (s: string) => /^(\.|%2e){1,2}$/i.test(s);

/** A repo file path as URL segments, or null when it could climb out of the repo (`..`, empty segments). */
function encodeRepoPath(path: string): string | null {
  const segs = path.replace(/^\/+/, "").split("/");
  if (!segs.length || segs.some((s) => !s || dotSegment(s) || s.includes("\0"))) return null;
  return segs.map(enc).join("/");
}

export const bitbucketRef = (host: string, owner: string, repo: string, n: number) => `${host}/${owner}/${repo}#${n}`;

function mkRef(host: string, owner: string, repo: string, n: string): HostRef | null {
  const number = Number(n);
  if (!Number.isSafeInteger(number) || number < 1 || dotSegment(owner) || dotSegment(repo)) return null;
  const h = normHost(host);
  return { kind: "bitbucket", host: h, owner, repo, number, ref: bitbucketRef(h, owner, repo, number) };
}

/**
 * Cloud: `https://bitbucket.org/ws/repo/pull-requests/7` or `bitbucket.org/ws/repo#7`.
 * Data Center: `https://host[/context]/projects/P/repos/r/pull-requests/7`
 * (`/users/u/repos/…` for personal repos, owner `~u`), or `host/P/r#7` when the
 * host is a Bitbucket account's host.
 */
export function parseBitbucketRef(input: string, accounts: HostAccount[] = []): HostRef | null {
  const s = input.trim();
  let m = s.match(/^https?:\/\/(?:www\.)?bitbucket\.org\/([^/\s]+)\/([^/\s]+)\/pull-requests\/(\d+)(?:[/?#]\S*)?$/i);
  if (m) return mkRef(CLOUD_HOST, dec(m[1]), dec(m[2]), m[3]);
  m = s.match(/^https?:\/\/(\S+?)\/(projects|users)\/([^/\s]+)\/repos\/([^/\s]+)\/pull-requests\/(\d+)(?:[/?#]\S*)?$/i);
  if (m) return mkRef(m[1], m[2].toLowerCase() === "users" ? `~${dec(m[3])}` : dec(m[3]), dec(m[4]), m[5]);
  m = s.match(/^(\S+)\/([^/\s#]+)\/([^/\s#]+)#(\d+)$/);
  if (m) {
    const host = normHost(m[1]).toLowerCase();
    const known = host === CLOUD_HOST || accounts.some((a) => a.kind === "bitbucket" && normHost(a.host).toLowerCase() === host);
    if (known) return mkRef(m[1], m[2], m[3], m[4]);
  }
  return null;
}

export function isDataCenter(acc: HostAccount): boolean {
  if (acc.api_base) return !/^https?:\/\/api\.bitbucket\.org(\/|$)/i.test(acc.api_base);
  return normHost(acc.host).toLowerCase() !== CLOUD_HOST;
}

const cloudBase = (acc: HostAccount) => (acc.api_base || "https://api.bitbucket.org/2.0").replace(/\/+$/, "");
/** The Data Center server root (web pages live under it, the REST API at /rest/api/1.0). */
const dcRoot = (acc: HostAccount) => (acc.api_base || `https://${normHost(acc.host)}`).replace(/\/+$/, "").replace(/\/rest\/api\/(1\.0|latest)$/i, "");
const dcBase = (acc: HostAccount) => `${dcRoot(acc)}/rest/api/1.0`;

function authorization(acc: HostAccount): string {
  return acc.auth.type === "token"
    ? `Bearer ${acc.auth.token}`
    : `Basic ${Buffer.from(`${acc.auth.username}:${acc.auth.password}`).toString("base64")}`;
}

// ---------------------------------------------------------------- HTTP

interface Req {
  method?: string;
  body?: unknown;
  raw?: boolean;
  scope: string;
  what: string;
  headers?: Record<string, string>;
  /** Hand a 304 back instead of failing (conditional GETs). */
  notModified?: boolean;
  /** Data Center: the path is under the server root, not /rest/api/1.0 (e.g. /rest/build-status/1.0). */
  root?: boolean;
}

/** At most `max` bytes of the body; null when it's longer. */
async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  if (Number(res.headers.get("content-length") || 0) > max) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

async function reason(res: Response): Promise<string> {
  const bytes = await readCapped(res, 64 << 10).catch(() => null);
  const t = bytes ? new TextDecoder().decode(bytes).trim() : "";
  if (!t || t.startsWith("<")) return "";
  try {
    const j = JSON.parse(t);
    // Cloud: {type:"error", error:{message}}; Data Center: {errors:[{message}]}.
    return String(j.error?.message ?? j.errors?.[0]?.message ?? j.message ?? "").slice(0, 300);
  } catch {
    return t.slice(0, 300);
  }
}

/** One request. GETs follow redirects only on the same origin (Cloud's /diff redirects); errors name what's missing. */
async function send(acc: HostAccount, f: Fetch, path: string, o: Req): Promise<Response> {
  const dc = isDataCenter(acc);
  const name = dc ? "Bitbucket Data Center" : "Bitbucket Cloud";
  const method = o.method ?? "GET";
  const p = path.split("?")[0];
  const headers: Record<string, string> = {
    Authorization: authorization(acc),
    Accept: o.raw ? "text/plain" : "application/json",
    "User-Agent": "corev",
  };
  if (o.body !== undefined) headers["Content-Type"] = "application/json";
  Object.assign(headers, o.headers);
  let url = `${dc ? (o.root ? dcRoot(acc) : dcBase(acc)) : cloudBase(acc)}${path}`;
  let res: Response;
  for (let hop = 0; ; hop++) {
    try {
      res = await f(url, {
        method,
        headers,
        body: o.body === undefined ? undefined : JSON.stringify(o.body),
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      const err = e as Error;
      if (err?.name === "TimeoutError" || err?.name === "AbortError") throw new HttpError(504, `${name} (${acc.host}) didn't answer within 60s`);
      throw new HttpError(502, `can't reach ${name} at ${acc.host}: ${err?.message ?? String(e)}`);
    }
    const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!loc) break;
    const next = new URL(loc, url);
    if (method !== "GET" || hop >= 3 || next.origin !== new URL(url).origin) {
      throw new HttpError(502, `${name} redirected ${method} ${p} to ${next.host}: corev only follows redirects on the same host`);
    }
    url = next.toString();
  }
  if (res.ok || (res.status === 304 && o.notModified)) return res;
  const why = await reason(res);
  const tail = why ? `: ${why}` : "";
  if (res.status === 401) {
    const hint = dc ? "" : " (Atlassian API tokens and app passwords go in as user name + password; access tokens as a token)";
    throw new HttpError(401, `${name} (${acc.host}) rejected the credentials (401): check they're right and haven't expired or been revoked${hint}${tail}`);
  }
  if (res.status === 403) throw new HttpError(403, `${name} (${acc.host}) refused ${method} ${p} (403): the token is missing a permission; it needs ${o.scope}${tail}`);
  if (res.status === 404) throw new HttpError(404, `${name} (${acc.host}): ${o.what} wasn't found, or the token can't see it (404)`);
  if (res.status === 429) throw new HttpError(429, `${name} (${acc.host}) is rate-limiting corev (429): try again later`);
  throw new HttpError(502, `${name} ${method} ${p} failed (${res.status})${tail}`);
}

export async function call(acc: HostAccount, f: Fetch, path: string, o: Req): Promise<any> {
  return body(await send(acc, f, path, o), path, o);
}

async function body(res: Response, path: string, o: Req): Promise<any> {
  const max = o.raw ? MAX_DIFF : MAX_JSON;
  const bytes = await readCapped(res, max);
  const p = path.split("?")[0];
  if (!bytes) throw new HttpError(502, `Bitbucket ${o.method ?? "GET"} ${p}: the answer is over ${max >> 20} MB`);
  const text = new TextDecoder().decode(bytes);
  if (o.raw) return text;
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(502, `Bitbucket ${o.method ?? "GET"} ${p}: the answer wasn't JSON`);
  }
}

/** A file for readHead/readBase: null when missing, unreadable or over MAX_FILE. */
async function readFile(acc: HostAccount, f: Fetch, path: string, what: string, scope: string): Promise<string | null> {
  try {
    const bytes = await readCapped(await send(acc, f, path, { scope, what, raw: true }), MAX_FILE);
    return bytes ? new TextDecoder().decode(bytes) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- helpers

/** Inline comments stand alone on Bitbucket, so each one says it came from an AI agent. */
const tagged = (body: string) => (body.startsWith("🤖") ? body : `${AI_TAG}\n\n${body}`);

function withFailed(body: string, failed: PostComment[]): string {
  if (!failed.length) return body;
  const lines = failed.map((c) => `- \`${c.path}:${c.line}\` ${c.body.replace(/\n+/g, " ")}`);
  return `${body}\n\n**Comments that couldn't be placed on a line:**\n${lines.join("\n")}`;
}

/** ADDED / REMOVED, or CONTEXT when the line exists on both sides. */
function lineType(c: PostComment): "ADDED" | "REMOVED" | "CONTEXT" {
  const p = c.line_pair;
  if (p && p.old !== null && p.new !== null) return "CONTEXT";
  return c.side === "RIGHT" ? "ADDED" : "REMOVED";
}

const fullPath = (full: string) => full.split("/").map(enc).join("/");
const dcRepoPath = (owner: string, repo: string) => `/projects/${enc(owner)}/repos/${enc(repo)}`;
/** Web URL of a Data Center repo: personal repos (`~user`) live under /users/. */
export const dcRepoWeb = (acc: HostAccount, owner: string, repo: string) =>
  owner.startsWith("~") ? `${dcRoot(acc)}/users/${enc(owner.slice(1))}/repos/${enc(repo)}` : `${dcRoot(acc)}/projects/${enc(owner)}/repos/${enc(repo)}`;

const lower = (h: Record<string, string>) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));

function checkHmac(body: string, secret: string, given: string | undefined) {
  if (!secret) throw new HttpError(401, "no webhook secret is set: corev refuses unsigned deliveries");
  if (!given) throw new HttpError(401, "the delivery has no X-Hub-Signature header");
  const want = Buffer.from("sha256=" + createHmac("sha256", secret).update(body).digest("hex"));
  const got = Buffer.from(given.trim().toLowerCase());
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, "the webhook signature doesn't match the secret");
}

function dcItem(acc: HostAccount, pr: any): ListItem {
  const repo = pr.toRef?.repository ?? {};
  const owner: string = repo.project?.key ?? "";
  const slug: string = repo.slug ?? "";
  const ref = bitbucketRef(normHost(acc.host), owner, slug, pr.id);
  return {
    ref,
    provider: "bitbucket",
    repo: repoIdOf(ref),
    number: pr.id,
    title: pr.title ?? "",
    author: pr.author?.user?.slug ?? pr.author?.user?.name ?? "",
    updated: pr.updatedDate ? new Date(pr.updatedDate).toISOString() : "",
    draft: !!pr.draft,
    url: pr.links?.self?.[0]?.href ?? `${dcRepoWeb(acc, owner, slug)}/pull-requests/${pr.id}`,
  };
}

/** A PR ref of this account's host, or a 400. */
export function prRef(acc: HostAccount, ref: string): HostRef {
  const r = parseBitbucketRef(ref, [acc]);
  if (!r) throw new HttpError(400, `not a Bitbucket pull request reference: ${ref}`);
  return r;
}

/** A repo id ("bitbucket.org/ws/repo", "git.example.com/KEY/repo") of this account's host, or a 400. */
function repoRef(acc: HostAccount, repo: string): HostRef {
  const r = parseBitbucketRef(`${repo}#1`, [acc]);
  if (!r) throw new HttpError(400, `not a Bitbucket repo: ${repo} (use host/workspace/repo)`);
  return r;
}

export const cloudRepo = (r: HostRef) => `/repositories/${enc(r.owner)}/${enc(r.repo)}`;
export const prPath = (acc: HostAccount, r: HostRef) => (isDataCenter(acc) ? `${dcRepoPath(r.owner, r.repo)}/pull-requests/${r.number}` : `${cloudRepo(r)}/pullrequests/${r.number}`);

/** A Cloud `next` link as a path under the API base; null when it points anywhere else. */
export function nextPath(acc: HostAccount, next: unknown): string | null {
  const base = cloudBase(acc);
  return typeof next === "string" && next.startsWith(`${base}/`) ? next.slice(base.length) : null;
}

/** Bitbucket build status → CheckRun. Pipelines statuses get an id checkLog can follow. */
function checkOf(s: any): CheckRun {
  const state: CheckRun["state"] =
    ({ SUCCESSFUL: "passed", FAILED: "failed", INPROGRESS: "running", STOPPED: "cancelled", CANCELLED: "cancelled" } as Record<string, CheckRun["state"]>)[String(s.state ?? "").toUpperCase()] ?? "queued";
  const pipeline = String(s.url ?? "").match(/\/pipelines\/results\/(\d+)|#!\/results\/(\d+)/);
  const started = s.created_on ?? (s.dateAdded ? new Date(s.dateAdded).toISOString() : undefined);
  const finished = s.updated_on ?? (s.dateAdded ? new Date(s.dateAdded).toISOString() : undefined);
  const done = state !== "running" && state !== "queued";
  return {
    id: pipeline ? `pipeline:${pipeline[1] ?? pipeline[2]}` : `status:${s.key ?? s.name ?? ""}`,
    name: s.name || s.key || "",
    state,
    url: s.url || null,
    ...(started ? { started } : {}),
    ...(done && finished ? { finished } : {}),
  };
}

async function statuses(acc: HostAccount, f: Fetch, r: HostRef, sha: string): Promise<CheckRun[]> {
  const what = `commit ${sha.slice(0, 12)}`;
  if (isDataCenter(acc)) {
    const out: any[] = [];
    for (let start = 0, i = 0; i < MAX_PAGES; i++) {
      const page = await call(acc, f, `/rest/build-status/1.0/commits/${enc(sha)}?limit=100&start=${start}`, { root: true, scope: SCOPE.dc.read, what });
      out.push(...(page?.values ?? []));
      if (page?.isLastPage !== false || page?.nextPageStart == null) break;
      start = page.nextPageStart;
    }
    return out.map(checkOf);
  }
  const out: any[] = [];
  let path: string | null = `${cloudRepo(r)}/commit/${enc(sha)}/statuses?pagelen=100`;
  for (let i = 0; path && i < MAX_PAGES; i++) {
    const page = await call(acc, f, path, { scope: SCOPE.cloud.src, what });
    out.push(...(page?.values ?? []));
    path = nextPath(acc, page?.next);
  }
  return out.map(checkOf);
}

/** Every file on a Cloud commit: `src` listed recursively, 100 entries a page. */
async function cloudTree(acc: HostAccount, f: Fetch, full: string, sha: string): Promise<BaseTree | null> {
  if (!sha) return null;
  const files: string[] = [];
  const sizes: Record<string, number> = {};
  let truncated = false;
  let path: string | null = `/repositories/${fullPath(full)}/src/${enc(sha)}/?max_depth=64&pagelen=100`;
  for (let i = 0; path; i++) {
    if (i >= TREE_PAGES.cloud || files.length >= MAX_TREE_FILES) {
      truncated = true;
      break;
    }
    const page = await call(acc, f, path, { scope: SCOPE.cloud.src, what: `the files of ${full}` });
    for (const e of page?.values ?? []) {
      if (e.type !== "commit_file" || !e.path) continue;
      files.push(e.path);
      if (typeof e.size === "number") sizes[e.path] = e.size;
    }
    path = nextPath(acc, page?.next);
  }
  return { files: files.slice(0, MAX_TREE_FILES), sizes, ...(truncated ? { truncated } : {}) };
}

/** Every file on a Data Center commit (paths only: the files resource has no sizes). */
async function dcTree(acc: HostAccount, f: Fetch, repoPath: string, sha: string): Promise<BaseTree | null> {
  if (!sha) return null;
  const files: string[] = [];
  let truncated = false;
  for (let start = 0, i = 0; ; i++) {
    if (i >= TREE_PAGES.dc || files.length >= MAX_TREE_FILES) {
      truncated = true;
      break;
    }
    const page = await call(acc, f, `${repoPath}/files?at=${enc(sha)}&limit=1000&start=${start}`, { scope: SCOPE.dc.src, what: "the repo's files" });
    files.push(...((page?.values ?? []) as unknown[]).filter((x): x is string => typeof x === "string"));
    if (page?.isLastPage !== false || page?.nextPageStart == null) break;
    start = page.nextPageStart;
  }
  return { files: files.slice(0, MAX_TREE_FILES), ...(truncated ? { truncated } : {}) };
}

// ---------------------------------------------------------------- provider

export const bitbucket: HostProvider = {
  kind: "bitbucket",
  label: "Bitbucket",

  parseRef: parseBitbucketRef,

  async whoami(acc, f) {
    if (isDataCenter(acc)) {
      // Data Center has no "current user" resource; every authenticated answer names the user in X-AUSERNAME.
      const res = await send(acc, f, "/application-properties", { scope: SCOPE.dc.user, what: "the server" });
      const login = res.headers.get("x-ausername");
      if (!login) throw new HttpError(401, `Bitbucket Data Center (${acc.host}) answered anonymously: the token wasn't accepted`);
      return { login, via: acc.auth.type === "token" ? "HTTP access token" : "password" };
    }
    const u = await call(acc, f, "/user", { scope: SCOPE.cloud.user, what: "the signed-in user" });
    return { login: u.nickname ?? u.username ?? u.display_name ?? "", via: acc.auth.type === "token" ? "access token" : "API token" };
  },

  lists(acc) {
    // Cloud's public API has no "PRs I'm asked to review" across workspaces; Data Center's dashboard does.
    if (!isDataCenter(acc)) return [{ id: "mine", label: "My open PRs" }];
    return [
      { id: "requested", label: "Review requested" },
      { id: "mine", label: "My open PRs" },
    ];
  },

  async list(acc, list, f) {
    if (isDataCenter(acc)) {
      const role = ({ requested: "REVIEWER", mine: "AUTHOR" } as Record<string, string>)[list];
      if (!role) throw new HttpError(400, `unknown list "${list}"`);
      const page = await call(acc, f, `/dashboard/pull-requests?role=${role}&state=OPEN&order=NEWEST&limit=50`, { scope: SCOPE.dc.read, what: "the pull request dashboard" });
      return (page.values ?? []).map((pr: any) => dcItem(acc, pr));
    }
    if (list !== "mine") throw new HttpError(400, `unknown list "${list}"`);
    const me = await call(acc, f, "/user", { scope: SCOPE.cloud.user, what: "the signed-in user" });
    const page = await call(acc, f, `/pullrequests/${enc(me.uuid ?? me.account_id)}?state=OPEN&pagelen=50`, { scope: SCOPE.cloud.read, what: "your pull requests" });
    return (page.values ?? []).map((pr: any): ListItem => {
      const full: string = pr.destination?.repository?.full_name ?? "";
      const [ws, repo] = full.split("/");
      const ref = bitbucketRef(CLOUD_HOST, ws, repo, pr.id);
      return {
        ref,
        provider: "bitbucket",
        repo: repoIdOf(ref),
        number: pr.id,
        title: pr.title ?? "",
        author: pr.author?.nickname ?? pr.author?.display_name ?? "",
        updated: pr.updated_on ?? "",
        draft: !!pr.draft,
        url: pr.links?.html?.href ?? null,
      };
    });
  },

  async fetch(acc, r, f) {
    const what = `pull request ${r.ref}`;
    if (isDataCenter(acc)) {
      const p = `${dcRepoPath(r.owner, r.repo)}/pull-requests/${r.number}`;
      const pr = await call(acc, f, p, { scope: SCOPE.dc.read, what });
      const diff: string = await call(acc, f, `${p}.diff`, { scope: SCOPE.dc.read, what, raw: true });
      const repoOf = (x: any) => (x?.project?.key && x?.slug ? dcRepoPath(x.project.key, x.slug) : dcRepoPath(r.owner, r.repo));
      const read = (repo: string, sha: string) => async (path: string) => {
        const file = encodeRepoPath(path);
        return sha && file ? readFile(acc, f, `${repo}/raw/${file}?at=${enc(sha)}`, path, SCOPE.dc.src) : null;
      };
      const head: string = pr.fromRef?.latestCommit ?? "";
      const base: string = pr.toRef?.latestCommit ?? "";
      return {
        ref: r.ref,
        provider: "bitbucket",
        owner: r.owner,
        repo: repoIdOf(r.ref),
        number: r.number,
        title: pr.title ?? "",
        body: pr.description ?? "",
        author: pr.author?.user?.slug ?? pr.author?.user?.name ?? "",
        url: pr.links?.self?.[0]?.href ?? `${dcRepoWeb(acc, r.owner, r.repo)}/pull-requests/${r.number}`,
        base_label: pr.toRef?.displayId ?? "",
        head_label: pr.fromRef?.displayId ?? "",
        head_sha: head,
        base_sha: base,
        diff,
        can_post: true,
        readHead: read(repoOf(pr.fromRef?.repository), head),
        readBase: read(repoOf(pr.toRef?.repository), base),
        baseTree: () => dcTree(acc, f, repoOf(pr.toRef?.repository), base),
      } satisfies Change;
    }
    const p = `/repositories/${enc(r.owner)}/${enc(r.repo)}/pullrequests/${r.number}`;
    const pr = await call(acc, f, p, { scope: SCOPE.cloud.read, what });
    // Answers with a redirect to /diff/<spec>; fetch follows it on the same host.
    const diff: string = await call(acc, f, `${p}/diff`, { scope: SCOPE.cloud.read, what, raw: true });
    const read = (full: string, sha: string) => async (path: string) => {
      const file = encodeRepoPath(path);
      return sha && file ? readFile(acc, f, `/repositories/${fullPath(full)}/src/${enc(sha)}/${file}`, path, SCOPE.cloud.src) : null;
    };
    const own = `${r.owner}/${r.repo}`;
    const head: string = pr.source?.commit?.hash ?? "";
    const base: string = pr.destination?.commit?.hash ?? "";
    return {
      ref: r.ref,
      provider: "bitbucket",
      owner: r.owner,
      repo: repoIdOf(r.ref),
      number: r.number,
      title: pr.title ?? "",
      body: pr.description ?? pr.summary?.raw ?? "",
      author: pr.author?.nickname ?? pr.author?.display_name ?? "",
      url: pr.links?.html?.href ?? `https://${CLOUD_HOST}/${own}/pull-requests/${r.number}`,
      base_label: pr.destination?.branch?.name ?? "",
      head_label: pr.source?.branch?.name ?? "",
      head_sha: head,
      base_sha: base,
      diff,
      can_post: true,
      // A fork PR's head commit lives in the fork.
      readHead: read(pr.source?.repository?.full_name ?? own, head),
      readBase: read(pr.destination?.repository?.full_name ?? own, base),
      baseTree: () => cloudTree(acc, f, pr.destination?.repository?.full_name ?? own, base),
    } satisfies Change;
  },

  /** Inline comments first, then the summary (which lists any that didn't fit). Never approves. */
  async post(acc, input: PostInput, f): Promise<PostResult> {
    const r = parseBitbucketRef(input.ref, [acc]);
    if (!r) throw new HttpError(400, `not a Bitbucket pull request reference: ${input.ref}`);
    const dc = isDataCenter(acc);
    const what = `pull request ${r.ref}`;
    const scope = dc ? SCOPE.dc.write : SCOPE.cloud.write;
    const path = dc
      ? `${dcRepoPath(r.owner, r.repo)}/pull-requests/${r.number}/comments`
      : `/repositories/${enc(r.owner)}/${enc(r.repo)}/pullrequests/${r.number}/comments`;
    const failed: PostComment[] = [];
    const ids: Record<string, string> = {};
    let inline = 0;
    for (const c of input.comments) {
      const body = dc
        ? {
            text: tagged(c.body),
            anchor: {
              path: c.path,
              ...(c.old_path && c.old_path !== c.path ? { srcPath: c.old_path } : {}),
              line: c.line,
              lineType: lineType(c),
              fileType: c.side === "RIGHT" ? "TO" : "FROM",
              diffType: "EFFECTIVE",
            },
          }
        : { content: { raw: tagged(c.body) }, inline: c.side === "RIGHT" ? { path: c.path, to: c.line } : { path: c.path, from: c.line } };
      try {
        const res = await call(acc, f, path, { method: "POST", body, scope, what });
        if (c.key && res?.id != null) ids[c.key] = String(res.id);
        inline++;
      } catch (e) {
        // Bad credentials or a missing PR fail every comment the same way: stop and say so.
        if (e instanceof HttpError && [401, 403, 404, 429, 504].includes(e.status)) throw e;
        failed.push(c);
      }
    }
    const text = withFailed(input.body, failed);
    const res = await call(acc, f, path, { method: "POST", body: dc ? { text } : { content: { raw: text } }, scope, what });
    const url = dc
      ? res?.id
        ? `${dcRepoWeb(acc, r.owner, r.repo)}/pull-requests/${r.number}/overview?commentId=${res.id}`
        : null
      : (res?.links?.html?.href ?? null);
    return { url, inline, failed: failed.length, ...(Object.keys(ids).length ? { ids } : {}) };
  },

  async updateDescription(acc, ref, update: DescriptionUpdate, f) {
    const r = parseBitbucketRef(ref, [acc]);
    if (!r) throw new HttpError(400, `not a Bitbucket pull request reference: ${ref}`);
    const what = `pull request ${r.ref}`;
    if (isDataCenter(acc)) {
      const p = `${dcRepoPath(r.owner, r.repo)}/pull-requests/${r.number}`;
      // The update needs the PR's current version, and a PUT without a reviewers list can drop them: send them back unchanged.
      const pr = await call(acc, f, p, { scope: SCOPE.dc.read, what });
      const reviewers = (pr.reviewers ?? []).map((x: any) => ({ user: { name: x.user?.name } }));
      const body = { version: pr.version, title: update.title ?? pr.title, description: update.body, reviewers };
      const res = await call(acc, f, p, { method: "PUT", body, scope: SCOPE.dc.edit, what });
      return { url: res?.links?.self?.[0]?.href ?? `${dcRepoWeb(acc, r.owner, r.repo)}/pull-requests/${r.number}` };
    }
    const p = `/repositories/${enc(r.owner)}/${enc(r.repo)}/pullrequests/${r.number}`;
    // Send the current title too, so the PUT can't blank it.
    const title = update.title ?? (await call(acc, f, p, { scope: SCOPE.cloud.read, what })).title;
    const res = await call(acc, f, p, { method: "PUT", body: { title, description: update.body }, scope: SCOPE.cloud.write, what });
    return { url: res?.links?.html?.href ?? `https://${CLOUD_HOST}/${r.owner}/${r.repo}/pull-requests/${r.number}` };
  },

  async open(acc, repo, f, opts) {
    const r = repoRef(acc, repo);
    const items: OpenChange[] = [];
    let etag: string | undefined;
    if (isDataCenter(acc)) {
      for (let start = 0, i = 0; i < MAX_PAGES; i++) {
        const page = await call(acc, f, `${dcRepoPath(r.owner, r.repo)}/pull-requests?state=OPEN&order=NEWEST&limit=50&start=${start}`, { scope: SCOPE.dc.read, what: `repo ${repo}` });
        for (const pr of page?.values ?? []) {
          items.push({
            ref: bitbucketRef(r.host, r.owner, r.repo, pr.id),
            number: pr.id,
            title: pr.title ?? "",
            author: pr.author?.user?.slug ?? pr.author?.user?.name ?? "",
            head_sha: pr.fromRef?.latestCommit ?? "",
            labels: [],
            draft: !!pr.draft,
            updated: pr.updatedDate ? new Date(pr.updatedDate).toISOString() : "",
          });
        }
        if (page?.isLastPage !== false || page?.nextPageStart == null) break;
        start = page.nextPageStart;
      }
      return { items };
    }
    let path: string | null = `${cloudRepo(r)}/pullrequests?state=OPEN&pagelen=50&sort=-updated_on`;
    for (let i = 0; path && i < MAX_PAGES; i++) {
      const o: Req = { scope: SCOPE.cloud.read, what: `repo ${repo}`, ...(i === 0 && opts?.etag ? { headers: { "If-None-Match": opts.etag }, notModified: true } : {}) };
      const res = await send(acc, f, path, o);
      if (res.status === 304) {
        await res.body?.cancel().catch(() => {});
        return { items: [], etag: opts?.etag, notModified: true };
      }
      if (i === 0) etag = res.headers.get("etag") ?? undefined;
      const page = await body(res, path, o);
      for (const pr of page?.values ?? []) {
        items.push({
          ref: bitbucketRef(r.host, r.owner, r.repo, pr.id),
          number: pr.id,
          title: pr.title ?? "",
          author: pr.author?.nickname ?? pr.author?.display_name ?? "",
          head_sha: pr.source?.commit?.hash ?? "",
          // Bitbucket has no PR labels.
          labels: [],
          draft: !!pr.draft,
          updated: pr.updated_on ?? "",
        });
      }
      path = nextPath(acc, page?.next);
    }
    return { items, ...(etag ? { etag } : {}) };
  },

  /** Comments created after `since`, oldest first. */
  async comments(acc, ref, since, f) {
    const r = prRef(acc, ref);
    const after = Date.parse(since);
    const out: ChangeComment[] = [];
    const what = `pull request ${r.ref}`;
    if (isDataCenter(acc)) {
      // Activities come newest first: stop at the first comment older than `since`.
      outer: for (let start = 0, i = 0; i < MAX_PAGES; i++) {
        const page = await call(acc, f, `${prPath(acc, r)}/activities?limit=100&start=${start}`, { scope: SCOPE.dc.read, what });
        for (const a of page?.values ?? []) {
          if (a.createdDate && a.createdDate <= after) break outer;
          if (a.action !== "COMMENTED" || (a.commentAction && a.commentAction !== "ADDED") || !a.comment) continue;
          const c = a.comment;
          out.push({ id: String(c.id), body: c.text ?? "", author: c.author?.slug ?? c.author?.name ?? "", at: new Date(c.createdDate ?? a.createdDate).toISOString() });
        }
        if (page?.isLastPage !== false || page?.nextPageStart == null) break;
        start = page.nextPageStart;
      }
    } else {
      let path: string | null = `${prPath(acc, r)}/comments?pagelen=100&sort=created_on&q=${enc(`created_on > ${since}`)}`;
      for (let i = 0; path && i < MAX_PAGES * 2; i++) {
        const page = await call(acc, f, path, { scope: SCOPE.cloud.read, what });
        for (const c of page?.values ?? []) {
          if (c.deleted || !(Date.parse(c.created_on) > after)) continue;
          out.push({ id: String(c.id), body: c.content?.raw ?? "", author: c.user?.nickname ?? c.user?.display_name ?? "", at: c.created_on });
        }
        path = nextPath(acc, page?.next);
      }
    }
    return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  },

  /** A reply in the comment's thread (`parent`), tagged as an AI agent comment. */
  async reply(acc, ref, commentId, text, f) {
    const r = prRef(acc, ref);
    const id = Number(commentId);
    if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, `not a Bitbucket comment id: ${commentId}`);
    const dc = isDataCenter(acc);
    const res = await call(acc, f, `${prPath(acc, r)}/comments`, {
      method: "POST",
      body: dc ? { text: tagged(text), parent: { id } } : { content: { raw: tagged(text) }, parent: { id } },
      scope: dc ? SCOPE.dc.write : SCOPE.cloud.write,
      what: `pull request ${r.ref}`,
    });
    if (dc) return { url: res?.id ? `${dcRepoWeb(acc, r.owner, r.repo)}/pull-requests/${r.number}/overview?commentId=${res.id}` : null };
    return { url: res?.links?.html?.href ?? null };
  },

  async checks(acc, ref, sha, f) {
    return statuses(acc, f, prRef(acc, ref), sha);
  },

  /**
   * Bitbucket Pipelines only (checks with a `pipeline:<n>` id): the log of the failed
   * step, or the last one. Other build servers keep their logs to themselves: null.
   */
  async checkLog(acc, ref, checkId, f, maxBytes = 64 << 10) {
    const m = checkId.match(/^pipeline:(\d+)$/);
    if (!m || isDataCenter(acc)) return null;
    const r = prRef(acc, ref);
    const what = `pipeline ${m[1]}`;
    try {
      const run = await call(acc, f, `${cloudRepo(r)}/pipelines/${m[1]}`, { scope: SCOPE.cloud.src, what });
      const uuid: string | undefined = run?.uuid;
      if (!uuid) return null;
      const steps: any[] = (await call(acc, f, `${cloudRepo(r)}/pipelines/${enc(uuid)}/steps/?pagelen=100`, { scope: SCOPE.cloud.src, what }))?.values ?? [];
      const step = steps.find((s) => /FAILED|ERROR/i.test(s.state?.result?.name ?? "")) ?? steps.at(-1);
      if (!step?.uuid) return null;
      const res = await send(acc, f, `${cloudRepo(r)}/pipelines/${enc(uuid)}/steps/${enc(step.uuid)}/log`, { raw: true, scope: SCOPE.cloud.src, what });
      return await readTail(res, maxBytes);
    } catch (e) {
      if (e instanceof HttpError && [401, 429].includes(e.status)) throw e;
      return null;
    }
  },

  async branchChecks(acc, repo, branch, commits, f) {
    const r = repoRef(acc, repo);
    const n = Math.max(1, Math.min(commits, MAX_BRANCH_COMMITS));
    const what = `branch ${branch} of ${repo}`;
    const page = isDataCenter(acc)
      ? await call(acc, f, `${dcRepoPath(r.owner, r.repo)}/commits?until=${enc(branch)}&limit=${n}`, { scope: SCOPE.dc.src, what })
      : await call(acc, f, `${cloudRepo(r)}/commits/${enc(branch)}?pagelen=${n}`, { scope: SCOPE.cloud.src, what });
    const shas = ((page?.values ?? []) as any[]).map((c) => String(c.hash ?? c.id ?? "")).filter(Boolean).slice(0, n);
    return pool(shas, 4, async (sha) => ({ sha, checks: await statuses(acc, f, r, sha) }));
  },

  parseWebhook(headers, body, secret): WebhookEvent | null {
    const h = lower(headers);
    checkHmac(body, secret, h["x-hub-signature"]);
    let p: any;
    try {
      p = JSON.parse(body);
    } catch {
      throw new HttpError(400, "the webhook body isn't JSON");
    }
    const key: string = h["x-event-key"] ?? p.eventKey ?? "";
    // Cloud
    if (key.startsWith("pullrequest:")) {
      const pr = p.pullrequest ?? {};
      const full: string | undefined = pr.destination?.repository?.full_name ?? p.repository?.full_name;
      const parsed = parseBitbucketRef(pr.links?.html?.href ?? "") ?? (full && pr.id ? parseBitbucketRef(`${CLOUD_HOST}/${full}#${pr.id}`) : null);
      if (!parsed) return null;
      const draft = pr.draft === true ? { draft: true as const } : {};
      // "updated" is also a new title or description, and a draft made ready.
      const head = pr.source?.commit?.hash ? { head: String(pr.source.commit.hash) } : {};
      if (key === "pullrequest:created") return { kind: "pr.opened", ref: parsed.ref, ...draft, ...head };
      if (key === "pullrequest:updated") return { kind: "pr.updated", ref: parsed.ref, ...draft, ...head };
      if (key === "pullrequest:comment_created") {
        const c = p.comment ?? {};
        return { kind: "pr.comment", ref: parsed.ref, comment: { body: c.content?.raw ?? "", author: c.user?.nickname ?? c.user?.display_name ?? p.actor?.nickname ?? "", ...writtenAt(c.created_on) } };
      }
      return null;
    }
    // Data Center
    if (key.startsWith("pr:")) {
      const pr = p.pullRequest ?? {};
      const link: string | undefined = pr.links?.self?.[0]?.href;
      let parsed = link ? parseBitbucketRef(link) : null;
      if (!parsed) {
        // Fall back to the repo's browse link: <root>/projects/P/repos/r/browse.
        const repoLink: string | undefined = pr.toRef?.repository?.links?.self?.[0]?.href;
        const base = repoLink?.replace(/\/browse\/?$/, "");
        parsed = base && pr.id ? parseBitbucketRef(`${base}/pull-requests/${pr.id}`) : null;
      }
      if (!parsed) return null;
      const draft = pr.draft === true ? { draft: true as const } : {};
      const head = pr.fromRef?.latestCommit ? { head: String(pr.fromRef.latestCommit) } : {};
      if (key === "pr:opened") return { kind: "pr.opened", ref: parsed.ref, ...draft, ...head };
      if (key === "pr:from_ref_updated") return { kind: "pr.updated", ref: parsed.ref, ...draft };
      if (key === "pr:modified") return { kind: "pr.updated", ref: parsed.ref, ...draft, ...head, edited: true };
      if (key === "pr:comment:added") {
        const c = p.comment ?? {};
        return { kind: "pr.comment", ref: parsed.ref, comment: { body: c.text ?? "", author: c.author?.slug ?? c.author?.name ?? p.actor?.slug ?? "", ...writtenAt(c.createdDate) } };
      }
      return null;
    }
    return null;
  },

  // ---- T-02 PR pages (read only)
  prGaps: ["unresolved review threads", "whether a check is required", "labels (Bitbucket has none)"],

  async pulls(acc, q, f) {
    if (!q.repo) {
      if (q.state !== "open" || !q.who) return [];
      if (q.who === "requested" && !this.lists(acc).some((l) => l.id === "requested")) return [];
      const items = await this.list(acc, q.who, f);
      return this.pullsByRef!(acc, items.slice(0, q.limit).map((i) => i.ref), f);
    }
    const r = repoRef(acc, q.repo);
    const state = { open: "OPEN", merged: "MERGED", closed: "DECLINED" }[q.state];
    const rows: any[] = [];
    if (isDataCenter(acc)) {
      for (let start = 0, i = 0; i < MAX_PAGES && rows.length < q.limit; i++) {
        const page = await call(acc, f, `${dcRepoPath(r.owner, r.repo)}/pull-requests?state=${state}&order=NEWEST&limit=50&start=${start}`, { scope: SCOPE.dc.read, what: `repo ${q.repo}` });
        rows.push(...(page?.values ?? []));
        if (page?.isLastPage !== false || page?.nextPageStart == null) break;
        start = page.nextPageStart;
      }
    } else {
      let path: string | null = `${cloudRepo(r)}/pullrequests?state=${state}&pagelen=50&sort=-updated_on`;
      for (let i = 0; path && i < MAX_PAGES && rows.length < q.limit; i++) {
        const page = await call(acc, f, path, { scope: SCOPE.cloud.read, what: `repo ${q.repo}` });
        rows.push(...(page?.values ?? []));
        path = nextPath(acc, page?.next);
      }
    }
    return pool(rows.slice(0, q.limit), 4, (x) => bitbucketPr(acc, f, { ...r, number: x.id, ref: bitbucketRef(r.host, r.owner, r.repo, x.id) }, x, false));
  },

  async pullsByRef(acc, refs, f) {
    const out = await pool(refs, 4, async (ref) => {
      const r = parseBitbucketRef(ref, [acc]);
      if (!r) return null;
      const x = await call(acc, f, prPath(acc, r), { scope: isDataCenter(acc) ? SCOPE.dc.read : SCOPE.cloud.read, what: `pull request ${r.ref}` }).catch(() => null);
      return x ? bitbucketPr(acc, f, r, x, true) : null;
    });
    return out.filter((x): x is PrInfo => !!x);
  },

  panel: (acc, pr, f) => bitbucketPanel(acc, pr, f),
};

// ---------------------------------------------------------------- T-02 PR pages

const iso = (ms: unknown) => (typeof ms === "number" ? new Date(ms).toISOString() : null);

/**
 * One Bitbucket PR → PrInfo. On Cloud an open PR also reads itself in full (the list leaves
 * out participants), its diffstat (size and conflicts) and its build statuses; Data Center's
 * list already carries reviewers and counts.
 */
async function bitbucketPr(acc: HostAccount, f: Fetch, r: HostRef, x: any, full: boolean): Promise<PrInfo> {
  const dc = isDataCenter(acc);
  const open = String(x.state).toUpperCase() === "OPEN";
  const sha: string = dc ? (x.fromRef?.latestCommit ?? "") : (x.source?.commit?.hash ?? "");
  const what = `pull request ${r.ref}`;
  let pr = x;
  let stat: any[] | null = null;
  let checks: CheckRun[] = [];
  if (open) {
    [pr, stat, checks] = await Promise.all([
      dc || full ? Promise.resolve(x) : call(acc, f, prPath(acc, r), { scope: SCOPE.cloud.read, what }).catch(() => x),
      dc ? Promise.resolve(null) : call(acc, f, `${prPath(acc, r)}/diffstat?pagelen=500`, { scope: SCOPE.cloud.read, what }).then((p) => (p?.values ?? []) as any[]).catch(() => null),
      sha ? statuses(acc, f, r, sha).catch(() => [] as CheckRun[]) : Promise.resolve([] as CheckRun[]),
    ]);
  }
  const reviewers: PrReviewer[] = [];
  if (dc) {
    for (const v of pr.reviewers ?? []) {
      const login = v.user?.slug ?? v.user?.name;
      const state = v.status === "APPROVED" ? "approved" : v.status === "NEEDS_WORK" ? "changes" : "requested";
      const stale = state === "approved" && sha && v.lastReviewedCommit && v.lastReviewedCommit !== sha;
      if (login) reviewers.push({ login, state, ...(stale ? { stale: true } : {}) });
    }
  } else {
    for (const v of pr.participants ?? []) {
      const login = v.user?.nickname ?? v.user?.display_name;
      if (!login) continue;
      const state = v.state === "changes_requested" ? "changes" : v.approved || v.state === "approved" ? "approved" : v.role === "REVIEWER" ? "requested" : null;
      if (state) reviewers.push({ login, avatar: v.user?.links?.avatar?.href ?? null, state });
    }
    for (const u of pr.reviewers ?? []) {
      const login = u?.nickname ?? u?.display_name;
      if (login && !reviewers.some((v) => v.login === login)) reviewers.push({ login, avatar: u?.links?.avatar?.href ?? null, state: "requested" });
    }
  }
  const review = reviewers.some((v) => v.state === "changes") ? "changes" : reviewers.some((v) => v.state === "approved") ? "approved" : reviewers.length ? "required" : "none";
  const author = dc ? (pr.author?.user?.slug ?? pr.author?.user?.name ?? "") : (pr.author?.nickname ?? pr.author?.display_name ?? "");
  const state = String(pr.state).toUpperCase();
  const updated = dc ? (iso(pr.updatedDate) ?? "") : (pr.updated_on ?? "");
  const conflicts = dc ? undefined : stat?.some((d) => String(d.status).includes("conflict"));
  const sum = (k: string) => (stat ? stat.reduce((n, d) => n + (Number(d[k]) || 0), 0) : null);
  const headRepo = dc ? pr.fromRef?.repository?.slug : pr.source?.repository?.full_name;
  const sameRepo = dc ? headRepo === pr.toRef?.repository?.slug : !headRepo || headRepo.toLowerCase() === `${r.owner}/${r.repo}`.toLowerCase();
  return {
    ref: r.ref,
    key: `bitbucket:${repoIdOf(r.ref)}`,
    host: "bitbucket",
    host_name: r.host,
    repo: `${r.owner}/${r.repo}`,
    number: r.number,
    title: pr.title ?? "",
    url: dc ? (pr.links?.self?.[0]?.href ?? null) : (pr.links?.html?.href ?? null),
    author,
    author_avatar: dc ? null : (pr.author?.links?.avatar?.href ?? null),
    bot: isBot(author),
    draft: !!pr.draft,
    state: state === "MERGED" ? "merged" : state === "OPEN" ? "open" : "closed",
    created: dc ? (iso(pr.createdDate) ?? "") : (pr.created_on ?? ""),
    updated,
    merged_at: state === "MERGED" ? updated || null : null,
    closed_at: state === "OPEN" ? null : updated || null,
    base: dc ? (pr.toRef?.displayId ?? "") : (pr.destination?.branch?.name ?? ""),
    head: dc ? (pr.fromRef?.displayId ?? "") : (pr.source?.branch?.name ?? ""),
    head_repo: sameRepo ? null : (headRepo ?? null),
    head_sha: sha,
    labels: [],
    additions: sum("lines_added"),
    deletions: sum("lines_removed"),
    files: stat ? stat.length : null,
    mergeable: conflicts === undefined || !open ? "unknown" : conflicts ? "conflicts" : "yes",
    review: { state: review, reviewers },
    ci: ciOf(checks.map(({ id: _id, ...c }) => c)),
    comments: dc ? (pr.properties?.commentCount ?? null) : (pr.comment_count ?? null),
    threads: null,
  };
}
