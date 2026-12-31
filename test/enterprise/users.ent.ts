import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { runAdminCli } from "../../src/enterprise/admin-cli";
import { hostMembers } from "../../src/enterprise/host-members";
import { changeUser } from "../../src/enterprise/instance/users";
import { checkSetupToken, consumeSetupToken, issueSetupToken } from "../../src/enterprise/signin/setup";
import { chatMember } from "../../src/integrations/chat/main";
import { paths } from "../../src/paths";
import type { InstanceUser } from "../../src/shared/orgs";
import { sqlAll, sqlGet, sqlRun } from "../db";
import { HOST } from "../helpers";
import { rpc } from "../integrations/mcp-helpers";
import { enterprise, type TestUser } from "./orgs-helpers";

// Instance → Users: who may change what, the last admin, and what turning an account off ends.
// Run by orgs.test.ts with COREV_BUILD_EDITION=enterprise. Sign-in methods are in signin.ent.ts.

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

let e: Awaited<ReturnType<typeof enterprise>>;
let root: TestUser;
let ws = "";
let other = "";

const put = (as: TestUser, id: string, body: unknown) => e.req("PUT", `/api/instance/users/${id}`, { as, body });
const list = async (): Promise<InstanceUser[]> => (await e.req("GET", "/api/instance/users", { as: root })).body;
const one = async (u: TestUser) => (await list()).find((x) => x.id === u.id)!;
const instanceLog = async (target: string) =>
  ((await sqlAll(e.inst.control, "SELECT actor, action, detail FROM audit WHERE tenant IS NULL AND target = ? ORDER BY id", target)) as { actor: string; action: string; detail: string }[]).map((r) => ({ ...r, detail: JSON.parse(r.detail) }));
const flags = async (id: string) => (await sqlGet(e.inst.control, "SELECT instance_admin, disabled FROM users WHERE id = ?", id)) as { instance_admin: number; disabled: number };
const mcp = (token: string) => rpc(e.inst.app, "tools/list", {}, { token });

/** What a connected MCP app holds: an access and a refresh token, stored as the OAuth flow stores them. */
async function connectApp(u: TestUser, tenant: string) {
  const access = `corevmcp_at_${randomBytes(24).toString("base64url")}`;
  const refresh = `corevmcp_rt_${randomBytes(24).toString("base64url")}`;
  const now = Date.now();
  const family = randomBytes(4).toString("hex");
  await sqlRun(e.inst.control, "INSERT INTO oauth_clients (id, data, created_at) VALUES (?, ?, ?)", family, JSON.stringify({ client_name: "Editor", redirect_uris: ["http://127.0.0.1/cb"], grant_types: [], created_ip: null }), now);
  for (const [kind, token] of [["access", access], ["refresh", refresh]] as const)
    await sqlRun(
      e.inst.control,
      "INSERT INTO oauth_grants (hash, kind, client_id, tenant, user_id, scopes, created_at, expires_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      sha256(token), kind, family, tenant, u.id, JSON.stringify(["mcp.use", "review.view"]), now, now + 3_600_000, JSON.stringify({ family }),
    );
  return { access, refresh, client: family };
}

const apiToken = async (as: TestUser, org: string) => {
  const r = await e.req("POST", `/api/w/${org}/tokens`, { as, body: { name: "ci", scopes: ["review.view", "mcp.use"] } });
  expect(r.status).toBe(201);
  return r.body.token as string;
};

const identity = (u: TestUser, provider: string, subject: string, login: string | null, data = {}) =>
  sqlRun(e.inst.control, "INSERT INTO identities (provider, subject, user_id, email, login, created_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)", provider, subject, u.id, u.email, login, Date.now(), JSON.stringify(data));

beforeAll(async () => {
  e = await enterprise();
  root = await e.user("root@corp.dev", { admin: true, name: "Root" });
  const owner = await e.user("olivia@acme.dev");
  ws = await e.org(root, "Acme", owner);
  other = await e.org(root, "Other", owner);
});
afterAll(() => e.close());

