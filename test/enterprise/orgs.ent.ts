import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { EDITION } from "../../src/edition";
import { ROLE_PERMS } from "../../src/auth/rbac";
import { enterprise, type TestUser } from "./orgs-helpers";
import { sqlGet } from "../db";

// Organizations (instance admins), org access settings, roles and the org audit log.
// Run by orgs.test.ts with COREV_BUILD_EDITION=enterprise.

describe("organizations", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let admin: TestUser, owner: TestUser, someone: TestUser;

  beforeAll(async () => {
    expect(EDITION).toBe("enterprise");
    e = await enterprise();
    admin = await e.user("root@corp.dev", { admin: true });
    owner = await e.user("olivia@acme.dev");
    someone = await e.user("sam@acme.dev");
  });
  afterAll(() => e.close());

  test("only instance admins list and create organizations", async () => {
    expect((await e.req("GET", "/api/instance/orgs", { as: someone })).status).toBe(403);
    expect((await e.req("POST", "/api/instance/orgs", { as: someone, body: { name: "Nope", owner_id: someone.id } })).status).toBe(403);
    expect((await e.req("GET", "/api/instance/orgs")).status).toBe(401);
  });

  test("create with a first owner by email: the user is made and owns it", async () => {
    const r = await e.req("POST", "/api/instance/orgs", { as: admin, body: { name: "Globex", owner_email: "Hank@Globex.dev" } });
    expect(r.status).toBe(201);
    expect(r.body.name).toBe("Globex");
    expect(r.body.members).toBe(1);
    expect(r.body.owners.map((o: any) => o.email)).toEqual(["hank@globex.dev"]);
    expect((await e.req("POST", "/api/instance/orgs", { as: admin, body: { name: "Bad", owner_email: "not-an-email" } })).status).toBe(400);
    expect((await e.req("POST", "/api/instance/orgs", { as: admin, body: { name: "", owner_email: "a@b.co" } })).status).toBe(400);
  });

  test("list shows member and team counts; rename; members see only their orgs in meta", async () => {
    const ws = await e.org(admin, "Acme", owner);
    await e.join(ws, someone, "viewer");
    const list = (await e.req("GET", "/api/instance/orgs", { as: admin })).body as any[];
    const acme = list.find((o) => o.id === ws);
    expect(acme.members).toBe(2);
    expect(acme.teams).toBe(0);
    expect(acme.owners[0].id).toBe(owner.id);

    const r = await e.req("PATCH", `/api/instance/orgs/${ws}`, { as: admin, body: { name: "Acme Inc." } });
    expect(r.body.name).toBe("Acme Inc.");
    const meta = (await e.req("GET", "/api/meta", { as: someone })).body;
    expect(meta.workspaces.map((w: any) => w.id)).toEqual([ws]);
    expect((await e.audit(ws)).map((a) => a.action)).toEqual(expect.arrayContaining(["org.created", "member.added", "org.renamed"]));
  });

  test("delete needs the org's name typed, stops its worker and removes it", async () => {
    const ws = await e.org(admin, "Doomed", owner);
    // Start its worker.
    expect((await e.req("GET", `/api/w/${ws}`, { as: owner })).status).toBe(200);
    expect((await e.req("DELETE", `/api/instance/orgs/${ws}`, { as: admin, body: { confirm: "doomed" } })).status).toBe(400);
    const r = await e.req("DELETE", `/api/instance/orgs/${ws}`, { as: admin, body: { confirm: "Doomed" } });
    expect(r.status).toBe(200);
    expect(await e.inst.control.tenant(ws)).toBeUndefined();
    expect(await sqlGet(e.inst.control, "SELECT COUNT(*) AS n FROM memberships WHERE tenant = ?", ws)).toEqual({ n: 0 });
    expect((await e.req("GET", `/api/w/${ws}`, { as: owner })).status).toBe(404);
    const row = await sqlGet(e.inst.control, "SELECT * FROM audit WHERE action = 'org.deleted' AND target = ?", ws);
    expect(row).toBeTruthy();
  });
});

