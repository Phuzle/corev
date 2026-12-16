import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { METHOD_PERMS } from "../../src/auth/methods";
import { updateWorkspace } from "../../src/config";
import { seed } from "../../src/dev/seed";
import { gates } from "../../src/gates";
import { integrationsCore } from "../../src/integrations/api";
import { issuesArea } from "../../src/integrations/issues/area";
import { draftOne, permalink, toAdf, toWiki } from "../../src/integrations/issues/body";
import { forgetIssueTokens } from "../../src/integrations/issues/githosts";
import { retryAfter, setIssuesTesting } from "../../src/integrations/issues/http";
import { ISSUE_DRIVERS } from "../../src/integrations/issues";
import { unwireIssueRules } from "../../src/integrations/issues/rules";
import type { Job } from "../../src/review";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { Vault } from "../../src/vault";
import { clearTenant, setTenant, tenant } from "../../src/worker/context";
import { Endpoint } from "../../src/worker/rpc";
import { tempHome } from "../helpers";
import { fakeTrackers, JIRA_EMAIL, TOKENS } from "./issues-fakes";
import { sqlAll } from "../db";

// setTenant makes this process look like a worker; later suites in the same run must not.
afterAll(clearTenant);

// Issue trackers in a tenant worker context (no main process): the four drivers against
// fake APIs on loopback, through the real outbound guard (Personal allows loopback).

const REVIEW = "20261201-100000-demo1";
const SQLI = "f0-src/routes/orders.ts-13";
const TOTALS = "f0-src/routes/orders.ts-23";
const README = "f0-README.md-6";
const ORIGIN = "https://corev.example.com";

let home: ReturnType<typeof tempHome>;
let control: ControlStore;
let store: TenantStore;
let fake: Awaited<ReturnType<typeof fakeTrackers>>;
let ws = "";
let h: Record<string, (p: any) => any>;
const savedGates = { ...gates };

const call = async <T = any>(m: string, p: Record<string, unknown> = {}): Promise<T> => (await h[m]!(p)) as T;
const create = (kind: string, config: Record<string, unknown>, secrets: Record<string, string> = {}, name?: string) => call("integrations.items.create", { kind, name, config, secrets });
const file = (integration: string, findings: string[], extra: Record<string, unknown> = {}) => call("issues.file", { id: REVIEW, integration, findings, origin: ORIGIN, ...extra });
const audits = async (action: string) => await sqlAll(tenant().store, "SELECT actor, action, target, detail FROM audit WHERE action = ? ORDER BY id", action) as { actor: string; target: string; detail: string }[];
/** Fake origins in snapshots would change every run. */
const stable = (v: unknown) => JSON.parse(JSON.stringify(v).replaceAll(fake.base, "http://fake"));

beforeAll(async () => {
  home = tempHome("corev-issues-");
  control = await ControlStore.open();
  const vault = await Vault.open(control);
  ws = await seed(control, vault);
  store = await TenantStore.open(ws, await vault.tenantKey(ws));
  const main: Endpoint = new Endpoint((m) => {
    if (m.t !== "req") return;
    if (m.method === "policy.upper") queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: [] }));
    else queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: null }));
  }, ws);
  setTenant({ id: ws, store, hostCredentials: false, main, emit() {}, setBusy() {} });
  unwireIssueRules();
  h = { ...integrationsCore.handlers(), ...issuesArea.handlers() } as any;
  fake = await fakeTrackers();
  setIssuesTesting({ linear: `${fake.base}/linear/graphql`, github: `${fake.base}/gh`, gitlab: `${fake.base}/gl`, maxWaitMs: 2000 });
  await updateWorkspace(ws, (w) => {
    w.github = { ...w.github, actor: "token", token: TOKENS.github };
    w.gitlab = { ...w.gitlab, actor: "token", token: TOKENS.gitlab };
  });
  // A GitLab copy of the demo review, for GitLab Issues in the reviewed project.
  const r = (await store.review<Job>(REVIEW))!;
  await store.saveReview({ ...r, id: "gl-review", changes: r.changes.map((c) => ({ ...c, provider: "gitlab", ref: "gitlab.com/acme/orders!42", url: "https://gitlab.com/acme/orders/-/merge_requests/42" })) } as Job);
});