describe("who may use it", () => {
  test("instance admins only: not a member, not an owner, not an API token, not signed out", async () => {
    const u = await e.user("may@acme.dev");
    await e.join(ws, u, "owner");
    const bearer = await apiToken(u, ws);
    for (const opts of [{ as: u }, { bearer }]) {
      expect((await e.req("GET", "/api/instance/users", opts)).status).toBe(403);
      expect((await e.req("PUT", `/api/instance/users/${u.id}`, { ...opts, body: { instance_admin: true } })).status).toBe(403);
    }
    expect((await e.req("GET", "/api/instance/users")).status).toBe(401);
    expect((await e.req("PUT", `/api/instance/users/${u.id}`, { body: { instance_admin: true } })).status).toBe(401);
    expect((await flags(u.id)).instance_admin).toBe(0);
    // A token an instance admin made is an organization's: it doesn't reach the instance either.
    await e.join(ws, root, "admin");
    expect((await e.req("GET", "/api/instance/users", { bearer: await apiToken(root, ws) })).status).toBe(403);
  });

  test("the list: orgs, sign-in methods without chat links, tokens and last sign-in", async () => {
    const u = await e.user("lina@acme.dev", { name: "Lina" });
    await e.join(ws, u, "reviewer");
    await e.join(other, u, "viewer");
    await identity(u, "github", "77", "lina");
    await identity(u, "discord", "9001", null, { via: "chat-link" });
    await apiToken(u, ws);
    await connectApp(u, other);
    const r = await one(u);
    expect(r).toMatchObject({ name: "Lina", email: "lina@acme.dev", instance_admin: false, disabled: false, signed_in_at: null, tokens: 1, apps: 1 });
    expect(r.identities).toEqual([{ provider: "github", name: "GitHub", brand: "github", login: "lina" }]);
    expect(r.orgs.map((o) => o.name)).toEqual(["Acme", "Other"]);
    // Nothing secret, and nothing the page doesn't show.
    expect(Object.keys(r).sort()).toEqual(["apps", "avatar", "created_at", "disabled", "email", "id", "identities", "instance_admin", "name", "orgs", "signed_in_at", "tokens"]);
  });

  test("bad input is refused", async () => {
    const u = await e.user("bad@acme.dev");
    expect((await put(root, u.id, {})).body.error).toBe("nothing to change");
    expect((await put(root, u.id, { instance_admin: "yes" })).status).toBe(400);
    expect((await put(root, u.id, { disabled: 1 })).status).toBe(400);
    expect((await put(root, u.id, null)).status).toBe(400);
    expect((await put(root, "u_nobody", { disabled: true })).status).toBe(404);
    expect(await flags(u.id)).toEqual({ instance_admin: 0, disabled: 0 });
  });
});

