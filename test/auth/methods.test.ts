import { describe, expect, test } from "bun:test";
import { METHOD_PERMS } from "../../src/auth/methods";
import { can, canonicalRepo, PERMS, PERSONAL_ACTOR, repoMatches, requirePerm, ROLE_PERMS, type Actor } from "../../src/auth/rbac";
import { join } from "node:path";
import { tempHome } from "../helpers";

describe("method permissions", () => {
  test("every worker method has a rule, and every rule is a known permission", () => {
    const home = tempHome();
    try {
      const r = Bun.spawnSync([process.execPath, join(import.meta.dir, "list-methods.ts")], { env: { ...process.env, COREV_HOME: home.dir }, stderr: "pipe" });
      expect(r.exitCode).toBe(0);
      const names = r.stdout.toString().trim().split("\n").filter(Boolean);
      expect(names.length).toBeGreaterThan(50);
      expect(names.filter((m) => !(m in METHOD_PERMS))).toEqual([]);
    } finally {
      home.done();
    }
    for (const r of Object.values(METHOD_PERMS)) expect(["member", "webhook", ...PERMS]).toContain(r);
  });
});

describe("rbac", () => {
  const member = (role: keyof typeof ROLE_PERMS, repos?: string[]): Actor => ({ kind: "user", id: "u1", name: "a@b.c", role, perms: [...ROLE_PERMS[role]], repos });

  test("roles nest: each role has everything the one below it has", () => {
    const order = ["viewer", "reviewer", "maintainer", "admin", "owner"] as const;
    for (let i = 1; i < order.length; i++) for (const p of ROLE_PERMS[order[i - 1]!]) expect(ROLE_PERMS[order[i]!]).toContain(p);
  });

  test("the personal actor can do everything", () => {
    for (const p of PERMS) expect(can(PERSONAL_ACTOR, p, "github:any/repo")).toBe(true);
  });

  test("a viewer can't run reviews; a reviewer can't manage agents", () => {
    expect(can(member("viewer"), "review.run")).toBe(false);
    expect(can(member("reviewer"), "review.run")).toBe(true);
    expect(can(member("reviewer"), "agents.manage")).toBe(false);
  });

  test("team repo scopes limit repo-scoped checks", () => {
    const a = member("reviewer", ["github:acme/*", "gitlab:acme/**"]);
    expect(can(a, "review.run", "github:acme/web")).toBe(true);
    expect(can(a, "review.run", "github:other/web")).toBe(false);
    expect(can(a, "review.run", "gitlab:acme/sub/proj")).toBe(true);
    expect(() => requirePerm(a, "review.run", "github:other/web")).toThrow("isn't in your teams' repos");
    expect(() => requirePerm(null, "review.view")).toThrow("sign in first");
  });

  test("globs: * stays in a segment, ** crosses, matching ignores case", () => {
    expect(repoMatches("github:acme/*", "github:acme/a/b")).toBe(false);
    expect(repoMatches("github:acme/**", "github:acme/a/b")).toBe(true);
    expect(repoMatches("github:Acme/Web", "github:acme/web")).toBe(true);
  });
});

describe("local repo keys", () => {
  test("a folder written another way (here, through a symlink) still matches the team's pattern", () => {
    const { mkdtempSync, rmdirSync, rmSync, symlinkSync, unlinkSync } = require("node:fs") as typeof import("node:fs");
    const { tmpdir } = require("node:os") as typeof import("node:os");
    const { join } = require("node:path") as typeof import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "corev-canon-"));
    const link = `${dir}-link`;
    try {
      symlinkSync(dir, link, "junction");
      const a: Actor = { kind: "user", id: "u", name: "n", role: "reviewer", perms: [...ROLE_PERMS.reviewer], repos: [`local:${link}`] };
      expect(can(a, "review.run", `local:${dir}`)).toBe(true);
      expect(can(a, "review.run", `local:${join(tmpdir(), "corev-not-there")}`)).toBe(false);
      expect(canonicalRepo("github:Acme/Web")).toBe("github:Acme/Web");
    } finally {
      // A junction on Windows is removed as a folder; a symlink elsewhere as a file. Never the target.
      try {
        unlinkSync(link);
      } catch {
        rmdirSync(link);
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
