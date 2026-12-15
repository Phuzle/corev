import type { Workspace } from "../config";
import { ciOf, isBot } from "../prs/next";
import type { PrCheck, PrInfo, PrReviewer, PrState, ReviewState } from "../shared/prs";
import { api, forProject, forRef, glPaged, glRef, gitlab, jobsOf } from "./gitlab";
import { pool } from "./host";
import type { PullQuery } from "./types";

// GitLab merge requests for the PR pages (T-02). The list gives most of it; an open MR also
// needs its approvals, discussions (unresolved threads) and latest pipeline's jobs, so it
// costs four more requests. GitLab gives no line counts in these answers (files only) and
// has no "required" check. Read only.

const STATE_Q: Record<PrState, string> = { open: "opened", merged: "merged", closed: "closed" };
const enc = encodeURIComponent;

async function details(w: Workspace, host: string, proj: string, m: any): Promise<PrInfo> {
  const project: string = m.references?.full?.split("!")[0] ?? "";
  const open = m.state === "opened";
  const p = `${proj}/merge_requests/${m.iid}`;
  const [single, approvals, discussions, pipelines] = open
    ? await Promise.all([
        api(w, "GET", p).catch(() => m),
        api(w, "GET", `${p}/approvals`).catch(() => null),
        glPaged(w, `${p}/discussions?per_page=100`, 3).then((r) => r.rows).catch(() => null),
        api(w, "GET", `${p}/pipelines?per_page=5`).catch(() => [] as any[]),
      ])
    : [m, null, null, [] as any[]];
  const latest = (pipelines as any[]).find((x) => x.sha === (single.sha ?? m.sha)) ?? (pipelines as any[])[0];
  const checks: PrCheck[] = latest
    ? (await jobsOf(w, proj, latest.sha, [latest]).catch(() => [])).map((c) => ({ name: c.name, state: c.state, url: c.url, ...(c.started ? { started: c.started } : {}), ...(c.finished ? { finished: c.finished } : {}) }))
    : [];
  const approvedBy = new Set<string>(((approvals?.approved_by ?? []) as any[]).map((a) => a.user?.username).filter(Boolean));
  const reviewers: PrReviewer[] = [];
  for (const a of approvals?.approved_by ?? []) if (a.user?.username) reviewers.push({ login: a.user.username, avatar: a.user.avatar_url ?? null, state: "approved" });
  for (const r of m.reviewers ?? []) if (r.username && !approvedBy.has(r.username)) reviewers.push({ login: r.username, avatar: r.avatar_url ?? null, state: "requested" });
  const status: string = single.detailed_merge_status ?? m.detailed_merge_status ?? "";
  let review: ReviewState = "none";
  if (status === "requested_changes") review = "changes";
  else if (typeof approvals?.approvals_left === "number" && approvals.approvals_left > 0) review = "required";
  else if (approvedBy.size) review = "approved";
  else if (status === "not_approved") review = "required";
  const resolvable = ((discussions ?? []) as any[]).filter((d) => (d.notes ?? []).some((n: any) => n.resolvable));
  const unresolved = resolvable.filter((d) => (d.notes ?? []).some((n: any) => n.resolvable && !n.resolved)).length;
  const login: string = m.author?.username ?? "";
  const files = Number.parseInt(String(single.changes_count ?? ""), 10);
  return {
    ref: glRef(host, project, m.iid),
    key: `gitlab:${project}`,
    host: "gitlab",
    host_name: host,
    repo: project,
    number: m.iid,
    title: m.title ?? "",
    url: m.web_url ?? null,
    author: login,
    author_avatar: m.author?.avatar_url ?? null,
    bot: !!m.author?.bot || isBot(login),
    draft: !!(m.draft ?? m.work_in_progress),
    state: m.state === "merged" ? "merged" : m.state === "opened" ? "open" : "closed",
    created: m.created_at,
    updated: m.updated_at,
    merged_at: m.merged_at ?? null,
    closed_at: m.closed_at ?? m.merged_at ?? null,
    base: m.target_branch ?? "",
    head: m.source_branch ?? "",
    head_repo: m.source_project_id && m.target_project_id && m.source_project_id !== m.target_project_id ? `project ${m.source_project_id}` : null,
    head_sha: single.sha ?? m.sha ?? "",
    labels: ((m.labels ?? []) as any[]).map((l) => (typeof l === "string" ? l : l.name)),
    additions: null,
    deletions: null,
    files: Number.isFinite(files) ? files : null,
    mergeable: m.has_conflicts || status === "conflict" ? "conflicts" : status === "mergeable" ? "yes" : "unknown",
    review: { state: review, reviewers },
    ci: ciOf(checks),
    comments: m.user_notes_count ?? null,
    threads: discussions ? { total: resolvable.length, unresolved } : open ? null : { total: 0, unresolved: 0 },
  };
}

export async function gitlabPulls(w: Workspace, q: PullQuery): Promise<PrInfo[]> {
  const pages = Math.max(1, Math.ceil(q.limit / 100));
  const per = Math.min(100, q.limit);
  let path: string;
  let host = w.gitlab.host;
  let ws = w;
  let proj: string | null = null;
  if (q.repo) {
    const r = forProject(w, q.repo);
    ({ ws, host, proj } = r);
    path = `${proj}/merge_requests?state=${STATE_Q[q.state]}&order_by=updated_at&sort=desc&per_page=${per}`;
  } else {
    const me = await gitlab.whoami(w);
    if (!me) return [];
    const who = q.who === "requested" ? `scope=all&reviewer_username=${enc(me.login)}` : "scope=created_by_me";
    path = `/merge_requests?${who}&state=${STATE_Q[q.state]}&order_by=updated_at&sort=desc&per_page=${per}`;
  }
  const { rows } = await glPaged(ws, path, pages);
  const scoped = rows.filter((m) => {
    const project: string = m.references?.full?.split("!")[0] ?? "";
    return !w.orgs.length || w.orgs.some((o) => project.toLowerCase() === o.toLowerCase() || project.toLowerCase().startsWith(`${o.toLowerCase()}/`));
  });
  return pool(scoped.slice(0, q.limit), 4, (m) => details(ws, host, proj ?? `/projects/${m.project_id}`, m));
}

export async function gitlabPullsByRef(w: Workspace, refs: string[]): Promise<PrInfo[]> {
  const out = await pool(refs, 4, async (ref) => {
    const { ws, p, proj, r } = forRef(w, ref);
    const m = await api(ws, "GET", p).catch(() => null);
    return m ? details(ws, r.host, proj, m) : null;
  });
  return out.filter((x): x is PrInfo => !!x);
}