describe("instance admins", () => {
  test("make and remove one; both are in the instance log with who, whom and what", async () => {
    const u = await e.user("nora@acme.dev");
    expect((await put(root, u.id, { instance_admin: true })).body).toMatchObject({ id: u.id, instance_admin: true });
    expect((await e.req("GET", "/api/instance/users", { as: u })).status).toBe(200);
    expect((await put(u, u.id, { instance_admin: false })).body.instance_admin).toBe(false);
    expect((await e.req("GET", "/api/instance/users", { as: u })).status).toBe(403);
    // Again changes nothing and logs nothing.
    expect((await put(root, u.id, { instance_admin: false })).status).toBe(200);
    expect(await instanceLog(u.email)).toEqual([
      { actor: root.email, action: "instance.admin_added", detail: { user: u.id } },
      { actor: u.email, action: "instance.admin_removed", detail: { user: u.id } },
    ]);
  });

  test("the last active admin stays: not removed, not turned off, by themselves or by leaving a turned-off one", async () => {
    let r = await put(root, root.id, { instance_admin: false });
    expect(r.status).toBe(409);
    expect(r.body.error).toContain("the only admin");
    r = await put(root, root.id, { disabled: true });
    expect(r.status).toBe(403);
    expect(r.body.error).toContain("your own account");
    // An admin whose account is off doesn't count.
    const u = await e.user("off-admin@acme.dev", { admin: true });
    expect((await put(root, u.id, { disabled: true })).status).toBe(200);
    expect((await put(root, root.id, { instance_admin: false })).status).toBe(409);
    expect(await flags(root.id)).toEqual({ instance_admin: 1, disabled: 0 });
    // Nor can a turned-off account be made one, until it's turned on.
    const v = await e.user("off@acme.dev");
    await put(root, v.id, { disabled: true });
    r = await put(root, v.id, { instance_admin: true });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain("turn the account on first");
    expect((await put(root, v.id, { instance_admin: true, disabled: false })).body).toMatchObject({ instance_admin: true, disabled: false });
    for (const x of [u, v]) await put(root, x.id, { instance_admin: false });
  });

  for (const [what, body] of [["remove", { instance_admin: false }], ["turn off", { disabled: true }]] as const) {
    test(`two admins ${what} each other at the same moment: one of them stays`, async () => {
      // Only these two are admins while it runs.
      await sqlRun(e.inst.control, "UPDATE users SET instance_admin = 0 WHERE id = ?", root.id);
      try {
        for (let i = 0; i < 15; i++) {
          const a = await e.user(`a${i}-${what.length}@race.dev`, { admin: true });
          const b = await e.user(`b${i}-${what.length}@race.dev`, { admin: true });
          const [x, y] = await Promise.all([put(a, b.id, body), put(b, a.id, body)]);
          expect([x.status, y.status].filter((s) => s === 200)).toHaveLength(1);
          const left = await sqlAll(e.inst.control, "SELECT id FROM users WHERE instance_admin = 1 AND disabled = 0");
          expect(left).toHaveLength(1);
          await sqlRun(e.inst.control, "UPDATE users SET instance_admin = 0 WHERE id IN (?, ?)", a.id, b.id);
        }
      } finally {
        await sqlRun(e.inst.control, "UPDATE users SET instance_admin = 1 WHERE id = ?", root.id);
      }
    }, 30_000);
  }

  test("the second change starting at any point of the first one: still one stays", async () => {
    await sqlRun(e.inst.control, "UPDATE users SET instance_admin = 0 WHERE id = ?", root.id);
    try {
      const as = (u: TestUser) => ({ kind: "user" as const, id: u.id, name: u.email, email: u.email, instance_admin: true, perms: [] });
      for (let i = 0; i < 40; i++) {
        const a = await e.user(`p${i}@race.dev`, { admin: true });
        const b = await e.user(`q${i}@race.dev`, { admin: true });
        const first = changeUser(e.inst.control, as(a), b.id, { instance_admin: false }, null);
        for (let k = 0; k < i; k++) await Promise.resolve();
        const got = await Promise.all([first, changeUser(e.inst.control, as(b), a.id, { instance_admin: false }, null)]);
        expect(got.filter((r) => r.ok)).toHaveLength(1);
        expect((await flags(a.id)).instance_admin + (await flags(b.id)).instance_admin).toBe(1);
        await sqlRun(e.inst.control, "UPDATE users SET instance_admin = 0 WHERE id IN (?, ?)", a.id, b.id);
      }
    } finally {
      await sqlRun(e.inst.control, "UPDATE users SET instance_admin = 1 WHERE id = ?", root.id);
    }
  }, 30_000);

  test("several admins all stepping down at once: the last one is refused", async () => {
    await sqlRun(e.inst.control, "UPDATE users SET instance_admin = 0 WHERE id = ?", root.id);
    try {
      const all = await Promise.all([1, 2, 3, 4, 5].map((n) => e.user(`down${n}@race.dev`, { admin: true })));
      const got = await Promise.all(all.map((u) => put(u, u.id, { instance_admin: false })));
      expect(got.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 409]);
      for (const u of all) await sqlRun(e.inst.control, "UPDATE users SET instance_admin = 0 WHERE id = ?", u.id);
    } finally {
      await sqlRun(e.inst.control, "UPDATE users SET instance_admin = 1 WHERE id = ?", root.id);
    }
  });
});

