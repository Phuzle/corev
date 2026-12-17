import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { enterpriseAuth } from "../../src/enterprise/auth";
import { teamScope } from "../../src/enterprise/teams";
import { enterprise, type TestUser } from "./orgs-helpers";
import { sqlGet } from "../db";

// Teams: CRUD, members, grants and budgets in teams.data, and teamScope (repo scope).
// Run by orgs.test.ts with COREV_BUILD_EDITION=enterprise.

describe("teams", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let ws = "";
  let owner: TestUser, admin: TestUser, maint: TestUser, rev: TestUser, loner: TestUser;
  let web = "";

  beforeAll(async () => {
    e = await enterprise();
    const root = await e.user("root@corp.dev", { admin: true });
    owner = await e.user("olivia@acme.dev");
    admin = await e.user("ada@acme.dev");
    maint = await e.user("max@acme.dev");
    rev = await e.user("rita@acme.dev");
    loner = await e.user("lone@acme.dev");
    ws = await e.org(root, "Acme", owner);
    await e.join(ws, admin, "admin");
    await e.join(ws, maint, "maintainer");
    await e.join(ws, rev, "reviewer");
    await e.join(ws, loner, "reviewer");
  });
  afterAll(() => e.close());

  const access = async (u: TestUser) => (await e.req("GET", `/api/w/${ws}/access`, { as: u })).body;

  test("create: members.manage, unique names, valid patterns, members from the org", async () => {
    expect((await e.req("POST", `/api/w/${ws}/teams`, { as: maint, body: { name: "Web" } })).status).toBe(403);
    expect((await e.req("POST", `/api/w/${ws}/teams`, { as: admin, body: { name: "Web", repos: ["acme/*"] } })).status).toBe(400);
    expect((await e.req("POST", `/api/w/${ws}/teams`, { as: admin, body: { name: "Web", members: ["u_nobody"] } })).status).toBe(400);
    const r = await e.req("POST", `/api/w/${ws}/teams`, {
      as: admin,
      body: { name: "Web", repos: ["github:acme/web-*", "github:acme/design"], groups: ["standard"], connectors: null, budget: { monthly_cost_usd: 50 }, lead: maint.id, members: [rev.id] },
    });
    expect(r.status).toBe(201);
    web = r.body.id;
    expect(r.body).toMatchObject({ name: "Web", repos: ["github:acme/web-*", "github:acme/design"], groups: ["standard"], connectors: null, budget: { monthly_cost_usd: 50, daily_tokens: null, reviews_per_day: null } });
    expect(r.body.members.map((m: any) => [m.email, m.lead]).sort()).toEqual([["max@acme.dev", true], ["rita@acme.dev", false]]);
    expect((await e.req("POST", `/api/w/${ws}/teams`, { as: admin, body: { name: "web" } })).status).toBe(409);
    // Stored as the JSON shape the RBAC side reads.
    const data = JSON.parse((await sqlGet(e.inst.control, "SELECT data FROM teams WHERE id = ?", web) as { data: string }).data);
    expect(data).toEqual({ repos: ["github:acme/web-*", "github:acme/design"], groups: ["standard"], connectors: null, budget: { daily_tokens: null, monthly_cost_usd: 50, reviews_per_day: null } });
  });

  test("every member can read teams", async () => {
    const r = await e.req("GET", `/api/w/${ws}/teams`, { as: loner });
    expect(r.status).toBe(200);
    expect(r.body.map((t: any) => t.name)).toEqual(["Web"]);
  });

  test("teamScope: team patterns for members; Owners and Admins see every repo; no team = every repo", async () => {
    expect((await access(rev)).repos).toEqual(["github:acme/web-*", "github:acme/design"]);
    expect((await access(maint)).repos).toEqual(["github:acme/web-*", "github:acme/design"]);
    expect((await access(loner)).repos).toBeNull();
    // Admins aren't narrowed even inside a team.
    await e.req("PUT", `/api/w/${ws}/teams/${web}/members/${admin.id}`, { as: admin, body: {} });
    expect((await access(admin)).repos).toBeNull();
    expect((await access(owner)).repos).toBeNull();
    expect((await teamScope(e.inst.control, ws, rev.id, "reviewer")).teams).toEqual([web]);
  });

  test("team_scoped_repos: members in no team see no repos; teams without patterns don't widen it", async () => {
    expect((await e.req("PUT", `/api/w/${ws}/org/settings`, { as: owner, body: { team_scoped_repos: true } })).status).toBe(200);
    expect((await access(loner)).repos).toEqual([]);
    const ops = await e.req("POST", `/api/w/${ws}/teams`, { as: admin, body: { name: "Ops", members: [loner.id] } });
    expect(ops.body.repos).toEqual([]);
    expect((await access(loner)).repos).toEqual([]);
    // Two teams: their patterns add up.
    await e.req("PATCH", `/api/w/${ws}/teams/${ops.body.id}`, { as: admin, body: { repos: ["gitlab:acme/ops/**"] } });
    await e.req("PUT", `/api/w/${ws}/teams/${ops.body.id}/members/${rev.id}`, { as: admin, body: {} });
    expect([...(await access(rev)).repos].sort()).toEqual(["github:acme/design", "github:acme/web-*", "gitlab:acme/ops/**"]);
    // The repo check in can() uses them.
    const who = (await enterpriseAuth(e.inst.control).inTenant({ kind: "user", id: rev.id, name: "rita", perms: [] }, ws))!;
    expect(who.repos).toHaveLength(3);
    await e.req("PUT", `/api/w/${ws}/org/settings`, { as: owner, body: { team_scoped_repos: false } });
    await e.req("DELETE", `/api/w/${ws}/teams/${ops.body.id}/members/${rev.id}`, { as: admin });
  });

  test("grants and budgets reach the actor (src/enterprise/grants.ts reads teams.data)", async () => {
    const who = (await enterpriseAuth(e.inst.control).inTenant({ kind: "user", id: rev.id, name: "rita", perms: [] }, ws))!;
    expect(who.grants?.groups).toEqual(["standard"]);
    expect(who.grants?.connectors).toBeUndefined();
    expect(who.budgets?.find((b) => b.id === web)?.monthly_cost_usd).toBe(50);
  });

  test("update: rename, patterns, grants and budgets; bad values refused", async () => {
    let r = await e.req("PATCH", `/api/w/${ws}/teams/${web}`, { as: admin, body: { name: "Frontend", repos: ["github:acme/*"], groups: null, connectors: ["anthropic"], budget: { daily_tokens: 100000, monthly_cost_usd: null } } });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: "Frontend", repos: ["github:acme/*"], groups: null, connectors: ["anthropic"], budget: { daily_tokens: 100000, monthly_cost_usd: null } });
    expect((await access(rev)).repos).toEqual(["github:acme/*"]);
    expect((await e.req("PATCH", `/api/w/${ws}/teams/${web}`, { as: admin, body: { budget: { daily_tokens: "lots" } } })).status).toBe(400);
    expect((await e.req("PATCH", `/api/w/${ws}/teams/${web}`, { as: admin, body: { groups: "standard" } })).status).toBe(400);
    expect((await e.req("PATCH", `/api/w/${ws}/teams/${web}`, { as: admin, body: { name: "Ops" } })).status).toBe(409);
    expect((await e.req("PATCH", `/api/w/${ws}/teams/${web}`, { as: maint, body: { name: "Mine" } })).status).toBe(403);
    r = await e.req("PATCH", `/api/w/${ws}/teams/nope`, { as: admin, body: { name: "x" } });
    expect(r.status).toBe(404);
  });

  test("members: add, make lead, remove; only org members", async () => {
    expect((await e.req("PUT", `/api/w/${ws}/teams/${web}/members/u_nobody`, { as: admin, body: {} })).status).toBe(404);
    let r = await e.req("PUT", `/api/w/${ws}/teams/${web}/members/${rev.id}`, { as: admin, body: { lead: true } });
    expect(r.body.members.find((m: any) => m.id === rev.id).lead).toBe(true);
    r = await e.req("DELETE", `/api/w/${ws}/teams/${web}/members/${rev.id}`, { as: admin });
    expect(r.body.members.some((m: any) => m.id === rev.id)).toBe(false);
    expect((await access(rev)).repos).toBeNull();
    expect((await e.req("DELETE", `/api/w/${ws}/teams/${web}/members/${rev.id}`, { as: admin })).status).toBe(404);
  });

  test("delete a team; teams of another org are out of reach", async () => {
    const root2 = await e.user("root2@corp.dev", { admin: true });
    const other = await e.org(root2, "Other", root2);
    expect((await e.req("PATCH", `/api/w/${other}/teams/${web}`, { as: root2, body: { name: "Stolen" } })).status).toBe(404);
    expect((await e.req("DELETE", `/api/w/${ws}/teams/${web}`, { as: admin })).status).toBe(200);
    expect((await access(maint)).repos).toBeNull();
    const actions = (await e.audit(ws)).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["team.created", "team.updated", "team.member_added", "team.member_removed", "team.deleted"]));
  });
});
