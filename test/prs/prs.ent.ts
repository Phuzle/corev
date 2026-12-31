import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { prs } from "../../src/api/prs";
import { type Actor, ROLE_PERMS } from "../../src/auth/rbac";
import { withWho } from "../../src/auth/worker";
import { seed } from "../../src/dev/seed";
import { setHostTesting } from "../../src/hosts";
import { forgetPrs } from "../../src/prs/source";
import type { PrGroupDetail, PrGroupsResponse, PrListResponse, PrOverviewResponse, PrPanelResponse } from "../../src/shared/prs";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { Vault } from "../../src/vault";
import { clearTenant, setTenant } from "../../src/worker/context";
import { Endpoint } from "../../src/worker/rpc";
import { enterprise, type TestUser } from "../enterprise/orgs-helpers";
import { tempHome } from "../helpers";

// setTenant makes this process look like a worker; later suites in the same run must not.
afterAll(clearTenant);

// The PR pages in the Enterprise edition: team repo scopes decide which PRs a member sees;
// a PR group's PRs outside them are left out of its list and progress and only counted;
// what each role may do. Run by prs-ent.test.ts with COREV_BUILD_EDITION=enterprise.

describe("PR pages in the worker: team repo scopes", () => {
  let home: ReturnType<typeof tempHome>;
  let control: ControlStore;
  let store: TenantStore;
  let h: Record<string, (p: any) => any>;
  const member = (role: keyof typeof ROLE_PERMS, repos?: string[]): Actor => ({ kind: "user", id: `u-${role}`, name: `${role}@acme.dev`, role, perms: [...ROLE_PERMS[role]], ...(repos ? { repos } : {}) });
  const as = async <T = any>(who: Actor, m: string, p: Record<string, unknown> = {}): Promise<T> => h[m]!({ ...p, who, actor: who.name });
  const platform = member("reviewer", ["github:acme/api", "github:acme/web", "gitlab:acme/*"]);

  beforeAll(async () => {
    home = tempHome("corev-prs-ent-");
    control = await ControlStore.open();
    const vault = await Vault.open(control);
    const ws = await seed(control, vault);
    store = await TenantStore.open(ws, await vault.tenantKey(ws));
    const main: Endpoint = new Endpoint((m) => {
      if (m.t !== "req") return;
      queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: m.method === "policy.upper" ? [] : m.method === "members.hosts" ? [] : null }));
    }, ws);
    setTenant({ id: ws, store, hostCredentials: false, main, emit() {}, setBusy() {} });
    forgetPrs();
    h = withWho(prs.handlers());
  });
  afterAll(() => {
    store.close();
    control.close();
    home.done();
  });

  test("the list holds only the member's teams' repos", async () => {
    const all = await as<PrListResponse>(member("owner"), "prs.list", { state: ["open", "merged", "closed"] });
    const scoped = await as<PrListResponse>(platform, "prs.list", { state: ["open", "merged", "closed"] });
    expect(new Set(all.prs.map((p) => p.repo)).size).toBe(7);
    expect([...new Set(scoped.prs.map((p) => p.key))].sort()).toEqual(["github:acme/api", "github:acme/web", "gitlab:acme/docs"]);
    // Gaps are only for hosts the member sees.
    expect(scoped.gaps.map((g) => g.host)).toEqual(["gitlab"]);
  });

  test("a group's PRs outside the member's teams are left out of its list and progress, and counted", async () => {
    const o = await as<PrOverviewResponse>(platform, "prs.overview");
    const digests = o.groups.find((g) => g.name === "Notification digests")!;
    expect(digests.hidden).toBe(1);
    // acme/payments#479 (merged) doesn't count: 1 merged (docs!77) of 3.
    expect(digests.progress).toMatchObject({ merged: 1, total: 3 });
    expect(digests.repos).not.toContain("github:acme/payments");
    const d = await as<PrGroupDetail>(platform, "prs.groups.get", { id: digests.id });
    expect(d.prs.map((p) => p.ref)).not.toContain("github.com/acme/payments#479");
    expect(JSON.stringify(d)).not.toContain("payments");
    const ownerView = await as<PrGroupDetail>(member("owner"), "prs.groups.get", { id: digests.id });
    expect(ownerView).toMatchObject({ hidden: 0, progress: { merged: 2, total: 4 } });
  });

  test("a member can't add a PR from a repo outside their teams, or read one by ref", async () => {
    const g = await as<PrGroupDetail>(platform, "prs.groups.create", { name: "Scoped", prs: ["acme/api#1188"] });
    await expect(as(platform, "prs.groups.update", { id: g.id, add: ["acme/payments#486"] })).rejects.toThrow("isn't in your teams' repos");
    await expect(as(platform, "prs.get", { ref: "acme/payments#486" })).rejects.toThrow("isn't in your teams' repos");
    expect((await as(platform, "prs.get", { ref: "acme/api#1188" })).pr.number).toBe(1188);
    await as(platform, "prs.groups.delete", { id: g.id });
  });

  test("the review panel follows the PR's access: nothing of a repo outside the member's teams", async () => {
    // The owner reads it first, so the host's answer is cached: the member still gets nothing.
    expect((await as<PrPanelResponse>(member("owner"), "prs.panel", { ref: "acme/payments#486" })).people.state).toBe("ok");
    await expect(as(platform, "prs.panel", { ref: "acme/payments#486" })).rejects.toMatchObject({ status: 404 });
    await expect(as(platform, "prs.panel", { ref: "acme/orders#42" })).rejects.toMatchObject({ status: 404 });
    expect((await as<PrPanelResponse>(platform, "prs.panel", { ref: "acme/api#1188" })).threads.state).toBe("ok");
    // A run that also covers a repo the member can't see isn't listed, or counted.
    const bundle = structuredClone((await store.review<any>("20261203-153000-demo2"))!);
    bundle.id = "20261204-120000-bundle";
    bundle.changes.push({ ...bundle.changes[0], ref: "github.com/acme/payments#486", repo: "acme/payments", number: 486 });
    await store.saveReview(bundle);
    const runs = async (who: Actor) => {
      const p = (await as<PrPanelResponse>(who, "prs.panel", { ref: "acme/web#17" })).runs;
      return p.state === "ok" ? [p.data.total, p.data.items.map((r) => r.review_id).sort()] : p;
    };
    expect(await runs(member("owner"))).toEqual([2, ["20261203-153000-demo2", "20261204-120000-bundle"]]);
    expect(await runs(platform)).toEqual([1, ["20261203-153000-demo2"]]);
    await store.deleteReview(bundle.id);
  });

  test("a PR on a host with no connection is refused; with one, its key keeps the host and team scopes match it", async () => {
    const infra = "git.acme.test/acme/infra#56";
    const owner = member("owner");
    const g = await as<PrGroupDetail>(owner, "prs.groups.create", { name: "Host check", prs: ["acme/api#1188"] });
    // No Gitea account: refused for everyone, not filed as github:acme/infra.
    for (const who of [owner, platform]) await expect(as(who, "prs.groups.update", { id: g.id, add: [infra] })).rejects.toThrow("git.acme.test isn't a git host this workspace reads");
    await expect(as(owner, "prs.get", { ref: infra })).rejects.toThrow("isn't a git host this workspace reads");

    setHostTesting({ accounts: [{ id: "infra", kind: "gitea", host: "git.acme.test", auth: { type: "token", token: ["tok", "1", "fake"].join("-") } }] });
    try {
      // A team scoped to github:acme/infra (the key the bug used) can't add it or read it.
      const wrongKey = member("reviewer", ["github:acme/api", "github:acme/infra"]);
      await expect(as(wrongKey, "prs.groups.update", { id: g.id, add: [infra] })).rejects.toThrow("isn't in your teams' repos");
      await expect(as(wrongKey, "prs.get", { ref: infra })).rejects.toThrow("isn't in your teams' repos");
      // A team scoped to the Gitea repo can.
      const infraTeam = member("reviewer", ["github:acme/api", "gitea:git.acme.test/acme/*"]);
      expect((await as(infraTeam, "prs.get", { ref: infra })).pr.key).toBe("gitea:git.acme.test/acme/infra");
      const added = await as<PrGroupDetail>(infraTeam, "prs.groups.update", { id: g.id, add: [infra] });
      expect(added.prs.map((p) => p.ref)).toContain(infra);
      expect(added.repos).toContain("gitea:git.acme.test/acme/infra");
      // The github:acme/infra team sees the group with the Gitea PR left out and counted.
      const seen = await as<PrGroupDetail>(wrongKey, "prs.groups.get", { id: g.id });
      expect(seen.prs.map((p) => p.ref)).toEqual(["github.com/acme/api#1188"]);
      expect(seen.hidden).toBe(1);
      expect(JSON.stringify(seen)).not.toContain("git.acme.test");
    } finally {
      setHostTesting({ accounts: null });
    }
    // The connection is gone: the member stays under its gitea key and can still be removed by its ref.
    expect((await as<PrGroupDetail>(member("reviewer", ["github:acme/api", "github:acme/infra"]), "prs.groups.get", { id: g.id })).hidden).toBe(1);
    const left = await as<PrGroupDetail>(owner, "prs.groups.update", { id: g.id, remove: [infra] });
    expect(left.prs.map((p) => p.ref)).toEqual(["github.com/acme/api#1188"]);
    await as(owner, "prs.groups.delete", { id: g.id });
  });

  test("removing a hidden PR is a no-op for the member; deleting a group with hidden PRs is refused", async () => {
    const g = (await as<PrGroupsResponse>(platform, "prs.groups.list")).groups.find((x) => x.name === "Notification digests")!;
    await as(platform, "prs.groups.update", { id: g.id, remove: ["acme/payments#479"] });
    expect((await as<PrGroupDetail>(member("owner"), "prs.groups.get", { id: g.id })).prs.map((p) => p.ref)).toContain("github.com/acme/payments#479");
    await expect(as(platform, "prs.groups.delete", { id: g.id })).rejects.toThrow("can't read");
    const bulk = await as(platform, "prs.groups.bulk", { ids: [g.id], action: "delete" });
    expect(bulk.done).toEqual([]);
    expect(bulk.failed[0].why).toContain("can't read");
    // Archiving is fine.
    expect((await as(platform, "prs.groups.bulk", { ids: [g.id], action: "archive" })).done).toEqual([g.id]);
    await as(platform, "prs.groups.bulk", { ids: [g.id], action: "unarchive" });
  });

  test("suggestions only from visible PRs", async () => {
    const s = await as(platform, "prs.groups.suggestions");
    // PAY-412 spans acme/api and acme/payments: with payments hidden, it is one repo, so no suggestion.
    expect(s.suggestions.some((x: any) => x.key === "t:PAY-412")).toBe(false);
    const all = await as(member("owner"), "prs.groups.suggestions");
    expect(all.suggestions.some((x: any) => x.key === "t:PAY-412")).toBe(true);
  });

  test("repositories: listed by scope; adding one takes repos.manage on it", async () => {
    await expect(as(platform, "prs.repos.add", { host: "github", repo: "acme/api" })).rejects.toThrow("repos.manage");
    await expect(as(member("maintainer", ["github:acme/web"]), "prs.repos.add", { host: "github", repo: "acme/api" })).rejects.toThrow("isn't in your teams' repos");
    await as(member("maintainer", ["github:acme/web"]), "prs.repos.add", { host: "github", repo: "acme/web" });
    expect((await as(platform, "prs.repos.list")).repos.map((r: any) => r.key)).toContain("github:acme/web");
    expect((await as(member("reviewer", ["gitlab:*"]), "prs.repos.list")).repos.map((r: any) => r.key)).not.toContain("github:acme/web");
  });
});