describe("turning an account off", () => {
  test("ends sessions, API tokens in every org, MCP apps, chat and comment commands; memberships stay", async () => {
    const u = await e.user("tara@acme.dev", { name: "Tara" });
    await e.join(ws, u, "maintainer");
    await e.join(other, u, "reviewer");
    const laptop = { ...u, cookie: await e.session(u.id) };
    await identity(u, "github", "501", "tara");
    await identity(u, "slack", "T0:U501", null, { via: "chat-link" });
    const tokens = [await apiToken(u, ws), await apiToken(u, other)];
    const app = await connectApp(u, ws);
    const bot = { provider: "slack", team: "T0", id: "U501", email: u.email, email_verified: true, match_email: true };

    // Everything works before.
    for (const as of [u, laptop]) expect((await e.req("GET", `/api/w/${ws}/access`, { as })).status).toBe(200);
    expect((await e.req("GET", `/api/w/${ws}/access`, { bearer: tokens[0] })).status).toBe(200);
    expect((await mcp(app.access)).status).toBe(200);
    expect((await mcp(tokens[1]!)).status).toBe(200);
    expect((await chatMember(e.inst.control, ws, bot)).who?.id).toBe(u.id);
    expect((await hostMembers(e.inst.control, ws)).some((m) => m.login === "tara")).toBe(true);
    const live = await e.inst.app.request(`/api/w/${ws}/events`, { headers: { ...HOST, cookie: u.cookie } });
    const ended = (async () => {
      let text = "";
      for await (const x of live.body as unknown as AsyncIterable<Uint8Array>) text += new TextDecoder().decode(x);
      return text;
    })();

    const r = await put(root, u.id, { disabled: true });
    expect(r.body).toMatchObject({ disabled: true, tokens: 0, apps: 0, orgs: [{ name: "Acme" }, { name: "Other" }] });

    const dead = async () => {
      for (const as of [u, laptop]) expect((await e.req("GET", `/api/w/${ws}/access`, { as })).status).toBe(401);
      expect((await e.req("GET", `/api/w/${ws}/access`, { bearer: tokens[0] })).status).toBe(401);
      expect((await e.req("GET", `/api/w/${other}/access`, { bearer: tokens[1] })).status).toBe(401);
      expect((await mcp(tokens[1]!)).status).toBe(401);
      expect((await mcp(app.access)).status).toBe(401);
      const again = await e.inst.app.request("/oauth/token", { method: "POST", headers: { ...HOST, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: app.refresh, client_id: app.client }) });
      expect(again.status).toBe(400);
    };
    await dead();
    // The chat account doesn't act as them, not even through their matching email.
    expect((await chatMember(e.inst.control, ws, bot)).who).toBeNull();
    expect((await chatMember(e.inst.control, ws, { ...bot, id: "U999" })).who).toBeNull();
    expect((await hostMembers(e.inst.control, ws)).some((m) => m.login === "tara")).toBe(false);
    // The open live update stream closed by itself.
    expect(await Promise.race([ended, Bun.sleep(3000).then(() => "still open")])).not.toBe("still open");

    // Who, whom and what; and each org's own log shows its token go.
    expect((await instanceLog(u.email)).at(-1)).toEqual({ actor: root.email, action: "user.turned_off", detail: { user: u.id, sessions: 2, tokens: 2, apps: 1 } });
    for (const org of [ws, other]) expect((await e.audit(org)).filter((x) => x.action === "token.revoked" && x.actor === root.email && x.detail?.includes(u.email))).toHaveLength(1);

    // On again: sign-in and memberships are back, nothing that was ended is.
    expect((await put(root, u.id, { disabled: false })).body).toMatchObject({ disabled: false, tokens: 0, apps: 0 });
    await dead();
    const back = { ...u, cookie: await e.session(u.id) };
    expect((await e.req("GET", `/api/w/${ws}/access`, { as: back })).body.role).toBe("maintainer");
    expect((await chatMember(e.inst.control, ws, bot)).who?.role).toBe("maintainer");
    expect((await instanceLog(u.email)).at(-1)).toEqual({ actor: root.email, action: "user.turned_on", detail: { user: u.id } });
  });

  test("a turned-off person can't accept an invite or use a session made some other way", async () => {
    const u = await e.user("ian@acme.dev");
    const link = await e.req("POST", `/api/w/${ws}/invites/links`, { as: root, body: { role: "viewer" } });
    const url = link.status < 300 ? (link.body.url as string) : "";
    expect(url).toContain("/invite/");
    await put(root, u.id, { disabled: true });
    const stale = { ...u, cookie: await e.session(u.id) };
    expect((await e.req("POST", `/api/invite/${url.split("/invite/")[1]}/accept`, { as: stale })).status).toBe(401);
    expect(await sqlAll(e.inst.control, "SELECT 1 AS n FROM memberships WHERE user_id = ?", u.id)).toHaveLength(0);
  });

  test("a token or invite made in the same moment doesn't outlive it", async () => {
    for (let i = 0; i < 10; i++) {
      const u = await e.user(`busy${i}@acme.dev`);
      await e.join(ws, u, "admin");
      const make = () => e.req("POST", `/api/w/${ws}/tokens`, { as: u, body: { name: "late", scopes: ["review.view"] } });
      const [a, off, b, c] = await Promise.all([make(), put(root, u.id, { disabled: true }), make(), make()]);
      expect(off.status).toBe(200);
      for (const r of [a, b, c]) {
        if (r.status !== 201) expect(r.status).toBe(401);
      }
      expect(await sqlAll(e.inst.control, "SELECT id FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL", u.id)).toHaveLength(0);
    }
  });
});

