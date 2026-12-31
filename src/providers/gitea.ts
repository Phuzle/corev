import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "../exec";
import { type Fetch, type HostAccount, type HostProvider, type HostRef, MAX_BRANCH_COMMITS, MAX_TREE_FILES, pool, repoIdOf, type WebhookEvent, writtenAt } from "./host";
import { ciOf, isBot } from "../prs/next";
import type { PrInfo, PrReviewer } from "../shared/prs";
import { giteaPanel } from "./gitea-panel";
import type { BaseTree, Change, ChangeComment, CheckRun, DescriptionUpdate, ListItem, OpenChange, PostComment, PostInput, PostResult } from "./types";

/**
 * Gitea and Forgejo (Codeberg included) over their REST API (`/api/v1`).
 *
 * Auth: an access token (`Authorization: token …`), or a user name with a
 * password or token as basic auth. Token scopes: `read:user` (whoami),
 * `read:issue` (lists), `read:repository` (fetch), `write:repository` (post).
 * The API base is `https://<host>/api/v1` unless the account sets `api_base`
 * (plain http, a port, or a sub-path install).
 */

const NAME = "Gitea";
const TIMEOUT_MS = 60_000;
const MAX_JSON = 10 << 20;
const MAX_DIFF = 20 << 20;
/** readHead/readBase answer null past this: guideline files are small. */
const MAX_FILE = 1 << 20;
const AI_TAG = "🤖 _AI agent comment (corev)_";
/** Open PRs read per poll: 5 pages of 50. */
const OPEN_PAGES = 5;
/** Pages of 1,000 entries read for a base tree. */
const TREE_PAGES = 60;
/** Public hosts corev recognises in short refs even before an account exists. */
const KNOWN_HOSTS = ["codeberg.org"];
export const SCOPE = {
  user: `the "read:user" scope`,
  issue: `the "read:issue" scope`,
  read: `the "read:repository" scope`,
  write: `the "write:repository" scope`,
};

const enc = encodeURIComponent;
const dec = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
/** Lower-cases the host name but keeps a sub-path (`example.com/Gitea`) as typed. */
const normHost = (h: string) => h.replace(/^[^/]+/, (x) => x.toLowerCase()).replace(/\/+$/, "");
/** "." and ".." would make the URL resolve to another API endpoint (also as %2e). */
const dotSegment = (s: string) => /^(\.|%2e){1,2}$/i.test(s);

/**
 * A repo file path as URL segments, or null when it could climb out of the
 * repo's raw endpoint (`..`, empty segments). Paths can come from model tool calls.
 */
export function encodeRepoPath(path: string): string | null {
  const segs = path.replace(/^\/+/, "").split("/");
  if (!segs.length || segs.some((s) => !s || dotSegment(s) || s.includes("\0"))) return null;
  return segs.map(enc).join("/");
}

export const giteaRef = (host: string, owner: string, repo: string, n: number) => `${host}/${owner}/${repo}#${n}`;

function mkRef(host: string, owner: string, repo: string, n: string): HostRef | null {
  const number = Number(n);
  if (!Number.isSafeInteger(number) || number < 1 || dotSegment(owner) || dotSegment(repo)) return null;
  const h = normHost(host);
  return { kind: "gitea", host: h, owner, repo, number, ref: giteaRef(h, owner, repo, number) };
}

/**
 * `https://codeberg.org/owner/repo/pulls/12` (any host: `/pulls/<n>` is Gitea's
 * shape), or `host/owner/repo#12` when the host is Codeberg or a Gitea account's host.
 */