describe("PR pages over HTTP: who may do what", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let ws = "";
  let owner: TestUser, rev: TestUser, viewer: TestUser;

  beforeAll(async () => {
    e = await enterprise();
    const root = await e.user("root@corp.dev", { admin: true });
    owner = await e.user("olivia@acme.dev");
    rev = await e.user("rita@acme.dev");
    viewer = await e.user("vic@acme.dev");
    ws = await e.org(root, "Acme", owner);
    await e.join(ws, rev, "reviewer");
    await e.join(ws, viewer, "viewer");
  });
  afterAll(() => e.close());

  test("a viewer reads groups but can't change them; a reviewer can", async () => {
    expect((await e.req("GET", `/api/w/${ws}/pr-groups`, { as: viewer })).status).toBe(200);
    expect((await e.req("POST", `/api/w/${ws}/pr-groups`, { as: viewer, body: { name: "Nope" } })).status).toBe(403);
    expect((await e.req("POST", `/api/w/${ws}/pr-groups/bulk`, { as: viewer, body: { ids: ["x"], action: "archive" } })).status).toBe(403);
    const r = await e.req("POST", `/api/w/${ws}/pr-groups`, { as: rev, body: { name: "Release 4.2" } });
    expect(r.status).toBe(201);
    expect((await e.req("PATCH", `/api/w/${ws}/pr-groups/${r.body.id}`, { as: viewer, body: { archived: true } })).status).toBe(403);
    expect((await e.req("DELETE", `/api/w/${ws}/pr-groups/${r.body.id}`, { as: owner })).status).toBe(200);
  });

  test("adding repositories takes repos.manage", async () => {
    expect((await e.req("POST", `/api/w/${ws}/prs/repos`, { as: rev, body: { host: "github", repo: "acme/api" } })).status).toBe(403);
  });
});
