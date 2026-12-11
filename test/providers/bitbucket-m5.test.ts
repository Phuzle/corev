import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { bitbucket, parseBitbucketRef } from "../../src/providers/bitbucket";
import { account, fixture, fixtureJson, postInput, rejection, replay } from "./replay";

// Bitbucket Cloud and Data Center M5 methods: open PRs, comments, replies,
// build statuses, Pipelines logs, branch history, base tree, and comment ids.

const CLOUD = "https://api.bitbucket.org/2.0";
const DC = "https://git.example.com/rest/api/1.0";
const DC_ROOT = "https://git.example.com";
const HEAD = "9a8b7c6d5e4f30211203f4e5d6c7b8a9f0e1d2c3";
const BASE = "1f2e3d4c5b6a79881726354453627180a9b8c7d6";
const cloud = account({ kind: "bitbucket", host: "bitbucket.org", auth: { type: "token", token: "bb_wat_test" } });
const dc = account({ kind: "bitbucket", host: "git.example.com", auth: { type: "token", token: "BBDC-test-token" } });
const CLOUD_AUTH = "Bearer bb_wat_test";
const DC_AUTH = "Bearer BBDC-test-token";
const C_REF = "bitbucket.org/acme/widgets#7";
const D_REF = "git.example.com/WID/widgets#7";
const C_PR = `${CLOUD}/repositories/acme/widgets/pullrequests/7`;
const D_PR = `${DC}/projects/WID/repos/widgets/pull-requests/7`;

describe("bitbucket: open", () => {
  test("Cloud: open PRs, following `next` on the same host only", async () => {
    const r = replay(
      [
        {
          url: `${CLOUD}/repositories/acme/widgets/pullrequests?state=OPEN&pagelen=50&sort=-updated_on`,
          json: {
            values: [{ id: 7, title: "Validate", author: { nickname: "alice" }, source: { commit: { hash: "9a8b7c6d5e4f" } }, draft: false, updated_on: "2026-12-10T10:00:00+00:00" }],
            next: `${CLOUD}/repositories/acme/widgets/pullrequests?state=OPEN&pagelen=50&sort=-updated_on&page=2`,
          },
          headers: { etag: 'W/"p1"' },
        },
        {
          url: `${CLOUD}/repositories/acme/widgets/pullrequests?state=OPEN&pagelen=50&sort=-updated_on&page=2`,
          json: { values: [{ id: 8, title: "Docs", author: { display_name: "Bob" }, source: { commit: { hash: "1111" } }, draft: true, updated_on: "2026-12-10T09:00:00+00:00" }], next: "https://evil.example.com/next" },
        },
      ],
      CLOUD_AUTH,
    );
    const out = await bitbucket.open!(cloud, "bitbucket.org/acme/widgets", r.fetch);
    expect(out).toEqual({
      etag: 'W/"p1"',
      items: [
        { ref: C_REF, number: 7, title: "Validate", author: "alice", head_sha: "9a8b7c6d5e4f", labels: [], draft: false, updated: "2026-12-10T10:00:00+00:00" },
        { ref: "bitbucket.org/acme/widgets#8", number: 8, title: "Docs", author: "Bob", head_sha: "1111", labels: [], draft: true, updated: "2026-12-10T09:00:00+00:00" },
      ],
    });
    r.done();
  });

  test("Cloud: 304 with the ETag answers notModified", async () => {
    const r = replay([{ url: `${CLOUD}/repositories/acme/widgets/pullrequests?state=OPEN&pagelen=50&sort=-updated_on`, status: 304, text: "" }], CLOUD_AUTH);
    expect(await bitbucket.open!(cloud, "bitbucket.org/acme/widgets", r.fetch, { etag: 'W/"p1"' })).toEqual({ items: [], etag: 'W/"p1"', notModified: true });
    r.done();
  });

  test("Data Center: paged by start", async () => {
    const pr = (id: number) => ({ id, title: `PR ${id}`, author: { user: { slug: "alice" } }, fromRef: { latestCommit: HEAD }, updatedDate: 1765360990000, draft: false });
    const r = replay(
      [
        { url: `${DC}/projects/WID/repos/widgets/pull-requests?state=OPEN&order=NEWEST&limit=50&start=0`, json: { values: [pr(7)], isLastPage: false, nextPageStart: 50 } },
        { url: `${DC}/projects/WID/repos/widgets/pull-requests?state=OPEN&order=NEWEST&limit=50&start=50`, json: { values: [pr(9)], isLastPage: true } },
      ],
      DC_AUTH,
    );
    const out = await bitbucket.open!(dc, "git.example.com/WID/widgets", r.fetch);
    expect(out.items.map((i) => [i.ref, i.head_sha, i.author])).toEqual([
      [D_REF, HEAD, "alice"],
      ["git.example.com/WID/widgets#9", HEAD, "alice"],
    ]);
    expect(out.items[0].updated).toBe(new Date(1765360990000).toISOString());
    r.done();
  });
});

