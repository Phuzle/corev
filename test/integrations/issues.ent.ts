import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Actor, ROLE_PERMS } from "../../src/auth/rbac";
import { withWho } from "../../src/auth/worker";
import { seed } from "../../src/dev/seed";
import { gates } from "../../src/gates";
import { integrationsCore } from "../../src/integrations/api";
import { issuesArea } from "../../src/integrations/issues/area";
import { unwireIssueRules } from "../../src/integrations/issues/rules";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { Vault } from "../../src/vault";
import { clearTenant, setTenant } from "../../src/worker/context";
import { Endpoint } from "../../src/worker/rpc";
import { enterprise, type TestUser } from "../enterprise/orgs-helpers";
import { tempHome } from "../helpers";
import { fakeTrackers, JIRA_EMAIL, TOKENS } from "./issues-fakes";
import { sqlGet } from "../db";

// setTenant makes this process look like a worker; later suites in the same run must not.
afterAll(clearTenant);

// Issue trackers in the Enterprise edition. Run by issues-ent.test.ts with
// COREV_BUILD_EDITION=enterprise.

describe("issue trackers over HTTP: who may set up and file", () => {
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

  const jira = { kind: "jira", name: "Jira SEC", config: { deployment: "cloud", url: "https://acme.atlassian.net", email: JIRA_EMAIL, project: "SEC" }, secrets: { token: TOKENS.jira } };

  test("setting a tracker up takes integrations.manage", async () => {
    expect((await e.req("POST", `/api/w/${ws}/integrations/items`, { as: rev, body: jira })).status).toBe(403);
    expect((await e.req("GET", `/api/w/${ws}/integrations/issues/hosts`, { as: rev })).status).toBe(403);
    const r = await e.req("POST", `/api/w/${ws}/integrations/items`, { as: owner, body: jira });
    expect(r.status).toBe(201);
    expect(r.text).not.toContain(TOKENS.jira);
    expect((await e.req("GET", `/api/w/${ws}/integrations/issues/${r.body.id}/options?what=projects`, { as: rev })).status).toBe(403);
    expect((await e.req("POST", `/api/w/${ws}/integrations/issues/${r.body.id}/rules/try`, { as: rev, body: { review: "x" } })).status).toBe(403);
  });

  test("every member sees which trackers there are, without secrets", async () => {
    const r = await e.req("GET", `/api/w/${ws}/issues/trackers`, { as: viewer });
    expect(r.status).toBe(200);
    expect(r.body.map((t: any) => [t.kind, t.name, t.target])).toEqual([["jira", "Jira SEC", "Jira SEC"]]);
    expect(r.text).not.toContain(TOKENS.jira);
  });

  test("filing takes review.post; a viewer is refused before the worker", async () => {
    const id = (await e.req("GET", `/api/w/${ws}/issues/trackers`, { as: owner })).body[0].id;
    expect((await e.req("POST", `/api/w/${ws}/reviews/r1/issues`, { as: viewer, body: { integration: id, findings: ["f1"] } })).status).toBe(403);
    expect((await e.req("POST", `/api/w/${ws}/reviews/r1/issues/preview`, { as: viewer, body: { integration: id, findings: ["f1"] } })).status).toBe(403);
    // A reviewer gets through to the worker, which has no such review.
    expect((await e.req("POST", `/api/w/${ws}/reviews/r1/issues`, { as: rev, body: { integration: id, findings: ["f1"] } })).status).toBe(404);
    expect((await e.req("GET", `/api/w/${ws}/reviews/r1/issues`, { as: viewer })).status).toBe(404);
  });
});

describe("issue trackers in the worker: repo scope and outbound guardrails", () => {
  let home: ReturnType<typeof tempHome>;
  let control: ControlStore;
  let store: TenantStore;
  let fake: Awaited<ReturnType<typeof fakeTrackers>>;
  let h: Record<string, (p: any) => any>;
  let jiraId = "";
  const savedGates = { ...gates };
  const REVIEW = "20261201-100000-demo1";
  const SQLI = "f0-src/routes/orders.ts-13";
  const member = (role: keyof typeof ROLE_PERMS, repos?: string[]): Actor => ({ kind: "user", id: `u-${role}`, name: `${role}@acme.dev`, role, perms: [...ROLE_PERMS[role]], ...(repos ? { repos } : {}) });
  const as = async (who: Actor, m: string, p: Record<string, unknown> = {}) => h[m]!({ ...p, who, actor: who.name });

  beforeAll(async () => {
    home = tempHome("corev-issues-ent-");
    control = await ControlStore.open();
    const vault = await Vault.open(control);
    const ws = await seed(control, vault);
    store = await TenantStore.open(ws, await vault.tenantKey(ws));
    // Main answers the instance policy layer with nothing: Enterprise defaults (no private addresses, no http).
    const main: Endpoint = new Endpoint((m) => {
      if (m.t !== "req") return;
      queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: m.method === "policy.upper" ? [] : null }));
    }, ws);
    setTenant({ id: ws, store, hostCredentials: false, main, emit() {}, setBusy() {} });
    unwireIssueRules();
    h = withWho({ ...integrationsCore.handlers(), ...issuesArea.handlers() });
    fake = await fakeTrackers();
    jiraId = (await as(member("owner"), "integrations.items.create", { kind: "jira", name: "Jira SEC", config: { deployment: "datacenter", url: `${fake.base}/jiradc`, project: "SEC" }, secrets: { token: TOKENS.jiradc } })).id;
  });
  afterAll(() => {
    Object.assign(gates, savedGates);
    fake.close();
    store.close();
    control.close();
    home.done();
  });

  test("a member outside the repo's teams doesn't see the review", async () => {
    await expect(as(member("reviewer", ["github:acme/web"]), "issues.file", { id: REVIEW, integration: jiraId, findings: [SQLI] })).rejects.toThrow("no such review");
    await expect(as(member("reviewer", ["github:acme/web"]), "issues.links", { id: REVIEW })).rejects.toThrow("no such review");
  });

  test("a viewer of the repo can't file", async () => {
    await expect(as(member("viewer", ["github:acme/*"]), "issues.file", { id: REVIEW, integration: jiraId, findings: [SQLI] })).rejects.toThrow("review.post");
    expect(await as(member("viewer", ["github:acme/*"]), "issues.links", { id: REVIEW })).toEqual([]);
  });

  test("a reviewer of the repo may file, but corev won't call a loopback tracker unless the instance allows it", async () => {
    const r = await as(member("reviewer", ["github:acme/*"]), "issues.file", { id: REVIEW, integration: jiraId, findings: [SQLI] });
    expect(r.filed).toEqual([]);
    expect(r.failed[0].error).toMatch(/loopback|plain http/);
    expect(fake.seen).toHaveLength(0);
    const t = await as(member("owner"), "integrations.items.test", { id: jiraId });
    expect(t.ok).toBe(false);
    expect(t.detail).toMatch(/loopback|plain http/);
    expect(fake.seen).toHaveLength(0);
  });

  test("the audit log names the member who tried", async () => {
    const audit = await sqlGet(store, "SELECT actor FROM audit WHERE action = 'issue.failed' ORDER BY id DESC LIMIT 1") as { actor: string };
    expect(audit.actor).toBe("reviewer@acme.dev");
  });
});
