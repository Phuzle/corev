import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tenantDbFile } from "../../src/store/tenant";
import { HOST, tempHome, testInstance, W } from "../helpers";

// Git host accounts (Gitea / Forgejo, Bitbucket, Azure DevOps) through the HTTP API
// and a real tenant worker, against a fake Gitea on loopback that serves recorded
// responses. Then a Gitea PR link goes through preview, a review and posting.

const FIX = join(import.meta.dir, "..", "fixtures", "hosts", "gitea");
const TOKEN = "gt_" + "e2e_5c1b9a77d0f2";
const HEAD = "9a8b7c6d5e4f30211203f4e5d6c7b8a9f0e1d2c3";

interface Seen {
  method: string;
  path: string;
  auth: string | null;
  body: any;
}

function fakeGitea() {
  const seen: Seen[] = [];
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const u = new URL(req.url);
      const text = req.method === "GET" ? "" : await req.text();
      seen.push({ method: req.method, path: u.pathname + u.search, auth: req.headers.get("authorization"), body: text ? JSON.parse(text) : null });
      if (req.headers.get("authorization") !== `token ${TOKEN}`) return json({ message: "token is required" }, 401);
      const p = u.pathname;
      if (p === "/api/v1/user") return json({ id: 4021, login: "corev-bot" });
      if (p === "/api/v1/repos/acme/widgets/pulls/12") return new Response(readFileSync(join(FIX, "pr.json")), { headers: { "content-type": "application/json" } });
      if (p === "/api/v1/repos/acme/widgets/pulls/12.diff") return new Response(readFileSync(join(FIX, "pr.diff")));
      if (p === "/api/v1/repos/acme/widgets/pulls/12/reviews" && req.method === "POST") return json({ id: 5512, html_url: "https://codeberg.org/acme/widgets/pulls/12#issuecomment-5512" });
      if (p === "/api/v1/repos/acme/widgets/pulls/12/reviews/5512/comments") return json([]);
      if (p.startsWith("/api/v1/repos/acme/widgets/git/trees/")) return json({ tree: [{ path: "src/cart.ts", type: "blob", size: 300 }], truncated: false, page: 1, total_count: 1 });
      return json({ message: "not found" }, 404);
    },
  });
  return { seen, port: server.port, close: () => server.stop(true) };
}

