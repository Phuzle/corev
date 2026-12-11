import { describe, expect, test } from "bun:test";
import { azure, parseAzureRef } from "../../src/providers/azure";
import { account, basic, fixture, fixtureJson, postInput, rejection, replay, type Route } from "./replay";

// Azure DevOps M5 methods: open PRs, thread comments and replies, PR statuses and
// Azure Pipelines builds, build logs, branch history, base tree, and thread ids.

const ORG = "https://dev.azure.com/acme";
const API = "api-version=7.1";
const REPO = `${ORG}/Storefront/_apis/git/repositories/widgets`;
const PR = `${REPO}/pullrequests/42`;
const BUILDS = `${ORG}/Storefront/_apis/build/builds`;
const REPO_ID = "3b9f6c2e-7d1a-4e5b-8c0f-2a4d6e8b0c1f";
const HEAD = "9a8b7c6d5e4f30211203f4e5d6c7b8a9f0e1d2c3";
const OLD_HEAD = "5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f";
const TARGET = "1f2e3d4c5b6a79881726354453627180a9b8c7d6";
const AUTH = basic("", "azdo-pat-test");
const acc = account({ kind: "azure", host: "dev.azure.com", api_base: ORG, auth: { type: "token", token: "azdo-pat-test" } });
const REF = "dev.azure.com/acme/Storefront/widgets#42";
const REPO_REF = "dev.azure.com/acme/Storefront/widgets";
const fx = (name: string) => fixtureJson("azure", name);
const TAG = "🤖 _AI agent comment (corev)_\n\n";

describe("azure: open", () => {
  test("active PRs of the repo, with labels and the head commit", async () => {
    const r = replay(
      [
        {
          url: `${REPO}/pullrequests?searchCriteria.status=active&$top=100&$skip=0&${API}`,
          json: {
            value: [
              {
                pullRequestId: 42,
                title: "Validate quantities",
                createdBy: { uniqueName: "alice@acme.example" },
                lastMergeSourceCommit: { commitId: HEAD },
                labels: [{ name: "corev", active: true }, { name: "old", active: false }],
                isDraft: false,
                creationDate: "2026-12-08T09:30:11Z",
              },
              { pullRequestId: 43, title: "Draft", createdBy: { displayName: "Bob" }, lastMergeSourceCommit: { commitId: "b" }, isDraft: true, creationDate: "2026-12-09T09:30:11Z" },
            ],
          },
        },
      ],
      AUTH,
    );
    expect((await azure.open!(acc, REPO_REF, r.fetch)).items).toEqual([
      { ref: REF, number: 42, title: "Validate quantities", author: "alice@acme.example", head_sha: HEAD, labels: ["corev"], draft: false, updated: "2026-12-08T09:30:11Z" },
      { ref: "dev.azure.com/acme/Storefront/widgets#43", number: 43, title: "Draft", author: "Bob", head_sha: "b", labels: [], draft: true, updated: "2026-12-09T09:30:11Z" },
    ]);
    r.done();
  });

  test("a repo id without a project is a 400", async () => {
    expect((await rejection(azure.open!(acc, "dev.azure.com/acme", replay([], AUTH).fetch))).status).toBe(400);
  });
});

