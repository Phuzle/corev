import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { prs } from "../../src/api/prs";
import { HttpError } from "../../src/exec";
import { FIXTURE_KEY, forgetPrs } from "../../src/prs/source";
import { broken, cannot, commentText, hostLink, type HostPanel, type HostThread, LIMITS, listOf, ok, part, rulesOf, tidy } from "../../src/prs/panel";
import { seed } from "../../src/dev/seed";
import { setHostTesting } from "../../src/hosts";
import type { Job } from "../../src/review";
import type { PrPanelResponse } from "../../src/shared/prs";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { Vault } from "../../src/vault";
import { clearTenant, setTenant } from "../../src/worker/context";
import { Endpoint } from "../../src/worker/rpc";
import { tempHome } from "../helpers";

// The review panel past the hosts' readers: caps and checks on outside text, the short cache,
// and corev's own runs and threads next to what the host says.

afterAll(clearTenant);

const PR = { host_name: "git.acme.test", url: "https://git.acme.test/acme/infra/pulls/56" };
const thread = (over: Partial<HostThread> = {}): HostThread => ({ id: "1/1", author: "bob", file: "a.ts", line: 3, text: "Hm", state: "open", url: `${PR.url}#c1`, ...over });
const panel = (over: Partial<HostPanel> = {}): HostPanel => ({ people: ok(listOf([])), rules: rulesOf("From here.", []), threads: ok(listOf([])), ...over });
const items = <T>(p: { state: string; data?: { items: T[] } }) => p.data!.items;

describe("outside text and links", () => {
  test("links go to the PR's own host only; others fall back to the PR's page", () => {
    const hosts = ["git.acme.test"];
    expect(hostLink("https://git.acme.test/x#c1", hosts)).toBe("https://git.acme.test/x#c1");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "https://evil.example/x", "https://git.acme.test@evil.example/", "https://git.acme.test.evil.example/", "https://bob:pw@git.acme.test/", "//git.acme.test/x", "nope", 7, null, `https://git.acme.test/${"x".repeat(3000)}`]) expect(hostLink(bad, hosts)).toBeNull();
    const out = tidy(panel({ threads: ok(listOf([thread({ url: "javascript:alert(1)" }), thread({ url: "https://files.acme.test/x" })])), link_hosts: ["files.acme.test"] }), PR);
    expect(items(out.threads).map((t) => t.url)).toEqual([PR.url, "https://files.acme.test/x"]);
    // Not even the PR's own page, if its link goes elsewhere.
    expect(items(tidy(panel({ threads: ok(listOf([thread({ url: null })])) }), { ...PR, url: "https://evil.example/" }).threads)[0]!.url).toBeNull();
  });

  test("text is one capped line, without hidden characters or HTML comments; markup stays text", () => {
    expect(commentText("**Bug**\n\n<!-- hidden -->\n```ts\nx()\n```")).toBe("Bug x()");
    expect(commentText("a\u200b\u202eb")).toBe("ab");
    expect(commentText("<img src=x onerror=alert(1)>")).toBe("<img src=x onerror=alert(1)>");
    expect(commentText("y".repeat(5000))).toHaveLength(LIMITS.text);
  });

  test("odd shapes and long lists are capped, and the panel says so", () => {
    const out = tidy(
      panel({
        people: ok(listOf([...Array(LIMITS.people + 5)].map((_, i) => ({ login: `u${i}`.padEnd(300, "x"), state: "approved" as const })))),
        rules: rulesOf("From here.", [{ state: "needs", text: "" }, { state: "needs", text: "z".repeat(900) }]),
        threads: ok(listOf([thread({ line: -4, author: 5 as never, file: {} as never, text: null as never }), thread({ line: "9" as never })])),
      }),
      PR,
    );
    expect(out.people).toMatchObject({ state: "ok", data: { total: LIMITS.people + 5, cut: true } });
    expect(items(out.people)).toHaveLength(LIMITS.people);
    expect(items(out.people)[0]!.login).toHaveLength(LIMITS.login);
    expect(items(out.rules)).toHaveLength(1);
    expect(items(out.rules)[0]!.text).toHaveLength(LIMITS.text);
    expect(items(out.threads)[0]).toMatchObject({ author: "", file: null, line: null, text: "" });
    expect(items(out.threads)[1]!.line).toBeNull();
    expect(tidy(panel({ rules: cannot("w".repeat(900)) }), PR).rules).toMatchObject({ state: "cannot", why: expect.stringMatching(/^w{299}…$/) });
  });

  test("errors: refusals are denied, the rest failed; a slow part gives up", async () => {
    expect([401, 403, 404, 429, 500, 502].map((s) => broken(new HttpError(s, "x")).state)).toEqual(["denied", "denied", "denied", "failed", "failed", "failed"]);
    expect(broken(new HttpError(403, "API rate limit exceeded")).state).toBe("failed");
    // An unknown error's own words stay out of the reply.
    expect(JSON.stringify(broken(new TypeError("x of undefined")))).not.toContain("undefined");
    expect((await part(() => new Promise<never>(() => {}), 5)).state).toBe("failed");
  });
});

