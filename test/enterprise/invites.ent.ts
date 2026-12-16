import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { enterprise, type TestUser } from "./orgs-helpers";
import { sqlAll, sqlGet, sqlRun } from "../db";

// Invites: email invites (with mail not set up, so the link comes back to share), invite
// links with a role, teams, expiry and max uses; only hashes stored; accepting after sign-in.
// Run by orgs.test.ts with COREV_BUILD_EDITION=enterprise.

describe("invites", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let ws = "";
  let owner: TestUser, admin: TestUser, maint: TestUser;
  let team = "";

  beforeAll(async () => {
    e = await enterprise();
    const root = await e.user("root@corp.dev", { admin: true });
    owner = await e.user("olivia@acme.dev");
    admin = await e.user("ada@acme.dev");
    maint = await e.user("max@acme.dev");
    ws = await e.org(root, "Acme", owner);
    await e.join(ws, admin, "admin");
    await e.join(ws, maint, "maintainer");
    team = (await e.req("POST", `/api/w/${ws}/teams`, { as: admin, body: { name: "Web", repos: ["github:acme/*"] } })).body.id;
  });
  afterAll(() => e.close());

  const tokenOf = (url: string) => url.split("/invite/")[1]!;
  const accept = (as: TestUser, token: string) => e.req("POST", `/api/invite/${token}/accept`, { as });
  const roleOf = async (u: TestUser) => (await sqlGet(e.inst.control, "SELECT role FROM memberships WHERE tenant = ? AND user_id = ?", ws, u.id) as { role: string } | null)?.role;
  const rows = async () => await sqlAll(e.inst.control, "SELECT * FROM invites WHERE tenant = ?", ws) as any[];

  test("email invites without instance mail: not mailed, the link comes back once; only its hash is kept", async () => {
    const r = await e.req("POST", `/api/w/${ws}/invites`, { as: admin, body: { emails: "Pat@acme.dev, quinn@acme.dev", role: "reviewer", teams: [team] } });
    expect(r.status).toBe(201);
    expect(r.body).toHaveLength(2);
    for (const s of r.body) {
      expect(s.mailed).toBe(false);
      expect(s.error).toContain("email");
      expect(s.url).toMatch(/^http:\/\/corev\.localhost:4985\/invite\/[A-Za-z0-9_-]{20,}$/);
    }
    expect(r.body[0].email).toBe("pat@acme.dev");
    const stored = JSON.stringify(await rows());
    for (const s of r.body) expect(stored).not.toContain(tokenOf(s.url));

    const list = (await e.req("GET", `/api/w/${ws}/invites`, { as: admin })).body as any[];
    const pat = list.find((i) => i.email === "pat@acme.dev");
    expect(pat).toMatchObject({ kind: "email", role: "reviewer", status: "pending", max_uses: 1, uses: 0, teams: [{ id: team, name: "Web" }] });
  });

  test("who may invite, and with which role", async () => {
    expect((await e.req("POST", `/api/w/${ws}/invites`, { as: maint, body: { emails: ["a@acme.dev"], role: "viewer" } })).status).toBe(403);
    const r = await e.req("POST", `/api/w/${ws}/invites`, { as: admin, body: { emails: ["boss@acme.dev"], role: "owner" } });
    expect(r.status).toBe(403);
    expect((await e.req("POST", `/api/w/${ws}/invites/links`, { as: admin, body: { role: "owner" } })).status).toBe(403);
    expect((await e.req("POST", `/api/w/${ws}/invites`, { as: owner, body: { emails: ["boss@acme.dev"], role: "owner" } })).status).toBe(201);
    expect((await e.req("POST", `/api/w/${ws}/invites`, { as: admin, body: { emails: ["x@acme.dev"], teams: ["team_nope"] } })).status).toBe(400);
    expect((await e.req("POST", `/api/w/${ws}/invites`, { as: admin, body: { emails: ["not-an-email"] } })).status).toBe(400);
    expect((await e.req("POST", `/api/w/${ws}/invites`, { as: admin, body: { emails: [] } })).status).toBe(400);
    expect((await e.req("GET", `/api/w/${ws}/invites`, { as: maint })).status).toBe(403);
  });

  test("preview before signing in; accept only as the invited address; then it's used", async () => {
    const r = await e.req("POST", `/api/w/${ws}/invites`, { as: admin, body: { emails: ["rae@acme.dev"], role: "maintainer", teams: [team] } });
    const token = tokenOf(r.body[0].url);
    const p = await e.req("GET", `/api/auth/invite/${token}`);
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ org: { id: ws, name: "Acme" }, role: "maintainer", teams: ["Web"], email: "rae@acme.dev", problem: null });
    expect((await e.req("GET", `/api/auth/invite/not-a-real-token`)).status).toBe(404);

    const wrong = await e.user("ron@acme.dev");
    let a = await accept(wrong, token);
    expect(a.status).toBe(403);
    expect(a.body.error).toContain("rae@acme.dev");
    expect(await roleOf(wrong)).toBeUndefined();
    expect((await e.req("POST", `/api/invite/${token}/accept`)).status).toBe(401);

    const rae = await e.user("RAE@acme.dev");
    a = await accept(rae, token);
    expect(a.status).toBe(200);
    expect(a.body).toEqual({ org: ws, already: false });
    expect(await roleOf(rae)).toBe("maintainer");
    expect((await e.req("GET", `/api/w/${ws}/access`, { as: rae })).body.teams).toEqual([team]);
    // Used: a second try fails, and the list says accepted.
    const again = await e.user("rae2@acme.dev");
    expect((await accept(again, token)).status).toBe(410);
    expect((await e.req("GET", `/api/auth/invite/${token}`)).body.problem).toContain("used");
    expect(((await e.req("GET", `/api/w/${ws}/invites`, { as: admin })).body as any[]).find((i) => i.email === "rae@acme.dev").status).toBe("accepted");
  });

  test("links: max uses is enforced, and a member opening it again uses nothing", async () => {
    const r = await e.req("POST", `/api/w/${ws}/invites/links`, { as: admin, body: { label: "Contractors", role: "viewer", max_uses: 2, expires_days: 7 } });
    expect(r.status).toBe(201);
    const token = tokenOf(r.body.url);
    const [a, b, c] = [await e.user("l1@acme.dev"), await e.user("l2@acme.dev"), await e.user("l3@acme.dev")];
    expect((await accept(a, token)).status).toBe(200);
    expect((await accept(a, token)).body.already).toBe(true);
    expect((await accept(b, token)).status).toBe(200);
    const third = await accept(c, token);
    expect(third.status).toBe(410);
    expect(third.body.error).toContain("used up");
    expect(await roleOf(c)).toBeUndefined();
    const link = ((await e.req("GET", `/api/w/${ws}/invites`, { as: admin })).body as any[]).find((i) => i.id === r.body.id);
    expect(link).toMatchObject({ kind: "link", label: "Contractors", uses: 2, max_uses: 2, status: "used_up" });
  });

  test("links: no limit and never expiring; bad limits refused", async () => {
    const r = await e.req("POST", `/api/w/${ws}/invites/links`, { as: admin, body: { role: "reviewer", max_uses: 0, expires_days: null } });
    const link = ((await e.req("GET", `/api/w/${ws}/invites`, { as: admin })).body as any[]).find((i) => i.id === r.body.id);
    expect(link).toMatchObject({ max_uses: 0, expires_at: null, status: "pending" });
    for (let i = 0; i < 3; i++) expect((await accept(await e.user(`many${i}@acme.dev`), tokenOf(r.body.url))).status).toBe(200);
    expect((await e.req("POST", `/api/w/${ws}/invites/links`, { as: admin, body: { max_uses: -1 } })).status).toBe(400);
    expect((await e.req("POST", `/api/w/${ws}/invites/links`, { as: admin, body: { expires_days: 0 } })).status).toBe(400);
  });

  test("expired and revoked invites can't be used", async () => {
    const r = await e.req("POST", `/api/w/${ws}/invites/links`, { as: admin, body: { role: "viewer", max_uses: 0 } });
    await sqlRun(e.inst.control, "UPDATE invites SET expires_at = ? WHERE hash = ?", Date.now() - 1000, r.body.id);
    const late = await e.user("late@acme.dev");
    let a = await accept(late, tokenOf(r.body.url));
    expect(a.status).toBe(410);
    expect(a.body.error).toContain("expired");

    const r2 = await e.req("POST", `/api/w/${ws}/invites/links`, { as: admin, body: { role: "viewer" } });
    expect((await e.req("DELETE", `/api/w/${ws}/invites/${r2.body.id}`, { as: maint })).status).toBe(403);
    expect((await e.req("DELETE", `/api/w/${ws}/invites/${r2.body.id}`, { as: admin })).status).toBe(200);
    a = await accept(late, tokenOf(r2.body.url));
    expect(a.status).toBe(410);
    expect(a.body.error).toContain("revoked");
    expect(await roleOf(late)).toBeUndefined();
  });

  test("resend replaces the link: the old one stops working", async () => {
    const r = await e.req("POST", `/api/w/${ws}/invites`, { as: admin, body: { emails: ["sid@acme.dev"], role: "viewer" } });
    const old = tokenOf(r.body[0].url);
    const re = await e.req("POST", `/api/w/${ws}/invites/${r.body[0].id}/resend`, { as: admin });
    expect(re.status).toBe(200);
    expect(re.body.url).not.toBe(r.body[0].url);
    const sid = await e.user("sid@acme.dev");
    expect((await accept(sid, old)).status).toBe(410);
    expect((await accept(sid, tokenOf(re.body.url))).status).toBe(200);
  });

  test("allowed domains apply to email invites and links", async () => {
    await e.req("PUT", `/api/w/${ws}/org/settings`, { as: owner, body: { allowed_domains: ["acme.dev"] } });
    expect((await e.req("POST", `/api/w/${ws}/invites`, { as: admin, body: { emails: ["x@gmail.com"] } })).status).toBe(400);
    const r = await e.req("POST", `/api/w/${ws}/invites/links`, { as: admin, body: { role: "viewer" } });
    const out = await e.user("x@gmail.com");
    const a = await accept(out, tokenOf(r.body.url));
    expect(a.status).toBe(403);
    expect(a.body.error).toContain("allowed email domains");
    // Subdomains count.
    expect((await accept(await e.user("y@eu.acme.dev"), tokenOf(r.body.url))).status).toBe(200);
  });

  test("audited: created, joined, refused, revoked", async () => {
    const actions = (await e.audit(ws)).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["invite.created", "invite.link_created", "member.joined", "invite.refused", "invite.revoked", "invite.resent"]));
  });
});