describe("bitbucket: comments, replies and ids", () => {
  test("Cloud: comments after `since`, without deleted ones", async () => {
    const since = "2026-12-10T10:00:00.000Z";
    const r = replay(
      [
        {
          url: `${C_PR}/comments?pagelen=100&sort=created_on&q=${encodeURIComponent(`created_on > ${since}`)}`,
          json: {
            values: [
              { id: 41, content: { raw: "@corev review" }, user: { nickname: "alice" }, created_on: "2026-12-10T10:01:00+00:00" },
              { id: 42, content: { raw: "" }, deleted: true, user: { nickname: "bob" }, created_on: "2026-12-10T10:02:00+00:00" },
            ],
          },
        },
      ],
      CLOUD_AUTH,
    );
    expect(await bitbucket.comments!(cloud, C_REF, since, r.fetch)).toEqual([{ id: "41", body: "@corev review", author: "alice", at: "2026-12-10T10:01:00+00:00" }]);
    r.done();
  });

  test("Data Center: COMMENTED activities, newest first, stop at `since`", async () => {
    const since = new Date(1765360000000).toISOString();
    const r = replay(
      [
        {
          url: `${D_PR}/activities?limit=100&start=0`,
          json: {
            values: [
              { action: "COMMENTED", commentAction: "ADDED", createdDate: 1765360200000, comment: { id: 12, text: "@corev review quick", author: { slug: "bob" }, createdDate: 1765360200000 } },
              { action: "APPROVED", createdDate: 1765360100000 },
              { action: "COMMENTED", commentAction: "EDITED", createdDate: 1765360050000, comment: { id: 11, text: "edit", author: { slug: "bob" }, createdDate: 1765360050000 } },
              { action: "COMMENTED", commentAction: "ADDED", createdDate: 1765359000000, comment: { id: 10, text: "old", author: { slug: "bob" }, createdDate: 1765359000000 } },
            ],
            isLastPage: false,
            nextPageStart: 100,
          },
        },
      ],
      DC_AUTH,
    );
    expect(await bitbucket.comments!(dc, D_REF, since, r.fetch)).toEqual([{ id: "12", body: "@corev review quick", author: "bob", at: new Date(1765360200000).toISOString() }]);
    r.done();
  });

  test("posting gives each inline comment's id; replies thread under it", async () => {
    const input = postInput(C_REF, HEAD, BASE);
    input.comments[0].key = "f1";
    input.comments[1].key = "f2";
    let r = replay(
      [
        { method: "POST", url: `${C_PR}/comments`, json: { id: 501 } },
        { method: "POST", url: `${C_PR}/comments`, json: { id: 502 } },
        { method: "POST", url: `${C_PR}/comments`, json: fixtureJson("bitbucket", "cloud-comment.json") },
      ],
      CLOUD_AUTH,
    );
    expect((await bitbucket.post(cloud, input, r.fetch)).ids).toEqual({ f1: "501", f2: "502" });
    r.done();

    r = replay([{ method: "POST", url: `${C_PR}/comments`, body: { content: { raw: "🤖 _AI agent comment (corev)_\n\nLooks fixed in abc123." }, parent: { id: 501 } }, json: { id: 503, links: { html: { href: "https://bitbucket.org/acme/widgets/pull-requests/7#comment-503" } } } }], CLOUD_AUTH);
    expect(await bitbucket.reply!(cloud, C_REF, "501", "Looks fixed in abc123.", r.fetch)).toEqual({ url: "https://bitbucket.org/acme/widgets/pull-requests/7#comment-503" });
    r.done();

    r = replay([{ method: "POST", url: `${D_PR}/comments`, body: { text: "🤖 _AI agent comment (corev)_\n\nStill open.", parent: { id: 12 } }, json: { id: 13 } }], DC_AUTH);
    expect(await bitbucket.reply!(dc, D_REF, "12", "Still open.", r.fetch)).toEqual({ url: "https://git.example.com/projects/WID/repos/widgets/pull-requests/7/overview?commentId=13" });
    r.done();

    expect((await rejection(bitbucket.reply!(dc, D_REF, "abc", "x", replay([], DC_AUTH).fetch))).status).toBe(400);
  });
});

