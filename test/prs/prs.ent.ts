import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { prs } from "../../src/api/prs";
import { type Actor, ROLE_PERMS } from "../../src/auth/rbac";
import { withWho } from "../../src/auth/worker";
import { seed } from "../../src/dev/seed";
import { forgetPrs } from "../../src/prs/source";
import type { PrGroupDetail, PrGroupsResponse, PrListResponse, PrOverviewResponse } from "../../src/shared/prs";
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

  beforeAll(() => {
    home = tempHome("corev-prs-ent-");
    control = new ControlStore();
    const vault = new Vault(control);
    const ws = seed(control, vault);
    store = new TenantStore(ws, vault.tenantKey(ws));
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
  let e: ReturnType<typeof enterprise>;
  let ws = "";
  let owner: TestUser, rev: TestUser, viewer: TestUser;

  beforeAll(async () => {
    e = enterprise();
    const root = e.user("root@corp.dev", { admin: true });
    owner = e.user("olivia@acme.dev");
    rev = e.user("rita@acme.dev");
    viewer = e.user("vic@acme.dev");
    ws = await e.org(root, "Acme", owner);
    e.join(ws, rev, "reviewer");
    e.join(ws, viewer, "viewer");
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
