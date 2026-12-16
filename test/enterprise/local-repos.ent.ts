import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterprise, type TestUser } from "./orgs-helpers";

// Enterprise: local repos are off until an instance admin lists folders for them
// (repos.local_paths), so an org member can't review any repo the server's user can read.
// Run by orgs.test.ts with COREV_BUILD_EDITION=enterprise.

describe("local repos in Enterprise", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let root: TestUser, admin: TestUser, owner: TestUser;
  let ws = "";
  let base = "";
  let allowed = "", outside = "", inside = "";

  const gitRepo = async (dir: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
    await Bun.$`git init -q ${dir} && git -C ${dir} add -A && git -C ${dir} -c user.email=t@t -c user.name=t commit -q -m init`.quiet();
  };

  beforeAll(async () => {
    e = await enterprise();
    root = await e.user("root@corp.dev", { admin: true });
    admin = await e.user("ada@acme.dev");
    owner = await e.user("olivia@acme.dev");
    ws = await e.org(root, "Acme", owner);
    await e.join(ws, admin, "admin");
    base = mkdtempSync(join(tmpdir(), "corev-local-"));
    allowed = join(base, "allowed");
    inside = join(allowed, "shop");
    outside = join(base, "secret");
    await gitRepo(inside);
    await gitRepo(outside);
  });
  afterAll(async () => {
    await e.close();
    rmSync(base, { recursive: true, force: true });
  });

  const add = (path: string) => e.req("POST", `/api/w/${ws}/local`, { as: admin, body: { path } });
  const setFolders = (value: string[] | null) => e.req("PUT", "/api/instance/policy/repos.local_paths", { as: root, body: { value } });

  test("off by default, with the same answer whether the path exists or not", async () => {
    const a = await add(outside);
    const b = await add(join(base, "nothing-here"));
    expect(a.status).toBe(403);
    expect(a.body.error).toContain("local repos are off on this server");
    expect(b.body.error).toBe(a.body.error);
  });

  test("an instance admin allows a folder: repos under it can be added, others can't", async () => {
    expect((await setFolders([allowed])).status).toBe(200);
    expect((await add(inside)).status).toBe(200);
    const r = await add(outside);
    expect(r.status).toBe(403);
    expect(r.body.error).toContain("isn't under a folder this server allows");
    // `..` and symlinks resolve before the check.
    expect((await add(join(allowed, "..", "secret"))).status).toBe(403);
    if (process.platform !== "win32") {
      symlinkSync(outside, join(allowed, "link"));
      expect((await add(join(allowed, "link"))).status).toBe(403);
    }
  });

  test("a repo put on the list some other way still can't be reviewed outside the folders", async () => {
    // Settings can carry local_repos; reviews check the folders again.
    expect((await e.req("PATCH", `/api/w/${ws}`, { as: owner, body: { local_repos: [inside, outside] } })).status).toBe(200);
    expect((await e.req("POST", `/api/w/${ws}/preview`, { as: admin, body: { ref: `local:${inside}::uncommitted` } })).status).not.toBe(403);
    const r = await e.req("POST", `/api/w/${ws}/preview`, { as: admin, body: { ref: `local:${outside}::uncommitted` } });
    expect(r.status).toBe(403);
    // And once the instance turns them off again, none can.
    await setFolders(null);
    expect((await e.req("POST", `/api/w/${ws}/preview`, { as: admin, body: { ref: `local:${inside}::uncommitted` } })).status).toBe(403);
  });
});
