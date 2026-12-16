import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import type { Job } from "../../src/review";
import { TenantStore } from "../../src/store/tenant";
import { enterprise, type TestUser } from "../enterprise/orgs-helpers";
import { HOST } from "../helpers";
import { rpc, tool } from "./mcp-helpers";
import { sqlAll, sqlRun } from "../db";

// corev's MCP server in the Enterprise edition: org API tokens (mcp.use), OAuth 2.1 with PKCE
// (metadata, registration, approval, S256 only, single-use codes, refresh rotation, revocation),
// permissions per role and team repo scope, posting tools off by default, and the log.
// Run by mcp-ent.test.ts with COREV_BUILD_EDITION=enterprise.

const ORDERS = "20261201-100000-ord";
const WEB = "20261203-100000-web";
const S256 = (v: string) => createHash("sha256").update(v).digest("base64url");

function job(id: string, repo: string, n: number, title: string): Job {
  const now = Date.now();
  const f = (line: number, severity: "critical" | "major" | "minor", t: string) => ({ id: `f0-src/a.ts-${line}`, change: 0, path: "src/a.ts", old_path: "src/a.ts", side: "RIGHT", line, start_line: 0, severity, category: "bug", title: t, body: `${t}.`, suggestion: "", inline: true, snippet: [], agents: ["general"] });
  return {
    id, ws: "x", title, state: "done", created: now - 1000 * n, finished: now, progress: 1, model: "mock/mock", notes: [], error: null, summary: `${title} summary`,
    findings: [f(3, "critical", "Bad thing"), f(9, "minor", "Small thing")],
    changes: [{ ref: `github.com/${repo}#${n}`, provider: "github", repo, number: n, title, url: `https://github.com/${repo}/pull/${n}`, author: "dev", base_label: "main", head_label: "feat", head_sha: "b".repeat(40), base_sha: "a".repeat(40), can_post: false, files: [], summary: "" }],
  } as unknown as Job;
}

