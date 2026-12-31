import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { enterprise, type TestUser } from "./orgs-helpers";

// Who may do what with PR descriptions: roles, team repos and policy. Run by orgs.test.ts
// with COREV_BUILD_EDITION=enterprise.

describe("PR descriptions", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let ws = "";
  let admin: TestUser, maint: TestUser, rev: TestUser, viewer: TestUser;
  const KEY = "github:acme/web-app";
  const REF = "github.com/acme/web-app#1";
  const config = (mode: string) => ({ mode, skill: { source: "library", name: "docs-consistency" } });

  beforeAll(async () => {
    e = await enterprise();
    const root = await e.user("root@corp.dev", { admin: true });
    admin = await e.user("ada@acme.dev");
    maint = await e.user("max@acme.dev");
    rev = await e.user("rita@acme.dev");
    viewer = await e.user("vic@acme.dev");
    ws = await e.org(root, "Acme", admin);
    await e.join(ws, maint, "maintainer");
    await e.join(ws, rev, "reviewer");
    await e.join(ws, viewer, "viewer");
    const r = await e.req("POST", `/api/w/${ws}/teams`, { as: admin, body: { name: "Web", repos: ["github:acme/web-*"], members: [maint.id] } });
    expect(r.status).toBe(201);
  });
  afterAll(() => e.close());

  const save = (as: TestUser, key: string, mode: string) => e.req("PUT", `/api/w/${ws}/repos/describe`, { as, body: { key, config: config(mode) } });

  test("the setting: repos.manage, on the member's own repos", async () => {
    for (const u of [rev, viewer]) expect((await save(u, KEY, "approval")).status).toBe(403);
    expect((await save(maint, "github:acme/api", "approval")).status).toBe(403);
    expect((await save(maint, KEY, "approval")).body.config).toMatchObject({ mode: "approval", cap_usd: 0.5 });
  });

  test("Automatic needs the policy, whoever asks", async () => {
    for (const u of [maint, admin]) {
      const r = await save(u, KEY, "auto");
      expect(r.status).toBe(403);
      expect(r.body.error).toContain("review.auto_description");
    }
    expect((await e.req("PUT", `/api/w/${ws}/policy`, { as: maint, body: { key: "review.auto_description", value: true } })).status).toBe(403);
    expect((await e.req("PUT", `/api/w/${ws}/policy`, { as: admin, body: { key: "review.auto_description", value: true } })).status).toBe(200);
    expect((await save(maint, KEY, "auto")).status).toBe(200);
  });

  test("changing a PR: review.edit_description; asking for a draft: review.run", async () => {
    for (const action of ["apply", "edit", "dismiss", "restore", "keep", "replace", "remove"]) {
      for (const u of [rev, viewer]) expect((await e.req("POST", `/api/w/${ws}/descriptions/act`, { as: u, body: { ref: REF, action, text: "x" } })).status).toBe(403);
      // Allowed to try; there is nothing on this PR.
      expect((await e.req("POST", `/api/w/${ws}/descriptions/act`, { as: maint, body: { ref: REF, action, text: "x" } })).status).toBe(404);
    }
    expect((await e.req("POST", `/api/w/${ws}/descriptions/act`, { as: maint, body: { ref: REF, action: "approve" } })).status).toBe(400);
    expect((await e.req("POST", `/api/w/${ws}/descriptions/draft`, { as: viewer, body: { ref: REF } })).status).toBe(403);
    expect((await e.req("GET", `/api/w/${ws}/descriptions`, { as: viewer })).body).toEqual({ items: [], repos: [{ key: KEY, mode: "auto" }] });
    // The PR pages read it too, and the setting alone is enough to list the repo.
    expect((await e.req("GET", `/api/w/${ws}/prs/repos`, { as: viewer })).body.repos).toMatchObject([{ key: KEY, sources: ["descriptions"] }]);
  });
});