describe("org settings and roles", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let ws = "";
  let owner: TestUser, adminM: TestUser, maint: TestUser;

  beforeAll(async () => {
    e = await enterprise();
    const root = await e.user("root@corp.dev", { admin: true });
    owner = await e.user("olivia@acme.dev");
    adminM = await e.user("ada@acme.dev");
    maint = await e.user("max@acme.dev");
    ws = await e.org(root, "Acme", owner);
    await e.join(ws, adminM, "admin");
    await e.join(ws, maint, "maintainer");
  });
  afterAll(() => e.close());

  const put = (as: TestUser, body: unknown) => e.req("PUT", `/api/w/${ws}/org/settings`, { as, body });

  test("defaults, in the shape sign-in reads", async () => {
    const r = await e.req("GET", `/api/w/${ws}/org/settings`, { as: owner });
    expect(r.body).toEqual({ allowed_domains: [], auto_join_role: null, required_provider: null, ip_allowlist: [], team_scoped_repos: false });
    expect((await e.req("GET", `/api/w/${ws}/org/settings`, { as: maint })).status).toBe(403);
  });

  test("admins set who can join; only owners (org.manage) set sign-in, IPs and team scoping", async () => {
    let r = await put(adminM, { allowed_domains: ["@Acme.dev", "acme.dev", "contractor.io"], auto_join_role: "reviewer" });
    expect(r.status).toBe(200);
    expect(r.body.allowed_domains).toEqual(["acme.dev", "contractor.io"]);
    expect(r.body.auto_join_role).toBe("reviewer");
    for (const body of [{ ip_allowlist: ["10.0.0.0/8"] }, { required_provider: "github" }, { team_scoped_repos: true }]) {
      expect((await put(adminM, body)).status).toBe(403);
    }
    expect((await put(maint, { allowed_domains: [] })).status).toBe(403);
    // The test sessions signed in with "dev" (orgs-helpers.ts).
    r = await put(owner, { required_provider: "dev", team_scoped_repos: true });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ allowed_domains: ["acme.dev", "contractor.io"], auto_join_role: "reviewer", required_provider: "dev", ip_allowlist: [], team_scoped_repos: true });
    const stored = await sqlGet(e.inst.control, "SELECT data FROM org_settings WHERE tenant = ?", ws) as { data: string };
    expect(JSON.parse(stored.data).auto_join_role).toBe("reviewer");
  });

  test("settings that would lock out the person saving them are refused", async () => {
    const from = (ip: string) => ({ "x-forwarded-for": ip });
    // Another provider than the one this session used.
    expect((await put(owner, { required_provider: "github" })).status).toBe(400);
    // An IP list without this request's address (unknown here, then 198.51.100.4 behind a trusted proxy).
    expect((await put(owner, { ip_allowlist: ["10.0.0.0/8"] })).status).toBe(400);
    process.env.COREV_TRUST_PROXY = "1";
    try {
      const list = ["10.0.0.0/8", "2001:db8::/32", "198.51.100.4"];
      const put2 = (ip: string, body: unknown) => e.req("PUT", `/api/w/${ws}/org/settings`, { as: owner, body, headers: from(ip) });
      expect((await put2("198.51.100.4", { ip_allowlist: ["10.0.0.0/8"] })).status).toBe(400);
      const r = await put2("198.51.100.4", { ip_allowlist: list });
      expect(r.status).toBe(200);
      expect(r.body.ip_allowlist).toEqual(list);
      // Sign-in now keeps other addresses out of the org.
      expect((await e.req("GET", `/api/w/${ws}/roles`, { as: owner, headers: from("203.0.113.9") })).status).toBe(404);
      expect((await e.req("GET", `/api/w/${ws}/roles`, { as: owner, headers: from("10.1.2.3") })).status).toBe(200);
      expect((await put2("10.1.2.3", { ip_allowlist: [] })).status).toBe(200);
    } finally {
      delete process.env.COREV_TRUST_PROXY;
    }
  });

  test("bad values are refused; auto-join never makes Owners", async () => {
    expect((await put(owner, { auto_join_role: "owner" })).status).toBe(400);
    expect((await put(owner, { auto_join_role: "boss" })).status).toBe(400);
    expect((await put(owner, { ip_allowlist: ["10.0.0.0/33"] })).status).toBe(400);
    expect((await put(owner, { allowed_domains: ["not a domain"] })).status).toBe(400);
    expect((await put(owner, {})).status).toBe(400);
    const r = await put(owner, { auto_join_role: null, required_provider: null, ip_allowlist: [] });
    expect(r.body.auto_join_role).toBeNull();
    expect((await e.audit(ws)).filter((a) => a.action === "org.settings").length).toBeGreaterThanOrEqual(3);
  });

  test("roles: the matrix is ROLE_PERMS, with how many hold each role", async () => {
    const r = await e.req("GET", `/api/w/${ws}/roles`, { as: maint });
    expect(r.status).toBe(200);
    for (const role of r.body.roles) expect(r.body.matrix[role]).toEqual([...ROLE_PERMS[role as keyof typeof ROLE_PERMS]]);
    expect(r.body.counts).toEqual({ owner: 1, admin: 1, maintainer: 1, reviewer: 0, viewer: 0 });
  });

  test("access: what the caller can do here", async () => {
    const r = await e.req("GET", `/api/w/${ws}/access`, { as: maint });
    expect(r.body.role).toBe("maintainer");
    expect(r.body.perms).toEqual([...ROLE_PERMS.maintainer]);
  });

  test("audit: org rows and the org's own log, filtered, newest first, as CSV", async () => {
    const all = await e.req("GET", `/api/w/${ws}/org/audit`, { as: adminM });
    expect(all.status).toBe(200);
    const rows = all.body as any[];
    expect(rows.some((r) => r.action === "org.settings" && r.source === "org")).toBe(true);
    // The tenant's own log has its creation (src/store/tenants.ts).
    expect(rows.some((r) => r.action === "tenant.created" && r.source === "engine")).toBe(true);
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1].at).toBeGreaterThanOrEqual(rows[i].at);

    const byAction = (await e.req("GET", `/api/w/${ws}/org/audit?action=org`, { as: adminM })).body as any[];
    expect(byAction.length).toBeGreaterThan(0);
    expect(byAction.every((r) => r.action.startsWith("org."))).toBe(true);
    const byActor = (await e.req("GET", `/api/w/${ws}/org/audit?actor=${encodeURIComponent("ada")}`, { as: adminM })).body as any[];
    expect(byActor.length).toBeGreaterThan(0);
    expect(byActor.every((r) => r.actor === "ada")).toBe(true);
    const future = (await e.req("GET", `/api/w/${ws}/org/audit?since=${Date.now() + 60_000}`, { as: adminM })).body as any[];
    expect(future).toEqual([]);

    const csv = await e.req("GET", `/api/w/${ws}/org/audit?format=csv&action=org.settings`, { as: adminM });
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("content-disposition")).toContain(".csv");
    const lines = csv.text.trim().split("\r\n");
    expect(lines[0]).toBe("time_utc,actor,action,target,ip,source,detail");
    expect(lines.length).toBe(byAction.filter((r) => r.action === "org.settings").length + 1);

    expect((await e.req("GET", `/api/w/${ws}/org/audit`, { as: maint })).status).toBe(403);
  });
});
