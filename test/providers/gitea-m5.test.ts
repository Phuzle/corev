import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { gitea, parseGiteaRef } from "../../src/providers/gitea";
import { account, AI_LINE, fixture, fixtureJson, postInput, rejection, replay } from "./replay";

// Gitea / Forgejo M5 methods: open PRs (with ETag), comments, replies, commit
// statuses, branch history, the base tree, and comment ids from posting.

const API = "https://codeberg.org/api/v1";
const AUTH = "token gt_test_7f3a";
const HEAD = "9a8b7c6d5e4f30211203f4e5d6c7b8a9f0e1d2c3";
const BASE = "1f2e3d4c5b6a79881726354453627180a9b8c7d6";
const acc = account({ kind: "gitea", host: "codeberg.org", auth: { type: "token", token: "gt_test_7f3a" } });
const REF = "codeberg.org/acme/widgets#12";
const REPO = "codeberg.org/acme/widgets";
const PR = `${API}/repos/acme/widgets/pulls/12`;

const pull = (n: number, extra: Record<string, unknown> = {}) => ({
  number: n,
  title: `PR ${n}`,
  user: { login: "alice" },
  head: { sha: `${n}`.padStart(40, "a") },
  labels: [{ name: "corev" }],
  draft: false,
  updated_at: "2026-12-10T10:00:00Z",
  ...extra,
});

describe("gitea: open", () => {
  test("open PRs with their head, labels and draft state, plus the ETag", async () => {
    const r = replay([{ url: `${API}/repos/acme/widgets/pulls?state=open&sort=recentupdate&limit=50&page=1`, json: [pull(12), pull(13, { title: "WIP: later", labels: [] })], headers: { etag: '"abc"' } }], AUTH);
    const out = await gitea.open!(acc, REPO, r.fetch);
    expect(out.etag).toBe('"abc"');
    expect(out.items).toEqual([
      { ref: REF, number: 12, title: "PR 12", author: "alice", head_sha: pull(12).head.sha, labels: ["corev"], draft: false, updated: "2026-12-10T10:00:00Z" },
      { ref: "codeberg.org/acme/widgets#13", number: 13, title: "WIP: later", author: "alice", head_sha: pull(13).head.sha, labels: [], draft: true, updated: "2026-12-10T10:00:00Z" },
    ]);
    r.done();
  });

  test("an unchanged list (304) answers notModified", async () => {
    const r = replay([{ url: `${API}/repos/acme/widgets/pulls?state=open&sort=recentupdate&limit=50&page=1`, status: 304, text: "" }], AUTH);
    expect(await gitea.open!(acc, REPO, r.fetch, { etag: '"abc"' })).toEqual({ items: [], etag: '"abc"', notModified: true });
    expect(r.calls[0].headers.get("if-none-match")).toBe('"abc"');
    r.done();
  });

  test("full pages lead to the next page", async () => {
    const page1 = Array.from({ length: 50 }, (_, i) => pull(i + 1));
    const r = replay(
      [
        { url: `${API}/repos/acme/widgets/pulls?state=open&sort=recentupdate&limit=50&page=1`, json: page1 },
        { url: `${API}/repos/acme/widgets/pulls?state=open&sort=recentupdate&limit=50&page=2`, json: [pull(51)] },
      ],
      AUTH,
    );
    expect((await gitea.open!(acc, REPO, r.fetch)).items).toHaveLength(51);
    r.done();
  });

  test("a repo that isn't this host's is a 400", async () => {
    expect((await rejection(gitea.open!(acc, "github.com/acme/widgets", replay([], AUTH).fetch))).status).toBe(400);
  });
});