describe("bitbucket: CI", () => {
  const cloudStatuses = {
    values: [
      { key: "{p-uuid}", name: "Pipeline #31 for main", state: "FAILED", url: "https://bitbucket.org/acme/widgets/pipelines/results/31", created_on: "2026-12-10T10:00:00Z", updated_on: "2026-12-10T10:05:00Z" },
      { key: "jenkins-build", name: "", state: "INPROGRESS", url: "https://ci.example.com/job/1", created_on: "2026-12-10T10:00:00Z", updated_on: "2026-12-10T10:01:00Z" },
      { key: "old", name: "Old", state: "STOPPED", url: "https://ci.example.com/job/0", created_on: "2026-12-10T09:00:00Z", updated_on: "2026-12-10T09:01:00Z" },
    ],
  };

  test("Cloud: build statuses; Pipelines ones get an id checkLog follows", async () => {
    const r = replay([{ url: `${CLOUD}/repositories/acme/widgets/commit/${HEAD}/statuses?pagelen=100`, json: cloudStatuses }], CLOUD_AUTH);
    expect(await bitbucket.checks!(cloud, C_REF, HEAD, r.fetch)).toEqual([
      { id: "pipeline:31", name: "Pipeline #31 for main", state: "failed", url: "https://bitbucket.org/acme/widgets/pipelines/results/31", started: "2026-12-10T10:00:00Z", finished: "2026-12-10T10:05:00Z" },
      { id: "status:jenkins-build", name: "jenkins-build", state: "running", url: "https://ci.example.com/job/1", started: "2026-12-10T10:00:00Z" },
      { id: "status:old", name: "Old", state: "cancelled", url: "https://ci.example.com/job/0", started: "2026-12-10T09:00:00Z", finished: "2026-12-10T09:01:00Z" },
    ]);
    r.done();
  });

  test("Data Center: the build-status API under the server root", async () => {
    const r = replay([{ url: `${DC_ROOT}/rest/build-status/1.0/commits/${HEAD}?limit=100&start=0`, json: { values: [{ key: "BAM-1", name: "Bamboo", state: "SUCCESSFUL", url: "https://bamboo.example.com/1", dateAdded: 1765360200000 }], isLastPage: true } }], DC_AUTH);
    expect(await bitbucket.checks!(dc, D_REF, HEAD, r.fetch)).toEqual([
      { id: "status:BAM-1", name: "Bamboo", state: "passed", url: "https://bamboo.example.com/1", started: new Date(1765360200000).toISOString(), finished: new Date(1765360200000).toISOString() },
    ]);
    r.done();
  });

  test("Cloud: the failed Pipelines step's log, its tail only", async () => {
    const log = Array.from({ length: 4000 }, (_, i) => `line ${i}`).join("\n") + "\nFAIL src/cart.test.ts\n";
    const r = replay(
      [
        { url: `${CLOUD}/repositories/acme/widgets/pipelines/31`, json: { uuid: "{run-1}", build_number: 31 } },
        {
          url: `${CLOUD}/repositories/acme/widgets/pipelines/${encodeURIComponent("{run-1}")}/steps/?pagelen=100`,
          json: { values: [{ uuid: "{s1}", state: { result: { name: "SUCCESSFUL" } } }, { uuid: "{s2}", state: { result: { name: "FAILED" } } }] },
        },
        { url: `${CLOUD}/repositories/acme/widgets/pipelines/${encodeURIComponent("{run-1}")}/steps/${encodeURIComponent("{s2}")}/log`, text: log },
      ],
      CLOUD_AUTH,
    );
    const tail = await bitbucket.checkLog!(cloud, C_REF, "pipeline:31", r.fetch, 1024);
    expect(tail!.length).toBeLessThanOrEqual(1024);
    expect(tail).toEndWith("FAIL src/cart.test.ts\n");
    expect(tail!.startsWith("line ")).toBe(true);
    r.done();
  });

  test("checkLog: null for other build servers and for Data Center", async () => {
    const r = replay([], DC_AUTH);
    expect(await bitbucket.checkLog!(dc, D_REF, "pipeline:31", r.fetch)).toBeNull();
    expect(await bitbucket.checkLog!(cloud, C_REF, "status:jenkins-build", replay([], CLOUD_AUTH).fetch)).toBeNull();
    r.done();
  });

  test("branch history on Cloud and Data Center", async () => {
    let r = replay(
      [
        { url: `${CLOUD}/repositories/acme/widgets/commits/main?pagelen=2`, json: { values: [{ hash: "c2" }, { hash: "c1" }] } },
        { url: `${CLOUD}/repositories/acme/widgets/commit/c2/statuses?pagelen=100`, json: { values: [cloudStatuses.values[0]] } },
        { url: `${CLOUD}/repositories/acme/widgets/commit/c1/statuses?pagelen=100`, json: { values: [] } },
      ],
      CLOUD_AUTH,
    );
    expect((await bitbucket.branchChecks!(cloud, "bitbucket.org/acme/widgets", "main", 2, r.fetch)).map((x) => [x.sha, x.checks.length])).toEqual([
      ["c2", 1],
      ["c1", 0],
    ]);
    r.done();
    r = replay(
      [
        { url: `${DC}/projects/WID/repos/widgets/commits?until=main&limit=1`, json: { values: [{ id: "d1" }] } },
        { url: `${DC_ROOT}/rest/build-status/1.0/commits/d1?limit=100&start=0`, json: { values: [], isLastPage: true } },
      ],
      DC_AUTH,
    );
    expect(await bitbucket.branchChecks!(dc, "git.example.com/WID/widgets", "main", 1, r.fetch)).toEqual([{ sha: "d1", checks: [] }]);
    r.done();
  });
});

