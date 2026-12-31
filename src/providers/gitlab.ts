import { createHash, timingSafeEqual } from "node:crypto";
import type { Workspace } from "../config";
import { HttpError, run } from "../exec";
import { instanceFetch } from "../policy/outbound-fetch";
import { nextLink, tailText } from "./github";
import { MAX_BRANCH_COMMITS, pool, writtenAt } from "./host";
import { noQuickActions } from "./quick-actions";
import type { BaseTree, Change, ChangeComment, CheckRun, DescriptionUpdate, ListItem, OpenChange, PostComment, PostInput, PostResult, Provider, WebhookEvent } from "./types";
import { gitlabPulls, gitlabPullsByRef } from "./gitlab-pulls";
import { gitlabPanel } from "./gitlab-panel";

/**
 * GitLab over its REST API (v4). The token is your `glab` login or a pasted
 * token (a personal, group or project access token with the `api` scope).
 */

const MAX_TREE = 50_000;
const DEFAULT_LOG_BYTES = 64 * 1024;

const glabTokens = new Map<string, { token: string; at: number }>();

export async function token(w: Workspace): Promise<string> {
  if (w.gitlab.actor === "token") {
    if (!w.gitlab.token) throw new HttpError(400, "no GitLab token saved in this workspace");
    return w.gitlab.token;
  }
  if (w.gitlab.actor === "off") throw new HttpError(400, "GitLab is off in this workspace");
  if (process.env.GITLAB_TOKEN) return process.env.GITLAB_TOKEN;
  const hit = glabTokens.get(w.gitlab.host);
  if (hit && Date.now() - hit.at < 300_000) return hit.token;
  const r = await run(["glab", "config", "get", "token", "--host", w.gitlab.host], { timeoutMs: 15_000 });
  if (r.code === 127) throw new HttpError(501, "glab isn't installed: install it (brew install glab), or paste a token on the Git hosts page");
  if (!r.ok || !r.stdout.trim()) throw new HttpError(401, `not logged in to glab for ${w.gitlab.host}: run \`glab auth login\``);
  glabTokens.set(w.gitlab.host, { token: r.stdout.trim(), at: Date.now() });
  return r.stdout.trim();
}

interface GlOpts {
  body?: unknown;
  raw?: boolean;
  headers?: Record<string, string>;
}

function authHeaders(tok: string): Record<string, string> {
  // Personal/project/group access tokens use PRIVATE-TOKEN; glab's OAuth tokens are Bearer.
  return /^gl(pat|oat|dt|ft|ptt)-/.test(tok) ? { "PRIVATE-TOKEN": tok } : { Authorization: `Bearer ${tok}` };
}

/** One request; returns the response whatever its status. `pathOrUrl` may be a full URL (from a Link header). */
async function glSend(host: string, tok: string, method: string, pathOrUrl: string, opts: GlOpts = {}): Promise<Response> {
  const headers: Record<string, string> = { "User-Agent": "corev", ...authHeaders(tok), ...opts.headers };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const url = /^https?:\/\//.test(pathOrUrl) ? sameOrigin(host, pathOrUrl) : `https://${host}/api/v4${pathOrUrl}`;
  try {
    return await instanceFetch(url, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, `can't reach ${host}: ${(e as Error).message}`);
  }
}

/** A full URL from a Link header only when it's on the configured host: the token goes with it. */
function sameOrigin(host: string, url: string): string {
  const want = `https://${host}`;
  let got: string;
  try {
    got = new URL(url).origin;
  } catch {
    throw new HttpError(502, `GitLab (${host}) sent a link corev can't read`);
  }
  if (got !== new URL(want).origin) throw new HttpError(502, `GitLab (${host}) sent a link to ${got}; corev only sends the token to ${want}`);
  return url;
}

async function glFailure(res: Response, method: string, path: string): Promise<HttpError> {
  let msg = res.statusText;
  try {
    const j: any = await res.json();
    msg = typeof j.message === "string" ? j.message : JSON.stringify(j.message ?? j.error ?? j);
  } catch {}
  const status = [400, 401, 403, 404, 409, 422].includes(res.status) ? res.status : 502;
  return new HttpError(status, `GitLab ${method} ${path.replace(/^https?:\/\/[^/]+\/api\/v4/, "").split("?")[0]}: ${msg}`);
}