export function parseGiteaRef(input: string, accounts: HostAccount[] = []): HostRef | null {
  const s = input.trim();
  let m = s.match(/^https?:\/\/(\S+?)\/([^/\s]+)\/([^/\s]+)\/pulls\/(\d+)(?:[/?#]\S*)?$/i);
  if (m) return mkRef(m[1], dec(m[2]), dec(m[3]), m[4]);
  m = s.match(/^(\S+)\/([^/\s#]+)\/([^/\s#]+)#(\d+)$/);
  if (m) {
    const host = normHost(m[1]).toLowerCase();
    const known = KNOWN_HOSTS.includes(host) || accounts.some((a) => a.kind === "gitea" && normHost(a.host).toLowerCase() === host);
    if (known) return mkRef(m[1], m[2], m[3], m[4]);
  }
  return null;
}

export function giteaApiBase(acc: HostAccount): string {
  const b = (acc.api_base || `https://${acc.host}`).replace(/\/+$/, "");
  return /\/api\/v1$/i.test(b) ? b : `${b}/api/v1`;
}

function authorization(acc: HostAccount): string {
  return acc.auth.type === "token"
    ? `token ${acc.auth.token}`
    : `Basic ${Buffer.from(`${acc.auth.username}:${acc.auth.password}`).toString("base64")}`;
}

// ---------------------------------------------------------------- HTTP

interface Req {
  method?: string;
  body?: unknown;
  raw?: boolean;
  /** Named in a 403 message: what the token needs for this call. */
  scope: string;
  /** Named in a 404 message. */
  what: string;
  headers?: Record<string, string>;
  /** Hand a 304 back instead of failing (conditional GETs). */
  notModified?: boolean;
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
    return String(j.message ?? j.error ?? "").slice(0, 300);
  } catch {
    return t.slice(0, 300);
  }
}

/** One request. GETs follow redirects only on the same origin; errors become HttpErrors that name what's missing. */
async function send(acc: HostAccount, f: Fetch, path: string, o: Req): Promise<Response> {
  const method = o.method ?? "GET";
  const p = path.split("?")[0];
  const headers: Record<string, string> = {
    Authorization: authorization(acc),
    Accept: o.raw ? "text/plain" : "application/json",
    "User-Agent": "corev",
  };
  if (o.body !== undefined) headers["Content-Type"] = "application/json";
  Object.assign(headers, o.headers);
  let url = `${giteaApiBase(acc)}${path}`;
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
      if (err?.name === "TimeoutError" || err?.name === "AbortError") throw new HttpError(504, `${NAME} (${acc.host}) didn't answer within 60s`);
      throw new HttpError(502, `can't reach ${NAME} at ${acc.host}: ${err?.message ?? String(e)}`);
    }
    const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!loc) break;
    const next = new URL(loc, url);
    if (method !== "GET" || hop >= 3 || next.origin !== new URL(url).origin) {
      throw new HttpError(502, `${NAME} redirected ${method} ${p} to ${next.host}: corev only follows redirects on the same host`);
    }
    url = next.toString();
  }
  if (res.ok || (res.status === 304 && o.notModified)) return res;
  const why = await reason(res);
  const tail = why ? `: ${why}` : "";
  if (res.status === 401) throw new HttpError(401, `${NAME} (${acc.host}) rejected the token (401): check it's right and hasn't expired or been revoked${tail}`);
  if (res.status === 403) throw new HttpError(403, `${NAME} (${acc.host}) refused ${method} ${p} (403): the token is missing a permission; it needs ${o.scope}${tail}`);
  if (res.status === 404) throw new HttpError(404, `${NAME} (${acc.host}): ${o.what} wasn't found, or the token can't see it (404)`);
  if (res.status === 429) throw new HttpError(429, `${NAME} (${acc.host}) is rate-limiting corev (429): try again later`);
  throw new HttpError(502, `${NAME} ${method} ${p} failed (${res.status})${tail}`);
}

export async function call(acc: HostAccount, f: Fetch, path: string, o: Req): Promise<any> {
  return body(await send(acc, f, path, o), path, o);
}

async function body(res: Response, path: string, o: Req): Promise<any> {
  const max = o.raw ? MAX_DIFF : MAX_JSON;
  const bytes = await readCapped(res, max);
  const p = path.split("?")[0];
  if (!bytes) throw new HttpError(502, `${NAME} ${o.method ?? "GET"} ${p}: the answer is over ${max >> 20} MB`);
  const text = new TextDecoder().decode(bytes);
  if (o.raw) return text;
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(502, `${NAME} ${o.method ?? "GET"} ${p}: the answer wasn't JSON`);
  }
}

// ---------------------------------------------------------------- helpers

const isDraft = (x: any) => !!(x?.draft ?? x?.pull_request?.draft) || /^\s*(\[?wip\]?:?|\[?draft\]?:)\s/i.test(x?.title ?? "");

function inlineComment(c: PostComment) {
  return c.side === "RIGHT"
    ? { path: c.path, body: c.body, new_position: c.line_pair?.new ?? c.line, old_position: 0 }
    : { path: c.path, body: c.body, old_position: c.line_pair?.old ?? c.line, new_position: 0 };
}

function withFailed(body: string, failed: PostComment[]): string {
  if (!failed.length) return body;
  const lines = failed.map((c) => `- \`${c.path}:${c.line}\` ${c.body.replace(/\n+/g, " ")}`);
  return `${body}\n\n**Comments that couldn't be placed on a line:**\n${lines.join("\n")}`;
}

const lower = (h: Record<string, string>) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));

