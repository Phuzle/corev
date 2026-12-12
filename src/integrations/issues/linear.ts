import { HttpError } from "../../exec";
import type { IssueOption } from "../../shared/issues";
import type { IntegrationContext } from "../types";
import { fitDoc, toMarkdown } from "./body";
import { request, testing, TrackerError } from "./http";
import { commonProblems, type IssueDriver, listOf, severityValue, strOf } from "./types";

// Linear over its GraphQL API with a personal API key (Settings → Security & access →
// Personal API keys). The key goes in Authorization as is. One secret: `api_key`.
// Priority: 0 none, 1 urgent, 2 high, 3 normal, 4 low.

const URL_ = () => testing.linear ?? "https://api.linear.app/graphql";
const MAX_DESC = 60_000;

async function gql<T = any>(ctx: IntegrationContext, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const key = ctx.secret("api_key");
  if (!key) throw new HttpError(400, "no Linear API key saved");
  const res = await request(URL_(), { who: "Linear", headers: { Authorization: key }, json: { query, variables } }).catch((e) => {
    // Linear answers most errors with HTTP 400 and GraphQL errors; a rate limit says so in the code.
    if (e instanceof TrackerError && Array.isArray((e.body as any)?.errors)) throw gqlError((e.body as any).errors, e.status);
    throw e;
  });
  if (Array.isArray(res.data?.errors) && res.data.errors.length) throw gqlError(res.data.errors, 400);
  return res.data?.data as T;
}

function gqlError(errors: any[], status: number): HttpError {
  const codes = errors.map((e) => e?.extensions?.code).filter(Boolean);
  if (codes.includes("RATELIMITED")) return new TrackerError(429, "Linear is rate limiting corev; try again in a minute");
  if (codes.includes("AUTHENTICATION_ERROR") || status === 401) return new TrackerError(401, "Linear: the API key was refused");
  const msg = errors.map((e) => e?.extensions?.userPresentableMessage ?? e?.message).filter(Boolean).join("; ").slice(0, 400);
  return new TrackerError(status === 401 ? 401 : 400, `Linear: ${msg || "the request failed"}`);
}

/** Label names → ids: the team's labels and workspace labels. Names Linear doesn't know are skipped. */
async function labelIds(ctx: IntegrationContext, teamId: string, names: string[]): Promise<string[]> {
  if (!names.length) return [];
  const d = await gql(ctx, `query($names: [String!]) { issueLabels(first: 100, filter: { name: { in: $names } }) { nodes { id name team { id } } } }`, { names });
  const nodes: any[] = d?.issueLabels?.nodes ?? [];
  const lower = names.map((n) => n.toLowerCase());
  return nodes.filter((n) => lower.includes(String(n.name).toLowerCase()) && (!n.team || n.team.id === teamId)).map((n) => String(n.id));
}

export const linear: IssueDriver = {
  kind: "linear",
  name: "Linear",
  category: "issues",
  secretFields: ["api_key"],

  validate(config) {
    const out = commonProblems(config);
    for (const k of ["team_id", "team_key", "project_id"]) if (config[k] !== undefined && typeof config[k] !== "string") out.push(`${k} must be text`);
    const m = (config.severity_map ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(m)) if (v !== "" && v !== null && !(Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 4)) out.push(`severity_map.${k}: Linear priorities are 0 (none) to 4 (low)`);
    return out;
  },

  async test(ctx) {
    const d = await gql(ctx, `{ viewer { name email } organization { name } }`);
    const who = `${d?.viewer?.name ?? "someone"} in ${d?.organization?.name ?? "Linear"}`;
    const team = strOf(ctx.record.config.team_id);
    if (!team) return { ok: true, detail: `Signed in as ${who}. Pick a team to file in.` };
    const t = await gql(ctx, `query($id: String!) { team(id: $id) { key name } }`, { id: team }).catch(() => null);
    if (!t?.team) return { ok: false, detail: `Signed in as ${who}, but the team isn't there or the key can't see it` };
    return { ok: true, detail: `Signed in as ${who}; files issues in ${t.team.name} (${t.team.key})` };
  },

  describe: (r) => `Linear ${strOf(r.config.team_key) || "(no team)"}`,

  targetFor(r, _change, override) {
    const team = strOf(override) || strOf(r.config.team_id);
    if (!team) throw new HttpError(400, `${r.name}: pick a Linear team first`);
    return team;
  },

  async create(ctx, { draft, target }) {
    const r = ctx.record;
    const input: Record<string, unknown> = {
      teamId: target,
      title: draft.title.slice(0, 255),
      description: toMarkdown(fitDoc(draft.doc, toMarkdown, MAX_DESC)),
    };
    const p = severityValue(r, "linear", draft.severity);
    if (p !== undefined) input.priority = Number(p);
    // A rule's own team may not have the default project: only use it on the default team.
    const project = strOf(r.config.project_id);
    if (project && target === strOf(r.config.team_id)) input.projectId = project;
    const ids = await labelIds(ctx, target, listOf(r.config.labels));
    if (ids.length) input.labelIds = ids;
    const d = await gql(ctx, `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url } } }`, { input });
    const issue = d?.issueCreate?.issue;
    if (!d?.issueCreate?.success || !issue?.identifier) throw new HttpError(502, "Linear didn't create the issue");
    return { key: String(issue.identifier), url: String(issue.url) };
  },

  async options(ctx, what, arg) {
    if (what === "teams") {
      const d = await gql(ctx, `{ teams(first: 100) { nodes { id key name } } }`);
      return (d?.teams?.nodes ?? []).map((t: any): IssueOption => ({ id: String(t.id), name: String(t.name), detail: String(t.key) }));
    }
    const team = strOf(arg) || strOf(ctx.record.config.team_id);
    if (!team) throw new HttpError(400, "pick a team first");
    if (what === "projects") {
      const d = await gql(ctx, `query($id: String!) { team(id: $id) { projects(first: 100) { nodes { id name state } } } }`, { id: team });
      return (d?.team?.projects?.nodes ?? []).map((p: any): IssueOption => ({ id: String(p.id), name: String(p.name), ...(p.state ? { detail: String(p.state) } : {}) }));
    }
    if (what === "labels") {
      const d = await gql(ctx, `query($id: String!) { team(id: $id) { labels(first: 100) { nodes { id name } } } }`, { id: team });
      return (d?.team?.labels?.nodes ?? []).map((l: any): IssueOption => ({ id: String(l.name), name: String(l.name) }));
    }
    throw new HttpError(400, `Linear has no "${what}" options`);
  },
};
