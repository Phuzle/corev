import { HttpError } from "../../exec";
import type { IssueOption } from "../../shared/issues";
import type { IntegrationContext, IntegrationRecord } from "../types";
import { fitDoc, toAdf, toWiki } from "./body";
import { request, TrackerError } from "./http";
import { commonProblems, type IssueDriver, listOf, severityValue, strOf } from "./types";

// Jira Cloud (REST v3, email + API token, descriptions in ADF) and Data Center
// (REST v2, a personal access token as Bearer, descriptions in wiki markup).
// One secret: `token` (the Cloud API token or the Data Center PAT).

const isCloud = (r: IntegrationRecord) => r.config.deployment !== "datacenter";
const api = (r: IntegrationRecord) => `/rest/api/${isCloud(r) ? 3 : 2}`;
const base = (r: IntegrationRecord) => strOf(r.config.url).replace(/\/+$/, "");
/** Jira refuses descriptions over 32,767 characters. */
const MAX_DESC = 32_000;

function auth(ctx: IntegrationContext): Record<string, string> {
  const token = ctx.secret("token");
  if (!token) throw new HttpError(400, "no Jira token saved: add the API token (Cloud) or personal access token (Data Center)");
  if (!isCloud(ctx.record)) return { Authorization: `Bearer ${token}` };
  const email = strOf(ctx.record.config.email);
  if (!email) throw new HttpError(400, "Jira Cloud needs the email of the account that owns the API token");
  return { Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}` };
}

const call = (ctx: IntegrationContext, path: string, json?: unknown) => request(`${base(ctx.record)}${path}`, { who: "Jira", headers: auth(ctx), json });

/** Jira labels can't hold spaces. */
const label = (s: string) => s.trim().replace(/\s+/g, "-").slice(0, 255);

export const jira: IssueDriver = {
  kind: "jira",
  name: "Jira",
  category: "issues",
  secretFields: ["token"],

  validate(config) {
    const out = commonProblems(config);
    const dep = config.deployment ?? "cloud";
    if (dep !== "cloud" && dep !== "datacenter") out.push('deployment must be "cloud" or "datacenter"');
    const url = strOf(config.url);
    try {
      const u = new URL(url);
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
      if (u.username || u.password || u.search || u.hash) out.push("the Jira URL can't hold credentials, a query or a fragment");
    } catch {
      out.push("url must be your Jira address, e.g. https://acme.atlassian.net");
    }
    if (dep === "cloud" && !/^[^@\s]+@[^@\s]+$/.test(strOf(config.email))) out.push("Jira Cloud needs the email of the account that owns the API token");
    const project = strOf(config.project);
    if (project && !/^[A-Z][A-Z0-9_]{0,49}$/i.test(project)) out.push("project must be a Jira project key, e.g. SEC");
    if (config.issue_type !== undefined && typeof config.issue_type !== "string") out.push("issue_type must be text");
    if (config.components !== undefined && !Array.isArray(config.components)) out.push("components must be a list");
    return out;
  },

  async test(ctx) {
    const me = (await call(ctx, `${api(ctx.record)}/myself`)).data;
    const who = me?.displayName ?? me?.name ?? me?.emailAddress ?? "an unnamed account";
    const key = strOf(ctx.record.config.project);
    if (!key) return { ok: true, detail: `Signed in as ${who}. Pick a project to file in.` };
    const p = (await call(ctx, `${api(ctx.record)}/project/${encodeURIComponent(key)}`).catch((e) => {
      if (e instanceof TrackerError && e.status === 404) throw new HttpError(404, `Jira: no project ${key}, or ${who} can't see it`);
      throw e;
    })).data;
    const type = strOf(ctx.record.config.issue_type) || "Bug";
    const types: string[] = (p?.issueTypes ?? []).map((t: any) => String(t.name));
    if (types.length && !types.some((t) => t.toLowerCase() === type.toLowerCase())) return { ok: false, detail: `Signed in as ${who}, but ${key} has no issue type "${type}" (it has ${types.join(", ")})` };
    return { ok: true, detail: `Signed in as ${who}; files ${type} issues in ${p?.name ?? key} (${key})` };
  },

  describe: (r) => `Jira ${strOf(r.config.project) || "(no project)"}`,

  targetFor(r, _change, override) {
    const key = strOf(override) || strOf(r.config.project);
    if (!key) throw new HttpError(400, `${r.name}: pick a Jira project first`);
    return key.toUpperCase();
  },

  async create(ctx, { draft, target }) {
    const r = ctx.record;
    const cloud = isCloud(r);
    const priority = severityValue(r, "jira", draft.severity);
    const fields: Record<string, unknown> = {
      project: { key: target },
      issuetype: { name: strOf(r.config.issue_type) || "Bug" },
      summary: draft.title.replace(/[\r\n]+/g, " ").slice(0, 254),
      description: cloud ? toAdf(fitDoc(draft.doc, (d) => JSON.stringify(toAdf(d)), MAX_DESC * 3)) : toWiki(fitDoc(draft.doc, toWiki, MAX_DESC)),
    };
    const labels = listOf(r.config.labels).map(label).filter(Boolean);
    if (labels.length) fields.labels = labels;
    if (priority !== undefined) fields.priority = { name: String(priority) };
    const components = listOf(r.config.components);
    if (components.length) fields.components = components.map((name) => ({ name }));
    const send = (f: Record<string, unknown>) => call(ctx, `${api(r)}/issue`, { fields: f });
    let res;
    try {
      res = await send(fields);
    } catch (e) {
      // A project whose create screen has no priority (or components) refuses the field: file without it.
      const errs = e instanceof TrackerError && e.status === 400 ? ((e.body as any)?.errors ?? {}) : {};
      const drop = ["priority", "components", "labels"].filter((k) => k in errs && k in fields);
      if (!drop.length) throw e;
      res = await send(Object.fromEntries(Object.entries(fields).filter(([k]) => !drop.includes(k))));
    }
    const key = String(res.data?.key ?? "");
    if (!key) throw new HttpError(502, "Jira didn't return the new issue's key");
    return { key, url: `${base(r)}/browse/${encodeURIComponent(key)}` };
  },

  async options(ctx, what, arg) {
    const r = ctx.record;
    const v = api(r);
    if (what === "projects") {
      const data = (await call(ctx, isCloud(r) ? `${v}/project/search?maxResults=100&orderBy=key` : `${v}/project`)).data;
      const list: any[] = Array.isArray(data) ? data : (data?.values ?? []);
      return list.map((p): IssueOption => ({ id: String(p.key), name: String(p.name ?? p.key), detail: String(p.key) }));
    }
    if (what === "issue_types" || what === "components") {
      const key = strOf(arg) || strOf(r.config.project);
      if (!key) throw new HttpError(400, "pick a project first");
      const p = (await call(ctx, `${v}/project/${encodeURIComponent(key)}`)).data;
      const list: any[] = what === "issue_types" ? (p?.issueTypes ?? []).filter((t: any) => !t.subtask) : (p?.components ?? []);
      return list.map((t): IssueOption => ({ id: String(t.name), name: String(t.name), ...(t.description ? { detail: String(t.description).slice(0, 120) } : {}) }));
    }
    if (what === "priorities") {
      const data = (await call(ctx, `${v}/priority`)).data;
      return (Array.isArray(data) ? data : []).map((p: any): IssueOption => ({ id: String(p.name), name: String(p.name) }));
    }
    throw new HttpError(400, `Jira has no "${what}" options`);
  },
};
