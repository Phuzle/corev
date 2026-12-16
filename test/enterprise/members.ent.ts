import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { enterprise, type TestUser } from "./orgs-helpers";

// Members: roles, the last Owner, escalation, suspension and removal.
// Run by orgs.test.ts with COREV_BUILD_EDITION=enterprise.

describe("members", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let ws = "";
  let owner: TestUser, admin: TestUser, maint: TestUser, viewer: TestUser, outsider: TestUser;

  beforeAll(async () => {
    e = await enterprise();
    const root = e.user("root@corp.dev", { admin: true });
    owner = e.user("olivia@acme.dev");
    admin = e.user("ada@acme.dev");
    maint = e.user("max@acme.dev");
    viewer = e.user("val@acme.dev");
    outsider = e.user("eve@evil.dev");
    ws = await e.org(root, "Acme", owner);
    e.join(ws, admin, "admin");
    e.join(ws, maint, "maintainer");
    e.join(ws, viewer, "viewer");
    e.inst.control.db.query("INSERT INTO identities (provider, subject, user_id, login, created_at) VALUES ('github', '1', ?, 'val-gh', ?)").run(viewer.id, Date.now());
  });
  afterAll(() => e.close());

  const patch = (as: TestUser, who: TestUser, body: unknown) => e.req("PATCH", `/api/w/${ws}/members/${who.id}`, { as, body });
  const roleOf = (u: TestUser) => (e.inst.control.db.query("SELECT role FROM memberships WHERE tenant = ? AND user_id = ?").get(ws, u.id) as { role: string } | null)?.role;

  test("every member sees the list; sign-in identities only with members.manage", async () => {
    const asViewer = (await e.req("GET", `/api/w/${ws}/members`, { as: viewer })).body as any[];
    expect(asViewer.map((m) => m.email).sort()).toEqual(["ada@acme.dev", "max@acme.dev", "olivia@acme.dev", "val@acme.dev"]);
    expect(asViewer.find((m) => m.id === viewer.id).identities).toEqual([]);
    const asAdmin = (await e.req("GET", `/api/w/${ws}/members`, { as: admin })).body as any[];
    expect(asAdmin.find((m) => m.id === viewer.id).identities).toEqual([{ provider: "github", login: "val-gh", email: null }]);
    expect((await e.req("GET", `/api/w/${ws}/members`, { as: outsider })).status).toBe(404);
  });

  test("admins change roles below Owner; maintainers can't change roles", async () => {
    expect((await patch(admin, viewer, { role: "reviewer" })).status).toBe(200);
    expect(roleOf(viewer)).toBe("reviewer");
    expect((await patch(maint, viewer, { role: "viewer" })).status).toBe(403);
    expect((await patch(admin, viewer, { role: "emperor" })).status).toBe(400);
  });

  test("escalation: Admins can't make Owners, change an Owner, or change their own role", async () => {
    let r = await patch(admin, viewer, { role: "owner" });
    expect(r.status).toBe(403);
    expect(r.body.error).toContain("only Owners");
    expect((await patch(admin, owner, { role: "viewer" })).status).toBe(403);
    expect((await patch(admin, admin, { role: "owner" })).status).toBe(403);
    r = await patch(admin, admin, { role: "viewer" });
    expect(r.status).toBe(403);
    expect(roleOf(admin)).toBe("admin");
    expect(roleOf(owner)).toBe("owner");
  });

  test("the last Owner stays: can't step down, leave, be suspended or removed", async () => {
    let r = await patch(owner, owner, { role: "admin" });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain("at least one Owner");
    expect((await e.req("DELETE", `/api/w/${ws}/members/${owner.id}`, { as: owner })).status).toBe(400);
    expect(roleOf(owner)).toBe("owner");

    // With a second Owner, the first can hand over.
    expect((await patch(owner, admin, { role: "owner" })).status).toBe(200);
    expect((await patch(owner, owner, { role: "admin" })).status).toBe(200);
    expect(roleOf(owner)).toBe("admin");
    // Now `admin` is the only Owner.
    expect((await patch(admin, admin, { role: "maintainer" })).status).toBe(400);
    expect((await e.req("DELETE", `/api/w/${ws}/members/${admin.id}`, { as: admin })).status).toBe(400);
    // An Admin can't remove or suspend an Owner at all.
    expect((await e.req("DELETE", `/api/w/${ws}/members/${admin.id}`, { as: owner })).status).toBe(403);
    expect((await patch(owner, admin, { suspended: true })).status).toBe(403);
    // Back as before.
    expect((await patch(admin, owner, { role: "owner" })).status).toBe(200);
    expect((await patch(admin, admin, { role: "admin" })).status).toBe(200);
    expect(roleOf(owner)).toBe("owner");
    expect(roleOf(admin)).toBe("admin");
  });

  test("suspending cuts access and revokes their tokens; restoring brings access back", async () => {
    const tok = await e.req("POST", `/api/w/${ws}/tokens`, { as: maint, body: { name: "ci", scopes: ["review.view"] } });
    expect(tok.status).toBe(201);
    expect((await e.req("GET", `/api/w/${ws}/members`, { bearer: tok.body.token })).status).toBe(200);

    expect((await patch(maint, maint, { suspended: true })).status).toBe(403);
    expect((await patch(admin, maint, { suspended: true })).status).toBe(200);
    expect((await e.req("GET", `/api/w/${ws}/members`, { as: maint })).status).toBe(404);
    // The org leaves their list of orgs too.
    expect(((await e.req("GET", "/api/meta", { as: maint })).body as any).workspaces.map((w: any) => w.id)).not.toContain(ws);
    expect((await e.req("GET", `/api/w/${ws}/members`, { bearer: tok.body.token })).status).toBe(401);
    const list = (await e.req("GET", `/api/w/${ws}/members`, { as: admin })).body as any[];
    expect(list.find((m) => m.id === maint.id).suspended).toBe(true);

    expect((await patch(admin, maint, { suspended: false })).status).toBe(200);
    expect((await e.req("GET", `/api/w/${ws}/members`, { as: maint })).status).toBe(200);
    expect(((await e.req("GET", "/api/meta", { as: maint })).body as any).workspaces.map((w: any) => w.id)).toContain(ws);
    // The token stays revoked.
    expect((await e.req("GET", `/api/w/${ws}/members`, { bearer: tok.body.token })).status).toBe(401);
  });

  test("a member's own budget takes policy.manage and is stored for the RBAC side", async () => {
    expect((await patch(maint, viewer, { budget: { daily_tokens: 1000 } })).status).toBe(403);
    expect((await patch(admin, viewer, { budget: { daily_tokens: -1 } })).status).toBe(400);
    expect((await patch(admin, viewer, { budget: { daily_tokens: 50_000.7, monthly_cost_usd: 12.345 } })).status).toBe(200);
    const d = JSON.parse((e.inst.control.db.query("SELECT data FROM memberships WHERE tenant = ? AND user_id = ?").get(ws, viewer.id) as { data: string }).data);
    expect(d.budget).toEqual({ daily_tokens: 50_000, monthly_cost_usd: 12.35 });
    await patch(admin, viewer, { budget: null });
    const d2 = JSON.parse((e.inst.control.db.query("SELECT data FROM memberships WHERE tenant = ? AND user_id = ?").get(ws, viewer.id) as { data: string }).data);
    expect(d2.budget).toBeUndefined();
  });

  test("removing someone ends their access, team places and tokens; anyone may leave", async () => {
    const t = await e.req("POST", `/api/w/${ws}/teams`, { as: admin, body: { name: "Web", members: [viewer.id] } });
    expect(t.status).toBe(201);
    const tok = await e.req("POST", `/api/w/${ws}/tokens`, { as: viewer, body: { name: "cli", scopes: ["review.view"] } });
    expect((await e.req("DELETE", `/api/w/${ws}/members/${viewer.id}`, { as: maint })).status).toBe(403);
    expect((await e.req("DELETE", `/api/w/${ws}/members/${viewer.id}`, { as: admin })).status).toBe(200);
    expect(roleOf(viewer)).toBeUndefined();
    expect((await e.req("GET", `/api/w/${ws}/members`, { as: viewer })).status).toBe(404);
    expect((await e.req("GET", `/api/w/${ws}/members`, { bearer: tok.body.token })).status).toBe(401);
    expect(e.inst.control.db.query("SELECT COUNT(*) AS n FROM team_members WHERE user_id = ?").get(viewer.id)).toEqual({ n: 0 });

    expect((await e.req("DELETE", `/api/w/${ws}/members/${maint.id}`, { as: maint })).status).toBe(200);
    expect(roleOf(maint)).toBeUndefined();
  });

  test("everything is in the org's audit log", () => {
    const actions = e.audit(ws).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["member.role", "member.suspended", "member.restored", "member.budget", "member.removed", "member.left", "token.created", "token.rejected"]));
    const role = e.audit(ws).find((a) => a.action === "member.role")!;
    expect(role.actor).toBe("ada");
    expect(role.target).toBe("val@acme.dev");
    expect(JSON.parse(role.detail!)).toEqual({ from: "viewer", to: "reviewer" });
  });
});