describe("hosts API: accounts", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let gitea: ReturnType<typeof fakeGitea>;
  let ws = "";
  let host = "";

  const get = async (path: string) => {
    const r = await inst.app.request(`/api/w/${ws}${path}`, { headers: HOST });
    return { status: r.status, body: (await r.json()) as any };
  };
  const send = async (method: string, path: string, body?: unknown) => {
    const r = await inst.app.request(`/api/w/${ws}${path}`, { method, headers: W, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };

  beforeAll(async () => {
    home = tempHome();
    inst = await testInstance({ workers: 1 });
    gitea = fakeGitea();
    host = `127.0.0.1:${gitea.port}`;
    ws = ((await (await inst.app.request("/api/workspaces", { method: "POST", headers: W, body: JSON.stringify({ name: "Hosts" }) })).json()) as any).id;
  });
  afterAll(async () => {
    gitea.close();
    await inst.close();
    home.done();
  });

  test("none at first; the three kinds come with their form hints", async () => {
    const r = await get("/hosts");
    expect(r.status).toBe(200);
    expect(r.body.accounts).toEqual([]);
    expect(r.body.kinds.map((k: any) => k.kind)).toEqual(["gitea", "bitbucket", "azure"]);
  });

  test("bad accounts are refused with a reason", async () => {
    const base = { kind: "gitea", host: "codeberg.org", auth: "token", secret: "x" };
    expect((await send("POST", "/hosts", { ...base, kind: "github" })).status).toBe(400);
    expect((await send("POST", "/hosts", { ...base, host: "not a host" })).body.error).toContain("host");
    expect((await send("POST", "/hosts", { ...base, secret: "" })).body.error).toContain("token");
    expect((await send("POST", "/hosts", { ...base, auth: "basic" })).body.error).toContain("user name");
    expect((await send("POST", "/hosts", { ...base, api_base: "ftp://codeberg.org" })).status).toBe(400);
    expect((await send("POST", "/hosts", { ...base, api_base: "https://user:pw@codeberg.org/api/v1" })).body.error).toContain("credentials");
    // A token for one host never goes to another.
    expect((await send("POST", "/hosts", { ...base, api_base: "https://evil.example.com/api/v1" })).body.error).toContain("codeberg.org");
    // Cloud metadata is refused in every edition.
    expect((await send("POST", "/hosts", { ...base, host: "169.254.169.254" })).status).toBe(400);
    expect((await get("/hosts")).body.accounts).toEqual([]);
  });

  test("add: the token is sealed, never returned, and the account is tested", async () => {
    const r = await send("POST", "/hosts", { kind: "gitea", host: `http://${host}/`, api_base: `http://${host}`, label: "Forgejo (local)", auth: "token", secret: TOKEN });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ id: "forgejo-local", kind: "gitea", host, api_base: `http://${host}`, label: "Forgejo (local)", auth: "token", has_secret: true });
    expect(r.body.checked).toMatchObject({ ok: true, login: "corev-bot", via: "access token" });
    expect(JSON.stringify(r.body)).not.toContain(TOKEN);
    expect(JSON.stringify((await get("/hosts")).body)).not.toContain(TOKEN);
    expect(gitea.seen.find((s) => s.path === "/api/v1/user")?.auth).toBe(`token ${TOKEN}`);
    // At rest it's sealed: the plain token isn't in the tenant database.
    expect(readFileSync(tenantDbFile(ws)).includes(Buffer.from(TOKEN))).toBe(false);
  });

  test("several accounts per kind; ids stay unique", async () => {
    // .invalid never resolves: tests never reach a real host.
    const a = await send("POST", "/hosts", { kind: "gitea", host: "git.invalid", label: "Team", auth: "basic", username: "alice", secret: "pw-123" });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ id: "team", auth: "basic", username: "alice" });
    // The save stands when the test fails, and the test says why.
    expect(a.body.checked).toMatchObject({ ok: false, login: null });
    expect(a.body.checked.error).toContain("git.invalid");
    const b = await send("POST", "/hosts", { kind: "gitea", host: "git.invalid", label: "Team", auth: "token", secret: "t2" });
    expect(b.body.id).toBe("team-2");
    expect((await get("/hosts")).body.accounts.map((x: any) => x.id)).toEqual(["forgejo-local", "team", "team-2"]);
    expect((await send("DELETE", "/hosts/team-2")).body).toEqual({ ok: true });
  }, 90_000);

  test("edit keeps the saved token unless a new one comes; a new user name needs one", async () => {
    const r = await send("PATCH", "/hosts/team", { label: "Team Forgejo" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ label: "Team Forgejo", has_secret: true, username: "alice" });
    expect((await send("PATCH", "/hosts/team", { username: "bob" })).body.error).toContain("password");
    expect((await send("PATCH", "/hosts/team", { kind: "azure" })).status).toBe(400);
    expect((await send("PATCH", "/hosts/nope", { label: "x" })).status).toBe(404);
  });

  test("test answers who the account acts as", async () => {
    const r = await send("POST", "/hosts/forgejo-local/test");
    expect(r.body).toMatchObject({ ok: true, login: "corev-bot" });
    expect((await send("POST", "/hosts/nope/test")).status).toBe(404);
  });

  test("resolve names the account a link would use", async () => {
    expect((await send("POST", "/hosts/resolve", { ref: `http://${host}/acme/widgets/pulls/12` })).body).toMatchObject({ kind: "gitea", host, owner: "acme", number: 12, account: "forgejo-local" });
    expect((await send("POST", "/hosts/resolve", { ref: "https://bitbucket.org/acme/widgets/pull-requests/7" })).body).toMatchObject({ kind: "bitbucket", account: null });
    expect((await send("POST", "/hosts/resolve", { ref: "https://github.com/acme/widgets/pull/1" })).status).toBe(400);
  });

  test("a link to a host with no account says which account to add", async () => {
    const r = await send("POST", "/preview", { ref: "https://bitbucket.org/acme/widgets/pull-requests/7" });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain("Bitbucket account for bitbucket.org");
  });

  test("a Gitea link: preview, review and post a comment-only review", async () => {
    const link = `http://${host}/acme/widgets/pulls/12`;
    const pv = await send("POST", "/preview", { ref: link });
    expect(pv.status).toBe(200);
    expect(pv.body).toMatchObject({ ref: `${host}/acme/widgets#12`, provider: "gitea", repo: `${host}/acme/widgets`, number: 12, can_post: true });
    expect(pv.body.files).toBeGreaterThan(0);

    const start = await send("POST", "/reviews", { refs: [link], options: { group: "quick" } });
    expect(start.status).toBe(202);
    let job: any;
    for (let i = 0; i < 300; i++) {
      job = (await get(`/reviews/${start.body.id}`)).body;
      if (!["queued", "fetching", "reviewing"].includes(job.state)) break;
      await Bun.sleep(50);
    }
    expect(job.state).toBe("done");
    expect(job.changes[0]).toMatchObject({ provider: "gitea", repo: `${host}/acme/widgets`, head_sha: HEAD });

    const findings = job.findings.filter((f: any) => f.change === 0).map((f: any) => ({ id: f.id, body: f.body ?? f.title ?? "" }));
    const posted = await send("POST", `/reviews/${start.body.id}/post`, { change: 0, summary: "Looks reasonable overall.", findings });
    expect(posted.status).toBe(200);
    expect(posted.body).toMatchObject({ url: "https://codeberg.org/acme/widgets/pulls/12#issuecomment-5512", by: "corev-bot" });
    const review = gitea.seen.find((s) => s.method === "POST" && s.path === "/api/v1/repos/acme/widgets/pulls/12/reviews");
    expect(review?.auth).toBe(`token ${TOKEN}`);
    expect(review?.body).toMatchObject({ event: "COMMENT", commit_id: HEAD });
    expect(String(review?.body.body)).toStartWith("🤖");
    // Only ever a comment: no approve, no request changes, no merge.
    expect(gitea.seen.some((s) => /APPROVE|REQUEST_CHANGES/.test(JSON.stringify(s.body)) || /\/merge$/.test(s.path))).toBe(false);
    // Posting twice is refused.
    expect((await send("POST", `/reviews/${start.body.id}/post`, { change: 0, summary: "again", findings: [] })).status).toBe(409);
  }, 60_000);

  test("the workspace's org scope applies to v2 hosts", async () => {
    expect((await send("PATCH", "", { orgs: ["someone-else"] })).status).toBe(200);
    const r = await send("POST", "/preview", { ref: `http://${host}/acme/widgets/pulls/12` });
    expect(r.status).toBe(403);
    expect(r.body.error).toContain("outside");
    await send("PATCH", "", { orgs: [] });
  });

  test("remove erases the secret and writes the audit log", async () => {
    expect((await send("DELETE", "/hosts/team")).status).toBe(200);
    expect((await send("DELETE", "/hosts/team")).status).toBe(404);
    const audit = (await get("/audit")).body;
    const actions = (Array.isArray(audit) ? audit : (audit.entries ?? audit.items ?? [])).map((e: any) => e.action);
    for (const a of ["host_account.added", "host_account.updated", "host_account.tested", "host_account.removed"]) expect(actions).toContain(a);
  });
});
