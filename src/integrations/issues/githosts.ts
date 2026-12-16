import { getWorkspace } from "../../config";
import { HttpError, run } from "../../exec";
import { appJwt } from "../../providers/github";
import { tenant } from "../../worker/context";
import type { IntegrationContext } from "../types";
import { request, testing } from "./http";

// GitHub Issues and GitLab Issues act as the workspace's git host: the same gh login,
// pasted token or GitHub App installation (GitLab: glab login or token) that reviews use.
// Only when that host is off does an integration need its own token (secret `token`).
//
// The providers keep their token helpers private, so the lookups are repeated here
// (see the hand-over note: export `githubToken` / `gitlabToken` from the providers).

export interface HostAuth {
  host: string;
  api: string;
  headers: Record<string, string>;
  /** "gh login", "token", "GitHub App", "integration token". */
  via: string;
}

const cache = new Map<string, { token: string; until: number }>();

async function cli(key: string, args: string[], missing: string, notLoggedIn: string): Promise<string> {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.token;
  const r = await run(args, { timeoutMs: 15_000 });
  if (r.code === 127) throw new HttpError(501, missing);
  if (!r.ok || !r.stdout.trim()) throw new HttpError(401, notLoggedIn);
  const token = r.stdout.trim();
  cache.set(key, { token, until: Date.now() + 300_000 });
  return token;
}

export const githubApi = (host: string) => testing.github ?? (host === "github.com" ? "https://api.github.com" : `https://${host}/api/v3`);
export const gitlabApi = (host: string) => testing.gitlab ?? `https://${host}/api/v4`;

const ghHeaders = (token: string) => ({ Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" });

/** The GitHub credentials for filing in `owner/repo` (an App token is per installation, so it needs the repo). */
export async function githubAuth(ctx: IntegrationContext, owner?: string, repo?: string): Promise<HostAuth> {
  const w = await getWorkspace(tenant().id);
  const host = w.github.host;
  const api = githubApi(host);
  const own = ctx.secret("token");
  if (own) return { host, api, headers: ghHeaders(own), via: "integration token" };
  switch (w.github.actor) {
    case "token":
      if (!w.github.token) throw new HttpError(400, "the GitHub host is set to a pasted token, but none is saved: add it in Connectors → Git hosts");
      return { host, api, headers: ghHeaders(w.github.token), via: "token" };
    case "gh": {
      const args = ["gh", "auth", "token", `--hostname=${host}`, ...(w.github.gh_user ? [`--user=${w.github.gh_user}`] : [])];
      const t = await cli(`gh|${tenant().id}|${host}|${w.github.gh_user}`, args, "gh isn't installed: install it, or pick another GitHub actor in Connectors → Git hosts", `not logged in to gh for ${host}: log in from Connectors → Git hosts → GitHub`);
      return { host, api, headers: ghHeaders(t), via: "gh login" };
    }
    case "app": {
      const app = w.github.app;
      if (!app?.pem) throw new HttpError(400, "no GitHub App in this workspace");
      if (!owner || !repo) return { host, api, headers: {}, via: "GitHub App" };
      const key = `app|${tenant().id}|${host}|${app.id}|${owner}/${repo}`.toLowerCase();
      const hit = cache.get(key);
      if (hit && hit.until > Date.now()) return { host, api, headers: ghHeaders(hit.token), via: "GitHub App" };
      const jwt = { Authorization: `Bearer ${appJwt(app)}`, Accept: "application/vnd.github+json" };
      const inst = await request(`${api}/repos/${owner}/${repo}/installation`, { who: "GitHub", headers: jwt }).catch((e) => {
        if (e instanceof HttpError && e.status === 404) throw new HttpError(403, `${app.name} isn't installed on ${owner}/${repo}`);
        throw e;
      });
      const t = await request(`${api}/app/installations/${inst.data.id}/access_tokens`, { who: "GitHub", method: "POST", headers: jwt, json: {} });
      const until = (Date.parse(t.data.expires_at) || Date.now() + 3_000_000) - 120_000;
      cache.set(key, { token: t.data.token, until });
      return { host, api, headers: ghHeaders(t.data.token), via: "GitHub App" };
    }
    default:
      throw new HttpError(400, "GitHub is off in this workspace: connect it in Connectors → Git hosts, or add a token to this integration");
  }
}

/** Personal/project/group access tokens use PRIVATE-TOKEN; glab's OAuth tokens are Bearer. */
const glHeaders = (tok: string): Record<string, string> => (/^gl(pat|oat|dt|ft|ptt)-/.test(tok) ? { "PRIVATE-TOKEN": tok } : { Authorization: `Bearer ${tok}` });

export async function gitlabAuth(ctx: IntegrationContext): Promise<HostAuth> {
  const w = await getWorkspace(tenant().id);
  const host = w.gitlab.host;
  const api = gitlabApi(host);
  const own = ctx.secret("token");
  if (own) return { host, api, headers: glHeaders(own), via: "integration token" };
  switch (w.gitlab.actor) {
    case "token":
      if (!w.gitlab.token) throw new HttpError(400, "the GitLab host is set to a pasted token, but none is saved: add it in Connectors → Git hosts");
      return { host, api, headers: glHeaders(w.gitlab.token), via: "token" };
    case "glab": {
      const t = await cli(`glab|${tenant().id}|${host}`, ["glab", "config", "get", "token", "--host", host], "glab isn't installed: install it, or paste a token in Connectors → Git hosts", `not logged in to glab for ${host}: run \`glab auth login\``);
      return { host, api, headers: glHeaders(t), via: "glab login" };
    }
    default:
      throw new HttpError(400, "GitLab is off in this workspace: connect it in Connectors → Git hosts, or add a token to this integration");
  }
}

/** Is the workspace's host connected (so no token of the integration's own is needed)? */
export async function hostConnected(kind: "github" | "gitlab"): Promise<{ connected: boolean; host: string; actor: string }> {
  const w = await getWorkspace(tenant().id);
  const h = kind === "github" ? w.github : w.gitlab;
  return { connected: h.actor !== "off", host: h.host, actor: h.actor };
}

/** Tests: forget cached tokens. */
export const forgetIssueTokens = () => cache.clear();