describe("with a host account", () => {
  const REF = "git.acme.test/acme/infra#56";
  const WEB = PR.url;
  let home: ReturnType<typeof tempHome>;
  let control: ControlStore;
  let store: TenantStore;
  let calls: string[] = [];
  let down: RegExp | null = null;
  const h = prs.handlers();
  const read = (over: Record<string, unknown> = {}): Promise<PrPanelResponse> => (h["prs.panel"] as any)({ ref: REF, ...over });

  const comment = (id: number, over = {}) => ({ id, pull_request_review_id: 5, path: "a.ts", position: id, body: `Note ${id}`, user: { login: "acme-dev" }, resolver: null, html_url: `${WEB}#issuecomment-${id}`, ...over });
  const answer = (path: string): unknown => {
    if (/\/pulls\/56\/reviews\/5\/comments/.test(path)) return [comment(1, { body: "🤖 _AI agent comment (corev)_\n\nRetry forever" }), comment(2)];
    if (/\/pulls\/56\/reviews/.test(path))
      return [
        { id: 5, state: "COMMENT", user: { login: "acme-dev" }, comments_count: 2, html_url: `${WEB}#issuecomment-5` },
        { id: 6, state: "APPROVED", official: true, user: { login: "bob" }, html_url: `${WEB}#issuecomment-6` },
      ];
    if (/\/pulls\/56$/.test(path)) return { number: 56, title: "Infra", state: "open", html_url: WEB, user: { login: "alice" }, base: { ref: "main" }, head: { ref: "f", sha: "a".repeat(40) } };
    if (/\/branches\/main$/.test(path)) return { protected: true, required_approvals: 1 };
    return [];
  };

  beforeAll(async () => {
    home = tempHome("corev-panel-");
    control = await ControlStore.open();
    const vault = await Vault.open(control);
    const ws = await seed(control, vault);
    store = await TenantStore.open(ws, await vault.tenantKey(ws));
    // Without the snapshot, PRs are read from the host.
    await store.set(FIXTURE_KEY, null);
    const main: Endpoint = new Endpoint((m) => {
      if (m.t === "req") queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: m.method === "policy.upper" || m.method === "members.hosts" ? [] : null }));
    }, ws);
    setTenant({ id: ws, store, hostCredentials: false, main, emit() {}, setBusy() {} });
    setHostTesting({
      accounts: [{ id: "infra", kind: "gitea", host: "git.acme.test", auth: { type: "token", token: ["tok", "1", "fake"].join("-") } }],
      fetch: async (url, init) => {
        expect(init?.method ?? "GET").toBe("GET");
        const u = new URL(url);
        calls.push(u.pathname);
        return down?.test(u.pathname) ? new Response("{}", { status: 500 }) : Response.json(answer(u.pathname));
      },
    });
    const review = structuredClone((await store.review<Job>("20261201-100000-demo1"))!);
    const change = { ...review.changes[0]!, ref: REF, provider: "gitea" as const, repo: "git.acme.test/acme/infra", number: 56 };
    // Two runs of this PR: one posted, one that failed.
    const posted: Job = { ...review, id: "20261205-100000-infra1", created: 1000, changes: [{ ...change, posted: { url: `${WEB}#issuecomment-5`, at: 1, inline: 1, failed: 0, by: "acme-dev", ids: { [review.findings[0]!.id]: "5/1" } } }] };
    const failed: Job = { ...review, id: "20261206-100000-infra2", created: 2000, state: "error", findings: [], changes: [change] };
    await store.saveReview(posted);
    await store.saveReview(failed);
  });
  afterEach(() => {
    calls = [];
    down = null;
    forgetPrs();
  });
  afterAll(() => {
    setHostTesting({ accounts: null, fetch: null });
    forgetPrs();
    store.close();
    control.close();
    home.done();
  });

  test("corev's runs, newest first; its threads are marked, and its own review isn't a person", async () => {
    const p = await read();
    expect(p.runs).toMatchObject({ state: "ok", data: { total: 2, items: [{ review_id: "20261206-100000-infra2", n: 2, state: "failed", findings: {} }, { review_id: "20261205-100000-infra1", n: 1, state: "done" }] } });
    expect(p.people).toEqual({ state: "ok", data: { items: [{ login: "bob", state: "approved" }], total: 1, cut: false } });
    expect(p.rules).toMatchObject({ state: "ok", data: { items: [{ state: "met", text: "1 of 1 approval" }] } });
    expect(items(p.threads as never) as any).toMatchObject([{ corev: true, text: "Retry forever", line: 1 }, { corev: false, author: "acme-dev", text: "Note 2" }]);
  });

  test("a second look within a minute asks the host nothing; refresh does; two at once share one read", async () => {
    await read();
    const first = calls.length;
    expect(first).toBeLessThanOrEqual(7);
    await read();
    expect(calls).toHaveLength(first);
    await read({ refresh: "1" });
    expect(calls.length).toBeGreaterThan(first);
    forgetPrs();
    calls = [];
    await Promise.all([read(), read()]);
    expect(calls).toHaveLength(first);
  });

  test("one part failing leaves the rest, and isn't kept", async () => {
    down = /\/branches\//;
    const p = await read();
    expect([p.people.state, p.rules.state, p.runs.state, p.threads.state]).toEqual(["ok", "failed", "ok", "ok"]);
    down = null;
    expect((await read()).rules.state).toBe("ok");
  });

  test("a host that is down still leaves corev's runs", async () => {
    down = /./;
    const p = await read();
    expect([p.people.state, p.rules.state, p.runs.state, p.threads.state]).toEqual(["failed", "failed", "ok", "failed"]);
  });
});
