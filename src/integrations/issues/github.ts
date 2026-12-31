import { HttpError } from "../../exec";
import type { JobChange } from "../../review";
import type { IssueOption } from "../../shared/issues";
import type { IntegrationRecord } from "../types";
import { fitDoc, toMarkdown } from "./body";
import { noQuickActions } from "../../providers/quick-actions";
import { gitlabAuth, githubAuth } from "./githosts";
import { request, TrackerError } from "./http";
import { commonProblems, type IssueDriver, labelsFor, listOf, severityValue, strOf } from "./types";

// GitHub Issues and GitLab Issues: in the reviewed repo, or always in one chosen repo.
// They act as the workspace's git host (githosts.ts). The severity map gives labels.

const OWNER_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const GL_PROJECT = /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)+$/;
const host = (c: JobChange) => c.ref.split("/")[0]?.toLowerCase() ?? "";

function reviewedRepo(r: IntegrationRecord, change: JobChange | null, provider: "github" | "gitlab", hostName: string): string {
  if (!change) throw new HttpError(400, `${r.name} files in the reviewed repo: open a review first`);
  if (change.provider !== provider) throw new HttpError(400, `${r.name} files in the reviewed repo, and this review is of a ${change.provider} change; pick a repo in its settings, or use another tracker`);
  if (host(change) !== hostName.toLowerCase()) throw new HttpError(400, `${r.name} acts on ${hostName}, and this change is on ${host(change)}`);
  return change.repo;
}

export const githubIssues: IssueDriver = {
  kind: "github_issues",
  name: "GitHub Issues",
  category: "issues",
  secretFields: ["token"],

  validate(config) {
    const out = commonProblems(config);
    const target = config.target ?? "reviewed";
    if (target !== "reviewed" && target !== "repo") out.push('target must be "reviewed" or "repo"');
    if (target === "repo" && !OWNER_REPO.test(strOf(config.repo))) out.push("repo must be owner/repo");
    if (config.assignees !== undefined && !Array.isArray(config.assignees)) out.push("assignees must be a list of logins");
    return out;
  },

  async test(ctx) {
    const r = ctx.record;
    if (r.config.target === "repo") {
      const [owner, repo] = strOf(r.config.repo).split("/");
      const a = await githubAuth(ctx, owner, repo);
      const d = (await request(`${a.api}/repos/${owner}/${repo}`, { who: "GitHub", headers: a.headers })).data;
      if (d?.has_issues === false) return { ok: false, detail: `Issues are turned off in ${d.full_name}` };
      return { ok: true, detail: `Files issues in ${d?.full_name ?? `${owner}/${repo}`} as the ${a.via} on ${a.host}` };
    }
    const a = await githubAuth(ctx);
    if (a.via === "GitHub App") return { ok: true, detail: `Files issues in each reviewed repo as the GitHub App (it needs the Issues: write permission)` };
    const me = (await request(`${a.api}/user`, { who: "GitHub", headers: a.headers })).data;
    return { ok: true, detail: `Files issues in each reviewed repo as ${me?.login ?? "you"} (${a.via}) on ${a.host}` };
  },

  describe: (r) => (r.config.target === "repo" ? strOf(r.config.repo) : "the reviewed repo"),

  targetFor(r, change, override) {
    const o = strOf(override);
    if (o) {
      if (!OWNER_REPO.test(o)) throw new HttpError(400, `${o} isn't owner/repo`);
      return o;
    }
    if (r.config.target === "repo") return strOf(r.config.repo);
    return reviewedRepo(r, change, "github", host(change ?? ({ ref: "" } as JobChange)) || "github.com");
  },

  async create(ctx, { draft, target, change }) {
    const r = ctx.record;
    const [owner, repo] = target.split("/");
    const a = await githubAuth(ctx, owner, repo);
    if (r.config.target !== "repo" && change.provider === "github" && host(change) !== a.host.toLowerCase()) throw new HttpError(400, `${r.name} acts on ${a.host}, and this change is on ${host(change)}`);
    const body: Record<string, unknown> = { title: draft.title.slice(0, 256), body: toMarkdown(fitDoc(draft.doc, toMarkdown, 60_000)) };
    const labels = labelsFor(r, severityValue(r, "github_issues", draft.severity));
    if (labels.length) body.labels = labels;
    const assignees = listOf(r.config.assignees);
    if (assignees.length) body.assignees = assignees;
    const url = `${a.api}/repos/${owner}/${repo}/issues`;
    let res;
    try {
      res = await request(url, { who: "GitHub", headers: a.headers, json: body });
    } catch (e) {
      // Someone who can't be assigned in this repo: file it unassigned.
      if (!(e instanceof TrackerError && e.status === 422 && assignees.length)) throw e;
      const { assignees: _a, ...rest } = body;
      res = await request(url, { who: "GitHub", headers: a.headers, json: rest });
    }
    return { key: `${owner}/${repo}#${res.data.number}`, url: String(res.data.html_url) };
  },

  async options(ctx, what) {
    if (what !== "repos") throw new HttpError(400, `GitHub Issues has no "${what}" options`);
    const a = await githubAuth(ctx);
    if (a.via === "GitHub App") return [];
    const d = (await request(`${a.api}/user/repos?per_page=100&sort=pushed`, { who: "GitHub", headers: a.headers })).data;
    return (Array.isArray(d) ? d : []).filter((x: any) => x.has_issues !== false).map((x: any): IssueOption => ({ id: String(x.full_name), name: String(x.full_name), ...(x.private ? { detail: "private" } : {}) }));
  },
};

