import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SETTINGS } from "../../src/policy/registry";
import { enterprise, type TestUser } from "../enterprise/orgs-helpers";
import { FakeGitHub } from "./fake-github";

// Enterprise: publishing a skill through the API and a real worker, with a GitHub in this process.
// Off until an admin allows it, only for people with skills.publish, only from their own account.
// Run by publish.test.ts.

const token = (who: string) => ["ghp", who, "fake"].join("_");
const body = ["## What to look for", "", ...Array.from({ length: 60 }, (_, i) => `${i + 1}. Keep amounts in cents.`), "", "## How to report", "", "Say what is lost.", "", "## Not a finding", "", "Display code."].join("\n");
const TEXT = `---\nname: money-rules\ndescription: Checks that money stays in cents.\n---\n${body}\n`;
const DIFF = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,1 @@\n-const a = 1;\n+const a = 1.5;\n";
const fx = (name: string, clean = false) => ({ name, description: "The amount becomes a float.", language: "typescript", diff: DIFF, clean, expect: clean ? [] : [{ path: "a.ts", line: 1, mentions: ["float"] }], origin: "hand" });
const input = { details: { publisher: "octocat", version: 1, licence: "MIT", category: "Payments", changelog: "- First." }, fixtures: [fx("one"), fx("two"), fx("three", true)] };

describe("publishing a skill in an organization", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let root: TestUser, owner: TestUser, maint: TestUser, other: TestUser, viewer: TestUser;
  let ws = "";
  let server: ReturnType<typeof Bun.serve>;
  const gh = new FakeGitHub({ "index.json": `${JSON.stringify({ schema: 1, publishers: {}, skills: [] }, null, 2)}\n` });
  const req = (as: TestUser, method: string, path: string, b?: unknown) => e.req(method, `/api/w/${ws}${path}`, { as, body: b });
  const P = "/skills/money-rules/publish";

  beforeAll(async () => {
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (r) => gh.fetch(r.url, { method: r.method, headers: r.headers, body: r.method === "GET" ? undefined : await r.text() }) });
    process.env.COREV_SKILLS_REPO = `http://127.0.0.1:${server.port}/phuzle/corev-skills`;
    e = await enterprise();
    root = await e.user("root@corp.dev", { admin: true });
    owner = await e.user("olivia@acme.dev");
    maint = await e.user("max@acme.dev");
    other = await e.user("mia@acme.dev");
    viewer = await e.user("val@acme.dev");
    ws = await e.org(root, "Acme", owner);
    await e.join(ws, maint, "maintainer");
    await e.join(ws, other, "maintainer");
    await e.join(ws, viewer, "reviewer");
    for (const key of ["guardrails.outbound_allow_private", "guardrails.outbound_allow_http"]) expect((await e.req("PUT", `/api/instance/policy/${key}`, { as: root, body: { value: true } })).status).toBe(200);
    expect((await req(maint, "PUT", "/skills/money-rules", { text: TEXT, create: true })).status).toBe(200);
    // An organization's shared GitHub token: publishing must never use it.
    expect((await req(owner, "PATCH", "", { github: { actor: "token", token: token("octo_shared") } })).status).toBeLessThan(300);
  });
  afterAll(async () => {
    delete process.env.COREV_SKILLS_REPO;
    server.stop(true);
    await e.close();
  });

  test("off by default: nothing reaches GitHub, and a maintainer can ask an admin", async () => {
    expect(SETTINGS["skills.publish_public"].default).toBe(false);
    expect((await req(maint, "GET", P)).body).toMatchObject({ policy: { allowed: false }, account: null });
    for (const step of ["plan", "open", "draft"]) expect((await req(maint, "POST", `${P}/${step}`, { ...input, confirmed: true })).status).toBe(403);
    expect((await req(maint, "POST", `${P}/ask`, { reason: "Other teams asked" })).status).toBe(200);
    expect((await req(maint, "GET", P)).body.asked_at).toBeGreaterThan(0);
    expect((await req(other, "GET", P)).body.asked_at).toBeNull();
    expect(gh.seen).toEqual([]);
    // A maintainer can't turn it on.
    expect((await req(maint, "PUT", "/policy", { layer: "tenant", key: "skills.publish_public", value: true })).status).toBe(403);
  });

  test("needs skills.publish, and a person: not a reviewer, not an API token", async () => {
    for (const [m, p] of [["GET", P], ["POST", `${P}/plan`], ["POST", `${P}/open`], ["POST", `${P}/ask`], ["PUT", "/skill-publish/account"]] as const) expect((await req(viewer, m, p, m === "GET" ? undefined : {})).status).toBe(403);
    const t = await req(maint, "POST", "/tokens", { name: "ci", scopes: ["skills.publish"] });
    expect(t.status).toBeLessThan(300);
    const bearer = t.body.token ?? t.body.secret;
    expect(typeof bearer).toBe("string");
    const r = await e.req("GET", `/api/w/${ws}${P}`, { bearer });
    expect(r).toMatchObject({ status: 403, body: { error: expect.stringMatching(/sign in to corev yourself/) } });
  });

  test("allowed: from the person's own account, never the organization's token or a colleague's", async () => {
    expect((await req(owner, "PUT", "/policy", { layer: "tenant", key: "skills.publish_public", value: true })).status).toBe(200);
    expect((await req(maint, "GET", P)).body).toMatchObject({ policy: { allowed: true }, account: null });
    expect((await req(maint, "POST", `${P}/plan`, input)).body.error).toMatch(/connect your GitHub account/);
    expect(gh.seen).toEqual([]);
    expect((await req(maint, "PUT", "/skill-publish/account", { token: token("octo_max") })).body).toMatchObject({ login: "octocat", source: "own" });
    expect((await req(other, "GET", P)).body.account).toBeNull();
    const plan = await req(maint, "POST", `${P}/plan`, input);
    expect(plan.body.problems).toEqual([]);
    expect(gh.writes()).toEqual([]);
    const open = await req(maint, "POST", `${P}/open`, { ...input, digest: plan.body.digest, confirmed: true });
    expect(open).toMatchObject({ status: 200, body: { number: 41, login: "octocat", state: "open" } });
    expect(new Set(gh.seen.map((s) => s.auth))).toEqual(new Set([`Bearer ${token("octo_max")}`]));
    const log = (await req(owner, "GET", "/audit?limit=50")).text;
    expect(log).toContain("skill.publish");
    expect(log).toContain("pull/41");
    for (const secret of [token("octo_max"), token("octo_shared")]) expect(log + plan.text + open.text).not.toContain(secret);
  });

  test("someone who leaves takes their GitHub token with them", async () => {
    expect((await req(owner, "DELETE", `/members/${maint.id}`)).status).toBe(200);
    await e.join(ws, maint, "maintainer");
    let account: unknown = "still there";
    for (let i = 0; i < 100 && account; i++) {
      account = (await req(maint, "GET", P)).body.account;
      if (account) await Bun.sleep(25);
    }
    expect(account).toBeNull();
  });
});
