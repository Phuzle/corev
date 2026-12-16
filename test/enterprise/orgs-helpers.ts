import { expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { HOST, tempHome, testInstance } from "../helpers";
import { sqlAll, sqlRun } from "../db";

// Enterprise API tests. EDITION is read once, when src/edition.ts loads, and `bun test`
// shares one module registry across files, so the Enterprise cases live in *.ent.ts files
// that a small *.test.ts runs in a child `bun test` with COREV_BUILD_EDITION=enterprise.

/** Runs `file` (beside this one) as an Enterprise test file in a child process. */
export function runEnterprise(file: string) {
  test(`enterprise: ${file}`, () => {
    const r = Bun.spawnSync([process.execPath, "test", join(import.meta.dir, file)], {
      cwd: join(import.meta.dir, "..", ".."),
      env: { ...process.env, COREV_BUILD_EDITION: "enterprise" },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (r.exitCode !== 0) console.error(r.stdout.toString(), r.stderr.toString());
    expect(r.exitCode).toBe(0);
  }, 180_000);
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export interface TestUser {
  id: string;
  email: string;
  cookie: string;
}

export type Res = { status: number; body: any; text: string; headers: Headers };

/** A full Enterprise corev on a temp home, with people who are signed in (sessions made directly). */
export async function enterprise() {
  const home = tempHome();
  const inst = await testInstance({ workers: 2 });
  let n = 0;

  /** A signed-in user (instance admin when `admin`). */
  const user = async (email: string, opts: { admin?: boolean; name?: string } = {}): Promise<TestUser> => {
    const id = `u_test${++n}`;
    const now = Date.now();
    await sqlRun(inst.control, "INSERT INTO users (id, email, name, instance_admin, created_at) VALUES (?, ?, ?, ?, ?)", id, email, opts.name ?? email.split("@")[0]!, opts.admin ? 1 : 0, now);
    return { id, email, cookie: await session(id) };
  };
  /** A session for an existing user: control.db keeps the token's SHA-256 (src/enterprise/signin/session.ts). */
  const session = async (userId: string) => {
    const token = randomBytes(24).toString("base64url");
    const now = Date.now();
    await sqlRun(inst.control, "INSERT INTO sessions (hash, user_id, created_at, last_seen, expires_at, method) VALUES (?, ?, ?, ?, ?, 'dev')", sha256(token), userId, now, now, now + 86_400_000);
    return `corev_sid=${token}`;
  };

  const req = async (method: string, path: string, opts: { as?: TestUser; bearer?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Res> => {
    const headers: Record<string, string> = { ...HOST, ...(opts.headers ?? {}) };
    if (method !== "GET") Object.assign(headers, { "x-corev": "1", "content-type": "application/json" });
    if (opts.as) headers.cookie = opts.as.cookie;
    if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
    const r = await inst.app.request(path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
    const text = await r.text();
    let body: any = text;
    try {
      body = JSON.parse(text);
    } catch {}
    return { status: r.status, body, text, headers: r.headers };
  };

  /** An org made by an instance admin, with `owner` as its first owner. */
  const org = async (admin: TestUser, name: string, owner: TestUser) => {
    const r = await req("POST", "/api/instance/orgs", { as: admin, body: { name, owner_id: owner.id } });
    expect(r.status).toBe(201);
    return r.body.id as string;
  };

  /** Puts a user in an org with a role, straight in control.db. */
  const join = async (ws: string, u: TestUser, role: string) =>
    await sqlRun(inst.control, "INSERT INTO memberships (tenant, user_id, role, created_at) VALUES (?, ?, ?, ?)", ws, u.id, role, Date.now());

  const audit = async (ws: string) => await sqlAll(inst.control, "SELECT * FROM audit WHERE tenant = ? ORDER BY id", ws) as { actor: string; action: string; target: string | null; detail: string | null }[];

  return {
    inst,
    user,
    session,
    req,
    org,
    join,
    audit,
    async close() {
      await inst.close();
      home.done();
    },
  };
}
