import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { HOST, tempHome, testInstance } from "../helpers";
import { enterpriseOnly, isEnterprise, seedMember, seedTeam, seedToken, seedUser } from "./enterprise";

/** Paths compared with forward slashes: Windows refs are stored that way. */
const slash = (p: string) => p.replace(/\\\\/g, "/").replace(/\\/g, "/");

// Isolation in the Enterprise edition, end to end through the HTTP API and real tenant
// workers: orgs can't see each other, roles limit writes, team repo scopes limit
// reviews, tokens stay within their scopes, instance routes need an instance admin,
// live updates stay in their org (and their repos), and no response carries a secret.

enterpriseOnly(import.meta.path);

if (isEnterprise)
  describe("Enterprise isolation", () => {
    let home: ReturnType<typeof tempHome>;
    let inst: Awaited<ReturnType<typeof testInstance>>;
    const MASTER = randomBytes(32).toString("base64");
    const SECRET = "ghp_" + "Q1w2E3r4T5y6U7i8O9p0A1s2D3f4G5h6J7k8";
    let A = "";
    let B = "";
    let shop = "";
    let vault = "";
    const u: Record<string, { id: string; cookie: string; token: string }> = {};
    let tokenRO = "";
    let teamId = "";
    /** Every response body, to check none carries a secret. */
    const bodies: string[] = [];

    async function req(who: string | null, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
      const headers: Record<string, string> = { ...HOST, ...extra };
      if (who && u[who]) headers.cookie = u[who].cookie;
      if (method !== "GET") Object.assign(headers, { "x-corev": "1", "content-type": "application/json" });
      const r = await inst.app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      bodies.push(text);
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: r.status, json, text };
    }
    const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

    async function waitDone(who: string, ws: string, id: string) {
      for (let i = 0; i < 400; i++) {
        const r = await req(who, "GET", `/api/w/${ws}/reviews/${id}`);
        if (r.json && !["queued", "fetching", "reviewing", "waiting_ci"].includes(r.json.state)) return r.json;
        await Bun.sleep(50);
      }
      throw new Error("review didn't finish");
    }

    function gitRepo(name: string, file: string, before: string, after: string) {
      const dir = join(home.dir, "repos", name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, file), before);
      Bun.spawnSync(["git", "init", "-q", dir]);
      Bun.spawnSync(["git", "-C", dir, "add", "-A"]);
      Bun.spawnSync(["git", "-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "init"]);
      writeFileSync(join(dir, file), after);
      return realpathSync(dir);
    }

    beforeAll(async () => {
      home = tempHome("corev-ent-");
      process.env.COREV_MASTER_KEY = MASTER;
      inst = await testInstance({ workers: 3 });
      const c = inst.control;
      u.admin = await seedUser(c, { id: "u_admin", email: "root@corp.test", admin: true });
      u.alice = await seedUser(c, { id: "u_alice", email: "alice@a.test" });
      u.vic = await seedUser(c, { id: "u_vic", email: "vic@a.test" });
      u.rita = await seedUser(c, { id: "u_rita", email: "rita@a.test" });
      u.bob = await seedUser(c, { id: "u_bob", email: "bob@b.test" });

      A = (await req("admin", "POST", "/api/workspaces", { name: "Org A" })).json.id;
      B = (await req("admin", "POST", "/api/workspaces", { name: "Org B" })).json.id;
      expect(A).toBeTruthy();
      expect(B).toBeTruthy();
      await seedMember(c, A, u.alice.id, "owner");
      await seedMember(c, A, u.vic.id, "viewer");
      await seedMember(c, A, u.rita.id, "reviewer");
      await seedMember(c, B, u.bob.id, "owner");

      // Real paths, as corev stores them (on Windows the temp folder is an 8.3 short name).
      shop = realpathSync.native(gitRepo("shop", "pay.ts", "export const pay = (c: number) => c;\n", `const KEY = "${SECRET}";\nexport const pay = (c: number) => c * 2;\n`));
      vault = realpathSync.native(gitRepo("vault", "keys.ts", "export const k = 1;\n", "export const k = 2;\n"));
      teamId = "team_web";
      await seedTeam(c, A, teamId, "Web", { repos: [`local:${shop}`], groups: ["quick"], budget: { reviews_per_day: 1 } }, [u.rita.id]);
      tokenRO = await seedToken(c, A, u.alice.id, ["review.view"]);

      // Local repos only under folders the instance allows.
      expect((await req("admin", "PUT", "/api/instance/policy/repos.local_paths", { value: [home.dir] })).status).toBe(200);
      for (const p of [shop, vault]) expect((await req("alice", "POST", `/api/w/${A}/local`, { path: p })).status).toBe(200);
      // Alice (owner) reviews both repos.
      for (const p of [vault, shop]) {
        const r = await req("alice", "POST", `/api/w/${A}/reviews`, { refs: [`local:${p}::uncommitted`], options: { group: "quick" } });
        expect(r.status).toBe(202);
        expect((await waitDone("alice", A, r.json.id)).state).toBe("done");
      }
    }, 120_000);

    afterAll(async () => {
      await inst?.close();
      home?.done();
    });

    test("nobody signed in: 401 on org routes", async () => {
      expect((await req(null, "GET", `/api/w/${A}/reviews`)).status).toBe(401);
    });

    test("a member of org A gets 404 on org B, and /api/meta lists only their orgs", async () => {
      expect((await req("alice", "GET", `/api/w/${A}/reviews`)).status).toBe(200);
      for (const p of ["", "/reviews", "/policy", "/events", "/agents", "/connectors", "/audit", "/teams", "/access"]) {
        expect((await req("alice", "GET", `/api/w/${B}${p}`)).status).toBe(404);
      }
      expect((await req("alice", "PUT", `/api/w/${B}/policy`, { layer: "tenant", key: "review.effort", value: "low" })).status).toBe(404);
      const meta = (await req("alice", "GET", "/api/meta")).json;
      expect(meta.workspaces.map((w: any) => w.id)).toEqual([A]);
      expect(meta.config_dir).toBeNull();
      expect((await req("bob", "GET", `/api/w/${A}/reviews`)).status).toBe(404);
    });

    test("a viewer can read but every write is 403", async () => {
      expect((await req("vic", "GET", `/api/w/${A}/reviews`)).status).toBe(200);
      const writes: [string, string, unknown][] = [
        ["POST", `/api/w/${A}/reviews`, { refs: [`local:${shop}::uncommitted`] }],
        ["POST", `/api/w/${A}/reviews/estimate`, { refs: [`local:${shop}::uncommitted`] }],
        ["POST", `/api/w/${A}/preview`, { ref: `local:${shop}::uncommitted` }],
        ["PUT", `/api/w/${A}/policy`, { layer: "tenant", key: "review.effort", value: "low" }],
        ["PATCH", `/api/w/${A}`, { name: "x" }],
        ["DELETE", `/api/w/${A}`, undefined],
        ["PUT", `/api/w/${A}/agents/x`, { name: "x" }],
        ["PUT", `/api/w/${A}/connectors/x`, { kind: "mock" }],
        ["PUT", `/api/w/${A}/triggers`, { provider: "github", repo: "acme/web", config: {} }],
        ["POST", `/api/w/${A}/local`, { path: shop }],
        ["POST", `/api/w/${A}/memory/entries`, { text: "x" }],
      ];
      for (const [m, p, b] of writes) {
        const r = await req("vic", m, p, b);
        expect([m, p, r.status]).toEqual([m, p, 403]);
      }
    });

    test("a reviewer sees and runs only their team's repos", async () => {
      const list = (await req("rita", "GET", `/api/w/${A}/reviews`)).json as any[];
      expect(list.length).toBe(1);
      expect(slash(list[0].refs[0])).toContain(slash(shop));
      const all = (await req("alice", "GET", `/api/w/${A}/reviews`)).json as any[];
      expect(all.length).toBe(2);
      const hidden = all.find((r: any) => slash(r.refs[0]).includes(slash(vault)));
      expect((await req("rita", "GET", `/api/w/${A}/reviews/${hidden.id}`)).status).toBe(404);
      expect((await req("rita", "GET", `/api/w/${A}/reviews/${hidden.id}/markdown`)).status).toBe(404);

      // Outside the team's repos: refused before anything is fetched.
      for (const [p, b] of [
        [`/api/w/${A}/reviews`, { refs: [`local:${vault}::uncommitted`], options: { group: "quick" } }],
        [`/api/w/${A}/reviews`, { refs: [`local:${shop}::uncommitted`, `local:${vault}::uncommitted`], options: { group: "quick" } }],
        [`/api/w/${A}/reviews/estimate`, { refs: [`local:${vault}::uncommitted`] }],
        [`/api/w/${A}/preview`, { ref: `local:${vault}::uncommitted` }],
      ] as const) {
        const r = await req("rita", "POST", p, b);
        expect(r.status).toBe(403);
        expect(r.json.error).toContain("teams' repos");
      }
      const repos = (await req("rita", "GET", `/api/w/${A}/repos`)).json.repos.map((r: any) => r.key);
      expect(repos.map(slash)).toEqual([slash(`local:${shop}`)]);
      expect((await req("rita", "POST", `/api/w/${A}/preview`, { ref: `local:${shop}::uncommitted` })).status).toBe(200);

      // Agent run history leaves out runs (and names) of repos outside her teams.
      const runs = (who: "alice" | "rita") => req(who, "GET", `/api/w/${A}/agents/general/history`).then((r) => (r.json as any[]).map((x) => String(x.repo)));
      const everyRepo = new Set(await runs("alice"));
      expect(everyRepo.size).toBe(2);
      const hers = new Set(await runs("rita"));
      expect(hers.size).toBe(1);
      expect([...everyRepo].filter((r) => !hers.has(r))).toHaveLength(1);
    });

    test("team grants limit run options, and the team's budget stops a second run", async () => {
      const deep = await req("rita", "POST", `/api/w/${A}/reviews`, { refs: [`local:${shop}::uncommitted`], options: { group: "deep" } });
      expect(deep.status).toBe(403);
      expect(deep.json.error).toContain("agent group");
      const ok = await req("rita", "POST", `/api/w/${A}/reviews`, { refs: [`local:${shop}::uncommitted`], options: { group: "quick" } });
      expect(ok.status).toBe(202);
      await waitDone("rita", A, ok.json.id);
      const usage = (await req("rita", "GET", `/api/w/${A}/usage`)).json;
      expect(usage.budgets).toEqual([expect.objectContaining({ scope: "team", name: "Web", reviews_today: { used: 1, limit: 1 } })]);
      const again = await req("rita", "POST", `/api/w/${A}/reviews`, { refs: [`local:${shop}::uncommitted`], options: { group: "quick" } });
      expect(again.status).toBe(429);
      expect(again.json.error).toContain("Web team");
      // Alice isn't in the team: its budget doesn't touch her.
      expect((await req("alice", "GET", `/api/w/${A}/usage`)).json.budgets).toEqual([]);
    }, 60_000);

    test("a team policy layer applies to its members only; its lock wins over the repo", async () => {
      const set = await req("alice", "PUT", `/api/w/${A}/policy`, { layer: "team", scope: teamId, key: "review.effort", value: "low", locked: true });
      expect(set.status).toBe(200);
      expect((await req("alice", "PUT", `/api/w/${A}/policy`, { layer: "repo", scope: "shop", key: "review.effort", value: "max" })).status).toBe(200);
      const rita = (await req("rita", "GET", `/api/w/${A}/policy?repo=shop`)).json["review.effort"];
      expect(rita).toEqual({ value: "low", source: "team", locked_by: expect.objectContaining({ layer: "team", scope: teamId }) });
      const alice = (await req("alice", "GET", `/api/w/${A}/policy?repo=shop`)).json["review.effort"];
      expect(alice.value).toBe("max");
      expect((await req("alice", "GET", `/api/w/${A}/policy/team?scope=${teamId}`)).json["review.effort"].locked).toBe(true);
      // Policies need policy.manage.
      expect((await req("rita", "PUT", `/api/w/${A}/policy`, { layer: "team", scope: teamId, key: "review.effort", value: "max" })).status).toBe(403);
    });

    test("an API token can't exceed its scopes or leave its org", async () => {
      expect((await req(null, "GET", `/api/w/${A}/reviews`, undefined, bearer(tokenRO))).status).toBe(200);
      expect((await req(null, "POST", `/api/w/${A}/reviews`, { refs: [`local:${shop}::uncommitted`] }, bearer(tokenRO))).status).toBe(403);
      expect((await req(null, "PUT", `/api/w/${A}/policy`, { layer: "tenant", key: "review.effort", value: "low" }, bearer(tokenRO))).status).toBe(403);
      expect((await req(null, "GET", `/api/w/${B}/reviews`, undefined, bearer(tokenRO))).status).toBe(404);
      expect((await req(null, "GET", "/api/instance/capacity", undefined, bearer(tokenRO))).status).toBe(403);
      expect((await req(null, "GET", `/api/w/${A}/reviews`, undefined, bearer(`${tokenRO}x`))).status).toBe(401);
    });

    test("route audit: every write under /api/w/:ws refuses a member with no permissions", async () => {
      const none = await seedToken(inst.control, A, u.alice.id, []);
      const writes = inst.app.routes.filter((r) => r.path.startsWith("/api/w/:ws") && !["GET", "ALL", "HEAD"].includes(r.method));
      expect(writes.length).toBeGreaterThan(60);
      // Writes any member may make about themselves (m6-orgs): leaving an org, their own tokens and sessions.
      // Plus read-only POSTs (a body too big for a query string): which skills a change would route to.
      const own = new Set(["DELETE /api/w/:ws/members/me", "POST /api/w/:ws/tokens", "POST /api/w/:ws/leave", "POST /api/w/:ws/skills/route"]);
      const open: string[] = [];
      for (const r of writes) {
        if (own.has(`${r.method} ${r.path}`)) continue;
        const path = r.path.replace(":ws", A).replace(/:[a-z_]+/g, "x");
        const res = await req(null, r.method, path, {}, bearer(none));
        if (res.status < 400 || res.status === 500) open.push(`${r.method} ${r.path} → ${res.status}`);
      }
      expect(open).toEqual([]);
      // And every main-process route outside an org refuses a plain member, except the open ones.
      const shared = new Set(["/api/meta", "/api/vault/unlock", "/api/github/app/callback"]);
      const inst2 = inst.app.routes.filter((r) => r.path.startsWith("/api/") && !r.path.startsWith("/api/w/") && !r.path.startsWith("/api/auth/") && !shared.has(r.path) && r.method !== "ALL");
      const leaks: string[] = [];
      for (const r of inst2) {
        if (r.path === "/api/workspaces" && r.method === "GET") continue;
        const res = await req("alice", r.method, r.path.replace(/:[a-z_]+/g, "x"), r.method === "GET" ? undefined : {});
        if (res.status < 400) leaks.push(`${r.method} ${r.path} → ${res.status}`);
      }
      expect(leaks).toEqual([]);
    }, 60_000);

    test("instance routes and the vault refuse anyone but an instance admin", async () => {
      for (const p of ["/api/instance/capacity", "/api/instance/policy", "/api/instance/audit", "/api/instance/info"]) {
        expect((await req("alice", "GET", p)).status).toBe(403);
        expect((await req("admin", "GET", p)).status).toBe(200);
      }
      expect((await req("alice", "PATCH", "/api/instance/capacity", { workers: 1 })).status).toBe(403);
      expect((await req("alice", "PUT", "/api/instance/policy/review.effort", { value: "low" })).status).toBe(403);
      expect((await req("alice", "POST", "/api/vault/lock", {})).status).toBe(403);
      expect((await req("alice", "POST", "/api/vault/passphrase", { next: "x".repeat(12) })).status).toBe(403);
      expect((await req("alice", "POST", "/api/workspaces", { name: "Mine" })).status).toBe(403);
    });

    test("live updates: only one's own org, and only reviews of repos one may see", async () => {
      const open = async (who: string, ws: string) => {
        const ctl = new AbortController();
        const r = await inst.app.request(`/api/w/${ws}/events`, { headers: { ...HOST, cookie: u[who]!.cookie }, signal: ctl.signal });
        const got: string[] = [];
        if (r.status === 200) {
          const reader = r.body!.getReader();
          void (async () => {
            try {
              for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                got.push(new TextDecoder().decode(value));
              }
            } catch {}
          })();
        }
        return { status: r.status, got, stop: () => ctl.abort() };
      };
      expect((await open("bob", A)).status).toBe(404);
      const rita = await open("rita", A);
      const alice = await open("alice", A);
      const bob = await open("bob", B);
      expect(rita.status).toBe(200);
      const r = await req("alice", "POST", `/api/w/${A}/reviews`, { refs: [`local:${vault}::uncommitted`], options: { group: "quick", fresh: true } });
      expect(r.status).toBe(202);
      await waitDone("alice", A, r.json.id);
      const text = (s: { got: string[] }) => s.got.join("");
      // Budget warnings as the worker emits them (src/review.ts checkLimits): a team's reach its members only.
      const warn = (data: object) => inst.sup.events.emit("event", { tenant: A, name: "limit.warning", data: { used: 4, limit: 5, ...data } });
      warn({ key: "team.reviews_per_day", scope: "team", id: teamId });
      warn({ key: "member.daily_tokens", scope: "member", id: u.alice.id });
      warn({ key: "limits.monthly_cost_usd" });
      await Bun.sleep(200);
      for (const s of [rita, alice, bob]) s.stop();
      expect(text(rita)).toContain("team.reviews_per_day");
      expect(text(alice)).not.toContain("team.reviews_per_day");
      expect(text(alice)).toContain("member.daily_tokens");
      expect(text(rita)).not.toContain("member.daily_tokens");
      for (const s of [rita, alice]) expect(text(s)).toContain("limits.monthly_cost_usd");
      expect(text(bob)).not.toContain("limit.warning");
      expect(text(alice)).toContain(r.json.id);
      expect(text(rita)).not.toContain(r.json.id);
      expect(slash(text(rita))).not.toContain(slash(vault));
      expect(text(bob)).not.toContain(r.json.id);
    }, 60_000);

    test("no response carries a secret", async () => {
      const secrets = [MASTER, SECRET, tokenRO, ...Object.values(u).map((x) => x.token)];
      for (const b of bodies) for (const s of secrets) expect(b.includes(s)).toBe(false);
      expect(bodies.length).toBeGreaterThan(40);
    });
  });