afterAll(() => {
  setIssuesTesting({ linear: null, github: null, gitlab: null, fetch: null, maxWaitMs: undefined });
  Object.assign(gates, savedGates);
  fake.close();
  store.close();
  control.close();
  home.done();
});

beforeEach(() => {
  fake.reset();
  forgetIssueTokens();
});

/** Every byte that went out to a tracker, to look for secrets in. */
const allSent = () => JSON.stringify(fake.seen.map((s) => s.body));

describe("drivers", () => {
  test("all four are registered, and every issues method has a permission rule", () => {
    expect(ISSUE_DRIVERS.map((d) => d.kind)).toEqual(["jira", "linear", "github_issues", "gitlab_issues"]);
    for (const m of Object.keys(issuesArea.handlers())) expect(METHOD_PERMS[m]).toBeDefined();
    expect(METHOD_PERMS["issues.file"]).toBe("review.post");
    expect(METHOD_PERMS["issues.preview"]).toBe("review.post");
    expect(METHOD_PERMS["issues.links"]).toBe("review.view");
    expect(METHOD_PERMS["issues.options"]).toBe("integrations.manage");
  });

  test("configs are checked before they're saved", async () => {
    await expect(create("jira", { deployment: "cloud", url: "not a url" })).rejects.toThrow("Jira address");
    await expect(create("jira", { deployment: "cloud", url: "https://acme.atlassian.net" })).rejects.toThrow("email");
    await expect(create("jira", { deployment: "server", url: "https://jira.acme.test" })).rejects.toThrow("deployment");
    await expect(create("jira", { deployment: "datacenter", url: "https://u:p@jira.acme.test" })).rejects.toThrow("credentials");
    await expect(create("jira", { deployment: "datacenter", url: "https://jira.acme.test", project: "not a key!" })).rejects.toThrow("project key");
    await expect(create("linear", { severity_map: { critical: 9 } })).rejects.toThrow("0 (none) to 4");
    await expect(create("github_issues", { target: "repo", repo: "nope" })).rejects.toThrow("owner/repo");
    await expect(create("gitlab_issues", { target: "project" })).rejects.toThrow("group/project");
    await expect(create("linear", { rules: [{ id: "r1", min_severity: "huge", mode: "each" }] })).rejects.toThrow("min_severity");
    await expect(create("linear", { severity_map: { blocker: 1 } })).rejects.toThrow("isn't a severity");
  });

  test("Retry-After in seconds or as a date", () => {
    expect(retryAfter("3")).toBe(3);
    expect(retryAfter(new Date(Date.now() + 5000).toUTCString())).toBeGreaterThanOrEqual(4);
    expect(retryAfter("soon")).toBeNull();
    expect(retryAfter(null)).toBeNull();
  });

  test("permalinks point at the reviewed commit, per host", () => {
    const f = { path: "src/a b.ts", old_path: "src/old.ts", side: "RIGHT" as const, line: 14, start_line: 12 };
    const c = { provider: "github" as const, ref: "github.com/acme/orders#42", repo: "acme/orders", head_sha: "h".repeat(40), base_sha: "b".repeat(40), url: null };
    expect(permalink(c, f)).toBe(`https://github.com/acme/orders/blob/${"h".repeat(40)}/src/a%20b.ts#L12-L14`);
    expect(permalink(c, { ...f, side: "LEFT", start_line: 0 })).toBe(`https://github.com/acme/orders/blob/${"b".repeat(40)}/src/old.ts#L14`);
    expect(permalink({ ...c, provider: "gitlab", ref: "gitlab.acme.test/g/sub/p!3", repo: "g/sub/p" }, f)).toBe(`https://gitlab.acme.test/g/sub/p/-/blob/${"h".repeat(40)}/src/a%20b.ts#L12-14`);
    expect(permalink({ ...c, provider: "gitea", ref: "codeberg.org/acme/w#2", repo: "acme/w" }, f)).toBe(`https://codeberg.org/acme/w/src/commit/${"h".repeat(40)}/src/a%20b.ts#L12-L14`);
    expect(permalink({ ...c, provider: "bitbucket", ref: "bitbucket.org/acme/w#2", repo: "acme/w" }, f)).toBe(`https://bitbucket.org/acme/w/src/${"h".repeat(40)}/src/a%20b.ts#lines-12:14`);
    expect(permalink({ ...c, provider: "azure", ref: "dev.azure.com/acme/P/w#5", repo: "acme/P/w", url: "https://dev.azure.com/acme/P/_git/w/pullrequest/5" }, f)).toContain("https://dev.azure.com/acme/P/_git/w?path=/src/a%20b.ts&version=GC");
    expect(permalink({ ...c, provider: "local", ref: "local:/x", repo: "x" }, f)).toBeNull();
  });
});