export const gitlabIssues: IssueDriver = {
  kind: "gitlab_issues",
  name: "GitLab Issues",
  category: "issues",
  secretFields: ["token"],

  validate(config) {
    const out = commonProblems(config);
    const target = config.target ?? "reviewed";
    if (target !== "reviewed" && target !== "project") out.push('target must be "reviewed" or "project"');
    if (target === "project" && !GL_PROJECT.test(strOf(config.project))) out.push("project must be group/project");
    if (config.assignee_ids !== undefined && (!Array.isArray(config.assignee_ids) || config.assignee_ids.some((x) => !Number.isInteger(Number(x))))) out.push("assignee_ids must be a list of user ids");
    return out;
  },

  async test(ctx) {
    const r = ctx.record;
    const a = await gitlabAuth(ctx);
    const me = (await request(`${a.api}/user`, { who: "GitLab", headers: a.headers })).data;
    if (r.config.target !== "project") return { ok: true, detail: `Files issues in each reviewed project as ${me?.username ?? "you"} (${a.via}) on ${a.host}` };
    const p = strOf(r.config.project);
    const d = (await request(`${a.api}/projects/${encodeURIComponent(p)}`, { who: "GitLab", headers: a.headers })).data;
    if (d?.issues_enabled === false) return { ok: false, detail: `Issues are turned off in ${d.path_with_namespace}` };
    return { ok: true, detail: `Files issues in ${d?.path_with_namespace ?? p} as ${me?.username ?? "you"} (${a.via})` };
  },

  describe: (r) => (r.config.target === "project" ? strOf(r.config.project) : "the reviewed project"),

  targetFor(r, change, override) {
    const o = strOf(override);
    if (o) {
      if (!GL_PROJECT.test(o)) throw new HttpError(400, `${o} isn't group/project`);
      return o;
    }
    if (r.config.target === "project") return strOf(r.config.project);
    return reviewedRepo(r, change, "gitlab", host(change ?? ({ ref: "" } as JobChange)) || "gitlab.com");
  },

  async create(ctx, { draft, target, change }) {
    const r = ctx.record;
    const a = await gitlabAuth(ctx);
    if (r.config.target !== "project" && change.provider === "gitlab" && host(change) !== a.host.toLowerCase()) throw new HttpError(400, `${r.name} acts on ${a.host}, and this change is on ${host(change)}`);
    const body: Record<string, unknown> = { title: draft.title.slice(0, 255), description: noQuickActions(toMarkdown(fitDoc(draft.doc, toMarkdown, 1_000_000))) };
    const labels = labelsFor(r, severityValue(r, "gitlab_issues", draft.severity));
    if (labels.length) body.labels = labels.join(",");
    const ids = (Array.isArray(r.config.assignee_ids) ? r.config.assignee_ids : []).map(Number).filter(Number.isInteger);
    if (ids.length) body.assignee_ids = ids;
    const res = await request(`${a.api}/projects/${encodeURIComponent(target)}/issues`, { who: "GitLab", headers: a.headers, json: body });
    return { key: String(res.data.references?.full ?? `${target}#${res.data.iid}`), url: String(res.data.web_url) };
  },

  async options(ctx, what) {
    if (what !== "projects") throw new HttpError(400, `GitLab Issues has no "${what}" options`);
    const a = await gitlabAuth(ctx);
    const d = (await request(`${a.api}/projects?membership=true&min_access_level=20&per_page=100&order_by=last_activity_at&simple=true`, { who: "GitLab", headers: a.headers })).data;
    return (Array.isArray(d) ? d : []).map((x: any): IssueOption => ({ id: String(x.path_with_namespace), name: String(x.path_with_namespace) }));
  },
};