describe("gitea: comments and replies", () => {
  test("comments created after `since`, oldest first", async () => {
    const since = "2026-12-10T10:00:00Z";
    const r = replay(
      [
        {
          url: `${API}/repos/acme/widgets/issues/12/comments?since=${encodeURIComponent(since)}`,
          json: [
            { id: 3, body: "@corev review deep", user: { login: "bob" }, created_at: "2026-12-10T10:05:00Z" },
            { id: 1, body: "edited old comment", user: { login: "bob" }, created_at: "2026-12-09T09:00:00Z", updated_at: "2026-12-10T10:01:00Z" },
            { id: 2, body: "@corev review", user: { login: "alice" }, created_at: "2026-12-10T10:02:00Z" },
          ],
        },
      ],
      AUTH,
    );
    expect(await gitea.comments!(acc, REF, since, r.fetch)).toEqual([
      { id: "2", body: "@corev review", author: "alice", at: "2026-12-10T10:02:00Z" },
      { id: "3", body: "@corev review deep", author: "bob", at: "2026-12-10T10:05:00Z" },
    ]);
    r.done();
  });

  test("posting maps each comment's key to '<review>/<comment>'", async () => {
    const input = postInput(REF, HEAD, BASE);
    input.comments[0].key = "f1";
    input.comments[1].key = "f2";
    const r = replay(
      [
        { method: "POST", url: `${PR}/reviews`, json: fixtureJson("gitea", "review.json") },
        {
          url: `${PR}/reviews/5512/comments`,
          json: [
            { id: 901, path: "src/cart.ts", body: input.comments[1].body, position: 0, original_position: 14 },
            { id: 900, path: "src/cart.ts", body: input.comments[0].body, position: 13, original_position: 0 },
          ],
        },
      ],
      AUTH,
    );
    const res = await gitea.post(acc, input, r.fetch);
    expect(res).toMatchObject({ inline: 2, failed: 0, ids: { f1: "5512/900", f2: "5512/901" } });
    r.done();
  });

  test("a reply is a COMMENT review on the same file, line and commit", async () => {
    const r = replay(
      [
        { url: `${PR}/reviews/5512/comments`, json: [{ id: 900, path: "src/cart.ts", body: "x", position: 13, original_position: 0, commit_id: HEAD, html_url: "https://codeberg.org/acme/widgets/pulls/12/files#issuecomment-900" }] },
        {
          method: "POST",
          url: `${PR}/reviews`,
          body: { event: "COMMENT", body: "", commit_id: HEAD, comments: [{ path: "src/cart.ts", body: "🤖 _AI agent comment (corev)_\n\nLooks fixed in abc123.", new_position: 13, old_position: 0 }] },
          json: { id: 5600, html_url: "https://codeberg.org/acme/widgets/pulls/12#issuecomment-5600" },
        },
      ],
      AUTH,
    );
    expect(await gitea.reply!(acc, REF, "5512/900", "Looks fixed in abc123.", r.fetch)).toEqual({ url: "https://codeberg.org/acme/widgets/pulls/12#issuecomment-5600" });
    r.done();
  });

  test("a reply to an unknown or malformed id fails before posting", async () => {
    expect((await rejection(gitea.reply!(acc, REF, "900", "x", replay([], AUTH).fetch))).status).toBe(400);
    const r = replay([{ url: `${PR}/reviews/5512/comments`, json: [] }], AUTH);
    expect((await rejection(gitea.reply!(acc, REF, "5512/999", "x", r.fetch))).status).toBe(404);
    r.done();
  });
});