export async function glRest(host: string, tok: string, method: string, path: string, opts: GlOpts = {}): Promise<any> {
  const res = await glSend(host, tok, method, path, opts);
  if (!res.ok) throw await glFailure(res, method, path);
  return opts.raw ? res.text() : res.status === 204 ? null : res.json();
}

export const api = async (w: Workspace, method: string, path: string, opts: GlOpts = {}) => glRest(w.gitlab.host, await token(w), method, path, opts);

/** Every page of a list (`Link: rel="next"`, which also covers keyset pagination), up to `maxPages`. */
export async function glPaged(w: Workspace, path: string, maxPages = 10, stop?: (rows: any[]) => boolean): Promise<{ rows: any[]; more: boolean }> {
  const tok = await token(w);
  const rows: any[] = [];
  let url: string | null = path;
  for (let page = 0; url && page < maxPages; page++) {
    const res = await glSend(w.gitlab.host, tok, "GET", url);
    if (!res.ok) throw await glFailure(res, "GET", url);
    const batch = (await res.json()) as any[];
    rows.push(...batch);
    url = nextLink(res.headers.get("link"));
    if (stop?.(batch)) return { rows, more: false };
  }
  return { rows, more: !!url };
}

/** gitlab.com/group/sub/proj!12, group/proj!12 or an MR link. */
export function parseGitLabRef(input: string, defaultHost: string): { host: string; project: string; iid: number } | null {
  const s = input.trim();
  let m = s.match(/^https?:\/\/([^/]+)\/(.+?)\/-\/merge_requests\/(\d+)/);
  if (m) return { host: m[1], project: m[2], iid: Number(m[3]) };
  m = s.match(/^([a-z0-9.-]+\.[a-z]{2,})\/(.+)!(\d+)$/i);
  if (m) return { host: m[1], project: m[2], iid: Number(m[3]) };
  m = s.match(/^([\w.-]+(?:\/[\w.-]+)+)!(\d+)$/);
  if (m) return { host: defaultHost, project: m[1], iid: Number(m[2]) };
  return null;
}

export const glRef = (host: string, project: string, iid: number) => `${host}/${project}!${iid}`;
const enc = encodeURIComponent;

export function forRef(w: Workspace, input: string) {
  const r = parseGitLabRef(input, w.gitlab.host);
  if (!r) throw new HttpError(400, `not a GitLab MR reference: ${input}`);
  const ws = onWorkspaceHost(w, r.host);
  return { r, ws, p: `/projects/${enc(r.project)}/merge_requests/${r.iid}`, proj: `/projects/${enc(r.project)}` };
}

/** "group/sub/project", or "host/group/project" when the first part has a dot. */
export function forProject(w: Workspace, repo: string) {
  const parts = repo.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "").split("/");
  let host = w.gitlab.host;
  if (parts.length >= 3 && parts[0].includes(".")) host = parts.shift()!;
  if (parts.length < 2 || !parts.every((x) => /^[\w.-]+$/.test(x))) throw new HttpError(400, `not a GitLab project: ${repo} (use group/project)`);
  const project = parts.join("/");
  const ws = onWorkspaceHost(w, host);
  return { ws, host, project, proj: `/projects/${enc(project)}` };
}

/** The workspace's GitLab token goes only to its own GitLab host: a ref naming another host is refused. */
function onWorkspaceHost(w: Workspace, host: string): Workspace {
  if (host.toLowerCase() === w.gitlab.host.toLowerCase()) return w;
  throw new HttpError(400, `${host} isn't this workspace's GitLab (${w.gitlab.host}): corev sends its GitLab token only there. For another server, add it in Connectors → Git hosts`);
}

/** Rebuilds a unified diff from GitLab's per-file diff list. */
export function unifiedFromGitLab(files: { old_path: string; new_path: string; diff: string; new_file: boolean; deleted_file: boolean }[]): string {
  return files
    .map((f) => {
      const head = `diff --git a/${f.old_path} b/${f.new_path}\n--- ${f.new_file ? "/dev/null" : `a/${f.old_path}`}\n+++ ${f.deleted_file ? "/dev/null" : `b/${f.new_path}`}\n`;
      return head + (f.diff.endsWith("\n") ? f.diff : f.diff + "\n");
    })
    .join("");
}

