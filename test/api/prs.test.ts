import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { seed } from "../../src/dev/seed";
import type { PrGroupDetail, PrGroupsResponse, PrGroupSuggestionsResponse, PrListResponse, PrOverviewResponse, PrPanelResponse, PrReposResponse } from "../../src/shared/prs";
import { HOST, tempHome, testInstance, W } from "../helpers";

// The PR pages' API (src/api/prs.ts) through real workers, on the Demo workspace's PR
// snapshot (src/dev/prs-seed.ts), so no git host is called: the overview, the list's
// multi-value filters, PR groups and their bulk actions, suggestions and dismissing them.

describe("PR pages through the API", () => {
  let home: ReturnType<typeof tempHome>;
  let inst: Awaited<ReturnType<typeof testInstance>>;
  let ws = "";

  const get = async <T>(path: string) => {
    const r = await inst.app.request(`/api/w/${ws}${path}`, { headers: HOST });
    return { status: r.status, body: (await r.json()) as T };
  };
  const send = async <T = any>(method: string, path: string, body?: unknown) => {
    const r = await inst.app.request(`/api/w/${ws}${path}`, { method, headers: W, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as T };
  };

  beforeAll(async () => {
    home = tempHome("corev-prs-");
    inst = await testInstance({ workers: 1 });
    ws = await seed(inst.control, inst.vault);
  });
  afterAll(async () => {
    await inst.close();
    home.done();
  });

  test("overview: needs you, asked of you, waiting, merged this week, groups and repos", async () => {
    const { status, body: o } = await get<PrOverviewResponse>("/prs/overview");
    expect(status).toBe(200);
    expect(o.me).toContain("github:dev-sam");
    expect(o.needs_you.map((p) => [p.ref, p.next])).toEqual([
      ["github.com/acme/api#1179", "fix-conflicts"],
      ["github.com/acme/api#1184", "fix-ci"],
      ["github.com/acme/web#2291", "address-changes"],
      ["github.com/acme/api#1181", "resolve-threads"],
      ["github.com/acme/payments#482", "ready"],
      ["github.com/acme/web#2287", "draft"],
    ]);
    expect(o.asked_of_you.map((p) => p.next)).toEqual(["review-it", "review-it", "review-it"]);
    expect(o.waiting.map((p) => p.ref).sort()).toEqual(["bitbucket.org/acme/mobile#318", "github.com/acme/payments#483"]);
    expect(o.merged_this_week).toHaveLength(4);
    expect(o.groups.map((g) => g.name).sort()).toEqual(["Notification digests", "Self-hosting polish"]);
    const digests = o.groups.find((g) => g.name === "Notification digests")!;
    expect(digests.progress).toMatchObject({ merged: 2, total: 4, open: 2 });
    expect(digests.hidden).toBe(0);
    expect(o.gaps.find((g) => g.host === "bitbucket")?.cannot).toContain("unresolved review threads");
    expect(o.repos.find((r) => r.key === "github:acme/api")).toMatchObject({ open: 5, failing: 1 });
  });

  test("list: stacked PRs, corev's own review, and filters with several values each", async () => {
    let r = await get<PrListResponse>("/prs");
    expect(r.status).toBe(200);
    const stacked = r.body.prs.find((p) => p.number === 483)!;
    expect(stacked.stacked_on).toBe(482);
    expect(r.body.prs.every((p) => p.state === "open")).toBe(true);

    r = await get<PrListResponse>("/prs?repo=acme/web&repo=github:acme/payments&show=mine");
    expect(new Set(r.body.prs.map((p) => p.repo))).toEqual(new Set(["acme/web", "acme/payments"]));
    expect(r.body.prs.every((p) => p.mine)).toBe(true);

    r = await get<PrListResponse>("/prs?next=fix-ci,fix-conflicts&sort=number");
    expect(r.body.prs.map((p) => p.number)).toEqual([1184, 1179]);

    r = await get<PrListResponse>("/prs?host=gitea&host=azure");
    expect(r.body.prs.map((p) => p.host).sort()).toEqual(["azure", "gitea"]);

    r = await get<PrListResponse>("/prs?state=merged&state=closed&label=docs&label=a11y");
    expect(r.body.prs.map((p) => p.number).sort((a, b) => a - b)).toEqual([74, 77, 2280]);

    r = await get<PrListResponse>("/prs?bots=0&author=dependabot[bot]");
    expect(r.body.prs).toEqual([]);

    expect((await get("/prs?state=nope")).status).toBe(400);
  });

  test("groups: create with PRs in any form, add, remove, archive, delete", async () => {
    const made = await send<PrGroupDetail>("POST", "/pr-groups", { name: "Refund reference", description: "PAY-412", prs: ["acme/api#1188", "https://github.com/acme/payments/pull/486"] });
    expect(made.status).toBe(201);
    expect(made.body.prs.map((p) => p.ref).sort()).toEqual(["github.com/acme/api#1188", "github.com/acme/payments#486"]);
    expect(made.body.progress).toMatchObject({ merged: 0, total: 2, open: 2 });
    const id = made.body.id;

    let u = await send<PrGroupDetail>("PATCH", `/pr-groups/${id}`, { add: ["gitlab.com/acme/docs!77", "acme/api#1188"], remove: ["github.com/acme/payments#486"] });
    expect(u.status).toBe(200);
    expect(u.body.prs.map((p) => p.ref).sort()).toEqual(["github.com/acme/api#1188", "gitlab.com/acme/docs!77"]);

    // By name, case ignored.
    expect((await get<PrGroupDetail>("/pr-groups/refund%20REFERENCE")).body.id).toBe(id);

    // A ref that isn't a PR is refused, naming it.
    const bad = await send("PATCH", `/pr-groups/${id}`, { add: ["not a pr"] });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toContain("not a pr");

    u = await send<PrGroupDetail>("PATCH", `/pr-groups/${id}`, { archived: true, name: "Refund ref" });
    expect(u.body).toMatchObject({ archived: true, name: "Refund ref" });
    const archived = await get<PrGroupsResponse>("/pr-groups?archived=1");
    expect(archived.body.groups.map((g) => g.name).sort()).toEqual(["Focus rings", "Refund ref"]);

    const del = await send("DELETE", `/pr-groups/${id}`);
    expect(del.body.deleted).toMatchObject({ id, name: "Refund ref" });
    expect((await get(`/pr-groups/${id}`)).status).toBe(404);
  });

  test("bulk: archive, bring back and delete many groups; unknown ids are named", async () => {
    const a = (await send<PrGroupDetail>("POST", "/pr-groups", { name: "Bulk A" })).body.id;
    const b = (await send<PrGroupDetail>("POST", "/pr-groups", { name: "Bulk B" })).body.id;
    let r = await send("POST", "/pr-groups/bulk", { ids: [a, b, "nope"], action: "archive" });
    expect(r.body).toEqual({ done: [a, b], failed: [{ id: "nope", why: "no such group" }] });
    expect((await get<PrGroupDetail>(`/pr-groups/${a}`)).body.archived).toBe(true);
    r = await send("POST", "/pr-groups/bulk", { ids: [a], action: "unarchive" });
    expect((await get<PrGroupDetail>(`/pr-groups/${a}`)).body.archived).toBe(false);
    r = await send("POST", "/pr-groups/bulk", { ids: [a, b], action: "delete" });
    expect(r.body.done).toEqual([a, b]);
    expect((await send("POST", "/pr-groups/bulk", { ids: [a], action: "explode" })).status).toBe(400);
  });

  test("suggestions: the PAY-412 PRs across two repos, until dismissed", async () => {
    let s = await get<PrGroupSuggestionsResponse>("/pr-groups/suggestions");
    const pay = s.body.suggestions.find((x) => x.key === "t:PAY-412");
    expect(pay?.prs.map((p) => p.ref).sort()).toEqual(["github.com/acme/api#1188", "github.com/acme/payments#486"]);
    // Grouped PRs aren't suggested: the digest PRs share a branch but are in a group.
    expect(s.body.suggestions.some((x) => x.key === "b:feat/notify-digest")).toBe(false);
    expect((await send("POST", "/pr-groups/suggestions/dismiss", { key: "t:PAY-412" })).status).toBe(200);
    s = await get<PrGroupSuggestionsResponse>("/pr-groups/suggestions");
    expect(s.body.suggestions.some((x) => x.key === "t:PAY-412")).toBe(false);
  });

  test("a group with no open PRs can't start a bundle review", async () => {
    const groups = await get<PrGroupsResponse>("/pr-groups?archived=1");
    const focus = groups.body.groups.find((g) => g.name === "Focus rings")!;
    const r = await send("POST", `/pr-groups/${focus.id}/review`, {});
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain("no open pull requests");
  });

  test("repositories: add, list, remove", async () => {
    let r = await send<PrReposResponse>("POST", "/prs/repos", { host: "github", repo: "acme/tools" });
    expect(r.status).toBe(201);
    expect(r.body.repos.find((x) => x.key === "github:acme/tools")?.sources).toEqual(["tracked"]);
    // Outside the workspace's org scope.
    expect((await send("POST", "/prs/repos", { host: "github", repo: "other/x" })).status).toBe(403);
    r = await send<PrReposResponse>("DELETE", "/prs/repos?key=github:acme/tools");
    expect(r.body.repos.some((x) => x.key === "github:acme/tools")).toBe(false);
  });

  test("one PR by ref", async () => {
    const r = await get<{ pr: any }>("/prs/pr?ref=gitlab.com/acme/docs!77");
    expect(r.body.pr).toMatchObject({ number: 77, state: "merged", next: "merged", groups: [expect.any(String)] });
  });

  test("the review panel of a PR: people, rule, runs and threads; a refused part says why", async () => {
    const { status, body } = await get<PrPanelResponse>("/prs/pr/panel?ref=acme/web%232291");
    expect(status).toBe(200);
    expect(body).toMatchObject({ ref: "github.com/acme/web#2291", host: "github", open: true, rules: { state: "ok", data: { items: [{ state: "blocked", text: "Changes requested" }] } }, runs: { state: "ok", data: { items: [], total: 0 } } });
    expect(body.people.state).toBe("ok");
    expect(body.threads.state).toBe("ok");
    const bb = (await get<PrPanelResponse>("/prs/pr/panel?ref=bitbucket.org/acme/mobile%23318")).body;
    expect(bb.rules).toMatchObject({ state: "denied", why: expect.stringContaining("Repositories: Admin") });
    expect(bb.threads.state).toBe("ok");
    expect((await get("/prs/pr/panel?ref=nonsense")).status).toBe(400);
  });

  test("the review panel keeps corev's own runs when the host's part fails", async () => {
    // Reviewed by corev, but not in the snapshot: reading it fails.
    const { status, body } = await get<PrPanelResponse>("/prs/pr/panel?ref=acme/orders%2342");
    expect(status).toBe(200);
    expect([body.people.state, body.rules.state, body.threads.state]).toEqual(["failed", "failed", "failed"]);
    expect(body.runs).toMatchObject({ state: "ok", data: { total: 1, cut: false, items: [{ review_id: "20261201-100000-demo1", n: 1, commit: "bbbbbbb", state: "done" }] } });
  });
});
