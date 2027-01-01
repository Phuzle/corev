// GitHub (v1 provider, global fetch) against recorded responses: the M5 methods
// (open with ETag, comments, reply, checks, check logs, branch checks, base tree),
// PostResult.ids, and webhook signatures and mapping.

import { githubPr } from "../../src/providers/github-pulls";
import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { newWorkspace } from "../../src/config";
import { cleanLog, github, parseGitHubWebhook, tailText } from "../../src/providers/github";
import type { Fetch } from "../../src/providers/host";
import { fixture, fixtureJson, postInput, rejection, replay } from "./replay";

const fx = (name: string) => fixtureJson("github", name);
const API = "https://api.github.com/repos/acme/widgets";
const AUTH = "Bearer ghp_test";
const HEAD = "9c1e4b7a2f3d5e6c8b0a1d2e3f4a5b6c7d8e9f0a";
const BASE = "1f2e3d4c5b6a79880716253443526170899aabbc";
const REF = "github.com/acme/widgets#12";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function ws() {
  const w = newWorkspace("t", "t");
  w.github.actor = "token";
  w.github.token = "ghp_test";
  return w;
}

function use(r: { fetch: Fetch }) {
  globalThis.fetch = r.fetch as typeof fetch;
}

/** Sends each request to the replay whose URL prefix matches (e.g. the API vs a log's storage host). */
function byHost(map: [string, ReturnType<typeof replay>][]): Fetch {
  return (url, init) => {
    const hit = map.find(([prefix]) => url.startsWith(prefix));
    return (hit ?? map[0])[1].fetch(url, init);
  };
}

describe("github: open (polling)", () => {
  const OPEN = `${API}/pulls?state=open&sort=updated&direction=desc&per_page=100`;

  test("sends If-None-Match and answers notModified on 304", async () => {
    const r = replay([{ url: OPEN, status: 304, headers: { etag: 'W/"abc"' } }], AUTH);
    use(r);
    expect(await github.open!(ws(), "acme/widgets", { etag: 'W/"abc"' })).toEqual({ items: [], etag: 'W/"abc"', notModified: true });
    expect(r.calls[0].headers.get("if-none-match")).toBe('W/"abc"');
    r.done();
  });

  test("maps open PRs across pages and returns the first page's ETag", async () => {
    const page2 = `${API}/pulls?state=open&sort=updated&direction=desc&per_page=100&page=2`;
    const r = replay(
      [
        { url: OPEN, json: fx("pulls-open.json"), headers: { etag: 'W/"v2"', link: `<${page2}>; rel="next", <${page2}>; rel="last"` } },
        { url: page2, json: fx("pulls-open-page2.json") },
      ],
      AUTH,
    );
    use(r);
    const out = await github.open!(ws(), "acme/widgets");
    expect(out.etag).toBe('W/"v2"');
    expect(out.notModified).toBeUndefined();
    expect(out.items).toEqual([
      { ref: REF, number: 12, title: "Reject non-positive cart quantities", author: "alice", head_sha: HEAD, labels: ["corev"], draft: false, updated: "2026-12-10T09:30:00Z" },
      { ref: "github.com/acme/widgets#14", number: 14, title: "WIP: checkout redesign", author: "bob", head_sha: "aa11bb22cc33dd44ee55ff6677889900aabbccdd", labels: [], draft: true, updated: "2026-12-10T08:00:00Z" },
      { ref: "github.com/acme/widgets#3", number: 3, title: "Bump lodash", author: "dependabot[bot]", head_sha: "0123456789abcdef0123456789abcdef01234567", labels: ["dependencies"], draft: false, updated: "2026-11-30T12:00:00Z" },
    ]);
    expect(r.calls[0].headers.get("if-none-match")).toBeNull();
    r.done();
  });

  test("Enterprise Server: host/owner/repo goes to /api/v3", async () => {
    const r = replay([{ url: "https://ghe.acme.internal/api/v3/repos/acme/widgets/pulls?state=open&sort=updated&direction=desc&per_page=100", json: [] }], AUTH);
    use(r);
    const w = ws();
    w.github.host = "ghe.acme.internal";
    expect((await github.open!(w, "ghe.acme.internal/acme/widgets")).items).toEqual([]);
    r.done();
  });

  test("the token never goes to a host other than the workspace's GitHub", async () => {
    const r = replay([], AUTH);
    use(r);
    for (const call of [
      github.open!(ws(), "elsewhere.example/acme/widgets"),
      github.fetch(ws(), "https://elsewhere.example/acme/widgets/pull/1"),
      github.fetch(ws(), "elsewhere.example/acme/widgets#1"),
    ]) {
      const e = await rejection(call);
      expect(e.status).toBe(400);
      expect(e.message).toContain("isn't this workspace's GitHub");
    }
    r.done();
  });

  test("a bad repo name is refused before any request", async () => {
    expect((await rejection(github.open!(ws(), "acme"))).status).toBe(400);
  });
});

