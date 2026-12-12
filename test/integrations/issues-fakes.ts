// Fake issue trackers on loopback, one server for all four: Jira Cloud (/jira, REST v3,
// Basic email:token), Jira Data Center (/jiradc, REST v2, Bearer PAT), Linear
// (/linear/graphql, the API key as is), GitHub (/gh, Bearer) and GitLab (/gl,
// PRIVATE-TOKEN). Every request is recorded; rate limits and refusals can be queued.
// Tokens are built at runtime so no secret-looking literal is committed.

export const TOKENS = {
  jira: ["ATATT3x", "fake", "jira", "0123456789"].join("-"),
  jiradc: ["pat", "fake", "dc", "0123456789"].join("_"),
  linear: ["lin", "api", "fake0123456789abcdef"].join("_"),
  github: ["ghp", "fakeFAKEfake0123456789abcdefABCDEF01"].join("_"),
  gitlab: ["glpat", "fakeFAKE0123456789ab"].join("-"),
};
export const JIRA_EMAIL = "ada@acme.test";

export interface Seen {
  method: string;
  path: string;
  auth: string | null;
  body: any;
}

type Prefix = "jira" | "jiradc" | "linear" | "gh" | "gl";

export async function fakeTrackers() {
  const seen: Seen[] = [];
  /** Per prefix: queued responses to give before the normal ones (429s, refusals). */
  const queue: Record<Prefix, { status: number; headers?: Record<string, string>; body?: unknown }[]> = { jira: [], jiradc: [], linear: [], gh: [], gl: [] };
  /** Jira refuses `priority` on create while this is set (a project whose screen lacks it). */
  const flags = { jiraNoPriority: false };
  let n = 0;

  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);
      const prefix = url.pathname.split("/")[1] as Prefix;
      const text = await req.text();
      let body: any = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = text;
      }
      seen.push({ method: req.method, path: url.pathname + url.search, auth: req.headers.get("authorization") ?? req.headers.get("private-token"), body });
      const q = queue[prefix]?.shift();
      if (q) return json(q.body ?? {}, q.status, q.headers);
      const path = url.pathname.slice(prefix.length + 1);

      if (prefix === "jira" || prefix === "jiradc") {
        const cloud = prefix === "jira";
        const want = cloud ? `Basic ${Buffer.from(`${JIRA_EMAIL}:${TOKENS.jira}`).toString("base64")}` : `Bearer ${TOKENS.jiradc}`;
        if (req.headers.get("authorization") !== want) return json({ errorMessages: ["Client must be authenticated to access this resource."] }, 401);
        const v = cloud ? "/rest/api/3" : "/rest/api/2";
        if (path === `${v}/myself`) return json({ displayName: "Ada Lovelace", accountId: "acc-1" });
        if (path === `${v}/project/SEC`) return json({ key: "SEC", name: "Security", issueTypes: [{ name: "Bug" }, { name: "Task" }, { name: "Sub-task", subtask: true }], components: [{ name: "api" }] });
        if (path === `${v}/project/search`) return json({ values: [{ key: "SEC", name: "Security" }, { key: "OPS", name: "Operations" }] });
        if (path.startsWith(`${v}/project/`)) return json({ errorMessages: ["No project could be found with key 'X'."] }, 404);
        if (path === `${v}/priority`) return json([{ name: "Highest" }, { name: "High" }, { name: "Medium" }, { name: "Low" }]);
        if (path === `${v}/issue` && req.method === "POST") {
          if (flags.jiraNoPriority && body?.fields?.priority) return json({ errorMessages: [], errors: { priority: "Field 'priority' cannot be set. It is not on the appropriate screen, or unknown." } }, 400);
          const key = `SEC-${++n}`;
          return json({ id: String(10000 + n), key, self: `${url.origin}/${prefix}${v}/issue/${key}` }, 201);
        }
        return json({ errorMessages: ["not found"] }, 404);
      }

      if (prefix === "linear") {
        if (req.headers.get("authorization") !== TOKENS.linear) return json({ errors: [{ message: "Authentication required, not authenticated", extensions: { code: "AUTHENTICATION_ERROR" } }] }, 400);
        const query = String(body?.query ?? "");
        if (query.includes("viewer")) return json({ data: { viewer: { name: "Ada", email: JIRA_EMAIL }, organization: { name: "Acme" } } });
        if (query.includes("issueLabels")) return json({ data: { issueLabels: { nodes: [{ id: "lbl-corev", name: "corev", team: null }, { id: "lbl-sec", name: "security", team: { id: "team-eng" } }, { id: "lbl-other", name: "security", team: { id: "team-ops" } }] } } });
        if (query.includes("issueCreate")) {
          const id = `ENG-${++n}`;
          return json({ data: { issueCreate: { success: true, issue: { id: `uuid-${n}`, identifier: id, url: `https://linear.app/acme/issue/${id}` } } } });
        }
        if (query.includes("teams")) return json({ data: { teams: { nodes: [{ id: "team-eng", key: "ENG", name: "Engineering" }] } } });
        if (query.includes("team(")) return json({ data: { team: body?.variables?.id === "team-eng" ? { key: "ENG", name: "Engineering", projects: { nodes: [{ id: "proj-1", name: "Hardening", state: "started" }] }, labels: { nodes: [{ id: "lbl-sec", name: "security" }] } } : null } });
        return json({ errors: [{ message: "unknown query" }] }, 400);
      }

      if (prefix === "gh") {
        if (req.headers.get("authorization") !== `Bearer ${TOKENS.github}`) return json({ message: "Bad credentials" }, 401);
        if (path === "/user") return json({ login: "ada" });
        const m = /^\/repos\/([^/]+)\/([^/]+)(\/issues)?$/.exec(path);
        if (m && !m[3]) return json({ full_name: `${m[1]}/${m[2]}`, has_issues: m[2] !== "no-issues" });
        if (m && req.method === "POST") {
          if (body?.assignees?.includes("ghost")) return json({ message: "Validation Failed", errors: [{ resource: "Issue", field: "assignees", code: "invalid" }] }, 422);
          const num = 100 + ++n;
          return json({ number: num, html_url: `https://github.com/${m[1]}/${m[2]}/issues/${num}` }, 201);
        }
        return json({ message: "Not Found" }, 404);
      }

      if (prefix === "gl") {
        if (req.headers.get("private-token") !== TOKENS.gitlab) return json({ message: "401 Unauthorized" }, 401);
        if (path === "/user") return json({ username: "ada" });
        const m = /^\/projects\/([^/]+)(\/issues)?$/.exec(url.pathname.slice(prefix.length + 1).replace(/%2F/gi, "%2F"));
        const project = m ? decodeURIComponent(m[1]!) : "";
        if (m && !m[2]) return json({ path_with_namespace: project, issues_enabled: true });
        if (m && req.method === "POST") {
          const iid = ++n;
          return json({ iid, web_url: `https://gitlab.com/${project}/-/issues/${iid}`, references: { full: `${project}#${iid}` } }, 201);
        }
        return json({ message: "404 Not Found" }, 404);
      }
      return json({ error: "no such fake" }, 404);
    },
  });

  const base = `http://127.0.0.1:${server.port}`;
  return {
    base,
    seen,
    queue,
    flags,
    /** Requests to one fake, optionally only those of one method. */
    to: (p: Prefix, method?: string) => seen.filter((s) => s.path.startsWith(`/${p}/`) && (!method || s.method === method)),
    reset() {
      seen.length = 0;
      for (const k of Object.keys(queue) as Prefix[]) queue[k].length = 0;
      flags.jiraNoPriority = false;
    },
    close: () => server.stop(true),
  };
}
