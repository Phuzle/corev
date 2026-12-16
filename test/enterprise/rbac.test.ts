import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { hostMember, installHostHook, refreshHostMembers } from "../../src/auth/hosts";
import { hostMembers } from "../../src/auth/members";
import { type Actor, PERSONAL_ACTOR, ROLE_PERMS } from "../../src/auth/rbac";
import { allowed, checkCustomAgents, checkModel, currentWho, grantedConnectors, grantedGroup, requireOn, runAs, SYSTEM_ACTOR, withWho } from "../../src/auth/worker";
import { enterpriseAuth } from "../../src/enterprise/auth";
import { TRIGGER_DEFAULTS } from "../../src/shared/triggers";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { decide } from "../../src/triggers/engine";
import { clearTenant, setTenant } from "../../src/worker/context";
import { tempHome } from "../helpers";
import { enterpriseOnly, isEnterprise, seedMember, seedTeam, seedUser } from "./enterprise";
import { sqlRun } from "../db";

// setTenant makes this process look like a worker; later suites in the same run must not.
afterAll(clearTenant);

// Enterprise permission rules below the HTTP layer: the worker's actor context, team
// grants and budgets as main computes them, and comment commands mapped to members.

enterpriseOnly(import.meta.path);

if (isEnterprise)
  describe("Enterprise RBAC", () => {
    let home: ReturnType<typeof tempHome>;
    let control: ControlStore;
    let store: TenantStore;
    const T = "acme";
    const audits: any[] = [];
    const member = (role: keyof typeof ROLE_PERMS, extra: Partial<Actor> = {}): Actor => ({ kind: "user", id: "u1", name: "a@b.c", role, perms: [...ROLE_PERMS[role]], ...extra });

    beforeAll(async () => {
      home = tempHome("corev-rbac-");
      control = await ControlStore.open();
      await sqlRun(control, "INSERT INTO tenants (id, name, created_at, wrapped_key, host_credentials, position) VALUES (?, ?, ?, ?, 0, 0)", T, "Acme", Date.now(), "x");
      await seedUser(control, { id: "u_ann", email: "ann@acme.test" });
      await seedUser(control, { id: "u_ben", email: "ben@acme.test" });
      await seedUser(control, { id: "u_own", email: "own@acme.test" });
      await seedMember(control, T, "u_ann", "reviewer", { budget: { daily_tokens: 5000 } });
      await seedMember(control, T, "u_ben", "viewer");
      await seedMember(control, T, "u_own", "owner");
      await seedTeam(control, T, "t_web", "Web", { repos: ["github:acme/web*"], groups: ["quick", "standard"], connectors: ["anthropic"], budget: { reviews_per_day: 10 } }, ["u_ann", "u_own"]);
      await seedTeam(control, T, "t_api", "API", { repos: ["github:acme/api"], groups: null, connectors: ["anthropic", "openai"] }, ["u_ann"]);
      const now = Date.now();
      for (const [p, s, uid, login] of [["github", "1", "u_ann", "Ann-GH"], ["gitlab:gitlab.acme.test", "2", "u_ann", "ann"], ["github", "3", "u_ben", "benny"]] as const) {
        await sqlRun(control, "INSERT INTO identities (provider, subject, user_id, login, created_at) VALUES (?, ?, ?, ?, ?)", p, s, uid, login, now);
      }
      // A worker context good enough for the comment-command hook: main answers from this control.db.
      store = new TenantStore(T, randomBytes(32));
      (store as any).audit = async (e: any) => void audits.push(e);
      setTenant({
        id: T,
        store,
        hostCredentials: false,
        main: { call: async (m: string) => (m === "members.hosts" ? await hostMembers(control, T) : m === "policy.upper" ? [] : { ok: true }) } as any,
        emit: () => {},
        setBusy: () => {},
      });
    });
    afterAll(() => {
      store.close();
      control.close();
      home.done();
    });

    test("main: a member's teams come in name order with the union of their grants, and budgets", async () => {
      const a = (await enterpriseAuth(control).inTenant({ kind: "user", id: "u_ann", name: "ann", perms: [] }, T))!;
      expect(a.role).toBe("reviewer");
      expect(a.teams).toEqual(["t_api", "t_web"]);
      expect(a.repos?.sort()).toEqual(["github:acme/api", "github:acme/web*"]);
      // API allows every group, so groups aren't limited; connectors are the union.
      expect(a.grants).toEqual({ connectors: ["anthropic", "openai"] });
      expect(a.budgets).toEqual([
        { scope: "team", id: "t_web", name: "Web", daily_tokens: null, monthly_cost_usd: null, reviews_per_day: 10, members: expect.arrayContaining(["u_ann", "u_own"]) },
        { scope: "member", id: "u_ann", name: "you", daily_tokens: 5000, monthly_cost_usd: null, reviews_per_day: null, members: ["u_ann"] },
      ]);
      // Owners aren't limited by grants or repos, but their team's budget counts them.
      const o = (await enterpriseAuth(control).inTenant({ kind: "user", id: "u_own", name: "own", perms: [] }, T))!;
      expect(o.repos).toBeUndefined();
      expect(o.grants).toBeUndefined();
      expect(o.budgets?.map((b) => b.id)).toEqual(["t_web"]);
    });

    test("worker: no actor is refused, the personal actor and corev itself are not", () => {
      expect(() => runAs(null, () => requireOn("review.view", "github:acme/web"))).toThrow("sign in first");
      expect(runAs(PERSONAL_ACTOR, () => allowed("review.run", "github:x/y"))).toBe(true);
      expect(runAs(SYSTEM_ACTOR, () => allowed("review.autopost", "github:x/y"))).toBe(true);
      // Outside any call: the worker's own timers act as corev.
      expect(currentWho()).toBe(SYSTEM_ACTOR);
      const r = member("reviewer", { repos: ["github:acme/*"] });
      expect(runAs(r, () => allowed("review.run", "github:acme/web"))).toBe(true);
      expect(() => runAs(r, () => requireOn("review.run", "github:other/web"))).toThrow("isn't in your teams' repos");
      expect(() => runAs(r, () => requireOn("review.autopost", "github:acme/web"))).toThrow("review.autopost");
    });

    test("worker: handlers run as the `who` their params carry", async () => {
      const h = withWho({ me: () => currentWho()?.id ?? "nobody" });
      expect(await h.me!({ who: member("viewer") })).toBe("u1");
      expect(await h.me!({})).toBe("nobody");
      expect(await h.me!({ who: { id: 1 } })).toBe("nobody");
    });

    test("worker: grants limit groups, custom agent sets and connectors", () => {
      const r = member("reviewer", { grants: { groups: ["quick"], connectors: ["anthropic"] } });
      runAs(r, () => {
        expect(grantedGroup(undefined, "quick")).toBeUndefined();
        expect(grantedGroup(undefined, "deep")).toBe("quick");
        expect(() => grantedGroup("deep", "quick")).toThrow("deep agent group");
        expect(() => checkCustomAgents(["security"])).toThrow("pick one");
        expect(() => checkModel("openai/gpt-x")).toThrow("openai connector");
        checkModel("anthropic/claude-fable-5-2");
        expect(grantedConnectors([])).toEqual(["anthropic"]);
        expect(grantedConnectors(["openai"])).toEqual(["\u0000none"]);
      });
      // No grants: whatever was asked.
      runAs(member("reviewer"), () => {
        expect(grantedGroup("deep", "quick")).toBe("deep");
        expect(grantedConnectors(["openai"])).toEqual(["openai"]);
      });
    });

    test("comment commands: a host login maps to a member through their sign-in identity", async () => {
      installHostHook();
      await refreshHostMembers(true);
      expect(hostMember({ provider: "github", login: "ann-gh" })?.id).toBe("u_ann");
      expect(hostMember({ provider: "gitlab", login: "@ann" })?.id).toBe("u_ann");
      const cfg = { ...TRIGGER_DEFAULTS, comment: true };
      const ev = (author: string) => ({ kind: "pr.comment" as const, ref: "github.com/acme/web#4", comment: { body: "@corev review quick", author } });
      const ctx = { provider: "github" as const, allow: ["github:mallory"], self: "corev-bot", repo: "github:acme/web" };

      const ok = decide(cfg, ev("Ann-GH"), ctx);
      expect(ok).toMatchObject({ start: true, options: { group: "quick", by: { provider: "github", login: "Ann-GH" } } });
      // Not a member: refused even when the old allowlist names them, and logged.
      const stranger = decide(cfg, ev("mallory"), ctx);
      expect(stranger).toMatchObject({ start: false, outcome: "denied" });
      expect(audits.at(-1)).toMatchObject({ actor: "github:mallory", action: "trigger.command_refused", target: "github:acme/web" });
      // A member who may not run reviews (viewer), and a member outside the repo's teams.
      expect(decide(cfg, ev("benny"), ctx)).toMatchObject({ start: false, outcome: "denied" });
      expect(audits.at(-1).detail.reason).toContain("may not run reviews");
      expect(decide(cfg, ev("Ann-GH"), { ...ctx, repo: "github:acme/billing" })).toMatchObject({ start: false, outcome: "denied" });
    });

    test("comment commands: a removed member stops matching after a refresh", async () => {
      await sqlRun(control, "DELETE FROM memberships WHERE tenant = ? AND user_id = ?", T, "u_ben");
      await refreshHostMembers(true);
      expect(hostMember({ provider: "github", login: "benny" })).toBeNull();
    });
  });
