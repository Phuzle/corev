import type { Workspace } from "../config";
import { HttpError, run } from "../exec";
import type { Change, DescriptionUpdate, ListItem, PostInput, PostResult, Provider } from "./types";

/**
 * GitLab over its REST API (v4). The token is your `glab` login or a pasted
 * token (a personal access token with the `api` scope).
 */

const glabTokens = new Map<string, { token: string; at: number }>();

async function token(w: Workspace): Promise<string> {
  if (w.gitlab.actor === "token") {
    if (!w.gitlab.token) throw new HttpError(400, "no GitLab token saved in this workspace");
    return w.gitlab.token;
  }
  if (w.gitlab.actor === "off") throw new HttpError(400, "GitLab is off in this workspace");
  if (process.env.GITLAB_TOKEN) return process.env.GITLAB_TOKEN;
  const hit = glabTokens.get(w.gitlab.host);
  if (hit && Date.now() - hit.at < 300_000) return hit.token;
  const r = await run(["glab", "config", "get", "token", "--host", w.gitlab.host], { timeoutMs: 15_000 });
  if (r.code === 127) throw new HttpError(501, "glab isn't installed: install it (brew install glab), or paste a token in Settings → GitLab");
  if (!r.ok || !r.stdout.trim()) throw new HttpError(401, `not logged in to glab for ${w.gitlab.host}: run \`glab auth login\``);
  glabTokens.set(w.gitlab.host, { token: r.stdout.trim(), at: Date.now() });
  return r.stdout.trim();
}

export async function glRest(host: string, tok: string, method: string, path: string, opts: { body?: unknown; raw?: boolean } = {}): Promise<any> {
  const headers: Record<string, string> = { "User-Agent": "corev" };
  // Personal/project/group access tokens use PRIVATE-TOKEN; glab's OAuth tokens are Bearer.
  if (/^gl(pat|oat|dt|ft|ptt)-/.test(tok)) headers["PRIVATE-TOKEN"] = tok;
  else headers.Authorization = `Bearer ${tok}`;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(`https://${host}/api/v4${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    throw new HttpError(502, `can't reach ${host}: ${(e as Error).message}`);
  }
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const j: any = await res.json();
      msg = typeof j.message === "string" ? j.message : JSON.stringify(j.message ?? j.error ?? j);
    } catch {}
    throw new HttpError(res.status === 401 || res.status === 403 || res.status === 404 ? res.status : 502, `GitLab ${method} ${path.split("?")[0]}: ${msg}`);
  }
  return opts.raw ? res.text() : res.json();
}

const api = async (w: Workspace, method: string, path: string, opts: { body?: unknown; raw?: boolean } = {}) =>
  glRest(w.gitlab.host, await token(w), method, path, opts);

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

/** Rebuilds a unified diff from GitLab's per-file diff list. */
export function unifiedFromGitLab(files: { old_path: string; new_path: string; diff: string; new_file: boolean; deleted_file: boolean }[]): string {
  return files
    .map((f) => {
      const head = `diff --git a/${f.old_path} b/${f.new_path}\n--- ${f.new_file ? "/dev/null" : `a/${f.old_path}`}\n+++ ${f.deleted_file ? "/dev/null" : `b/${f.new_path}`}\n`;
      return head + (f.diff.endsWith("\n") ? f.diff : f.diff + "\n");
    })
    .join("");
}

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
    const r = parseGitLabRef(input, w.gitlab.host);
    if (!r) throw new HttpError(400, "not a GitLab MR reference");
    const ws = r.host === w.gitlab.host ? w : { ...w, gitlab: { ...w.gitlab, host: r.host } };
    const p = `/projects/${enc(r.project)}/merge_requests/${r.iid}`;
    const mr = await api(ws, "GET", p);
    const files: any[] = [];
    for (let page = 1; page <= 30; page++) {
      const batch: any[] = await api(ws, "GET", `${p}/diffs?per_page=100&page=${page}`);
      files.push(...batch);
      if (batch.length < 100) break;
    }
    const read = (sha: string) => async (path: string) => {
      try {
        return await api(ws, "GET", `/projects/${enc(r.project)}/repository/files/${enc(path)}/raw?ref=${sha}`, { raw: true });
      } catch {
        return null;
      }
    };
    const refs = mr.diff_refs ?? {};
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
      readBase: read(refs.base_sha ?? mr.target_branch),
    } satisfies Change;
  },

  /** Inline comments become MR discussions, the summary a note. GitLab has no "review" object to approve with here. */
  async post(w, input: PostInput): Promise<PostResult> {
    const r = parseGitLabRef(input.ref, w.gitlab.host)!;
    const ws = r.host === w.gitlab.host ? w : { ...w, gitlab: { ...w.gitlab, host: r.host } };
    const p = `/projects/${enc(r.project)}/merge_requests/${r.iid}`;
    const failed: string[] = [];
    let inline = 0;
    for (const c of input.comments) {
      const pair = c.line_pair ?? (c.side === "RIGHT" ? { old: null, new: c.line } : { old: c.line, new: null });
      const position: Record<string, unknown> = {
        position_type: "text",
        base_sha: input.base_sha,
        start_sha: input.start_sha || input.base_sha,
        head_sha: input.head_sha,
        old_path: c.old_path,
        new_path: c.path,
      };
      if (pair.new !== null) position.new_line = pair.new;
      if (pair.old !== null) position.old_line = pair.old;
      try {
        await api(ws, "POST", `${p}/discussions`, { body: { body: c.body, position } });
        inline++;
      } catch {
        failed.push(`- \`${c.path}:${c.line}\` ${c.body.replace(/\n+/g, " ")}`);
      }
    }
    const body = failed.length ? `${input.body}\n\n**Comments that couldn't be placed on a line:**\n${failed.join("\n")}` : input.body;
    const note = await api(ws, "POST", `${p}/notes`, { body: { body } });
    return { url: note?.id ? `https://${r.host}/${r.project}/-/merge_requests/${r.iid}#note_${note.id}` : null, inline, failed: failed.length };
  },

  async updateDescription(w, ref, update: DescriptionUpdate) {
    const r = parseGitLabRef(ref, w.gitlab.host);
    if (!r) throw new HttpError(400, "not a GitLab MR reference");
    const ws = r.host === w.gitlab.host ? w : { ...w, gitlab: { ...w.gitlab, host: r.host } };
    const body = update.title === undefined ? { description: update.body } : { title: update.title, description: update.body };
    const mr = await api(ws, "PUT", `/projects/${enc(r.project)}/merge_requests/${r.iid}`, { body });
    return { url: mr?.web_url ?? null };
  },
};