describe("azure: threads", () => {
  test("text comments after `since`; system and deleted ones left out; ids are thread/comment", async () => {
    const r = replay(
      [
        {
          url: `${PR}/threads?${API}`,
          json: {
            value: [
              {
                id: 7,
                comments: [
                  { id: 1, content: "Policy: required reviewer added", commentType: "system", publishedDate: "2026-12-10T10:03:00Z" },
                  { id: 2, content: "@corev review", commentType: "text", author: { uniqueName: "alice@acme.example" }, publishedDate: "2026-12-10T10:04:00Z" },
                  { id: 3, content: "gone", commentType: "text", isDeleted: true, publishedDate: "2026-12-10T10:05:00Z" },
                ],
              },
              { id: 8, comments: [{ id: 1, content: "older", commentType: "text", author: { uniqueName: "bob" }, publishedDate: "2026-12-09T10:00:00Z" }] },
              { id: 9, comments: [{ id: 1, content: "@corev review deep", commentType: "text", author: { displayName: "Bob" }, publishedDate: "2026-12-10T10:01:00Z" }] },
            ],
          },
        },
      ],
      AUTH,
    );
    expect(await azure.comments!(acc, REF, "2026-12-10T10:00:00Z", r.fetch)).toEqual([
      { id: "9/1", body: "@corev review deep", author: "Bob", at: "2026-12-10T10:01:00Z" },
      { id: "7/2", body: "@corev review", author: "alice@acme.example", at: "2026-12-10T10:04:00Z" },
    ]);
    r.done();
  });

  test("posting returns '<thread>/<comment>' per key; a reply goes in that thread", async () => {
    const input = postInput(REF, HEAD, TARGET);
    input.comments[0].key = "f1";
    input.comments[1].key = "f2";
    const thread = fx("thread.json");
    let r = replay(
      [
        { method: "POST", url: `${PR}/threads?${API}`, json: { ...thread, id: 2001 } },
        { method: "POST", url: `${PR}/threads?${API}`, json: { ...thread, id: 2002 } },
        { method: "POST", url: `${PR}/threads?${API}`, json: { ...thread, id: 2003 } },
      ],
      AUTH,
    );
    expect((await azure.post(acc, input, r.fetch)).ids).toEqual({ f1: "2001/1", f2: "2002/1" });
    r.done();

    r = replay([{ method: "POST", url: `${PR}/threads/2001/comments?${API}`, body: { content: `${TAG}Looks fixed in abc123.`, parentCommentId: 1, commentType: 1 }, json: { id: 2 } }], AUTH);
    expect(await azure.reply!(acc, REF, "2001/1", "Looks fixed in abc123.", r.fetch)).toEqual({ url: "https://dev.azure.com/acme/Storefront/_git/widgets/pullrequest/42?_a=overview&discussionId=2001" });
    // Only the comment: no PATCH of the thread's status, no reviewer vote.
    expect(r.calls.every((c) => c.method === "POST")).toBe(true);
    r.done();

    expect((await rejection(azure.reply!(acc, REF, "x/1", "hi", replay([], AUTH).fetch))).status).toBe(400);
  });
});

