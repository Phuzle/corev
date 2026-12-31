import { describe, expect, test } from "bun:test";
import { toCsv } from "../../src/enterprise/org-audit";
import { canGrantRole } from "../../src/enterprise/org-util";
import { ROLE_PERMS } from "../../src/auth/rbac";
import { HOST, tempHome, testInstance } from "../helpers";
import { runEnterprise } from "./orgs-helpers";

// The Enterprise suites run in a child process (see orgs-helpers.ts); the rest runs here.

runEnterprise("orgs.ent.ts");
runEnterprise("members.ent.ts");
runEnterprise("teams.ent.ts");
runEnterprise("invites.ent.ts");
runEnterprise("tokens.ent.ts");
runEnterprise("users.ent.ts");
runEnterprise("descriptions.ent.ts");
runEnterprise("local-repos.ent.ts");

describe("org helpers", () => {
  test("granting roles: only Owners make Owners; otherwise only roles you could do yourself", () => {
    const as = (role: keyof typeof ROLE_PERMS) => ({ kind: "user" as const, id: "u", name: "u", role, perms: [...ROLE_PERMS[role]] });
    expect(canGrantRole(as("owner"), "owner")).toBe(true);
    expect(canGrantRole(as("admin"), "owner")).toBe(false);
    expect(canGrantRole(as("admin"), "admin")).toBe(true);
    expect(canGrantRole(as("maintainer"), "admin")).toBe(false);
    // A token with a few scopes can't hand out a role beyond them.
    expect(canGrantRole({ kind: "token", id: "t", name: "t", perms: ["members.manage", "review.view", "memory.view"] }, "viewer")).toBe(true);
    expect(canGrantRole({ kind: "token", id: "t", name: "t", perms: ["members.manage", "review.view"] }, "reviewer")).toBe(false);
  });

  test("CSV export quotes cells and defuses spreadsheet formulas", () => {
    const csv = toCsv([{ id: "org:1", at: 0, actor: '=HYPERLINK("x")', action: "a.b", target: "t,1", detail: { n: 1 }, ip: null, source: "org" }]);
    expect(csv.split("\r\n")[1]).toBe('"1970-01-01T00:00:00.000Z","\'=HYPERLINK(""x"")","a.b","t,1","","org","{""n"":1}"');
  });
});

describe("Personal edition is unchanged", () => {
  test("no org routes, and API tokens aren't accepted", async () => {
    const home = tempHome();
    const inst = await testInstance({ workers: 1 });
    try {
      // Personal: the person at this computer, no sign-in. The org routes don't exist.
      const meta = await inst.app.request("/api/meta", { headers: { ...HOST, authorization: "Bearer corev_0123456789ab_abcdefghijklmnopqrstuvwxyz" } });
      expect(((await meta.json()) as any).me).toBeNull();
      const r = await inst.app.request("/api/instance/orgs", { headers: HOST });
      expect(r.headers.get("content-type") ?? "").not.toContain("application/json");
    } finally {
      await inst.close();
      home.done();
    }
  });
});