describe("Jira", () => {
  let cloud = "";
  let dc = "";

  test("Cloud: tests the token and the project", async () => {
    const r = await create("jira", { deployment: "cloud", url: `${fake.base}/jira`, email: JIRA_EMAIL, project: "SEC", issue_type: "Bug", labels: ["corev", "security review"], components: ["api"] }, { token: TOKENS.jira }, "Jira SEC");
    cloud = r.id;
    expect(JSON.stringify(r)).not.toContain(TOKENS.jira);
    const t = await call("integrations.items.test", { id: cloud });
    expect(t).toEqual({ ok: true, detail: "Signed in as Ada Lovelace; files Bug issues in Security (SEC)" });
    expect((await call("integrations.items.list")).find((x: any) => x.id === cloud).status.state).toBe("connected");
  });

  test("Cloud: files an issue with an ADF description, then returns the same link", async () => {
    const out = await file(cloud, [SQLI]);
    expect(out.failed).toEqual([]);
    expect(out.filed).toEqual([{ key: "SEC-1", url: `${fake.base}/jira/browse/SEC-1`, findings: [SQLI] }]);
    const [req] = fake.to("jira", "POST");
    expect(req!.path).toBe("/jira/rest/api/3/issue");
    expect(req!.body.fields.priority).toEqual({ name: "Highest" });
    expect(req!.body.fields.labels).toEqual(["corev", "security-review"]);
    expect(req!.body.fields.components).toEqual([{ name: "api" }]);
    expect(stable(req!.body)).toMatchSnapshot();
    // Again: no second issue.
    fake.reset();
    const again = await file(cloud, [SQLI]);
    expect(again.filed).toEqual([]);
    expect(again.existing.map((l: any) => [l.finding_id, l.key, l.kind])).toEqual([[SQLI, "SEC-1", "jira"]]);
    expect(fake.seen).toHaveLength(0);
    const links = await call("issues.links", { id: REVIEW });
    expect(links).toHaveLength(1);
    expect((await audits("issue.filed")).at(-1)).toMatchObject({ actor: "user", target: REVIEW });
  });

  test("two clicks at once file one issue", async () => {
    const [a, b] = await Promise.all([file(cloud, [TOTALS]), file(cloud, [TOTALS])]);
    expect(fake.to("jira", "POST")).toHaveLength(1);
    expect([a.filed.length, b.filed.length].sort()).toEqual([0, 1]);
    expect([a.existing.length, b.existing.length].sort()).toEqual([0, 1]);
  });

  test("a project without a priority field still gets the issue", async () => {
    fake.flags.jiraNoPriority = true;
    const out = await file(cloud, [README]);
    expect(out.filed).toHaveLength(1);
    const posts = fake.to("jira", "POST");
    expect(posts).toHaveLength(2);
    expect(posts[1]!.body.fields.priority).toBeUndefined();
  });

  test("Data Center: Bearer PAT, REST v2 and wiki markup", async () => {
    const r = await create("jira", { deployment: "datacenter", url: `${fake.base}/jiradc`, project: "SEC" }, { token: TOKENS.jiradc });
    dc = r.id;
    expect((await call("integrations.items.test", { id: dc })).ok).toBe(true);
    const out = await file(dc, [SQLI, TOTALS], { mode: "one" });
    expect(out.filed).toHaveLength(1);
    expect(out.filed[0].findings).toEqual([SQLI, TOTALS]);
    const [req] = fake.to("jiradc", "POST");
    expect(req!.auth).toBe(`Bearer ${TOKENS.jiradc}`);
    expect(req!.path).toBe("/jiradc/rest/api/2/issue");
    expect(typeof req!.body.fields.description).toBe("string");
    expect(req!.body.fields.description).toContain("{noformat}");
    expect(stable(req!.body)).toMatchSnapshot();
    // Both findings link to the one issue.
    const links = (await call("issues.links", { id: REVIEW })).filter((l: any) => l.integration === dc);
    expect(links.map((l: any) => [l.finding_id, l.key, l.grouped])).toEqual([[SQLI, out.filed[0].key, true], [TOTALS, out.filed[0].key, true]]);
  });

  test("options for the setup form come from Jira", async () => {
    expect(await call("issues.options", { id: cloud, what: "projects" })).toEqual([{ id: "SEC", name: "Security", detail: "SEC" }, { id: "OPS", name: "Operations", detail: "OPS" }]);
    expect((await call("issues.options", { id: cloud, what: "issue_types" })).map((o: any) => o.name)).toEqual(["Bug", "Task"]);
    expect((await call("issues.options", { id: cloud, what: "priorities" })).map((o: any) => o.name)).toEqual(["Highest", "High", "Medium", "Low"]);
    await expect(call("issues.options", { id: cloud, what: "weather" })).rejects.toThrow('no "weather" options');
  });

  test("a refused token fails the test and filing, and isn't echoed", async () => {
    const wrong = "wrong-token-value-123";
    await call("integrations.items.update", { id: cloud, secrets: { token: wrong } });
    try {
      const t = await call("integrations.items.test", { id: cloud });
      expect(t.ok).toBe(false);
      expect(t.detail).toContain("token was refused");
      const other = (await store.review<Job>("20261203-153000-demo2"))!.findings[0]!;
      const out = await call("issues.file", { id: "20261203-153000-demo2", integration: cloud, findings: [other.id], origin: ORIGIN });
      expect(out.filed).toEqual([]);
      expect(out.failed[0].error).toContain("token was refused");
      expect(JSON.stringify(out)).not.toContain(wrong);
      expect((await call("integrations.items.list")).find((x: any) => x.id === cloud).status.state).toBe("error");
    } finally {
      await call("integrations.items.update", { id: cloud, secrets: { token: TOKENS.jira } });
    }
  });

  test("rate limits: a short Retry-After is waited out; a long one is reported", async () => {
    const r = await create("jira", { deployment: "datacenter", url: `${fake.base}/jiradc`, project: "SEC" }, { token: TOKENS.jiradc });
    fake.queue.jiradc.push({ status: 429, headers: { "retry-after": "0" } });
    const ok = await file(r.id, [SQLI]);
    expect(ok.filed).toHaveLength(1);
    expect(fake.to("jiradc", "POST")).toHaveLength(2);
    fake.queue.jiradc.push({ status: 429, headers: { "retry-after": "120" } });
    const late = await file(r.id, [TOTALS]);
    expect(late.filed).toEqual([]);
    expect(late.failed[0].error).toBe("Jira is rate limiting corev; try again in 120s");
    expect((await audits("issue.failed")).at(-1)!.detail).toContain("rate limiting");
    // Failed findings get no link, so they can be filed later.
    expect((await call("issues.links", { id: REVIEW })).some((l: any) => l.integration === r.id && l.finding_id === TOTALS)).toBe(false);
    await call("integrations.items.remove", { id: r.id });
  });
});