describe("azure: CI", () => {
  const ciRoutes = (builds: Route): Route[] => [
    { url: `${PR}?${API}`, json: fx("pr.json") },
    { url: `${PR}/iterations?${API}`, json: fx("iterations.json") },
    {
      url: `${PR}/statuses?${API}`,
      json: {
        value: [
          { id: 1, iterationId: 1, state: "failed", context: { genre: "sonar", name: "quality-gate" }, targetUrl: "https://sonar.example.com/1", creationDate: "2026-12-08T09:40:00Z", updatedDate: "2026-12-08T09:45:00Z" },
          { id: 2, iterationId: 2, state: "pending", context: { genre: "sonar", name: "quality-gate" }, creationDate: "2026-12-09T16:10:00Z" },
          { id: 3, state: "succeeded", context: { name: "license-check" }, creationDate: "2026-12-08T09:40:00Z", updatedDate: "2026-12-08T09:41:00Z" },
        ],
      },
    },
    builds,
  ];
  const buildsUrl = (branch: string) => `${BUILDS}?repositoryId=${REPO_ID}&repositoryType=TfsGit&branchName=${encodeURIComponent(branch)}&queryOrder=queueTimeDescending&$top=100&${API}`;
  const build = (id: number, def: string, sha: string, extra: Record<string, unknown>) => ({ id, definition: { id: def.length, name: def }, triggerInfo: { "pr.sourceSha": sha }, sourceVersion: "merge-commit", _links: { web: { href: `${ORG}/Storefront/_build/results?buildId=${id}` } }, ...extra });

  test("PR statuses of the head's iteration, and the newest build per pipeline for that commit", async () => {
    const r = replay(
      ciRoutes({
        url: buildsUrl("refs/pull/42/merge"),
        json: {
          value: [
            build(903, "ci", HEAD, { status: "completed", result: "failed", startTime: "2026-12-09T16:05:00Z", finishTime: "2026-12-09T16:15:00Z" }),
            build(902, "ci", HEAD, { status: "completed", result: "succeeded" }),
            build(901, "ci", OLD_HEAD, { status: "completed", result: "succeeded" }),
            build(904, "e2e", HEAD, { status: "inProgress", startTime: "2026-12-09T16:06:00Z" }),
          ],
        },
      }),
      AUTH,
    );
    expect(await azure.checks!(acc, REF, HEAD, r.fetch)).toEqual([
      { id: "status:3", name: "license-check", state: "passed", url: null, started: "2026-12-08T09:40:00Z", finished: "2026-12-08T09:41:00Z" },
      { id: "status:2", name: "sonar/quality-gate", state: "running", url: null, started: "2026-12-09T16:10:00Z" },
      { id: "build:903", name: "ci", state: "failed", url: `${ORG}/Storefront/_build/results?buildId=903`, started: "2026-12-09T16:05:00Z", finished: "2026-12-09T16:15:00Z" },
      { id: "build:904", name: "e2e", state: "running", url: `${ORG}/Storefront/_build/results?buildId=904`, started: "2026-12-09T16:06:00Z" },
    ]);
    r.done();
  });

  test("a token without Build (Read) still gets the PR statuses", async () => {
    const r = replay(ciRoutes({ url: buildsUrl("refs/pull/42/merge"), status: 403, json: { message: "TF400813: not authorized" } }), AUTH);
    expect((await azure.checks!(acc, REF, HEAD, r.fetch)).map((c) => c.id)).toEqual(["status:3", "status:2"]);
    r.done();
  });

  test("checkLog: the last failed task's log from the build timeline", async () => {
    const r = replay(
      [
        {
          url: `${BUILDS}/903/timeline?${API}`,
          json: {
            records: [
              { type: "Job", result: "failed", log: { id: 2 } },
              { type: "Task", name: "npm install", result: "succeeded", log: { id: 4 } },
              { type: "Task", name: "npm test", result: "failed", log: { id: 7 } },
              { type: "Task", name: "publish", result: "skipped" },
            ],
          },
        },
        { url: `${BUILDS}/903/logs/7?${API}`, text: "2026-12-09T16:14:00Z ##[error]FAIL cart.test.ts\n", headers: { "content-type": "text/plain" } },
      ],
      AUTH,
    );
    expect(await azure.checkLog!(acc, REF, "build:903", r.fetch)).toBe("2026-12-09T16:14:00Z ##[error]FAIL cart.test.ts\n");
    expect(r.calls[1].headers.get("accept")).toBe("text/plain");
    r.done();
    expect(await azure.checkLog!(acc, REF, "status:3", replay([], AUTH).fetch)).toBeNull();
  });

  test("branch history: commit statuses and builds per commit", async () => {
    const r = replay(
      [
        { url: `${REPO}/commits?searchCriteria.itemVersion.version=main&searchCriteria.itemVersion.versionType=branch&searchCriteria.$top=2&${API}`, json: { value: [{ commitId: "c2" }, { commitId: "c1" }] } },
        { url: `${REPO}?${API}`, json: { id: REPO_ID, name: "widgets" } },
        { url: buildsUrl("refs/heads/main"), json: { value: [{ ...build(800, "ci", "", { status: "completed", result: "failed" }), sourceVersion: "c2", triggerInfo: {} }] } },
        { url: `${REPO}/commits/c2/statuses?latestOnly=true&${API}`, json: { value: [] } },
        { url: `${REPO}/commits/c1/statuses?latestOnly=true&${API}`, json: { value: [{ id: 5, state: "succeeded", context: { name: "lint" } }] } },
      ],
      AUTH,
    );
    expect((await azure.branchChecks!(acc, REPO_REF, "main", 2, r.fetch)).map((x) => [x.sha, x.checks.map((c) => `${c.name}:${c.state}`)])).toEqual([
      ["c2", ["ci:failed"]],
      ["c1", ["lint:passed"]],
    ]);
    r.done();
  });
});

describe("azure: base tree", () => {
  test("items listed recursively at the target commit, folders left out", async () => {
    const r = replay(
      [
        {
          url: `${REPO}/items?scopePath=${encodeURIComponent("/")}&recursionLevel=Full&versionDescriptor.version=${TARGET}&versionDescriptor.versionType=commit&${API}`,
          json: { value: [{ path: "/", isFolder: true }, { path: "/src", isFolder: true, gitObjectType: "tree" }, { path: "/src/cart.ts", gitObjectType: "blob" }, { path: "/.corev/memory/a.md", gitObjectType: "blob" }] },
        },
      ],
      AUTH,
    );
    // baseTree is a closure over the fetched change; call the same listing fetch makes.
    const ref = parseAzureRef(REF)!;
    const routes: Route[] = [
      { url: `${PR}?${API}`, json: fx("pr.json") },
      { url: `${PR}/iterations?${API}`, json: fx("iterations.json") },
      { url: `${PR}/iterations/2/changes?$top=1000&$skip=0&$compareTo=0&${API}`, json: { changeEntries: [] } },
    ];
    const pre = replay(routes, AUTH);
    const both = (url: string, init?: RequestInit) => (url.includes("/items?") ? r.fetch(url, init) : pre.fetch(url, init));
    const c = await azure.fetch(acc, ref, both);
    expect(await c.baseTree!()).toEqual({ files: ["src/cart.ts", ".corev/memory/a.md"] });
    pre.done();
    r.done();
  });
});

test("fixtures are the recorded ones", () => {
  expect(fixture("azure", "expected.diff").length).toBeGreaterThan(0);
});