describe("bitbucket: base tree", () => {
  test("Cloud: src listed recursively, files only, with sizes", async () => {
    const pr = fixtureJson("bitbucket", "cloud-pr.json");
    const base = pr.destination.commit.hash;
    const full = pr.destination.repository.full_name;
    const r = replay(
      [
        { url: C_PR, json: pr },
        { url: `${C_PR}/diff`, text: fixture("bitbucket", "pr.diff") },
        {
          url: `${CLOUD}/repositories/${full}/src/${base}/?max_depth=64&pagelen=100`,
          json: { values: [{ type: "commit_directory", path: "src" }, { type: "commit_file", path: "src/cart.ts", size: 120 }], next: `${CLOUD}/repositories/${full}/src/${base}/?max_depth=64&pagelen=100&page=2` },
        },
        { url: `${CLOUD}/repositories/${full}/src/${base}/?max_depth=64&pagelen=100&page=2`, json: { values: [{ type: "commit_file", path: "README.md", size: 9 }] } },
      ],
      CLOUD_AUTH,
    );
    const c = await bitbucket.fetch(cloud, parseBitbucketRef(C_REF)!, r.fetch);
    expect(await c.baseTree!()).toEqual({ files: ["src/cart.ts", "README.md"], sizes: { "src/cart.ts": 120, "README.md": 9 } });
    r.done();
  });

  test("Data Center: the files resource at the base commit", async () => {
    const pr = fixtureJson("bitbucket", "dc-pr.json");
    const base = pr.toRef.latestCommit;
    const r = replay(
      [
        { url: D_PR, json: pr },
        { url: `${D_PR}.diff`, text: fixture("bitbucket", "pr.diff") },
        { url: `${DC}/projects/${pr.toRef.repository.project.key}/repos/${pr.toRef.repository.slug}/files?at=${base}&limit=1000&start=0`, json: { values: ["src/cart.ts", "README.md"], isLastPage: true } },
      ],
      DC_AUTH,
    );
    const c = await bitbucket.fetch(dc, parseBitbucketRef(D_REF, [dc])!, r.fetch);
    expect(await c.baseTree!()).toEqual({ files: ["src/cart.ts", "README.md"] });
    r.done();
  });
});

describe("bitbucket: webhook signatures", () => {
  const body = fixture("bitbucket", "cloud-hook-created.json");
  test("wrong secret, wrong algorithm, tampered body or no secret: 401", () => {
    const sha256 = (s: string, b = body) => "sha256=" + createHmac("sha256", s).update(b).digest("hex");
    const h = (sig: string) => ({ "X-Event-Key": "pullrequest:created", "X-Hub-Signature": sig });
    expect(() => bitbucket.parseWebhook!(h(sha256("other")), body, "s3cret")).toThrow(/doesn't match/);
    expect(() => bitbucket.parseWebhook!(h("sha1=" + createHmac("sha1", "s3cret").update(body).digest("hex")), body, "s3cret")).toThrow(/doesn't match/);
    expect(() => bitbucket.parseWebhook!(h(sha256("s3cret")), body.replace("acme", "evil"), "s3cret")).toThrow(/doesn't match/);
    expect(() => bitbucket.parseWebhook!(h(sha256("")), body, "")).toThrow(/no webhook secret/);
    expect(bitbucket.parseWebhook!(h(sha256("s3cret")), body, "s3cret")?.kind).toBe("pr.opened");
  });
});