async function mrDiffs(ws: Workspace, p: string): Promise<any[]> {
  const files: any[] = [];
  for (let page = 1; page <= 30; page++) {
    const batch: any[] = await api(ws, "GET", `${p}/diffs?per_page=100&page=${page}`);
    files.push(...batch);
    if (batch.length < 100) break;
  }
  return files;
}

// ---------------------------------------------------------------- positions

/** One line of a file's diff as GitLab numbers it: `old_pos`/`new_pos` are the running counters GitLab builds line codes from. */
export interface DiffLine {
  type: "new" | "old" | null;
  old: number | null;
  new: number | null;
  old_pos: number;
  new_pos: number;
}

/** Walks one file's hunks the way GitLab's diff parser does. */
export function diffLines(diff: string): DiffLine[] {
  const out: DiffLine[] = [];
  let o = 0;
  let n = 0;
  let inHunk = false;
  const rows = diff.split("\n");
  if (rows.at(-1) === "") rows.pop();
  for (const line of rows) {
    const h = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (h) {
      o = Number(h[1]);
      n = Number(h[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk || line.startsWith("\\")) continue;
    if (line.startsWith("+")) {
      out.push({ type: "new", old: null, new: n, old_pos: o, new_pos: n });
      n++;
    } else if (line.startsWith("-")) {
      out.push({ type: "old", old: o, new: null, old_pos: o, new_pos: n });
      o++;
    } else {
      out.push({ type: null, old: o, new: n, old_pos: o, new_pos: n });
      o++;
      n++;
    }
  }
  return out;
}

/** GitLab's line_code: sha1 of the file path, then the old and new counters. */
export function lineCode(path: string, l: DiffLine): string {
  return `${createHash("sha1").update(path).digest("hex")}_${l.old_pos}_${l.new_pos}`;
}

function findLine(lines: DiffLine[], side: "RIGHT" | "LEFT", line: number): DiffLine | undefined {
  return side === "RIGHT" ? lines.find((l) => l.new === line) : lines.find((l) => l.old === line && l.type !== "new");
}

/**
 * The `position` for an MR discussion on one comment. With the file's diff it is exact:
 * removed lines get only old_line, added only new_line, context lines both, renamed files
 * keep old_path and new_path apart, and a range gets line_range with line codes.
 */
export function glPosition(c: PostComment, refs: { base_sha: string; start_sha: string; head_sha: string }, file?: { new_path: string; old_path: string; diff: string }): Record<string, unknown> {
  const position: Record<string, unknown> = {
    position_type: "text",
    base_sha: refs.base_sha,
    start_sha: refs.start_sha,
    head_sha: refs.head_sha,
    old_path: file?.old_path ?? c.old_path,
    new_path: file?.new_path ?? c.path,
  };
  const lines = file ? diffLines(file.diff) : [];
  const end = file ? findLine(lines, c.side, c.line) : undefined;
  if (end) {
    if (end.new !== null) position.new_line = end.new;
    if (end.old !== null) position.old_line = end.old;
    const path = file!.new_path || file!.old_path;
    const start = c.start_line && c.start_line < c.line ? findLine(lines, c.side, c.start_line) : undefined;
    if (start) {
      const point = (l: DiffLine) => ({ line_code: lineCode(path, l), type: l.type === "new" ? "new" : "old", ...(l.old !== null ? { old_line: l.old } : {}), ...(l.new !== null ? { new_line: l.new } : {}) });
      position.line_range = { start: point(start), end: point(end) };
    }
    return position;
  }
  // Not in the diff GitLab gave (collapsed or too large): use what review.ts worked out.
  const pair = c.line_pair ?? (c.side === "RIGHT" ? { old: null, new: c.line } : { old: c.line, new: null });
  if (pair.new !== null) position.new_line = pair.new;
  if (pair.old !== null) position.old_line = pair.old;
  return position;
}

// ---------------------------------------------------------------- CI

function jobState(status: string, allowFailure: boolean): CheckRun["state"] {
  switch (status) {
    case "success":
      return "passed";
    case "failed":
      return allowFailure ? "neutral" : "failed";
    case "canceled":
    case "canceling":
      return "cancelled";
    case "skipped":
    case "manual":
      return "skipped";
    case "running":
      return "running";
    default:
      return "queued"; // created, pending, preparing, waiting_for_resource, scheduled
  }
}

function job(j: any): CheckRun {
  return {
    id: String(j.id),
    name: j.name,
    state: jobState(j.status, !!j.allow_failure),
    url: j.web_url ?? null,
    ...(j.started_at ? { started: j.started_at } : {}),
    ...(j.finished_at ? { finished: j.finished_at } : {}),
  };
}

/** Jobs of the given pipelines (newest first), one per job name, plus external commit statuses. */
export async function jobsOf(ws: Workspace, proj: string, sha: string, pipelines: any[]): Promise<CheckRun[]> {
  const byName = new Map<string, CheckRun>();
  for (const pl of pipelines) {
    const where = pl.project_id ? `/projects/${pl.project_id}` : proj;
    const { rows } = await glPaged(ws, `${where}/pipelines/${pl.id}/jobs?per_page=100`, 5);
    for (const j of rows) if (!byName.has(j.name)) byName.set(j.name, job(j));
  }
  // Statuses other CI systems set on the commit (GitLab lists its own jobs here too).
  const statuses: any[] = await api(ws, "GET", `${proj}/repository/commits/${sha}/statuses?per_page=100`).catch(() => []);
  for (const s of statuses) {
    if (byName.has(s.name)) continue;
    byName.set(s.name, { id: `status:${s.id}`, name: s.name, state: jobState(s.status, !!s.allow_failure), url: s.target_url ?? null, ...(s.started_at ? { started: s.started_at } : {}), ...(s.finished_at ? { finished: s.finished_at } : {}) });
  }
  return [...byName.values()];
}

/** Removes colour codes and GitLab's collapsible-section markers from a job log. */
export function cleanGitLabLog(text: string): string {
  return text
    .replace(/section_(?:start|end):\d+:[\w.-]+(?:\[[^\]]*\])?\r?/g, "")
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "")
    .replace(/\r(?!\n)/g, "\n");
}