describe("gitea: CI checks", () => {
  const statuses = {
    state: "failure",
    statuses: [
      { id: 71, context: "ci / test (push)", status: "failure", target_url: "https://codeberg.org/acme/widgets/actions/runs/9/jobs/0", created_at: "2026-12-10T10:00:00Z", updated_at: "2026-12-10T10:04:00Z" },
      { id: 72, context: "ci / lint (push)", status: "success", target_url: "", created_at: "2026-12-10T10:00:00Z", updated_at: "2026-12-10T10:01:00Z" },
      { id: 73, context: "deploy-preview", status: "pending", target_url: null, created_at: "2026-12-10T10:00:00Z", updated_at: "2026-12-10T10:00:30Z" },
      { id: 74, context: "lighthouse", status: "warning", created_at: "2026-12-10T10:00:00Z", updated_at: "2026-12-10T10:02:00Z" },
    ],
  };

  test("commit statuses (Gitea / Forgejo Actions report here too)", async () => {
    const r = replay([{ url: `${API}/repos/acme/widgets/commits/${HEAD}/status?limit=100`, json: statuses }], AUTH);
    expect(await gitea.checks!(acc, REF, HEAD, r.fetch)).toEqual([
      { id: "71", name: "ci / test (push)", state: "failed", url: "https://codeberg.org/acme/widgets/actions/runs/9/jobs/0", started: "2026-12-10T10:00:00Z", finished: "2026-12-10T10:04:00Z" },
      { id: "72", name: "ci / lint (push)", state: "passed", url: null, started: "2026-12-10T10:00:00Z", finished: "2026-12-10T10:01:00Z" },
      { id: "73", name: "deploy-preview", state: "running", url: null, started: "2026-12-10T10:00:00Z" },
      { id: "74", name: "lighthouse", state: "neutral", url: null, started: "2026-12-10T10:00:00Z", finished: "2026-12-10T10:02:00Z" },
    ]);
    r.done();
  });

  test("no job log API: checkLog answers null without a request", async () => {
    const r = replay([], AUTH);
    expect(await gitea.checkLog!(acc, REF, "71", r.fetch)).toBeNull();
    r.done();
  });

  test("branch history: the latest commits, newest first, each with its statuses", async () => {
    const r = replay(
      [
        { url: `${API}/repos/acme/widgets/commits?sha=main&limit=2&stat=false&verification=false&files=false`, json: [{ sha: "c2" }, { sha: "c1" }] },
        { url: `${API}/repos/acme/widgets/commits/c2/status?limit=100`, json: { statuses: [statuses.statuses[0]] } },
        { url: `${API}/repos/acme/widgets/commits/c1/status?limit=100`, json: { statuses: [] } },
      ],
      AUTH,
    );
    const out = await gitea.branchChecks!(acc, REPO, "main", 2, r.fetch);
    expect(out.map((x) => [x.sha, x.checks.map((c) => `${c.name}:${c.state}`)])).toEqual([
      ["c2", ["ci / test (push):failed"]],
      ["c1", []],
    ]);
    r.done();
  });
});

describe("gitea: base tree", () => {
  test("every blob on the base commit, paged, with sizes", async () => {
    const page1 = { tree: [...Array.from({ length: 999 }, (_, i) => ({ path: `f${i}.ts`, type: "blob", size: i })), { path: "src", type: "tree" }], truncated: false, page: 1, total_count: 1002 };
    const page2 = { tree: [{ path: ".corev/memory/notes.md", type: "blob", size: 12 }, { path: "src/a.ts", type: "blob", size: 7 }], truncated: false, page: 2, total_count: 1002 };
    const r = replay(
      [
        { url: PR, json: fixtureJson("gitea", "pr.json") },
        { url: `${PR}.diff`, text: fixture("gitea", "pr.diff") },
        { url: `${API}/repos/acme/widgets/git/trees/${BASE}?recursive=true&per_page=1000&page=1`, json: page1 },
        { url: `${API}/repos/acme/widgets/git/trees/${BASE}?recursive=true&per_page=1000&page=2`, json: page2 },
      ],
      AUTH,
    );
    const c = await gitea.fetch(acc, parseGiteaRef(REF)!, r.fetch);
    const t = await c.baseTree!();
    expect(t!.files).toHaveLength(1001);
    expect(t!.files).toContain(".corev/memory/notes.md");
    expect(t!.sizes!["src/a.ts"]).toBe(7);
    expect(t!.truncated).toBeUndefined();
    r.done();
  });
});

describe("gitea: webhook signatures", () => {
  const body = fixture("gitea", "hook-pull_request.json");
  const sig = (s: string) => createHmac("sha256", s).update(body).digest("hex");

  test("a signature made with another secret, or over another body, is a 401", () => {
    expect(() => gitea.parseWebhook!({ "X-Gitea-Signature": sig("other") }, body, "s3cret")).toThrow(/doesn't match/);
    expect(() => gitea.parseWebhook!({ "X-Forgejo-Signature": sig("s3cret") }, body + " ", "s3cret")).toThrow(/doesn't match/);
    expect(() => gitea.parseWebhook!({ "X-Gitea-Signature": "zz" }, body, "s3cret")).toThrow(/doesn't match/);
    expect(gitea.parseWebhook!({ "X-Gitea-Signature": sig("s3cret"), "X-Gitea-Event": "pull_request" }, body, "s3cret")).not.toBeNull();
  });
});

test("AI line stays first in the posted body", () => {
  expect(postInput(REF, HEAD, BASE).body.startsWith(AI_LINE)).toBe(true);
});