describe("Linear", () => {
  let lin = "";

  test("an unknown key fails the test with Linear's reason", async () => {
    const r = await create("linear", { team_id: "team-eng", team_key: "ENG" }, { api_key: "lin_api_wrong" });
    const t = await call("integrations.items.test", { id: r.id });
    expect(t).toEqual({ ok: false, detail: "Linear: the API key was refused" });
    await call("integrations.items.remove", { id: r.id });
  });

  test("files with priority, label ids and the default project", async () => {
    lin = (await create("linear", { team_id: "team-eng", team_key: "ENG", project_id: "proj-1", labels: ["corev", "security", "missing"] }, { api_key: TOKENS.linear }, "Linear ENG")).id;
    expect(await call("integrations.items.test", { id: lin })).toEqual({ ok: true, detail: "Signed in as Ada in Acme; files issues in Engineering (ENG)" });
    const out = await file(lin, [SQLI]);
    expect(out.filed[0].key).toMatch(/^ENG-\d+$/);
    const create_ = fake.to("linear").find((s) => String(s.body?.query).includes("issueCreate"))!;
    expect(create_.auth).toBe(TOKENS.linear);
    expect(create_.body.variables.input).toMatchObject({ teamId: "team-eng", priority: 1, projectId: "proj-1", labelIds: ["lbl-corev", "lbl-sec"] });
    expect(create_.body.variables.input.description).toMatchSnapshot();
  });

  test("several findings as one checklist issue", async () => {
    const out = await file(lin, [TOTALS, README], { mode: "one" });
    expect(out.filed).toHaveLength(1);
    const d = fake.to("linear").find((s) => String(s.body?.query).includes("issueCreate"))!.body.variables.input;
    expect(d.title).toBe("[corev] 2 findings in acme/orders#42: Orders: raw SQL lookup and discounts");
    expect(d.priority).toBe(2); // the most severe is major
    expect(d.description).toContain("- [ ] **Major · bug:** The receipt and the stored total disagree");
    expect(d.description).toMatchSnapshot();
  });

  test("Linear's rate limit comes back as an error to retry later", async () => {
    fake.queue.linear.push({ status: 400, body: { errors: [{ message: "Rate limit exceeded", extensions: { code: "RATELIMITED" } }] } });
    const r = await call("issues.file", { id: "20261203-153000-demo2", integration: lin, findings: [(await store.review<Job>("20261203-153000-demo2"))!.findings[0]!.id], origin: ORIGIN });
    expect(r.failed[0].error).toBe("Linear is rate limiting corev; try again in a minute");
  });

  test("preview shows what would be filed, and what already is", async () => {
    const p = await call("issues.preview", { id: REVIEW, integration: lin, findings: [SQLI, TOTALS, README], origin: ORIGIN });
    expect(p.issues).toEqual([]);
    expect(p.existing.map((l: any) => l.finding_id).sort()).toEqual([README, SQLI, TOTALS].sort());
    const r = await create("linear", { team_id: "team-eng" }, { api_key: TOKENS.linear });
    const q = await call("issues.preview", { id: REVIEW, integration: r.id, findings: [SQLI], origin: ORIGIN });
    expect(q.issues).toHaveLength(1);
    expect(q.issues[0].target).toBe("team-eng");
    expect(q.issues[0].body).toContain(`${ORIGIN}/w/${ws}/reviews/${REVIEW}?finding=`);
    expect(fake.to("linear").filter((s) => String(s.body?.query).includes("issueCreate"))).toHaveLength(0);
    await call("integrations.items.remove", { id: r.id });
  });
});