describe("corev-enterprise admin reset", () => {
  const run = async (...argv: string[]) => {
    const out: string[] = [];
    const log = spyOn(console, "log").mockImplementation((...a) => void out.push(a.join(" ")));
    const err = spyOn(console, "error").mockImplementation((...a) => void out.push(a.join(" ")));
    try {
      return { code: await runAdminCli(argv), out: out.join("\n") };
    } finally {
      log.mockRestore();
      err.mockRestore();
    }
  };
  const tokenIn = (text: string) => /\/setup\/([\w-]+)/.exec(text)![1]!;

  test("prints a one-time link, also in the 0600 file; whoever uses it becomes an admin next to the others", async () => {
    const r = await run("reset", "--port=4999");
    expect(r.code).toBe(0);
    expect(r.out).toContain("http://corev.localhost:4999/setup/");
    const token = tokenIn(r.out);
    expect(readFileSync(paths.setupLink, "utf8")).toContain(token);
    if (process.platform !== "win32") expect(statSync(paths.setupLink).mode & 0o777).toBe(0o600);
    // Only the hash is stored, and the log says it happened but not the link.
    expect(JSON.stringify(await sqlAll(e.inst.control, "SELECT * FROM settings"))).not.toContain(token);
    const [row] = await sqlAll(e.inst.control, "SELECT * FROM audit WHERE action = 'instance.admin_reset'");
    expect(row).toMatchObject({ actor: "cli", tenant: null });
    expect(JSON.stringify(row)).not.toContain(token);

    // The running server takes it although it has an admin, and a restart keeps it.
    expect((await e.req("GET", `/api/auth/setup?token=${token}`)).body).toEqual({ needed: false, valid: true });
    expect(await issueSetupToken(e.inst.control)).toBeNull();
    expect(await checkSetupToken(e.inst.control, token)).toBe(true);

    // Not for a turned-off account; that doesn't use it up.
    const off = await e.user("reset-off@acme.dev");
    await put(root, off.id, { disabled: true });
    expect(await consumeSetupToken(e.inst.control, token, off.id)).toBe(false);
    expect((await flags(off.id)).instance_admin).toBe(0);

    // Two people at once: one gets it.
    const [a, b] = [await e.user("reset-a@acme.dev"), await e.user("reset-b@acme.dev")];
    const got = await Promise.all([consumeSetupToken(e.inst.control, token, a.id), consumeSetupToken(e.inst.control, token, b.id)]);
    expect(got.filter(Boolean)).toHaveLength(1);
    expect((await flags(a.id)).instance_admin + (await flags(b.id)).instance_admin).toBe(1);
    expect((await flags(root.id)).instance_admin).toBe(1);
    expect(existsSync(paths.setupLink)).toBe(false);
    expect(await checkSetupToken(e.inst.control, token)).toBe(false);
  });

  test("a new link replaces the old one, and a link expires", async () => {
    const first = tokenIn((await run("reset")).out);
    const second = tokenIn((await run("reset")).out);
    expect(await checkSetupToken(e.inst.control, first)).toBe(false);
    expect(await checkSetupToken(e.inst.control, second)).toBe(true);
    await sqlRun(e.inst.control, "UPDATE settings SET value = ? WHERE key = 'instance.setup'", JSON.stringify({ hash: sha256(second), created_at: Date.now() - 25 * 3_600_000, reset: true }));
    expect(await checkSetupToken(e.inst.control, second)).toBe(false);
    // The next start clears it.
    await issueSetupToken(e.inst.control);
    expect(existsSync(paths.setupLink)).toBe(false);
  });

  test("no route makes such a link, and wrong use says so", async () => {
    expect(e.inst.app.routes.filter((r) => /reset/.test(r.path)).map((r) => r.path)).toEqual([]);
    expect((await run("nope")).code).toBe(2);
    expect((await run("reset", "--force")).code).toBe(2);
    expect((await run("--help")).out).toContain("admin reset");
  });
});