// ---------------------------------------------------------------- provider

const users = new Map<string, string>();

function item(w: Workspace, m: any): ListItem {
  const project = m.references?.full?.split("!")[0] ?? "";
  return {
    ref: glRef(w.gitlab.host, project, m.iid),
    provider: "gitlab",
    repo: project,
    number: m.iid,
    title: m.title,
    author: m.author?.username ?? "",
    updated: m.updated_at,
    draft: !!(m.draft ?? m.work_in_progress),
    url: m.web_url,
  };
}

async function baseTree(ws: Workspace, proj: string, sha: string): Promise<BaseTree | null> {
  try {
    const { rows, more } = await glPaged(ws, `${proj}/repository/tree?ref=${enc(sha)}&recursive=true&per_page=100&pagination=keyset`, MAX_TREE / 100);
    const files = rows.filter((e) => e.type === "blob").map((e) => e.path as string);
    return { files: files.slice(0, MAX_TREE), truncated: more || files.length > MAX_TREE };
  } catch {
    return null;
  }
}

const noteUrl = (host: string, project: string, iid: number, note: number | string) => `https://${host}/${project}/-/merge_requests/${iid}#note_${note}`;

export const gitlab: Provider = {
  id: "gitlab",

  async whoami(w) {
    if (w.gitlab.actor === "off") return null;
    try {
      const key = `${w.id}:${w.gitlab.actor}:${w.gitlab.host}`;
      if (!users.has(key)) users.set(key, (await api(w, "GET", "/user")).username);
      return { login: users.get(key)!, via: w.gitlab.actor === "glab" ? "glab login" : "token" };
    } catch {
      return null;
    }
  },

  lists(w) {
    if (w.gitlab.actor === "off") return [];
    return [
      { id: "requested", label: "Review requested" },
      { id: "mine", label: "Mine" },
      { id: "assigned", label: "Assigned" },
    ];
  },

  async list(w, list) {
    const me = (await this.whoami(w))?.login;
    if (!me) throw new HttpError(401, `not signed in to GitLab (${w.gitlab.host})`);
    const q = { requested: `scope=all&reviewer_username=${enc(me)}`, mine: "scope=created_by_me", assigned: "scope=assigned_to_me" }[list];
    if (!q) throw new HttpError(400, `unknown list "${list}"`);
    const rows: any[] = await api(w, "GET", `/merge_requests?state=opened&${q}&order_by=updated_at&per_page=50`);
    return rows
      .map((m) => item(w, m))
      .filter((i) => !w.orgs.length || w.orgs.some((o) => i.repo.toLowerCase() === o.toLowerCase() || i.repo.toLowerCase().startsWith(o.toLowerCase() + "/")));
  },

  async fetch(w, input) {
    const { r, ws, p, proj } = forRef(w, input);
    const mr = await api(ws, "GET", p);
    const files = await mrDiffs(ws, p);
    const read = (sha: string) => async (path: string) => {
      try {
        return await api(ws, "GET", `${proj}/repository/files/${enc(path)}/raw?ref=${sha}`, { raw: true });
      } catch {
        return null;
      }
    };
    const refs = mr.diff_refs ?? {};
    const base = refs.base_sha ?? mr.target_branch;
    return {
      ref: glRef(r.host, r.project, r.iid),
      provider: "gitlab",
      owner: r.project,
      repo: r.project,
      number: r.iid,
      title: mr.title,
      body: mr.description ?? "",
      author: mr.author?.username ?? "",
      url: mr.web_url,
      base_label: mr.target_branch,
      head_label: mr.source_branch,
      head_sha: refs.head_sha ?? mr.sha,
      base_sha: refs.base_sha ?? "",
      start_sha: refs.start_sha ?? refs.base_sha ?? "",
      diff: unifiedFromGitLab(files),
      can_post: true,
      readHead: read(refs.head_sha ?? mr.sha),
      readBase: read(base),
      baseTree: () => baseTree(ws, proj, base),
    } satisfies Change;
  },

  /**
   * Inline comments become MR discussions, the summary a note. GitLab has no "review"
   * object to approve with here. Refuses to post at all when the MR's diff_refs moved
   * since the review fetched it (the lines would land on the wrong code).
   */
  async post(w, input: PostInput): Promise<PostResult> {
    const { r, ws, p } = forRef(w, input.ref);
    const mr = await api(ws, "GET", p);
    const now = mr.diff_refs ?? {};
    const start = input.start_sha || input.base_sha;
    if ((now.head_sha && now.head_sha !== input.head_sha) || (now.base_sha && input.base_sha && now.base_sha !== input.base_sha) || (now.start_sha && input.start_sha && now.start_sha !== input.start_sha)) {
      const short = (s?: string) => (s ?? "").slice(0, 8);
      throw new HttpError(409, `head moved, re-run: the MR changed since this review read it (head ${short(input.head_sha)} → ${short(now.head_sha)}). Run the review again to post on the current code.`);
    }
    const files = input.comments.length ? await mrDiffs(ws, p) : [];
    const fileFor = (c: PostComment) => files.find((f) => f.new_path === c.path && (f.old_path === c.old_path || !c.old_path)) ?? files.find((f) => f.new_path === c.path || f.old_path === c.path);
    const refs = { base_sha: input.base_sha, start_sha: start, head_sha: input.head_sha };
    const unplaced: PostComment[] = [];
    const ids: Record<string, string> = {};
    let inline = 0;
    let fellBack = 0;
    for (const c of input.comments) {
      const position = glPosition(c, refs, fileFor(c));
      let d: any = null;
      try {
        d = await api(ws, "POST", `${p}/discussions`, { body: { body: noQuickActions(c.body), position } });
      } catch (e) {
        if (e instanceof HttpError && (e.status === 401 || e.status === 403)) throw e;
      }
      if (d && d.notes?.[0]?.type === "DiffNote") {
        inline++;
        if (c.key && d.id) ids[c.key] = String(d.id);
        continue;
      }
      if (d) {
        // GitLab took it but dropped the position: it is already a general thread.
        fellBack++;
        if (c.key && d.id) ids[c.key] = String(d.id);
        continue;
      }
      // Refused as a line comment: post it as a general thread that says where it belongs.
      try {
        const g = await api(ws, "POST", `${p}/discussions`, { body: { body: `${noQuickActions(c.body)}\n\n_On \`${c.path}\` line ${c.line}: GitLab didn't accept it as a line comment._` } });
        fellBack++;
        if (c.key && g?.id) ids[c.key] = String(g.id);
      } catch (e) {
        if (e instanceof HttpError && (e.status === 401 || e.status === 403)) throw e;
        unplaced.push(c);
      }
    }
    const lines = unplaced.map((c) => `- \`${c.path}:${c.line}\` ${c.body.replace(/\n+/g, " ")}`);
    const body = lines.length ? `${input.body}\n\n**Comments that couldn't be placed on a line:**\n${lines.join("\n")}` : input.body;
    const note = await api(ws, "POST", `${p}/notes`, { body: { body: noQuickActions(body) } });
    return {
      url: note?.id ? noteUrl(r.host, r.project, r.iid, note.id) : null,
      inline,
      failed: unplaced.length + fellBack,
      ...(Object.keys(ids).length ? { ids } : {}),
    };
  },

  async updateDescription(w, ref, update: DescriptionUpdate) {
    const { ws, p } = forRef(w, ref);
    // corev saves the author's text too, and GitLab runs commands as whoever saves. Untouched when it has none.
    const safe = noQuickActions(update.body);
    const description = safe === update.body.replace(/\r/g, "") ? update.body : safe;
    const body = update.title === undefined ? { description } : { title: update.title, description };
    const mr = await api(ws, "PUT", p, { body });
    return { url: mr?.web_url ?? null };
  },

  // ---- M5

  async open(w, repo, opts) {
    const { ws, host, project, proj } = forProject(w, repo);
    const tok = await token(ws);
    const first = `${proj}/merge_requests?state=opened&order_by=updated_at&sort=desc&per_page=100`;
    const res = await glSend(host, tok, "GET", first, { headers: opts?.etag ? { "If-None-Match": opts.etag } : {} });
    const etag = res.headers.get("etag") ?? opts?.etag;
    if (res.status === 304) return { items: [], ...(etag ? { etag } : {}), notModified: true };
    if (!res.ok) throw await glFailure(res, "GET", first);
    const rows = (await res.json()) as any[];
    let next = nextLink(res.headers.get("link"));
    for (let page = 1; next && page < 5; page++) {
      const r2 = await glSend(host, tok, "GET", next);
      if (!r2.ok) throw await glFailure(r2, "GET", next);
      rows.push(...((await r2.json()) as any[]));
      next = nextLink(r2.headers.get("link"));
    }
    const items: OpenChange[] = rows.map((m) => ({
      ref: glRef(host, project, m.iid),
      number: m.iid,
      title: m.title,
      author: m.author?.username ?? "",
      head_sha: m.sha ?? "",
      labels: ((m.labels ?? []) as any[]).map((l) => (typeof l === "string" ? l : l.name)),
      draft: !!(m.draft ?? m.work_in_progress),
      updated: m.updated_at,
    }));
    return { items, ...(etag ? { etag } : {}) };
  },

  async comments(w, ref, since) {
    const { ws, p } = forRef(w, ref);
    const from = Date.parse(since) || 0;
    // Newest first, so paging can stop at the first note older than `since`.
    const { rows } = await glPaged(ws, `${p}/notes?sort=desc&order_by=created_at&per_page=100`, 10, (batch) => batch.some((n) => Date.parse(n.created_at) < from));
    return rows
      .filter((n) => !n.system && Date.parse(n.created_at) >= from)
      .map((n): ChangeComment => ({ id: String(n.id), body: n.body ?? "", author: n.author?.username ?? "", at: n.created_at }))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  },

  /** `commentId` is the discussion id PostResult.ids gave. */
  async reply(w, ref, commentId, body) {
    const { r, ws, p } = forRef(w, ref);
    if (!/^[\w-]+$/.test(commentId)) throw new HttpError(400, "not a GitLab discussion id");
    const n = await api(ws, "POST", `${p}/discussions/${commentId}/notes`, { body: { body: noQuickActions(body) } });
    return { url: n?.id ? noteUrl(r.host, r.project, r.iid, n.id) : null };
  },

  async checks(w, ref, sha) {
    const { ws, p, proj } = forRef(w, ref);
    // MR pipelines include ones run for forks in the target project.
    const all: any[] = await api(ws, "GET", `${p}/pipelines?per_page=100`);
    const pipelines = all.filter((pl) => pl.sha === sha).sort((a, b) => b.id - a.id);
    return jobsOf(ws, proj, sha, pipelines);
  },

  async checkLog(w, ref, checkId, maxBytes = DEFAULT_LOG_BYTES) {
    const { ws, proj } = forRef(w, ref);
    if (!/^\d+$/.test(checkId)) return null; // external statuses have no log here
    const res = await glSend(ws.gitlab.host, await token(ws), "GET", `${proj}/jobs/${checkId}/trace`);
    if (res.status === 404) return null;
    if (!res.ok) throw await glFailure(res, "GET", `${proj}/jobs/${checkId}/trace`);
    return cleanGitLabLog(await tailText(res, maxBytes));
  },

  async branchChecks(w, repo, branch, commits) {
    const { ws, proj } = forProject(w, repo);
    const n = Math.max(1, Math.min(MAX_BRANCH_COMMITS, Math.floor(commits) || 1));
    const list: any[] = await api(ws, "GET", `${proj}/repository/commits?ref_name=${enc(branch)}&per_page=${n}`);
    return pool(list.slice(0, n), 8, async (c) => {
      const pipelines: any[] = await api(ws, "GET", `${proj}/pipelines?sha=${c.id}&ref=${enc(branch)}&order_by=id&sort=desc&per_page=5`);
      return { sha: c.id as string, checks: await jobsOf(ws, proj, c.id, pipelines.slice(0, 1)) };
    });
  },

  parseWebhook(headers, body, secret) {
    return parseGitLabWebhook(headers, body, secret);
  },

  // ---- T-02 PR pages (gitlab-pulls.ts; read only)
  pulls: (w, q) => gitlabPulls(w, q),
  pullsByRef: (w, refs) => gitlabPullsByRef(w, refs),
  panel: (w, pr) => gitlabPanel(w, pr),
  prGaps: ["lines added and removed (files changed only)", "whether a check is required"],
};

