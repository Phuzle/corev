import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { enterprise, type TestUser } from "./orgs-helpers";
import { sqlGet, sqlRun } from "../db";

// API tokens: shown once, hash stored, scopes within the creator's permissions, one org,
// expiry, revocation, last used, and the audit trail. Run by orgs.test.ts with
// COREV_BUILD_EDITION=enterprise.

describe("API tokens", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let ws = "";
  let other = "";
  let owner: TestUser, admin: TestUser, rev: TestUser;

  beforeAll(async () => {
    e = await enterprise();
    const root = await e.user("root@corp.dev", { admin: true });
    owner = await e.user("olivia@acme.dev");
    admin = await e.user("ada@acme.dev");
    rev = await e.user("rita@acme.dev");
    ws = await e.org(root, "Acme", owner);
    other = await e.org(root, "Other", owner);
    await e.join(ws, admin, "admin");
    await e.join(ws, rev, "reviewer");
  });
  afterAll(() => e.close());

  const make = (as: TestUser, body: unknown) => e.req("POST", `/api/w/${ws}/tokens`, { as, body });

  test("created once with a corev_ prefix; only the hash is stored; the list shows the prefix", async () => {
    const r = await make(admin, { name: "GitHub Actions · acme/web", scopes: ["review.view", "review.run", "members.manage"], expires_days: 30 });
    expect(r.status).toBe(201);
    expect(r.body.token).toMatch(/^corev_[a-f0-9]{12}_[A-Za-z0-9_-]{32}$/);
    expect(r.body.token.startsWith(`${r.body.prefix}_`)).toBe(true);
    expect(r.body.status).toBe("active");
    expect(r.body.expires_at - Date.now()).toBeGreaterThan(29 * 86_400_000);
    const row = await sqlGet(e.inst.control, "SELECT * FROM api_tokens WHERE id = ?", r.body.id) as any;
    // The secret may itself contain "_": everything after the prefix.
    expect(JSON.stringify(row)).not.toContain(r.body.token.slice(r.body.prefix.length + 1));
    expect(row.hash).toHaveLength(64);
    const list = (await e.req("GET", `/api/w/${ws}/tokens`, { as: admin })).body as any[];
    expect(list[0]).toMatchObject({ id: r.body.id, prefix: r.body.prefix, name: "GitHub Actions · acme/web", created_by: { email: "ada@acme.dev" } });
    expect(JSON.stringify(list)).not.toContain(r.body.token);
  });

  test("scopes can't exceed the creator's permissions", async () => {
    let r = await make(rev, { name: "x", scopes: ["review.view", "members.manage"] });
    expect(r.status).toBe(403);
    expect(r.body.error).toContain("members.manage");
    r = await make(admin, { name: "x", scopes: ["org.manage"] });
    expect(r.status).toBe(403);
    expect((await make(owner, { name: "x", scopes: ["org.manage"] })).status).toBe(201);
    expect((await make(rev, { name: "x", scopes: ["root"] })).status).toBe(400);
    expect((await make(rev, { name: "x", scopes: [] })).status).toBe(400);
    expect((await make(rev, { name: "", scopes: ["review.view"] })).status).toBe(400);
    expect((await make(rev, { name: "x", scopes: ["review.view"], expires_days: 0 })).status).toBe(400);
  });

  test("a token acts in its org with only its scopes", async () => {
    const view = (await make(admin, { name: "viewer bot", scopes: ["review.view"] })).body.token as string;
    const mgr = (await make(admin, { name: "people bot", scopes: ["members.manage"] })).body.token as string;
    expect((await e.req("GET", `/api/w/${ws}/members`, { bearer: view })).status).toBe(200);
    expect((await e.req("GET", `/api/w/${ws}/invites`, { bearer: view })).status).toBe(403);
    expect((await e.req("GET", `/api/w/${ws}/invites`, { bearer: mgr })).status).toBe(200);
    const access = (await e.req("GET", `/api/w/${ws}/access`, { bearer: mgr })).body;
    expect(access).toMatchObject({ kind: "token", perms: ["members.manage"], role: null });
    // Another org: as if it didn't exist.
    expect((await e.req("GET", `/api/w/${other}/members`, { bearer: mgr })).status).toBe(404);
    // Writes still need X-Corev; with it, a token with members.manage can invite (not above its scopes).
    expect((await e.req("POST", `/api/w/${ws}/invites/links`, { bearer: mgr, body: { role: "viewer" } })).status).toBe(403);
    // Tokens can't make tokens.
    expect((await e.req("POST", `/api/w/${ws}/tokens`, { bearer: mgr, body: { name: "child", scopes: ["members.manage"] } })).status).toBe(403);
    // last_used is set.
    const row = await sqlGet(e.inst.control, "SELECT last_used FROM api_tokens WHERE name = 'people bot'") as { last_used: number };
    expect(row.last_used).toBeGreaterThan(Date.now() - 10_000);
    // Garbage and unknown tokens: 401.
    expect((await e.req("GET", `/api/w/${ws}/members`, { bearer: "corev_nothex_zzz" })).status).toBe(401);
    expect((await e.req("GET", `/api/w/${ws}/members`, { bearer: `corev_aaaaaaaaaaaa_${"x".repeat(32)}` })).status).toBe(401);
  });

  test("a demoted creator's tokens shrink with them (removal: members.ent.ts)", async () => {
    const tok = (await make(admin, { name: "shrinks", scopes: ["members.manage", "review.view"] })).body.token as string;
    await sqlRun(e.inst.control, "UPDATE memberships SET role = 'reviewer' WHERE tenant = ? AND user_id = ?", ws, admin.id);
    expect((await e.req("GET", `/api/w/${ws}/access`, { bearer: tok })).body.perms).toEqual(["review.view"]);
    expect((await e.req("GET", `/api/w/${ws}/invites`, { bearer: tok })).status).toBe(403);
    await sqlRun(e.inst.control, "UPDATE memberships SET role = 'admin' WHERE tenant = ? AND user_id = ?", ws, admin.id);
  });

  test("a token gets its creator's team policies, and loses a team its creator has left", async () => {
    const team = await e.req("POST", `/api/w/${ws}/teams`, { as: admin, body: { name: "Tokens", members: [rev.id] } });
    expect(team.status).toBe(201);
    const tid = team.body.id as string;
    expect((await e.req("PUT", `/api/w/${ws}/policy`, { as: admin, body: { layer: "team", scope: tid, key: "review.effort", value: "low", locked: true } })).status).toBe(200);
    const t = (await make(rev, { name: "team bot", scopes: ["review.view"] })).body.token as string;
    const effort = async () => (await e.req("GET", `/api/w/${ws}/policy`, { bearer: t })).body["review.effort"];
    expect(await effort()).toMatchObject({ value: "low", source: "team", locked_by: { layer: "team", scope: tid } });
    expect((await e.req("DELETE", `/api/w/${ws}/teams/${tid}/members/${rev.id}`, { as: admin })).status).toBeLessThan(300);
    const after = await effort();
    expect(after.source).not.toBe("team");
    expect(after.locked_by).toBeUndefined();
    // The team's id doesn't let the token write that team's layer either: it has no policy.manage.
    expect((await e.req("PUT", `/api/w/${ws}/policy`, { bearer: t, body: { layer: "team", scope: tid, key: "review.effort", value: "max" } })).status).toBe(403);
  });

  test("expired tokens are refused and the failure is audited", async () => {
    const r = await make(rev, { name: "old", scopes: ["review.view"], expires_days: 1 });
    await sqlRun(e.inst.control, "UPDATE api_tokens SET expires_at = ? WHERE id = ?", Date.now() - 1, r.body.id);
    expect((await e.req("GET", `/api/w/${ws}/members`, { bearer: r.body.token })).status).toBe(401);
    const list = (await e.req("GET", `/api/w/${ws}/tokens`, { as: rev })).body as any[];
    expect(list.find((t) => t.id === r.body.id).status).toBe("expired");
    const fail = (await e.audit(ws)).find((a) => a.action === "token.rejected" && a.target === r.body.prefix)!;
    expect(JSON.parse(fail.detail!).reason).toBe("expired");
  });

  test("revoke: your own, or anyone's with members.manage; revoked tokens are refused", async () => {
    const mine = (await make(rev, { name: "mine", scopes: ["review.view"] })).body;
    const theirs = (await make(admin, { name: "theirs", scopes: ["review.view"] })).body;
    // Everyone sees their own tokens only, unless they manage members.
    const revList = (await e.req("GET", `/api/w/${ws}/tokens`, { as: rev })).body as any[];
    expect(revList.every((t) => t.created_by.id === rev.id)).toBe(true);
    expect((await e.req("DELETE", `/api/w/${ws}/tokens/${theirs.id}`, { as: rev })).status).toBe(403);
    expect((await e.req("DELETE", `/api/w/${ws}/tokens/${mine.id}`, { as: rev })).status).toBe(200);
    expect((await e.req("GET", `/api/w/${ws}/members`, { bearer: mine.token })).status).toBe(401);
    expect((await e.req("DELETE", `/api/w/${ws}/tokens/${theirs.id}`, { as: owner })).status).toBe(200);
    expect((await e.req("GET", `/api/w/${ws}/members`, { bearer: theirs.token })).status).toBe(401);
    expect((await e.req("DELETE", `/api/w/${ws}/tokens/nope`, { as: owner })).status).toBe(404);
    const list = (await e.req("GET", `/api/w/${ws}/tokens`, { as: owner })).body as any[];
    expect(list.find((t) => t.id === mine.id).status).toBe("revoked");
    const reasons = (await e.audit(ws)).filter((a) => a.action === "token.rejected").map((a) => JSON.parse(a.detail!).reason);
    expect(reasons).toContain("revoked");
  });

  test("a token sees and revokes only itself, unless it has members.manage", async () => {
    const one = (await make(rev, { name: "one", scopes: ["review.view"] })).body;
    const two = (await make(rev, { name: "two", scopes: ["review.view"] })).body;
    const list = async (bearer: string) => ((await e.req("GET", `/api/w/${ws}/tokens`, { bearer })).body as any[]).map((t) => t.id);
    expect(await list(one.token)).toEqual([one.id]);
    expect((await e.req("DELETE", `/api/w/${ws}/tokens/${two.id}`, { bearer: one.token })).status).toBe(403);
    expect(await list(two.token)).toEqual([two.id]);
    const mgr = (await make(admin, { name: "keys bot", scopes: ["members.manage"] })).body;
    expect(await list(mgr.token)).toEqual(expect.arrayContaining([one.id, two.id, mgr.id]));
    expect((await e.req("DELETE", `/api/w/${ws}/tokens/${two.id}`, { bearer: mgr.token })).status).toBe(200);
    // A leaked token can still be shut off with itself.
    expect((await e.req("DELETE", `/api/w/${ws}/tokens/${one.id}`, { bearer: one.token })).status).toBe(200);
    expect((await e.req("GET", `/api/w/${ws}/members`, { bearer: one.token })).status).toBe(401);
  });

  test("creation, revocation and failures are in the audit log", async () => {
    const actions = (await e.audit(ws)).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["token.created", "token.revoked", "token.rejected"]));
    const created = (await e.audit(ws)).find((a) => a.action === "token.created")!;
    expect(created.target).toMatch(/^corev_[a-f0-9]{12}$/);
    expect(JSON.parse(created.detail!).scopes).toEqual(["review.view", "review.run", "members.manage"]);
  });
});