describe("github: comments and replies", () => {
  test("issue and review comments written since a time, oldest first; old ones edited later are left out", async () => {
    const since = "2026-12-10T09:00:00Z";
    const q = `since=${encodeURIComponent(since)}&per_page=100`;
    const r = replay(
      [
        { url: `${API}/issues/12/comments?${q}`, json: fx("issue-comments.json") },
        { url: `${API}/pulls/12/comments?${q}`, json: fx("review-comments.json") },
      ],
      AUTH,
    );
    use(r);
    expect(await github.comments!(ws(), REF, since)).toEqual([
      { id: "2001", body: "@corev review quick", author: "carol", at: "2026-12-10T09:35:00Z" },
      { id: "1001", body: "@corev review deep", author: "alice", at: "2026-12-10T09:40:00Z" },
    ]);
    r.done();
  });

  test("reply goes under the review comment and is only a comment", async () => {
    const r = replay([{ method: "POST", url: `${API}/pulls/12/comments/5001/replies`, body: { body: "Looks fixed in 9c1e4b7." }, json: fx("reply.json") }], AUTH);
    use(r);
    expect(await github.reply!(ws(), REF, "5001", "Looks fixed in 9c1e4b7.")).toEqual({ url: "https://github.com/acme/widgets/pull/12#discussion_r5010" });
    expect((await rejection(github.reply!(ws(), REF, "../5001", "x"))).status).toBe(400);
    r.done();
  });
});