describe("MCP in an organization", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let ws = "";
  let other = "";
  let owner: TestUser, rev: TestUser, scoped: TestUser, viewer: TestUser, root: TestUser;
  let teamId = "";

  const makeToken = async (as: TestUser, scopes: string[], org = ws) => {
    const r = await e.req("POST", `/api/w/${org}/tokens`, { as, body: { name: `mcp ${scopes.join(" ")}`, scopes } });
    expect(r.status).toBe(201);
    return r.body.token as string;
  };

  beforeAll(async () => {
    e = await enterprise();
    root = await e.user("root@corp.dev", { admin: true });
    owner = await e.user("olivia@acme.dev");
    rev = await e.user("rita@acme.dev");
    scoped = await e.user("sam@acme.dev");
    viewer = await e.user("vic@acme.dev");
    ws = await e.org(root, "Acme", owner);
    other = await e.org(root, "Other", owner);
    await e.join(ws, rev, "reviewer");
    await e.join(ws, scoped, "reviewer");
    await e.join(ws, viewer, "viewer");
    // Sam's team sees acme/web only.
    const team = await e.req("POST", `/api/w/${ws}/teams`, { as: owner, body: { name: "Web", repos: ["github:acme/web"], members: [scoped.id] } });
    expect(team.status).toBe(201);
    teamId = team.body.id;
    const store = await TenantStore.open(ws, await e.inst.vault.tenantKey(ws));
    await store.saveReview(job(ORDERS, "acme/orders", 42, "Orders change"));
    await store.saveReview(job(WEB, "acme/web", 17, "Web change"));
    store.close();
  });
  afterAll(() => e.close());

  describe("org API tokens", () => {
    test("a token needs the mcp.use scope; without one, 401 points at the OAuth metadata", async () => {
      let r = await rpc(e.inst.app, "tools/list");
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate")).toContain(`resource_metadata="http://${HOST.host}/.well-known/oauth-protected-resource/mcp"`);
      const plain = await makeToken(rev, ["review.view"]);
      r = await rpc(e.inst.app, "tools/list", {}, { token: plain });
      expect(r.status).toBe(403);
      expect(r.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
      const t = await makeToken(rev, ["mcp.use", "review.view"]);
      r = await rpc(e.inst.app, "tools/list", {}, { token: t });
      const names = r.body.result.tools.map((x: any) => x.name);
      expect(names).toContain("get_review");
      // Scopes narrow the tools: no review.run, no review_pr.
      expect(names).not.toContain("review_pr");
      expect(names).not.toContain("set_finding_state");
      const run = await tool(e.inst.app, "review_pr", { refs: ["github.com/acme/web#1"] }, { token: t });
      expect(run.isError).toBe(true);
      expect(run.message).toContain("review.run");
      expect((await tool(e.inst.app, "get_review", { review_id: ORDERS }, { token: t })).data.review.id).toBe(ORDERS);
    });

    test("a browser session cookie is not a way into /mcp", async () => {
      const r = await e.inst.app.request("/mcp", { method: "POST", headers: { ...HOST, cookie: rev.cookie, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) });
      expect(r.status).toBe(401);
    });

    test("viewers have no mcp.use: they can't make an MCP token", async () => {
      const r = await e.req("POST", `/api/w/${ws}/tokens`, { as: viewer, body: { name: "x", scopes: ["mcp.use"] } });
      expect(r.status).toBe(403);
    });

    test("team repo scope: reviews of other repos don't exist for the member", async () => {
      const t = await makeToken(scoped, ["mcp.use", "review.view", "review.run"]);
      const list = await tool(e.inst.app, "list_reviews", {}, { token: t });
      expect(list.data.reviews.map((r: any) => r.id)).toEqual([WEB]);
      const hidden = await tool(e.inst.app, "get_review", { review_id: ORDERS }, { token: t });
      expect(hidden.isError).toBe(true);
      expect(hidden.message).toContain("no such review");
      const f = await tool(e.inst.app, "list_findings", {}, { token: t });
      expect([...new Set(f.data.findings.map((x: any) => x.review_id))]).toEqual([WEB]);
      const res = await rpc(e.inst.app, "resources/read", { uri: `corev://w/${ws}/reviews/${ORDERS}` }, { token: t });
      expect(res.body.error.code).toBe(-32602);
      const setOther = await tool(e.inst.app, "set_finding_state", { review_id: ORDERS, finding_id: "f0-src/a.ts-3", state: "accepted" }, { token: t });
      expect(setOther.isError).toBe(true);
      const setOwn = await tool(e.inst.app, "set_finding_state", { review_id: WEB, finding_id: "f0-src/a.ts-3", state: "accepted" }, { token: t });
      expect(setOwn.isError).toBe(false);
      const setup = await tool(e.inst.app, "get_repo_setup", { ref: "acme/orders" }, { token: t });
      expect(setup.isError).toBe(true);
      expect(setup.message).toContain("isn't in your teams' repos");
    });

    test("posting tools: off by default even for owners; only policy.manage turns them on", async () => {
      const t = await makeToken(owner, ["mcp.use", "review.view", "review.post", "review.edit_description"]);
      let names = (await rpc(e.inst.app, "tools/list", {}, { token: t })).body.result.tools.map((x: any) => x.name);
      expect(names).not.toContain("post_review");
      const r = await tool(e.inst.app, "apply_description", { review_id: ORDERS }, { token: t });
      expect(r.isError).toBe(true);
      expect(r.message).toContain("off in this workspace");
      expect((await e.req("PUT", `/api/w/${ws}/mcp/settings`, { as: rev, body: { post_review: true } })).status).toBe(403);
      expect((await e.req("PUT", `/api/w/${ws}/mcp/settings`, { as: owner, body: { post_review: true } })).status).toBe(200);
      names = (await rpc(e.inst.app, "tools/list", {}, { token: t })).body.result.tools.map((x: any) => x.name);
      expect(names).toContain("post_review");
      // A reviewer's token without review.post still doesn't get it.
      const rt = await makeToken(rev, ["mcp.use", "review.view"]);
      names = (await rpc(e.inst.app, "tools/list", {}, { token: rt })).body.result.tools.map((x: any) => x.name);
      expect(names).not.toContain("post_review");
      await e.req("PUT", `/api/w/${ws}/mcp/settings`, { as: owner, body: { post_review: false } });
    });

    test("posting switches are policies: a team's lock keeps its members off; an instance lock refuses the switch", async () => {
      const names = async (t: string) => (await rpc(e.inst.app, "tools/list", {}, { token: t })).body.result.tools.map((x: any) => x.name);
      const sam = await makeToken(scoped, ["mcp.use", "review.view", "review.post"]);
      const rita = await makeToken(rev, ["mcp.use", "review.view", "review.post"]);
      expect((await e.req("PUT", `/api/w/${ws}/mcp/settings`, { as: owner, body: { post_review: true } })).body).toMatchObject({ post_review: true, source: { post_review: "tenant" } });
      // The switch wrote the org's policy layer.
      expect((await e.req("GET", `/api/w/${ws}/policy/tenant`, { as: owner })).body["mcp.post_review"]).toMatchObject({ value: true });
      expect(await names(sam)).toContain("post_review");
      const lock = await e.req("PUT", `/api/w/${ws}/policy`, { as: owner, body: { layer: "team", scope: teamId, key: "mcp.post_review", value: false, locked: true } });
      expect(lock.status).toBe(200);
      expect(await names(sam)).not.toContain("post_review");
      expect(await names(rita)).toContain("post_review");
      const samSees = (await e.req("GET", `/api/w/${ws}/mcp/settings`, { as: scoped })).body;
      expect(samSees).toMatchObject({ post_review: false, locked: { post_review: { layer: "team", scope: teamId } } });
      expect((await tool(e.inst.app, "post_review", { review_id: WEB }, { token: sam })).message).toContain("off in this workspace");
      // The instance locks it off: the org's switch is refused and every member gets it off.
      expect((await e.req("PUT", "/api/instance/policy/mcp.post_review", { as: root, body: { value: false, locked: true } })).status).toBe(200);
      expect((await e.req("PUT", `/api/w/${ws}/mcp/settings`, { as: owner, body: { post_review: true } })).status).toBe(403);
      expect((await e.req("GET", `/api/w/${ws}/mcp/settings`, { as: owner })).body).toMatchObject({ post_review: false, locked: { post_review: { layer: "instance" } } });
      expect(await names(rita)).not.toContain("post_review");
      await e.req("PUT", "/api/instance/policy/mcp.post_review", { as: root, body: { value: null } });
      await e.req("PUT", `/api/w/${ws}/policy`, { as: owner, body: { layer: "team", scope: teamId, key: "mcp.post_review", value: null } });
      await e.req("PUT", `/api/w/${ws}/mcp/settings`, { as: owner, body: { post_review: false } });
    });

    test("the log: admins read it, reviewers can't; it names the token and never the arguments", async () => {
      expect((await e.req("GET", `/api/w/${ws}/mcp/calls`, { as: rev })).status).toBe(403);
      const r = await e.req("GET", `/api/w/${ws}/mcp/calls`, { as: owner });
      expect(r.status).toBe(200);
      const row = r.body.calls.find((c: any) => c.tool === "tools/call:get_review" && c.actor.includes("rita@acme.dev"));
      expect(row).toMatchObject({ ok: true, client: "mcp-test 1.0", actor: expect.stringContaining("token") });
      expect(r.body.calls.some((c: any) => c.tool === "tools/call:review_pr" && !c.ok)).toBe(true);
      expect(r.text).not.toContain("github.com/acme/web#1");
      // Every member sees the status card.
      expect((await e.req("GET", `/api/w/${ws}/mcp/status`, { as: viewer })).status).toBe(200);
    });
  });

  describe("OAuth 2.1", () => {
    const REDIRECT = "http://127.0.0.1:33418/callback";
    let clientId = "";

    const form = (path: string, body: Record<string, string | string[]>, headers: Record<string, string> = {}) => {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(body)) for (const x of Array.isArray(v) ? v : [v]) p.append(k, x);
      return e.inst.app.request(path, { method: "POST", headers: { ...HOST, "content-type": "application/x-www-form-urlencoded", ...headers }, body: p.toString() });
    };
    const json = async (r: Response) => ({ status: r.status, body: (await r.json()) as any });

    /** Runs authorize → approve as `as`, returning the code (and the verifier). */
    async function authorize(as: TestUser, opts: { scope?: string; org?: string; scopes?: string[] } = {}) {
      const verifier = randomBytes(32).toString("base64url");
      const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT.replace("33418", "40001"), code_challenge: S256(verifier), code_challenge_method: "S256", state: "st-1", scope: opts.scope ?? "mcp.use review.view review.run", resource: `http://${HOST.host}/mcp` });
      let r = await e.inst.app.request(`/oauth/authorize?${q}`, { headers: HOST });
      expect(r.status).toBe(302);
      const short = r.headers.get("location")!;
      expect(short).toMatch(/^\/oauth\/authorize\?request=[\w-]+$/);
      r = await e.inst.app.request(short, { headers: { ...HOST, cookie: as.cookie } });
      expect(r.status).toBe(200);
      const html = await r.text();
      expect(html).toContain("Acme");
      const csrf = html.match(/name="csrf" value="([^"]+)"/)![1]!;
      const request = short.split("=")[1]!;
      r = await form("/oauth/authorize", { request, csrf, org: opts.org ?? ws, scope: opts.scopes ?? ["mcp.use", "review.view", "review.run"], decision: "approve" }, { cookie: as.cookie, origin: `http://${HOST.host}` });
      expect(r.status).toBe(302);
      const back = new URL(r.headers.get("location")!);
      expect(`${back.origin}${back.pathname}`).toBe("http://127.0.0.1:40001/callback");
      expect(back.searchParams.get("state")).toBe("st-1");
      expect(back.searchParams.get("iss")).toBe(`http://${HOST.host}`);
      return { code: back.searchParams.get("code")!, verifier, redirect: back.origin + back.pathname };
    }

    test("metadata: protected resource and authorization server, S256 only", async () => {
      const pr = await json(await e.inst.app.request("/.well-known/oauth-protected-resource/mcp", { headers: HOST }));
      expect(pr.body).toMatchObject({ resource: `http://${HOST.host}/mcp`, authorization_servers: [`http://${HOST.host}`], scopes_supported: expect.arrayContaining(["mcp.use", "review.run"]) });
      const as = await json(await e.inst.app.request("/.well-known/oauth-authorization-server", { headers: HOST }));
      expect(as.body).toMatchObject({ issuer: `http://${HOST.host}`, code_challenge_methods_supported: ["S256"], grant_types_supported: ["authorization_code", "refresh_token"], token_endpoint_auth_methods_supported: ["none"], registration_endpoint: `http://${HOST.host}/oauth/register` });
    });

    test("dynamic client registration: public clients with safe redirects only", async () => {
      const reg = async (body: unknown) => json(await e.inst.app.request("/oauth/register", { method: "POST", headers: { ...HOST, "content-type": "application/json" }, body: JSON.stringify(body) }));
      expect((await reg({ client_name: "x", redirect_uris: ["http://evil.example/cb"] })).status).toBe(400);
      expect((await reg({ client_name: "x", redirect_uris: ["javascript:alert(1)"] })).status).toBe(400);
      expect((await reg({ client_name: "x", redirect_uris: [] })).status).toBe(400);
      expect((await reg({ client_name: "x", redirect_uris: ["cursor://anysphere.cursor-mcp/oauth/callback"] })).status).toBe(201);
      const r = await reg({ client_name: "Claude Code", redirect_uris: [REDIRECT], grant_types: ["authorization_code", "refresh_token"], token_endpoint_auth_method: "none" });
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ client_name: "Claude Code", token_endpoint_auth_method: "none" });
      clientId = r.body.client_id;
    });

    test("authorize refuses plain PKCE, a foreign redirect, another resource", async () => {
      const base = { response_type: "code", client_id: clientId, redirect_uri: REDIRECT, state: "s", code_challenge: S256("v".repeat(43)) };
      let r = await e.inst.app.request(`/oauth/authorize?${new URLSearchParams({ ...base, code_challenge_method: "plain" })}`, { headers: HOST });
      expect(r.status).toBe(302);
      expect(new URL(r.headers.get("location")!).searchParams.get("error")).toBe("invalid_request");
      r = await e.inst.app.request(`/oauth/authorize?${new URLSearchParams({ ...base, code_challenge_method: "S256", redirect_uri: "https://evil.example/cb" })}`, { headers: HOST });
      expect(r.status).toBe(400);
      r = await e.inst.app.request(`/oauth/authorize?${new URLSearchParams({ ...base, code_challenge_method: "S256", resource: "https://elsewhere.example/mcp" })}`, { headers: HOST });
      expect(new URL(r.headers.get("location")!).searchParams.get("error")).toBe("invalid_target");
    });

    test("not signed in: the approval link falls through to the page's sign-in", async () => {
      const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: S256("w".repeat(43)), code_challenge_method: "S256" });
      const short = (await e.inst.app.request(`/oauth/authorize?${q}`, { headers: HOST })).headers.get("location")!;
      const r = await e.inst.app.request(short, { headers: HOST });
      expect(await r.text()).not.toContain('name="csrf"');
    });

    test("the approval needs the same member, the form's token and corev's own origin; deny goes back with access_denied", async () => {
      const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: S256("z".repeat(43)), code_challenge_method: "S256", state: "s2" });
      const short = (await e.inst.app.request(`/oauth/authorize?${q}`, { headers: HOST })).headers.get("location")!;
      const html = await (await e.inst.app.request(short, { headers: { ...HOST, cookie: rev.cookie } })).text();
      const csrf = html.match(/name="csrf" value="([^"]+)"/)![1]!;
      const request = short.split("=")[1]!;
      expect((await form("/oauth/authorize", { request, csrf, org: ws, decision: "approve" }, { cookie: rev.cookie, origin: "https://evil.example" })).status).toBe(403);
      expect((await form("/oauth/authorize", { request, csrf: "wrong", org: ws, decision: "approve" }, { cookie: rev.cookie })).status).toBe(403);
      expect((await form("/oauth/authorize", { request, csrf, org: ws, decision: "approve" }, { cookie: owner.cookie })).status).toBe(403);
      const r = await form("/oauth/authorize", { request, csrf, org: ws, decision: "deny" }, { cookie: rev.cookie });
      const back = new URL(r.headers.get("location")!);
      expect(back.searchParams.get("error")).toBe("access_denied");
      expect(back.searchParams.get("state")).toBe("s2");
    });

    test("a viewer (no mcp.use anywhere) can't approve", async () => {
      const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: S256("q".repeat(43)), code_challenge_method: "S256" });
      const short = (await e.inst.app.request(`/oauth/authorize?${q}`, { headers: HOST })).headers.get("location")!;
      const r = await e.inst.app.request(short, { headers: { ...HOST, cookie: viewer.cookie } });
      expect(r.status).toBe(403);
      expect(await r.text()).toContain("mcp.use");
    });

    test("code → tokens with the right verifier only; the tokens act as the member with the approved scopes", async () => {
      const a = await authorize(rev);
      const bad = await json(await form("/oauth/token", { grant_type: "authorization_code", code: a.code, client_id: clientId, redirect_uri: a.redirect, code_verifier: "x".repeat(43) }));
      expect(bad.body.error).toBe("invalid_grant");
      // A wrong verifier doesn't burn the code; the right one works.
      const ok = await json(await form("/oauth/token", { grant_type: "authorization_code", code: a.code, client_id: clientId, redirect_uri: a.redirect, code_verifier: a.verifier, resource: `http://${HOST.host}/mcp` }));
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "mcp.use review.view review.run" });
      // Stored as hashes only.
      const rows = JSON.stringify(await sqlAll(e.inst.control, "SELECT * FROM oauth_grants"));
      expect(rows).not.toContain(ok.body.access_token);
      expect(rows).not.toContain(ok.body.refresh_token);
      expect(rows).not.toContain(a.code);
      const t = await tool(e.inst.app, "review_status", { review_id: ORDERS }, { token: ok.body.access_token });
      expect(t.data.state).toBe("done");
      const names = (await rpc(e.inst.app, "tools/list", {}, { token: ok.body.access_token })).body.result.tools.map((x: any) => x.name);
      expect(names).toContain("review_pr");
      expect(names).not.toContain("search_memory"); // memory.view wasn't approved
      // The log names the app.
      const log = await e.req("GET", `/api/w/${ws}/mcp/calls`, { as: owner });
      expect(log.body.calls.find((c: any) => c.detail?.via === "oauth")).toMatchObject({ actor: expect.stringContaining("rita"), tool: "tools/call:review_status" });

      // The same code again: refused, and what it gave out is revoked.
      const again = await json(await form("/oauth/token", { grant_type: "authorization_code", code: a.code, client_id: clientId, code_verifier: a.verifier }));
      expect(again.body.error).toBe("invalid_grant");
      expect((await rpc(e.inst.app, "tools/list", {}, { token: ok.body.access_token })).status).toBe(401);
    });

    test("refresh rotates; an old refresh token coming back revokes the family", async () => {
      const a = await authorize(rev);
      const first = (await json(await form("/oauth/token", { grant_type: "authorization_code", code: a.code, client_id: clientId, code_verifier: a.verifier }))).body;
      const second = await json(await form("/oauth/token", { grant_type: "refresh_token", refresh_token: first.refresh_token, client_id: clientId }));
      expect(second.status).toBe(200);
      expect(second.body.refresh_token).not.toBe(first.refresh_token);
      // The old access token went with the old pair; the new one works.
      expect((await rpc(e.inst.app, "tools/list", {}, { token: first.access_token })).status).toBe(401);
      expect((await rpc(e.inst.app, "tools/list", {}, { token: second.body.access_token })).status).toBe(200);
      // A refresh can narrow scopes but not add them.
      expect((await json(await form("/oauth/token", { grant_type: "refresh_token", refresh_token: second.body.refresh_token, client_id: clientId, scope: "mcp.use review.post" }))).body.error).toBe("invalid_scope");
      const reused = await json(await form("/oauth/token", { grant_type: "refresh_token", refresh_token: first.refresh_token, client_id: clientId }));
      expect(reused.body.error).toBe("invalid_grant");
      expect((await rpc(e.inst.app, "tools/list", {}, { token: second.body.access_token })).status).toBe(401);
      expect((await json(await form("/oauth/token", { grant_type: "refresh_token", refresh_token: second.body.refresh_token, client_id: clientId }))).body.error).toBe("invalid_grant");
    });

    test("expiry, revocation, and the member's list of connected apps", async () => {
      const a = await authorize(rev);
      const t = (await json(await form("/oauth/token", { grant_type: "authorization_code", code: a.code, client_id: clientId, code_verifier: a.verifier }))).body;
      const grants = await e.req("GET", `/api/w/${ws}/mcp/grants`, { as: rev });
      expect(grants.body.map((g: any) => g.client_name)).toContain("Claude Code");
      // Another member doesn't see or remove them.
      expect((await e.req("GET", `/api/w/${ws}/mcp/grants`, { as: owner })).body).toEqual([]);
      expect((await e.req("DELETE", `/api/w/${ws}/mcp/grants/${grants.body[0].id}`, { as: owner })).status).toBe(404);
      // Expiry.
      const hash = createHash("sha256").update(t.access_token).digest("hex");
      await sqlRun(e.inst.control, "UPDATE oauth_grants SET expires_at = ? WHERE hash = ?", Date.now() - 1, hash);
      expect((await rpc(e.inst.app, "tools/list", {}, { token: t.access_token })).status).toBe(401);
      // RFC 7009 revocation: the refresh token (and its family) is gone.
      expect((await form("/oauth/revoke", { token: t.refresh_token, client_id: clientId })).status).toBe(200);
      expect((await json(await form("/oauth/token", { grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: clientId }))).body.error).toBe("invalid_grant");
      // Disconnecting from the page.
      const b = await authorize(rev);
      const t2 = (await json(await form("/oauth/token", { grant_type: "authorization_code", code: b.code, client_id: clientId, code_verifier: b.verifier }))).body;
      const mine = (await e.req("GET", `/api/w/${ws}/mcp/grants`, { as: rev })).body;
      expect((await e.req("DELETE", `/api/w/${ws}/mcp/grants/${mine[0].id}`, { as: rev })).status).toBe(200);
      expect((await rpc(e.inst.app, "tools/list", {}, { token: t2.access_token })).status).toBe(401);
    });

    test("a member removed from the org loses the app's access at once", async () => {
      const a = await authorize(scoped);
      const t = (await json(await form("/oauth/token", { grant_type: "authorization_code", code: a.code, client_id: clientId, code_verifier: a.verifier }))).body;
      expect((await rpc(e.inst.app, "tools/list", {}, { token: t.access_token })).status).toBe(200);
      await sqlRun(e.inst.control, "DELETE FROM memberships WHERE tenant = ? AND user_id = ?", ws, scoped.id);
      expect((await rpc(e.inst.app, "tools/list", {}, { token: t.access_token })).status).toBe(401);
      expect((await json(await form("/oauth/token", { grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: clientId }))).body.error).toBe("invalid_grant");
    });

    test("an org the member isn't in can't be picked", async () => {
      const verifier = randomBytes(32).toString("base64url");
      const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: S256(verifier), code_challenge_method: "S256" });
      const short = (await e.inst.app.request(`/oauth/authorize?${q}`, { headers: HOST })).headers.get("location")!;
      const html = await (await e.inst.app.request(short, { headers: { ...HOST, cookie: rev.cookie } })).text();
      expect(html).not.toContain("Other");
      const csrf = html.match(/name="csrf" value="([^"]+)"/)![1]!;
      const r = await form("/oauth/authorize", { request: short.split("=")[1]!, csrf, org: other, decision: "approve" }, { cookie: rev.cookie });
      expect(r.status).toBe(403);
    });
  });
});
