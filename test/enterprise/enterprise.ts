import { expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { relative } from "node:path";
import { EDITION } from "../../src/edition";
import type { ControlStore } from "../../src/store/control";

// Enterprise tests run in their own `bun test` process with COREV_BUILD_EDITION=enterprise
// (the edition is fixed when src/edition.ts loads). Run under Personal, a test file with
// `enterpriseOnly(import.meta.path)` becomes one test that runs it that way.

export const isEnterprise = EDITION === "enterprise";

export function enterpriseOnly(file: string) {
  if (isEnterprise) return;
  test(`${relative(process.cwd(), file)} (Enterprise edition)`, () => {
    const r = Bun.spawnSync([process.execPath, "test", file], {
      env: { ...process.env, COREV_BUILD_EDITION: "enterprise" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = `${r.stdout.toString()}\n${r.stderr.toString()}`;
    if (r.exitCode !== 0) console.error(out);
    expect(r.exitCode).toBe(0);
    expect(out).toMatch(/\b[1-9]\d* pass\b/);
    expect(out).toMatch(/\b0 fail\b/);
  }, 240_000);
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** A user with a signed-in session, written straight into control.db. Returns the session cookie. */
export function seedUser(control: ControlStore, u: { id: string; email: string; name?: string; admin?: boolean }): { id: string; cookie: string; token: string } {
  const now = Date.now();
  control.db.query("INSERT INTO users (id, email, name, instance_admin, created_at) VALUES (?, ?, ?, ?, ?)").run(u.id, u.email, u.name ?? u.email.split("@")[0]!, u.admin ? 1 : 0, now);
  const token = randomBytes(24).toString("base64url");
  control.db.query("INSERT INTO sessions (hash, user_id, created_at, last_seen, expires_at, method) VALUES (?, ?, ?, ?, ?, ?)").run(sha256(token), u.id, now, now, now + 86_400_000, "dev");
  return { id: u.id, cookie: `corev_sid=${token}`, token };
}

export function seedMember(control: ControlStore, tenant: string, userId: string, role: string, data: unknown = {}) {
  control.db.query("INSERT INTO memberships (tenant, user_id, role, created_at, data) VALUES (?, ?, ?, ?, ?)").run(tenant, userId, role, Date.now(), JSON.stringify(data));
}

export function seedTeam(control: ControlStore, tenant: string, id: string, name: string, data: unknown, members: string[]) {
  control.db.query("INSERT INTO teams (id, tenant, name, created_at, data) VALUES (?, ?, ?, ?, ?)").run(id, tenant, name, Date.now(), JSON.stringify(data));
  for (const m of members) control.db.query("INSERT INTO team_members (team_id, user_id) VALUES (?, ?)").run(id, m);
}

/** An org API token (format of src/enterprise/tokens.ts), stored as its hash. */
export function seedToken(control: ControlStore, tenant: string, userId: string, scopes: string[]): string {
  const id = randomBytes(8).toString("hex");
  const token = `corev_${id}_${randomBytes(24).toString("base64url")}`;
  control.db.query("INSERT INTO api_tokens (id, hash, tenant, user_id, name, scopes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, sha256(token), tenant, userId, "ci", JSON.stringify(scopes), Date.now());
  return token;
}