// ---------------------------------------------------------------- webhooks

const lower = (h: Record<string, string>) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));

/** GitLab sends the secret itself in X-Gitlab-Token; compare in constant time. */
export function checkGitLabToken(secret: string, given: string | undefined) {
  if (!secret) throw new HttpError(401, "no webhook secret is set: corev refuses unsigned deliveries");
  if (!given) throw new HttpError(401, "the delivery has no X-Gitlab-Token header");
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(secret).digest();
  if (!timingSafeEqual(a, b)) throw new HttpError(401, "the webhook token doesn't match the secret");
}

function hookRef(p: any, iid: number | undefined): string | null {
  const project: string | undefined = p.project?.path_with_namespace;
  const web: string | undefined = p.project?.web_url;
  if (!project || !web || !iid) return null;
  try {
    return glRef(new URL(web).host, project, iid);
  } catch {
    return null;
  }
}

const titles = (ls: any[] | undefined) => (ls ?? []).map((l) => (typeof l === "string" ? l : l?.title)).filter(Boolean) as string[];

export function parseGitLabWebhook(headers: Record<string, string>, body: string, secret: string): WebhookEvent | null {
  const h = lower(headers);
  checkGitLabToken(secret, h["x-gitlab-token"]);
  let p: any;
  try {
    p = JSON.parse(body);
  } catch {
    throw new HttpError(400, "the webhook body isn't JSON");
  }
  const kind = p.object_kind ?? "";
  const a = p.object_attributes ?? {};
  if (kind === "merge_request") {
    const ref = hookRef(p, a.iid);
    if (!ref) return null;
    const draft = (a.draft ?? a.work_in_progress) === true ? { draft: true as const } : {};
    if (a.action === "open" || a.action === "reopen") return { kind: "pr.opened", ref, ...draft };
    if (a.action !== "update") return null;
    if (a.oldrev) return { kind: "pr.updated", ref, ...draft };
    const ch = p.changes ?? {};
    if (ch.labels) {
      const before = new Set(titles(ch.labels.previous));
      const added = titles(ch.labels.current).find((t) => !before.has(t));
      if (added) return { kind: "pr.labeled", ref, label: added };
    }
    if (ch.draft && ch.draft.previous === true && ch.draft.current === false) return { kind: "pr.opened", ref };
    return null;
  }
  if (kind === "note") {
    if (a.noteable_type !== "MergeRequest" || a.system) return null;
    const ref = hookRef(p, p.merge_request?.iid);
    return ref ? { kind: "pr.comment", ref, comment: { body: a.note ?? "", author: p.user?.username ?? "", ...writtenAt(a.created_at) } } : null;
  }
  if (kind === "pipeline") {
    if (!["success", "failed", "canceled", "skipped"].includes(a.status)) return null;
    const ref = hookRef(p, p.merge_request?.iid);
    return ref ? { kind: "ci.finished", ref } : null;
  }
  return null;
}
