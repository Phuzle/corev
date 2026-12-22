import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { EXIT, runReviewCli } from "../../src/cli/review";
import { tempHome } from "../helpers";
import { capture, dirtyRepo, served } from "./helpers";
import { sqlRun } from "../db";

// `corev review` against corev Enterprise with org API tokens, over HTTP. Run by
// review.test.ts with COREV_BUILD_EDITION=enterprise.

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

describe("corev review on corev Enterprise", () => {
  let home: ReturnType<typeof tempHome>;
  let s: Awaited<ReturnType<typeof served>>;
  let ws = "";
  let other = "";
  let ref = "";
  let full = "";
  let viewOnly = "";
  let ownerCookie = "";

  const user = async (email: string, admin = false) => {
    const id = `u_${randomBytes(4).toString("hex")}`;
    const now = Date.now();
    await sqlRun(s.control, "INSERT INTO users (id, email, name, instance_admin, created_at) VALUES (?, ?, ?, ?, ?)", id, email, email.split("@")[0]!, admin ? 1 : 0, now);
    const token = randomBytes(24).toString("base64url");
    await sqlRun(s.control, "INSERT INTO sessions (hash, user_id, created_at, last_seen, expires_at, method) VALUES (?, ?, ?, ?, ?, 'dev')", sha256(token), id, now, now, now + 86_400_000);
    return { id, email, cookie: `corev_sid=${token}` };
  };
  const as = async (cookie: string, method: string, path: string, body?: unknown) => {
    const r = await s.req(method, path, body, { cookie });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const run = async (args: string[], env: Record<string, string> = {}) => {
    const c = capture();
    const code = await runReviewCli(args, { env: { COREV_SERVER: s.base, ...env }, io: c.io, pollMs: 100 });
    return { code, ...c };
  };

  const failJobs = async (body: { layer: string; scope?: string; value: boolean | null; locked?: boolean }) =>
    expect((await as(ownerCookie, "PUT", `/api/w/${ws}/policy`, { key: "ci.fail_jobs", ...body })).status).toBe(200);

  beforeAll(async () => {
    home = tempHome();
    s = await served();
    const root = await user("root@corp.dev", true);
    const owner = await user("olivia@acme.dev");
    ownerCookie = owner.cookie;
    let r = await as(root.cookie, "POST", "/api/instance/orgs", { name: "Acme", owner_id: owner.id });
    expect(r.status).toBe(201);
    ws = r.body.id;
    r = await as(root.cookie, "POST", "/api/instance/orgs", { name: "Other", owner_id: owner.id });
    other = r.body.id;
    const repo = await dirtyRepo(home.dir);
    // Enterprise: local repos only under folders the instance allows.
    expect((await as(root.cookie, "PUT", "/api/instance/policy/repos.local_paths", { value: [home.dir] })).status).toBe(200);
    expect((await as(owner.cookie, "POST", `/api/w/${ws}/local`, { path: repo })).status).toBe(200);
    ref = `local:${repo}::uncommitted`;
    full = (await as(owner.cookie, "POST", `/api/w/${ws}/tokens`, { name: "GitHub Actions", scopes: ["review.view", "review.run", "review.post"] })).body.token;
    viewOnly = (await as(owner.cookie, "POST", `/api/w/${ws}/tokens`, { name: "Viewer", scopes: ["review.view"] })).body.token;
    // Off by default; most tests here are about an org that turned it on.
    await failJobs({ layer: "tenant", value: true });
    expect(full).toStartWith("corev_");
    expect(viewOnly).toStartWith("corev_");
  });
  afterAll(async () => {
    await s.close();
    home.done();
  });

  test("a token runs a review in its org and gets the findings; the token is never printed", async () => {
    const r = await run([ref, "--group", "quick", "--format", "json"], { COREV_TOKEN: full });
    expect(r.code).toBe(EXIT.findings);
    const j = JSON.parse(r.out.join("\n"));
    expect(j).toMatchObject({ state: "done", failed: true, counts: { critical: 1, total: 3 } });
    expect(j.url).toBe(`${s.base}/w/${ws}/reviews/${j.id}`);
    expect(r.all()).not.toContain(full);
    expect(r.all()).not.toContain(full.slice(-20));
    // The review was started as the token, in the org's own log.
    const audit = (await as(ownerCookie, "GET", `/api/w/${ws}/audit?limit=50`)).body as { actor: string; action: string }[];
    expect(audit.find((a) => a.action === "review.start")?.actor).toContain('token "GitHub Actions"');
  }, 90_000);

  test("--check names the token and what it may do", async () => {
    let r = await run(["--check", "--token", full]);
    expect(r.code).toBe(EXIT.ok);
    expect(r.out[0]).toContain("(enterprise)");
    expect(r.out[1]).toBe(`organization "${ws}" as token "GitHub Actions" (olivia@acme.dev): run yes, post yes, view yes`);
    r = await run(["--check"], { COREV_TOKEN: viewOnly });
    expect(r.code).toBe(EXIT.error);
    expect(r.out[1]).toContain("run no, post no, view yes");
    expect(r.all()).not.toContain(viewOnly);
  });

  test("a token without review.run can't start one", async () => {
    const r = await run([ref, "--group", "quick"], { COREV_TOKEN: viewOnly });
    expect(r.code).toBe(EXIT.error);
    expect(r.err.at(-1)).toBe("corev review: not allowed: you need the review.run permission");
    expect(r.all()).not.toContain(viewOnly);
  });

  test("no token, a wrong one, another org, or a revoked one: exit 2", async () => {
    let r = await run([ref]);
    expect(r.code).toBe(EXIT.error);
    expect(r.err.at(-1)).toBe(`corev review: ${s.base} is corev Enterprise: pass an organization API token with --token or COREV_TOKEN (Organization → API tokens)`);

    const fake = ["corev", "0123456789ab", "Nope0nope0nope0nope0nope0nope0"].join("_");
    r = await run([ref], { COREV_TOKEN: fake });
    expect(r.code).toBe(EXIT.error);
    expect(r.err.at(-1)).toBe("corev review: the server refused the token (wrong, expired or revoked, or its creator left the organization)");
    expect(r.all()).not.toContain(fake);

    // A token belongs to one org: the other org isn't there for it.
    r = await run([ref, "--workspace", other], { COREV_TOKEN: full });
    expect(r.code).toBe(EXIT.error);
    expect(r.err.at(-1)).toBe(`corev review: no organization "${other}" for this token (have: ${ws})`);

    const list = (await as(ownerCookie, "GET", `/api/w/${ws}/tokens`)).body as { id: string; name: string }[];
    const id = list.find((t) => t.name === "Viewer")!.id;
    expect((await s.req("DELETE", `/api/w/${ws}/tokens/${id}`, undefined, { cookie: ownerCookie })).status).toBe(200);
    r = await run(["--check"], { COREV_TOKEN: viewOnly });
    expect(r.code).toBe(EXIT.error);
    expect(r.err.at(-1)).toContain("refused the token");
    expect(r.all()).not.toContain(viewOnly);
  });

  test("failing jobs is opt-in: off by default, on for one repo, and an org's locked off wins over the repo", async () => {
    const review = () => run([ref, "--group", "quick", "--fail-on", "major"], { COREV_TOKEN: full });
    const off = 'corev: not failing the job: failing jobs is off in this organization. Turn on "Let CI fail jobs on findings" in Policies (ci.fail_jobs)';

    await failJobs({ layer: "tenant", value: null });
    let r = await review();
    expect(r.code).toBe(EXIT.ok);
    expect(r.err).toContain(off);

    const repo = ref.slice("local:".length, -"::uncommitted".length);
    await failJobs({ layer: "repo", scope: `local:${realpathSync.native(repo)}`, value: true });
    r = await review();
    expect(r.code).toBe(EXIT.findings);
    expect(r.err.at(-1)).toBe("corev: failing: 2 findings at or over major");

    await failJobs({ layer: "tenant", value: false, locked: true });
    r = await review();
    expect(r.code).toBe(EXIT.ok);
    expect(r.err).toContain(off);
  }, 90_000);
});