describe("github: CI checks", () => {
  const checkRoutes = (sha: string) => [
    { url: `${API}/commits/${sha}/check-runs?filter=latest&per_page=100`, json: fx("check-runs.json") },
    { url: `${API}/commits/${sha}/status?per_page=100`, json: fx("status.json") },
  ];

  test("check runs and commit statuses, with required ones from branch protection and rulesets", async () => {
    const r = replay(
      [
        { url: `${API}/pulls/12`, json: fx("pull.json") },
        { url: `${API}/branches/main`, json: fx("branch-main.json") },
        { url: `${API}/rules/branches/main`, json: fx("rules-main.json") },
        ...checkRoutes(HEAD),
      ],
      AUTH,
    );
    use(r);
    expect(await github.checks!(ws(), REF, HEAD)).toEqual([
      { id: "check:30433642", name: "test (ubuntu-latest)", state: "failed", required: true, url: "https://github.com/acme/widgets/actions/runs/7001/job/30433642", started: "2026-12-10T09:31:02Z", finished: "2026-12-10T09:33:40Z" },
      { id: "check:30433643", name: "lint", state: "passed", required: true, url: "https://github.com/acme/widgets/actions/runs/7001/job/30433643", started: "2026-12-10T09:31:01Z", finished: "2026-12-10T09:31:50Z" },
      { id: "check:30433999", name: "Vercel Preview", state: "running", required: false, url: "https://vercel.com/acme/widgets/abc", started: "2026-12-10T09:31:05Z" },
      { id: "status:21001", name: "ci/circleci: build", state: "failed", required: false, url: "https://circleci.com/gh/acme/widgets/881", started: "2026-12-10T09:31:00Z", finished: "2026-12-10T09:35:10Z" },
      { id: "status:21002", name: "security/snyk", state: "running", required: false, url: null, started: "2026-12-10T09:31:00Z" },
    ]);
    r.done();
  });

  test("when GitHub won't show branch protection, `required` is left out", async () => {
    const r = replay(
      [
        { url: `${API}/pulls/12`, json: fx("pull.json") },
        { url: `${API}/branches/main`, status: 404, json: { message: "Not Found" } },
        { url: `${API}/rules/branches/main`, status: 403, json: { message: "Resource not accessible by integration" } },
        ...checkRoutes(HEAD),
      ],
      AUTH,
    );
    use(r);
    const checks = await github.checks!(ws(), REF, HEAD);
    expect(checks.map((c) => c.required)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    r.done();
  });

  test("corev's own approval check isn't CI: a review that waits for CI doesn't wait for people", async () => {
    const run = (id: number, name: string, app: number) => ({ id, name, status: "in_progress", conclusion: null, app: { id: app } });
    const r = replay(
      [
        { url: `${API}/pulls/12`, json: fx("pull.json") },
        { url: `${API}/branches/main`, status: 404, json: {} },
        { url: `${API}/rules/branches/main`, json: [] },
        { url: `${API}/commits/${HEAD}/check-runs?filter=latest&per_page=100`, json: { total_count: 3, check_runs: [run(1, "corev/approvals (main)", 777), run(2, "test", 1), run(3, "corev/approvals (main)", 1)] } },
        { url: `${API}/commits/${HEAD}/status?per_page=100`, json: { statuses: [] } },
      ],
      AUTH,
    );
    use(r);
    const w = ws();
    w.github.app = { id: 777 } as any;
    // Another app's check with that name stays: it may be a real one.
    expect((await github.checks!(w, REF, HEAD)).map((c) => c.id)).toEqual(["check:2", "check:3"]);
    const node = (name: string, app: number, done = true) => ({ __typename: "CheckRun", name, status: done ? "COMPLETED" : "IN_PROGRESS", conclusion: done ? "SUCCESS" : null, checkSuite: { app: { databaseId: app } } });
    const pr = { number: 12, repository: { nameWithOwner: "acme/widgets" }, commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [node("test", 1), node("corev/approvals (main)", 777, false)] } } } }] } };
    expect([githubPr("github.com", pr, 777).ci.state, githubPr("github.com", pr).ci.state]).toEqual(["passed", "running"]);
    r.done();
  });

  test("check runs page by total_count", async () => {
    const many = { total_count: 101, check_runs: Array.from({ length: 100 }, (_, i) => ({ id: i, name: `job ${i}`, status: "queued", conclusion: null, app: { slug: "github-actions" } })) };
    const page2 = `${API}/commits/${HEAD}/check-runs?filter=latest&per_page=100&page=2`;
    const r = replay(
      [
        { url: `${API}/pulls/12`, json: fx("pull.json") },
        { url: `${API}/branches/main`, status: 404, json: {} },
        { url: `${API}/rules/branches/main`, json: [] },
        { url: `${API}/commits/${HEAD}/check-runs?filter=latest&per_page=100`, json: many, headers: { link: `<${page2}>; rel="next"` } },
        { url: page2, json: { total_count: 101, check_runs: [{ id: 100, name: "job 100", status: "completed", conclusion: "skipped" }] } },
        { url: `${API}/commits/${HEAD}/status?per_page=100`, json: { statuses: [] } },
      ],
      AUTH,
    );
    use(r);
    const checks = await github.checks!(ws(), REF, HEAD);
    expect(checks).toHaveLength(101);
    expect(checks[0]).toMatchObject({ state: "queued", required: false });
    expect(checks[100]).toMatchObject({ id: "check:100", state: "skipped" });
    r.done();
  });

  test("branch checks: the latest commits of the base branch, newest first", async () => {
    const OTHER = "0f0e0d0c0b0a09080706050403020100ffeeddcc";
    const r = replay(
      [
        { url: `${API}/commits?sha=main&per_page=2`, json: fx("commits-main.json") },
        { url: `${API}/branches/main`, json: fx("branch-main.json") },
        { url: `${API}/rules/branches/main`, json: [] },
        ...checkRoutes(BASE),
        { url: `${API}/commits/${OTHER}/check-runs?filter=latest&per_page=100`, json: { total_count: 0, check_runs: [] } },
        { url: `${API}/commits/${OTHER}/status?per_page=100`, json: { statuses: [] } },
      ],
      AUTH,
    );
    use(r);
    const out = await github.branchChecks!(ws(), "acme/widgets", "main", 2);
    expect(out.map((c) => c.sha)).toEqual([BASE, OTHER]);
    expect(out[0].checks.find((c) => c.name === "lint")).toMatchObject({ state: "passed", required: true });
    expect(out[1].checks).toEqual([]);
    r.done();
  });
});