/** Hex HMAC-SHA256 of the raw body, compared in constant time. Throws 401 on any mismatch. */
function checkHmac(body: string, secret: string, given: string | undefined) {
  if (!secret) throw new HttpError(401, "no webhook secret is set: corev refuses unsigned deliveries");
  if (!given) throw new HttpError(401, "the delivery has no X-Gitea-Signature / X-Forgejo-Signature header");
  const want = Buffer.from(createHmac("sha256", secret).update(body).digest("hex"));
  const got = Buffer.from(given.trim().toLowerCase());
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, "the webhook signature doesn't match the secret");
}

/** The ref of the PR a Gitea/Forgejo webhook payload is about. */
function hookRef(p: any, number: number): string | null {
  const repo = p.repository ?? p.pull_request?.base?.repo;
  const full: string | undefined = repo?.full_name;
  const html: string | undefined = repo?.html_url;
  if (!full || !html || !number) return null;
  // html_url is <root>/<owner>/<repo>; the root keeps a port or a sub-path.
  const root = html.replace(/\/+$/, "").slice(0, -full.length).replace(/\/+$/, "").replace(/^https?:\/\//i, "");
  const [owner, name] = full.split("/");
  return mkRef(root, owner, name, String(number))?.ref ?? null;
}

/** A PR ref of this account's host, or a 400. */
export function prRef(acc: HostAccount, ref: string): HostRef {
  const r = parseGiteaRef(ref, [acc]);
  if (!r) throw new HttpError(400, `not a Gitea pull request reference: ${ref}`);
  return r;
}

/** A repo id ("codeberg.org/acme/widgets") of this account's host, or a 400. */
function repoRef(acc: HostAccount, repo: string): HostRef {
  const r = parseGiteaRef(`${repo}#1`, [acc]);
  if (!r) throw new HttpError(400, `not a Gitea repo: ${repo} (use host/owner/repo)`);
  return r;
}

export const repoApi = (r: HostRef) => `/repos/${enc(r.owner)}/${enc(r.repo)}`;
const tagged = (body: string) => (body.startsWith("🤖") ? body : `${AI_TAG}\n\n${body}`);

/** Gitea commit status → CheckRun. Gitea Actions report here too ("workflow / job (event)"). */
function checkOf(s: any): CheckRun {
  const state: CheckRun["state"] =
    ({ success: "passed", failure: "failed", error: "failed", warning: "neutral", skipped: "skipped", pending: "running" } as Record<string, CheckRun["state"]>)[String(s.status ?? s.state ?? "").toLowerCase()] ?? "queued";
  const done = state !== "running" && state !== "queued";
  return {
    id: String(s.id ?? s.context ?? ""),
    name: s.context ?? "",
    state,
    url: s.target_url || null,
    ...(s.created_at ? { started: s.created_at } : {}),
    ...(done && (s.updated_at || s.created_at) ? { finished: s.updated_at || s.created_at } : {}),
  };
}

async function statuses(acc: HostAccount, f: Fetch, r: HostRef, sha: string): Promise<CheckRun[]> {
  const combined = await call(acc, f, `${repoApi(r)}/commits/${enc(sha)}/status?limit=100`, { scope: SCOPE.read, what: `commit ${sha.slice(0, 12)}` });
  return ((combined?.statuses ?? []) as any[]).map(checkOf);
}

/** Every file on a commit, from the recursive tree (paged by Gitea). */
async function tree(acc: HostAccount, f: Fetch, r: HostRef, sha: string): Promise<BaseTree | null> {
  if (!sha) return null;
  const files: string[] = [];
  const sizes: Record<string, number> = {};
  let truncated = false;
  for (let page = 1; ; page++) {
    const t = await call(acc, f, `${repoApi(r)}/git/trees/${enc(sha)}?recursive=true&per_page=1000&page=${page}`, { scope: SCOPE.read, what: `the tree of ${sha.slice(0, 12)}` });
    const entries: any[] = t?.tree ?? [];
    for (const e of entries) {
      if (e.type !== "blob" || !e.path) continue;
      if (files.length >= MAX_TREE_FILES) {
        truncated = true;
        break;
      }
      files.push(e.path);
      if (typeof e.size === "number") sizes[e.path] = e.size;
    }
    if (t?.truncated) truncated = true;
    const seen = (page - 1) * 1000 + entries.length;
    if (truncated || !entries.length || seen >= Number(t?.total_count ?? 0)) break;
    if (page >= TREE_PAGES) {
      truncated = true;
      break;
    }
  }
  return { files, sizes, ...(truncated ? { truncated } : {}) };
}

/** Review comments as Gitea stores them, to map posted comments to ids and to find where to reply. */
export async function reviewComments(acc: HostAccount, f: Fetch, r: HostRef, reviewId: string): Promise<any[]> {
  return (await call(acc, f, `${repoApi(r)}/pulls/${r.number}/reviews/${enc(reviewId)}/comments`, { scope: SCOPE.read, what: `review ${reviewId}` })) ?? [];
}

/** PostComment.key → "<review id>/<comment id>", matched by path and body (Gitea answers in its own order). */
async function idsFor(acc: HostAccount, f: Fetch, r: HostRef, reviewId: unknown, sent: PostComment[]): Promise<Record<string, string> | undefined> {
  if (!reviewId || !sent.some((c) => c.key)) return undefined;
  let got: any[];
  try {
    got = await reviewComments(acc, f, r, String(reviewId));
  } catch {
    return undefined;
  }
  const used = new Set<number>();
  const ids: Record<string, string> = {};
  for (const c of sent) {
    if (!c.key) continue;
    const i = got.findIndex((g, k) => !used.has(k) && g.path === c.path && String(g.body ?? "").trim() === c.body.trim());
    if (i < 0) continue;
    used.add(i);
    ids[c.key] = `${reviewId}/${got[i].id}`;
  }
  return ids;
}

// ---------------------------------------------------------------- provider

export const gitea: HostProvider = {
  kind: "gitea",
  label: "Gitea / Forgejo",

  parseRef: parseGiteaRef,

  async whoami(acc, f) {
    const u = await call(acc, f, "/user", { scope: SCOPE.user, what: "the signed-in user" });
    return { login: u.login ?? u.username ?? "", via: acc.auth.type === "token" ? "access token" : "password" };
  },

  lists() {
    return [
      { id: "requested", label: "Review requested" },
      { id: "mine", label: "My open PRs" },
    ];
  },

  async list(acc, list, f) {
    const q = ({ requested: "review_requested=true", mine: "created=true" } as Record<string, string>)[list];
    if (!q) throw new HttpError(400, `unknown list "${list}"`);
    const rows: any[] = await call(acc, f, `/repos/issues/search?type=pulls&state=open&${q}&limit=50`, { scope: SCOPE.issue, what: "the pull request search" });
    const host = normHost(acc.host);
    return rows.map((x): ListItem => {
      const full: string = x.repository?.full_name ?? "";
      const [owner, repo] = full.split("/");
      const ref = giteaRef(host, owner, repo, x.number);
      return {
        ref,
        provider: "gitea",
        repo: repoIdOf(ref),
        number: x.number,
        title: x.title ?? "",
        author: x.user?.login ?? "",
        updated: x.updated_at ?? "",
        draft: isDraft(x),
        url: x.html_url ?? null,
      };
    });
  },

  async fetch(acc, r, f) {
    const repoPath = `/repos/${enc(r.owner)}/${enc(r.repo)}`;
    const what = `pull request ${r.ref}`;
    const pr = await call(acc, f, `${repoPath}/pulls/${r.number}`, { scope: SCOPE.read, what });
    const diff: string = await call(acc, f, `${repoPath}/pulls/${r.number}.diff`, { scope: SCOPE.read, what, raw: true });
    // Gitea keeps refs/pull/<n>/head in the base repo, so head commits of fork PRs read from here too.
    const read = (sha: string) => async (path: string) => {
      const file = encodeRepoPath(path);
      if (!sha || !file) return null;
      try {
        const res = await send(acc, f, `${repoPath}/raw/${file}?ref=${enc(sha)}`, { scope: SCOPE.read, what: path, raw: true });
        const bytes = await readCapped(res, MAX_FILE);
        return bytes ? new TextDecoder().decode(bytes) : null;
      } catch {
        return null;
      }
    };
    const head: string = pr.head?.sha ?? "";
    const base: string = pr.merge_base || pr.base?.sha || "";
    return {
      ref: r.ref,
      provider: "gitea",
      owner: r.owner,
      repo: repoIdOf(r.ref),
      number: r.number,
      title: pr.title ?? "",
      body: pr.body ?? "",
      author: pr.user?.login ?? "",
      url: pr.html_url ?? `https://${r.host}/${r.owner}/${r.repo}/pulls/${r.number}`,
      base_label: pr.base?.ref ?? "",
      head_label: pr.head?.ref ?? "",
      head_sha: head,
      base_sha: base,
      diff,
      can_post: true,
      readHead: read(head),
      // Guidelines come from the base branch as it is now, not the merge base.
      readBase: read(pr.base?.sha || base),
      baseTree: () => tree(acc, f, r, pr.base?.sha || base),
    } satisfies Change;
  },

  /** One review with `event: "COMMENT"`: never APPROVE or REQUEST_CHANGES. */
  async post(acc, input: PostInput, f): Promise<PostResult> {
    const r = parseGiteaRef(input.ref, [acc]);
    if (!r) throw new HttpError(400, `not a Gitea pull request reference: ${input.ref}`);
    const path = `/repos/${enc(r.owner)}/${enc(r.repo)}/pulls/${r.number}/reviews`;
    const what = `pull request ${r.ref}`;
    const prUrl = `https://${r.host}/${r.owner}/${r.repo}/pulls/${r.number}`;
    const comments = input.comments.map(inlineComment);
    try {
      const res = await call(acc, f, path, {
        method: "POST",
        body: { event: "COMMENT", body: input.body, commit_id: input.head_sha, comments },
        scope: SCOPE.write,
        what,
      });
      const ids = await idsFor(acc, f, r, res?.id, input.comments);
      return { url: res?.html_url || prUrl, inline: comments.length, failed: 0, ...(ids ? { ids } : {}) };
    } catch (e) {
      if (!comments.length || !(e instanceof HttpError) || [401, 403, 404, 429, 504].includes(e.status)) throw e;
    }
    // Gitea takes a review's comments all or none. It refused them (usually a line
    // outside the diff), so the summary goes alone and lists every one of them.
    const res = await call(acc, f, path, {
      method: "POST",
      body: { event: "COMMENT", body: withFailed(input.body, input.comments), commit_id: input.head_sha, comments: [] },
      scope: SCOPE.write,
      what,
    });
    return { url: res?.html_url || prUrl, inline: 0, failed: comments.length };
  },

  /** Gitea leaves the fields an edit doesn't send (assignees, labels, state) as they are. */
  async updateDescription(acc, ref, update: DescriptionUpdate, f) {
    const r = parseGiteaRef(ref, [acc]);
    if (!r) throw new HttpError(400, `not a Gitea pull request reference: ${ref}`);
    const body = update.title === undefined ? { body: update.body } : { title: update.title, body: update.body };
    const pr = await call(acc, f, `/repos/${enc(r.owner)}/${enc(r.repo)}/pulls/${r.number}`, { method: "PATCH", body, scope: SCOPE.write, what: `pull request ${r.ref}` });
    return { url: pr?.html_url || `https://${r.host}/${r.owner}/${r.repo}/pulls/${r.number}` };
  },

  async open(acc, repo, f, opts) {
    const r = repoRef(acc, repo);
    const items: OpenChange[] = [];
    let etag: string | undefined;
    for (let page = 1; page <= OPEN_PAGES; page++) {
      const path = `${repoApi(r)}/pulls?state=open&sort=recentupdate&limit=50&page=${page}`;
      const o: Req = { scope: SCOPE.read, what: `repo ${repo}`, ...(page === 1 && opts?.etag ? { headers: { "If-None-Match": opts.etag }, notModified: true } : {}) };
      const res = await send(acc, f, path, o);
      if (res.status === 304) {
        await res.body?.cancel().catch(() => {});
        return { items: [], etag: opts?.etag, notModified: true };
      }
      if (page === 1) etag = res.headers.get("etag") ?? undefined;
      const rows: any[] = (await body(res, path, o)) ?? [];
      for (const x of rows) {
        items.push({
          ref: giteaRef(r.host, r.owner, r.repo, x.number),
          number: x.number,
          title: x.title ?? "",
          author: x.user?.login ?? "",
          head_sha: x.head?.sha ?? "",
          labels: (x.labels ?? []).map((l: any) => l?.name).filter(Boolean),
          draft: isDraft(x),
          updated: x.updated_at ?? "",
        });
      }
      if (rows.length < 50) break;
    }
    return { items, ...(etag ? { etag } : {}) };
  },

  /** Conversation comments created after `since`, oldest first (edits of older ones don't count). */
  async comments(acc, ref, since, f) {
    const r = prRef(acc, ref);
    const rows: any[] = (await call(acc, f, `${repoApi(r)}/issues/${r.number}/comments?since=${enc(since)}`, { scope: SCOPE.issue, what: `pull request ${r.ref}` })) ?? [];
    const after = Date.parse(since);
    return rows
      .filter((c) => !(Date.parse(c.created_at) <= after))
      .map((c): ChangeComment => ({ id: String(c.id), body: c.body ?? "", author: c.user?.login ?? "", at: c.created_at ?? "" }))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  },

  /**
   * Gitea's API has no "reply to a review comment": corev posts a COMMENT review with one
   * comment on the same file, line and commit, which Gitea shows in the same conversation.
   * `commentId` is "<review id>/<comment id>" as PostResult.ids gives it.
   */
  async reply(acc, ref, commentId, text, f) {
    const r = prRef(acc, ref);
    const m = commentId.match(/^(\d+)\/(\d+)$/);
    if (!m) throw new HttpError(400, `a Gitea comment id is "<review id>/<comment id>", not ${commentId}`);
    const c = (await reviewComments(acc, f, r, m[1])).find((x) => String(x.id) === m[2]);
    if (!c) throw new HttpError(404, `Gitea (${acc.host}): comment ${commentId} wasn't found on ${r.ref}`);
    const res = await call(acc, f, `${repoApi(r)}/pulls/${r.number}/reviews`, {
      method: "POST",
      body: { event: "COMMENT", body: "", commit_id: c.commit_id, comments: [{ path: c.path, body: tagged(text), new_position: c.position ?? 0, old_position: c.original_position ?? 0 }] },
      scope: SCOPE.write,
      what: `pull request ${r.ref}`,
    });
    return { url: res?.html_url || c.html_url || null };
  },

  async checks(acc, ref, sha, f) {
    return statuses(acc, f, prRef(acc, ref), sha);
  },

  /** Gitea and Forgejo have no API that maps a commit status to its job log: corev reads none. */
  async checkLog() {
    return null;
  },

  async branchChecks(acc, repo, branch, commits, f) {
    const r = repoRef(acc, repo);
    const n = Math.max(1, Math.min(commits, MAX_BRANCH_COMMITS));
    const rows: any[] = (await call(acc, f, `${repoApi(r)}/commits?sha=${enc(branch)}&limit=${n}&stat=false&verification=false&files=false`, { scope: SCOPE.read, what: `branch ${branch} of ${repo}` })) ?? [];
    const shas = rows.map((c) => String(c.sha ?? "")).filter(Boolean).slice(0, n);
    return pool(shas, 4, async (sha) => ({ sha, checks: await statuses(acc, f, r, sha) }));
  },

  parseWebhook(headers, body, secret): WebhookEvent | null {
    const h = lower(headers);
    checkHmac(body, secret, h["x-forgejo-signature"] ?? h["x-gitea-signature"]);
    const type = h["x-forgejo-event-type"] ?? h["x-gitea-event-type"] ?? h["x-forgejo-event"] ?? h["x-gitea-event"] ?? "";
    let p: any;
    try {
      p = JSON.parse(body);
    } catch {
      throw new HttpError(400, "the webhook body isn't JSON");
    }
    const action: string = p.action ?? "";
    if (p.pull_request && !p.comment) {
      const ref = hookRef(p, p.number ?? p.pull_request.number);
      if (!ref) return null;
      const draft = isDraft(p.pull_request) ? { draft: true as const } : {};
      if (action === "opened" || action === "reopened") return { kind: "pr.opened", ref, ...draft };
      if (action === "synchronized") return { kind: "pr.updated", ref, ...draft };
      // A draft is a title that starts with "WIP:": taking that off marks it ready, as opening it would.
      const from = p.changes?.title?.from;
      if (action === "edited" && typeof from === "string" && isDraft({ title: from }) && !isDraft(p.pull_request)) return { kind: "pr.opened", ref };
      if (action === "label_updated") {
        // Gitea sends the whole label set, not the one added: the newest is last.
        const labels: any[] = p.pull_request.labels ?? p.labels ?? [];
        const label = p.label?.name ?? labels.at(-1)?.name;
        return label ? { kind: "pr.labeled", ref, label } : null;
      }
      return null;
    }
    const onPull = p.is_pull === true || !!p.issue?.pull_request || /pull_request_comment/.test(type);
    if (p.comment && onPull && action === "created") {
      const ref = hookRef(p, p.issue?.number ?? p.pull_request?.number);
      if (!ref) return null;
      return { kind: "pr.comment", ref, comment: { body: p.comment.body ?? "", author: p.comment.user?.login ?? p.sender?.login ?? "", ...writtenAt(p.comment.created_at) } };
    }
    return null;
  },

  // ---- T-02 PR pages (read only)
  prGaps: ["unresolved review threads", "whether a check is required"],

  async pulls(acc, q, f) {
    if (!q.repo) {
      if (q.state !== "open" || !q.who) return [];
      const items = await this.list(acc, q.who, f);
      return this.pullsByRef!(acc, items.slice(0, q.limit).map((i) => i.ref), f);
    }
    const r = repoRef(acc, q.repo);
    const rows: any[] = [];
    // Gitea lists merged PRs as closed: read closed ones and sort them out.
    for (let page = 1; page <= OPEN_PAGES && rows.length < q.limit * (q.state === "open" ? 1 : 3); page++) {
      const batch: any[] = (await call(acc, f, `${repoApi(r)}/pulls?state=${q.state === "open" ? "open" : "closed"}&sort=recentupdate&limit=50&page=${page}`, { scope: SCOPE.read, what: `repo ${q.repo}` })) ?? [];
      rows.push(...batch);
      if (batch.length < 50) break;
    }
    const want = rows.filter((x) => (q.state === "open" ? true : q.state === "merged" ? !!x.merged : !x.merged)).slice(0, q.limit);
    return pool(want, 4, (x) => giteaPr(acc, f, r, x));
  },

  async pullsByRef(acc, refs, f) {
    const out = await pool(refs, 4, async (ref) => {
      const r = parseGiteaRef(ref, [acc]);
      if (!r) return null;
      const x = await call(acc, f, `${repoApi(r)}/pulls/${r.number}`, { scope: SCOPE.read, what: `pull request ${r.ref}` }).catch(() => null);
      return x ? giteaPr(acc, f, r, x) : null;
    });
    return out.filter((x): x is PrInfo => !!x);
  },

  panel: (acc, pr, f) => giteaPanel(acc, pr, f),
};

// ---------------------------------------------------------------- T-02 PR pages

const GITEA_REVIEW: Record<string, PrReviewer["state"]> = { APPROVED: "approved", REQUEST_CHANGES: "changes", COMMENT: "commented" };

/** One Gitea PR → PrInfo; an open one also reads its reviews and commit statuses. */
async function giteaPr(acc: HostAccount, f: Fetch, r: HostRef, x: any): Promise<PrInfo> {
  const open = x.state === "open";
  const sha: string = x.head?.sha ?? "";
  const [reviews, checks] = open
    ? await Promise.all([
        call(acc, f, `${repoApi(r)}/pulls/${x.number}/reviews?limit=50`, { scope: SCOPE.read, what: `pull request ${r.ref}` }).catch(() => [] as any[]),
        sha ? statuses(acc, f, r, sha).catch(() => [] as CheckRun[]) : Promise.resolve([] as CheckRun[]),
      ])
    : [[] as any[], [] as CheckRun[]];
  // The latest review per person that still counts.
  const byUser = new Map<string, PrReviewer>();
  for (const v of (reviews ?? []) as any[]) {
    const state = GITEA_REVIEW[v.state];
    const login = v.user?.login;
    if (!state || !login || v.dismissed || v.stale) continue;
    byUser.set(login, { login, avatar: v.user?.avatar_url ?? null, state });
  }
  for (const u of x.requested_reviewers ?? []) if (u?.login && !byUser.has(u.login)) byUser.set(u.login, { login: u.login, avatar: u.avatar_url ?? null, state: "requested" });
  const reviewers = [...byUser.values()];
  const review = reviewers.some((v) => v.state === "changes") ? "changes" : reviewers.some((v) => v.state === "approved") ? "approved" : reviewers.some((v) => v.state === "requested") ? "required" : reviewers.length ? "commented" : "none";
  const login: string = x.user?.login ?? "";
  const headRepo: string | undefined = x.head?.repo?.full_name;
  return {
    ref: giteaRef(r.host, r.owner, r.repo, x.number),
    key: `gitea:${repoIdOf(r.ref)}`,
    host: "gitea",
    host_name: r.host,
    repo: `${r.owner}/${r.repo}`,
    number: x.number,
    title: x.title ?? "",
    url: x.html_url ?? null,
    author: login,
    author_avatar: x.user?.avatar_url ?? null,
    bot: isBot(login),
    draft: isDraft(x),
    state: x.merged ? "merged" : open ? "open" : "closed",
    created: x.created_at ?? "",
    updated: x.updated_at ?? "",
    merged_at: x.merged_at ?? null,
    closed_at: x.closed_at ?? null,
    base: x.base?.ref ?? "",
    head: x.head?.ref ?? "",
    head_repo: headRepo && headRepo.toLowerCase() !== `${r.owner}/${r.repo}`.toLowerCase() ? headRepo : null,
    head_sha: sha,
    labels: (x.labels ?? []).map((l: any) => l?.name).filter(Boolean),
    additions: typeof x.additions === "number" ? x.additions : null,
    deletions: typeof x.deletions === "number" ? x.deletions : null,
    files: typeof x.changed_files === "number" ? x.changed_files : null,
    mergeable: !open ? "unknown" : x.mergeable === false ? "conflicts" : x.mergeable === true ? "yes" : "unknown",
    review: { state: review, reviewers },
    ci: ciOf(checks.map(({ id: _id, ...c }) => c)),
    comments: typeof x.comments === "number" ? x.comments : null,
    threads: null,
  };
}