describe("GitHub Issues", () => {
  let gh = "";

  test("uses the workspace's GitHub host and files in the reviewed repo", async () => {
    gh = (await create("github_issues", { target: "reviewed", labels: ["corev"], severity_map: { critical: "severity:critical" }, assignees: ["ghost"] })).id;
    expect(await call("integrations.items.test", { id: gh })).toEqual({ ok: true, detail: "Files issues in each reviewed repo as ada (token) on github.com" });
    fake.queue.gh.push({ status: 429, headers: { "retry-after": "0" } });
    const out = await file(gh, [SQLI]);
    expect(out.filed).toEqual([{ key: "acme/orders#" + out.filed[0].key.split("#")[1], url: expect.stringContaining("https://github.com/acme/orders/issues/"), findings: [SQLI] }]);
    const posts = fake.to("gh", "POST");
    // 429, then a 422 for an assignee who can't be assigned, then unassigned.
    expect(posts.map((p) => p.path)).toEqual(["/gh/repos/acme/orders/issues", "/gh/repos/acme/orders/issues", "/gh/repos/acme/orders/issues"]);
    expect(posts[2]!.body.assignees).toBeUndefined();
    expect(posts[2]!.body.labels).toEqual(["corev", "severity:critical"]);
    expect(posts[2]!.auth).toBe(`Bearer ${TOKENS.github}`);
    expect(posts[2]!.body).toMatchSnapshot();
  });

  test("a fixed repo", async () => {
    const fixed = await create("github_issues", { target: "repo", repo: "acme/tracker" });
    expect((await call("integrations.items.test", { id: fixed.id })).detail).toBe("Files issues in acme/tracker as the token on github.com");
    const out = await file(fixed.id, [README]);
    expect(out.filed[0].key).toMatch(/^acme\/tracker#\d+$/);
    expect(fake.to("gh", "POST")[0]!.path).toBe("/gh/repos/acme/tracker/issues");
  });

  test("a review of another host can't be filed in 'the reviewed repo'", async () => {
    await expect(call("issues.file", { id: "gl-review", integration: gh, findings: [SQLI], origin: ORIGIN })).rejects.toThrow("this review is of a gitlab change");
  });

  test("with GitHub off and no token of its own, it says what to do", async () => {
    await updateWorkspace(ws, (w) => (w.github.actor = "off"));
    try {
      const t = await call("integrations.items.test", { id: gh });
      expect(t.ok).toBe(false);
      expect(t.detail).toContain("GitHub is off in this workspace");
      // Its own token works when the host is off.
      await call("integrations.items.update", { id: gh, secrets: { token: TOKENS.github } });
      expect((await call("integrations.items.test", { id: gh })).detail).toContain("integration token");
    } finally {
      await updateWorkspace(ws, (w) => (w.github.actor = "token"));
      await call("integrations.items.update", { id: gh, secrets: { token: null } });
    }
  });
});

describe("GitLab Issues", () => {
  test("files in the reviewed project with the GitLab host's token", async () => {
    const gl = await create("gitlab_issues", { target: "reviewed", labels: ["corev", "review"], severity_map: { major: "priority::high" } });
    expect((await call("integrations.items.test", { id: gl.id })).detail).toBe("Files issues in each reviewed project as ada (token) on gitlab.com");
    const out = await call("issues.file", { id: "gl-review", integration: gl.id, findings: [TOTALS], origin: ORIGIN });
    expect(out.filed[0].key).toMatch(/^acme\/orders#\d+$/);
    const [req] = fake.to("gl", "POST");
    expect(req!.path).toBe("/gl/projects/acme%2Forders/issues");
    expect(req!.auth).toBe(TOKENS.gitlab);
    expect(req!.body.labels).toBe("corev,review,priority::high");
    expect(req!.body.description).toContain("https://gitlab.com/acme/orders/-/blob/");
    expect(req!.body).toMatchSnapshot();
  });

  test("a refused token is reported", async () => {
    await updateWorkspace(ws, (w) => (w.gitlab.token = "glpat-wrongwrongwrong"));
    try {
      const gl = await create("gitlab_issues", { target: "project", project: "acme/orders" });
      const t = await call("integrations.items.test", { id: gl.id });
      expect(t.ok).toBe(false);
      expect(t.detail).toContain("token was refused");
      expect(t.detail).not.toContain("wrongwrong");
    } finally {
      await updateWorkspace(ws, (w) => (w.gitlab.token = TOKENS.gitlab));
    }
  });
});

describe("what never goes into an issue", () => {
  test("masked secrets, live secrets and code from never-send paths", async () => {
    const aws = ["AKIA", "Q3EGRH5Z", "XJ7KW2PL"].join("");
    const ghTok = ["ghp", "abcdefghijklmnopqrstuvwxyz0123456789"].join("_");
    const r = (await store.review<Job>(REVIEW))!;
    const base = r.findings[0]!;
    const leaky = {
      ...base,
      id: "leaky",
      title: `Hard-coded key ${aws}`,
      body: `The config sets \`AWS_ACCESS_KEY_ID = «redacted:aws-access-key:1»\` and the token ${ghTok} is logged.`,
      suggestion: 'const key = "«redacted:aws-access-key:1»";',
      snippet: [{ tag: "+", text: 'const key = "«redacted:aws-access-key:1»";', new: 3, old: null, hit: true }],
    } as any;
    const env = { path: ".env.production", old_path: ".env.production" };
    await store.saveReview({ ...r, id: "leaky-review", findings: [leaky, { ...leaky, id: "env-file", ...env, title: "Secrets in .env", body: "Plain text.", suggestion: "API_KEY=changeme" }] } as Job);
    const lin = (await call("integrations.items.list")).find((x: any) => x.kind === "linear" && x.name === "Linear ENG").id;
    const jiraId = (await call("integrations.items.list")).find((x: any) => x.kind === "jira" && x.name === "Jira SEC").id;
    for (const id of [lin, jiraId]) {
      const out = await call("issues.file", { id: "leaky-review", integration: id, findings: ["leaky", "env-file"], origin: ORIGIN });
      expect(out.failed).toEqual([]);
    }
    const sent = allSent();
    expect(sent).not.toContain(aws);
    expect(sent).not.toContain(ghTok);
    expect(sent).not.toContain("«redacted");
    expect(sent).toContain("[redacted]");
    // The suggestion held a mask: left out (the masked snippet line shows "[redacted]").
    // The .env finding's code and suggestion: left out.
    expect(sent).not.toContain("Suggested change");
    expect(sent).not.toContain("API_KEY=changeme");
  });
});

describe("rules", () => {
  test("file matching findings once when a review finishes, as corev, logged in the review", async () => {
    const r = await create("jira", {
      deployment: "datacenter", url: `${fake.base}/jiradc`, project: "SEC",
      rules: [
        { id: "sec", name: "Critical security", enabled: true, min_severity: "critical", categories: ["security"], repos: ["acme/*"], mode: "each" },
        { id: "other-repo", name: "Billing only", enabled: true, min_severity: "nit", categories: [], repos: ["acme/billing"], mode: "one" },
        { id: "off", name: "Off", enabled: false, min_severity: "nit", categories: [], repos: [], mode: "each" },
      ],
    }, { token: TOKENS.jiradc }, "Jira rules");
    const tried = await call("issues.rules.try", { id: r.id, review: REVIEW });
    expect(tried).toEqual([{ rule: "sec", name: "Critical security", findings: [{ id: SQLI, title: "SQL injection through the order id", severity: "critical", category: "security", filed: false }] }]);

    const before = (await tenant().store.review<Job>(REVIEW))!.notes.length;
    tenant().emit("review", { id: REVIEW, state: "done" });
    tenant().emit("review", { id: REVIEW, state: "done" }); // saved again (posted, edited): no second run
    for (let i = 0; i < 50 && !fake.to("jiradc", "POST").length; i++) await Bun.sleep(20);
    await Bun.sleep(50);
    expect(fake.to("jiradc", "POST")).toHaveLength(1);
    const links = (await call("issues.links", { id: REVIEW })).filter((l: any) => l.integration === r.id);
    expect(links.map((l: any) => [l.finding_id, l.rule, l.created_by])).toEqual([[SQLI, "Critical security", "corev"]]);
    const filed = (await audits("issue.filed")).at(-1)!;
    expect(filed.actor).toBe("corev");
    expect(JSON.parse(filed.detail)).toMatchObject({ integration: r.id, rule: "Critical security", findings: [SQLI] });
    const notes = (await tenant().store.review<Job>(REVIEW))!.notes.slice(before);
    expect(notes).toEqual([expect.stringMatching(/^Issue SEC-\d+ filed in Jira rules for “SQL injection through the order id” \(rule “Critical security”\)\.$/)]);
    expect(fake.to("jiradc", "POST")[0]!.body.fields.description).toContain('rule "Critical security"');

    // Even run again by hand (a restart forgets what it saw), nothing is filed twice.
    const { runRules } = await import("../../src/integrations/issues/rules");
    await runRules(REVIEW);
    expect(fake.to("jiradc", "POST")).toHaveLength(1);
  });

  test("rejected findings: refused by hand, skipped by rules", async () => {
    const r = (await store.review<Job>("20261203-153000-demo2"))!;
    const f = r.findings[1]!;
    await store.saveReview({ ...r, findings: r.findings.map((x) => (x.id === f.id ? { ...x, state: "rejected" as const } : x)) } as Job);
    const lin = (await call("integrations.items.list")).find((x: any) => x.name === "Linear ENG").id;
    await expect(call("issues.file", { id: r.id, integration: lin, findings: [f.id], origin: ORIGIN })).rejects.toThrow("rejected as a false positive");
  });
});

describe("for the review page", () => {
  test("the tracker list carries no secrets or rules", async () => {
    const list = await call("issues.trackers");
    expect(list.length).toBeGreaterThan(3);
    const text = JSON.stringify(list);
    for (const t of Object.values(TOKENS)) expect(text).not.toContain(t);
    expect(text).not.toContain('"rules"');
    expect(list.find((x: any) => x.name === "Jira SEC")).toMatchObject({ kind: "jira", target: "Jira SEC" });
    expect(list.find((x: any) => x.kind === "github_issues" && x.target === "the reviewed repo")).toBeDefined();
  });

  test("a turned-off tracker can't file", async () => {
    const r = await create("linear", { team_id: "team-eng" }, { api_key: TOKENS.linear });
    await call("integrations.items.update", { id: r.id, enabled: false });
    await expect(file(r.id, [SQLI])).rejects.toThrow("turned off");
    expect((await call("issues.trackers")).some((x: any) => x.id === r.id)).toBe(false);
  });
});

describe("renderers", () => {
  test("ADF and wiki markup carry the same content", async () => {
    const r = (await store.review<Job>(REVIEW))!;
    const d = draftOne(r.findings[0]!, { ws, reviewId: REVIEW, baseUrl: ORIGIN, change: r.changes[0]!, by: "Ada", redact: { secrets: true }, neverSend: [], includeSnippet: true });
    const adf = JSON.stringify(toAdf(d.doc));
    const wiki = toWiki(d.doc);
    for (const s of ["straight into the query string", "src/routes/orders.ts:13", "Open the review in corev", "for Ada"]) {
      expect(adf).toContain(s);
      expect(wiki.replace(/\\/g, "")).toContain(s);
    }
    expect(toAdf(d.doc)).toMatchSnapshot();
  });
});