describe("github: check logs", () => {
  test("an Actions job's log: the redirect is followed without the token, then tailed and cleaned", async () => {
    const BLOB = "https://productionresultssa1.blob.core.windows.net/actions-results/abc/job-logs.txt?sig=xyz";
    const api = replay(
      [
        { url: `${API}/check-runs/30433642`, json: fx("check-run-actions.json") },
        { url: `${API}/actions/jobs/30433642/logs`, status: 302, headers: { location: BLOB } },
      ],
      AUTH,
    );
    // The storage URL is pre-signed: it must not get the GitHub token.
    const blob = replay([{ url: BLOB, text: fixture("github", "job-log.txt") }], null as unknown as string);
    globalThis.fetch = byHost([
      ["https://api.github.com", api],
      ["https://productionresultssa1", blob],
    ]) as typeof fetch;
    const log = await github.checkLog!(ws(), REF, "check:30433642");
    expect(log).toBe("##[group]Run bun test\nbun test\n(fail) addItem > rejects zero\nerror: expect(received).toThrow()\n##[error]Process completed with exit code 1.\n");
    expect(api.calls[1].headers.get("authorization")).toBe(AUTH);
    api.done();
    blob.done();
  });

  test("the log is capped to maxBytes from the end, dropping the cut line", async () => {
    const BLOB = "https://pipelines.actions.githubusercontent.com/logs/1";
    const big = Array.from({ length: 2000 }, (_, i) => `line ${i}`).join("\n") + "\n";
    const api = replay(
      [
        { url: `${API}/check-runs/30433642`, json: fx("check-run-actions.json") },
        { url: `${API}/actions/jobs/30433642/logs`, status: 302, headers: { location: BLOB } },
      ],
      AUTH,
    );
    const blob = replay([{ url: BLOB, text: big }], null as unknown as string);
    globalThis.fetch = byHost([
      ["https://api.github.com", api],
      ["https://pipelines", blob],
    ]) as typeof fetch;
    const log = (await github.checkLog!(ws(), REF, "check:30433642", 100))!;
    expect(Buffer.byteLength(log)).toBeLessThanOrEqual(100);
    expect(log.endsWith("line 1999\n")).toBe(true);
    expect(log.split("\n")[0]).toMatch(/^line \d+$/);
    api.done();
    blob.done();
  });

  test("expired Actions logs (410) fall back to the check's output, which is empty here", async () => {
    const r = replay(
      [
        { url: `${API}/check-runs/30433642`, json: fx("check-run-actions.json") },
        { url: `${API}/actions/jobs/30433642/logs`, status: 410, json: { message: "Gone" } },
      ],
      AUTH,
    );
    use(r);
    expect(await github.checkLog!(ws(), REF, "check:30433642")).toBeNull();
    r.done();
  });

  test("a third-party check: its own output stands in for a log; statuses have none", async () => {
    const r = replay([{ url: `${API}/check-runs/30433999`, json: fx("check-run-vercel.json") }], AUTH);
    use(r);
    expect(await github.checkLog!(ws(), REF, "check:30433999")).toBe("Build failed\n\n`next build` exited with 1\n\nError: Cannot find module './cart'\n    at src/pages/index.tsx:3");
    expect(await github.checkLog!(ws(), REF, "status:21001")).toBeNull();
    r.done();
  });

  test("tailText and cleanLog on their own", async () => {
    expect(await tailText(new Response("abc\ndef\nghi\n"), 6)).toBe("ghi\n");
    expect(await tailText(new Response("short"), 100)).toBe("short");
    expect(cleanLog("2026-01-01T00:00:00.1234567Z \u001b[31mred\u001b[0m\n")).toBe("red\n");
  });
});

describe("github: base tree and posting", () => {
  test("fetch exposes baseTree: files only, sizes, truncated", async () => {
    const r = replay(
      [
        { url: `${API}/pulls/12`, json: fx("pull.json") },
        { url: `${API}/pulls/12`, text: "diff --git a/x b/x\n" },
        { url: `${API}/git/trees/${BASE}?recursive=1`, json: fx("tree.json") },
      ],
      AUTH,
    );
    use(r);
    const c = await github.fetch(ws(), REF);
    expect(await c.baseTree!()).toEqual({
      files: [".corev/memory/cart.md", "package.json", "src/cart.ts"],
      sizes: { ".corev/memory/cart.md": 412, "package.json": 845, "src/cart.ts": 2210 },
      truncated: true,
    });
    expect(r.calls[1].headers.get("accept")).toBe("application/vnd.github.diff");
    r.done();
  });

  test("baseTree is null when GitHub can't list it (empty repo)", async () => {
    const r = replay(
      [
        { url: `${API}/pulls/12`, json: fx("pull.json") },
        { url: `${API}/pulls/12`, text: "" },
        { url: `${API}/git/trees/${BASE}?recursive=1`, status: 409, json: { message: "Git Repository is empty." } },
      ],
      AUTH,
    );
    use(r);
    expect(await (await github.fetch(ws(), REF)).baseTree!()).toBeNull();
    r.done();
  });

  test("post fills PostResult.ids from PostComment.key", async () => {
    const input = postInput(REF, HEAD, BASE);
    input.comments[0].key = "f-added";
    input.comments[1].key = "f-removed";
    const r = replay(
      [
        {
          method: "POST",
          url: `${API}/pulls/12/reviews`,
          body: {
            commit_id: HEAD,
            event: "COMMENT",
            body: input.body,
            comments: input.comments.map((c) => ({ path: c.path, line: c.line, side: c.side, body: c.body })),
          },
          json: fx("review.json"),
        },
        { url: `${API}/pulls/12/reviews/80/comments?per_page=100`, json: fx("review-comments-posted.json") },
      ],
      AUTH,
    );
    use(r);
    expect(await github.post!(ws(), input)).toEqual({ url: "https://github.com/acme/widgets/pull/12#pullrequestreview-80", inline: 2, failed: 0, ids: { "f-added": "5001", "f-removed": "5002" } });
    r.done();
  });

  test("when GitHub refuses a line (422), the summary is posted with the comments listed in it", async () => {
    const input = postInput(REF, HEAD, BASE);
    const r = replay(
      [
        { method: "POST", url: `${API}/pulls/12/reviews`, status: 422, json: { message: "Unprocessable Entity", errors: ["Line could not be resolved"] } },
        { method: "POST", url: `${API}/pulls/12/reviews`, json: fx("review.json") },
      ],
      AUTH,
    );
    use(r);
    expect(await github.post!(ws(), input)).toEqual({ url: "https://github.com/acme/widgets/pull/12#pullrequestreview-80", inline: 0, failed: 2 });
    const second = r.calls[1].body as { event: string; body: string; comments: unknown[] };
    expect(second.event).toBe("COMMENT");
    expect(second.comments).toEqual([]);
    expect(second.body.startsWith(input.body)).toBe(true);
    expect(second.body).toContain("`src/cart.ts:13`");
    expect(second.body).toContain("`src/cart.ts:14`");
    r.done();
  });
});

describe("github: webhooks", () => {
  const SECRET = "hook-secret-1";
  const sign = (body: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const deliver = (event: string, name: string, headers: Record<string, string> = {}) => {
    const body = fixture("github", name);
    return parseGitHubWebhook({ "X-GitHub-Event": event, "X-Hub-Signature-256": sign(body), ...headers }, body, SECRET);
  };

  test("a draft says so until it's marked ready", () => {
    const send = (action: string, draft: boolean) => {
      const p = JSON.parse(fixture("github", "hook-pull_request-opened.json"));
      const body = JSON.stringify({ ...p, action, pull_request: { ...p.pull_request, draft } });
      return parseGitHubWebhook({ "X-GitHub-Event": "pull_request", "X-Hub-Signature-256": sign(body) }, body, SECRET);
    };
    expect(send("opened", true)).toEqual({ kind: "pr.opened", ref: REF, draft: true });
    expect(send("synchronize", true)).toEqual({ kind: "pr.updated", ref: REF, draft: true });
    expect(send("ready_for_review", false)).toEqual({ kind: "pr.opened", ref: REF });
  });

  test("pull_request opened, synchronize and labeled", () => {
    expect(deliver("pull_request", "hook-pull_request-opened.json")).toEqual({ kind: "pr.opened", ref: REF });
    expect(deliver("pull_request", "hook-pull_request-synchronize.json")).toEqual({ kind: "pr.updated", ref: REF });
    expect(deliver("pull_request", "hook-pull_request-labeled.json")).toEqual({ kind: "pr.labeled", ref: REF, label: "corev:review" });
    expect(deliver("pull_request", "hook-pull_request-closed.json")).toBeNull();
  });

  test("issue_comment on a PR (not on an issue)", () => {
    expect(deliver("issue_comment", "hook-issue_comment.json")).toEqual({ kind: "pr.comment", ref: REF, comment: { body: "@corev review deep", author: "alice" } });
    expect(deliver("issue_comment", "hook-issue_comment-issue.json")).toBeNull();
  });

  test("check_suite and workflow_run completed → ci.finished; the host comes from the payload (Enterprise Server too)", () => {
    expect(deliver("check_suite", "hook-check_suite.json")).toEqual({ kind: "ci.finished", ref: REF });
    expect(deliver("workflow_run", "hook-workflow_run.json")).toEqual({ kind: "ci.finished", ref: "ghe.acme.internal/acme/widgets#12" });
    expect(deliver("workflow_run", "hook-workflow_run-push.json")).toBeNull();
    expect(deliver("ping", "hook-pull_request-opened.json")).toBeNull();
  });

  test("bad, missing or unkeyed signatures are refused with 401", () => {
    const body = fixture("github", "hook-pull_request-opened.json");
    const bad = (h: Record<string, string>, secret = SECRET) => {
      try {
        parseGitHubWebhook({ "X-GitHub-Event": "pull_request", ...h }, body, secret);
      } catch (e) {
        return (e as { status: number }).status;
      }
      return 0;
    };
    expect(bad({ "X-Hub-Signature-256": sign(body, "other-secret") })).toBe(401);
    expect(bad({ "X-Hub-Signature-256": sign(body + " ") })).toBe(401);
    expect(bad({ "X-Hub-Signature-256": sign(body).slice(0, -2) })).toBe(401);
    expect(bad({ "X-Hub-Signature-256": sign(body).replace("sha256=", "sha1=") })).toBe(401);
    expect(bad({})).toBe(401);
    expect(bad({ "X-Hub-Signature-256": sign(body, "") }, "")).toBe(401);
    // Header names are case-insensitive; the hex may be upper case.
    expect(bad({ "x-hub-signature-256": sign(body).toUpperCase().replace("SHA256=", "sha256=") })).toBe(0);
  });

  test("the provider method is the same parser", () => {
    const body = fixture("github", "hook-pull_request-opened.json");
    expect(github.parseWebhook!({ "x-github-event": "pull_request", "x-hub-signature-256": sign(body) }, body, SECRET)).toEqual({ kind: "pr.opened", ref: REF });
  });
});
