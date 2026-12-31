// GitLab (v1 provider, global fetch) against recorded responses: position hardening
// (renames, removed and context lines, line_code ranges, the general-note fallback,
// "head moved"), the M5 methods, and webhook tokens and mapping.

import { afterEach, describe, expect, test } from "bun:test";
import { newWorkspace } from "../../src/config";
import { cleanGitLabLog, diffLines, gitlab, glPosition, lineCode, parseGitLabWebhook } from "../../src/providers/gitlab";
import type { PostComment, PostInput } from "../../src/providers/types";
import { AI_LINE, fixture, fixtureJson, rejection, replay } from "./replay";

const fx = (name: string) => fixtureJson("gitlab", name);
const PROJ = "https://gitlab.com/api/v4/projects/acme%2Fshop%2Fapi";
const MR = `${PROJ}/merge_requests/5`;
const AUTH = "Bearer oauth-test";
const HEAD = "5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f";
const BASE = "0a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3";
const START = "f0e1d2c3b4a5968778695a4b3c2d1e0f9a8b7c6d";
const REF = "gitlab.com/acme/shop/api!5";
const CART = "193049bec91c6d17604cc3d408ff8fa812945e8e"; // sha1("src/cart.ts")

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function ws(token = "oauth-test") {
  const w = newWorkspace("t", "t");
  w.gitlab.actor = "token";
  w.gitlab.token = token;
  return w;
}

const use = (r: ReturnType<typeof replay>) => (globalThis.fetch = r.fetch as typeof fetch);

const c = (over: Partial<PostComment> & Pick<PostComment, "line" | "side">): PostComment => ({ path: "src/cart.ts", old_path: "src/cart.ts", start_line: 0, body: `🤖 **Minor · note on line ${over.line}**`, ...over });
const input = (comments: PostComment[]): PostInput => ({ ref: REF, head_sha: HEAD, base_sha: BASE, start_sha: START, body: `${AI_LINE}\n\nNotes on the quantity check.`, comments });
const pos = (extra: Record<string, unknown>) => ({ position_type: "text", base_sha: BASE, start_sha: START, head_sha: HEAD, old_path: "src/cart.ts", new_path: "src/cart.ts", ...extra });

describe("gitlab: positions", () => {
  const files = fx("diffs.json") as { old_path: string; new_path: string; diff: string }[];
  const refs = { base_sha: BASE, start_sha: START, head_sha: HEAD };

  test("diffLines numbers lines and counters the way GitLab does", () => {
    const lines = diffLines(files[0].diff);
    expect(lines[3]).toEqual({ type: "old", old: 13, new: null, old_pos: 13, new_pos: 13 });
    expect(lines[4]).toEqual({ type: "new", old: null, new: 13, old_pos: 14, new_pos: 13 });
    expect(lines[8]).toEqual({ type: null, old: 14, new: 17, old_pos: 14, new_pos: 17 });
    expect(lines.at(-1)).toEqual({ type: null, old: 16, new: 19, old_pos: 16, new_pos: 19 });
    expect(lineCode("src/cart.ts", lines[4])).toBe(`${CART}_14_13`);
  });

  test("added, removed and context lines; a renamed file keeps both paths; a deleted file", () => {
    expect(glPosition(c({ side: "RIGHT", line: 13 }), refs, files[0])).toEqual(pos({ new_line: 13 }));
    expect(glPosition(c({ side: "LEFT", line: 15 }), refs, files[0])).toEqual(pos({ old_line: 15 }));
    // A context line needs both numbers, or GitLab refuses it.
    expect(glPosition(c({ side: "LEFT", line: 14, line_pair: { old: 14, new: null } }), refs, files[0])).toEqual(pos({ old_line: 14, new_line: 17 }));
    expect(glPosition(c({ side: "RIGHT", line: 2, path: "src/lib/money.ts", old_path: "src/util/money.ts" }), refs, files[1])).toEqual(pos({ old_path: "src/util/money.ts", new_path: "src/lib/money.ts", new_line: 2 }));
    expect(glPosition(c({ side: "LEFT", line: 2, path: "src/legacy.ts", old_path: "src/legacy.ts" }), refs, files[2])).toEqual(pos({ old_path: "src/legacy.ts", new_path: "src/legacy.ts", old_line: 2 }));
  });

  test("a range gets line_range with line codes", () => {
    expect(glPosition(c({ side: "RIGHT", start_line: 14, line: 16 }), refs, files[0])).toEqual(
      pos({ new_line: 16, line_range: { start: { line_code: `${CART}_14_14`, type: "new", new_line: 14 }, end: { line_code: `${CART}_14_16`, type: "new", new_line: 16 } } }),
    );
    // Across a context line: "old" type, both numbers.
    expect(glPosition(c({ side: "RIGHT", start_line: 16, line: 17 }), refs, files[0])).toMatchObject({
      line_range: { start: { line_code: `${CART}_14_16`, type: "new", new_line: 16 }, end: { line_code: `${CART}_14_17`, type: "old", old_line: 14, new_line: 17 } },
    });
  });

  test("a file GitLab didn't send a diff for (collapsed): the pair review.ts worked out", () => {
    expect(glPosition(c({ side: "RIGHT", line: 3, path: "big.json", old_path: "big.json", line_pair: { old: 2, new: 3 } }), refs)).toEqual(pos({ old_path: "big.json", new_path: "big.json", old_line: 2, new_line: 3 }));
  });
});

describe("gitlab: post", () => {
  const diffsRoute = { url: `${MR}/diffs?per_page=100&page=1`, json: fx("diffs.json") };

  test("blocks with “head moved, re-run” when diff_refs changed, and posts nothing", async () => {
    const r = replay([{ url: MR, json: fx("mr-moved.json") }], AUTH);
    use(r);
    const e = await rejection(gitlab.post!(ws(), input([c({ side: "RIGHT", line: 13 })])));
    expect(e.status).toBe(409);
    expect(e.message).toContain("head moved, re-run");
    expect(e.message).toContain("5e6f7a8b → 77777777");
    expect(r.calls.map((x) => x.method)).toEqual(["GET"]);
    r.done();
  });

  test("exact positions for every case, ids from PostComment.key, summary last", async () => {
    const cs = [
      c({ side: "RIGHT", line: 13, key: "k-added" }),
      c({ side: "LEFT", line: 15, key: "k-removed" }),
      c({ side: "LEFT", line: 14, key: "k-context" }),
      c({ side: "RIGHT", line: 2, path: "src/lib/money.ts", old_path: "src/util/money.ts", key: "k-renamed" }),
      c({ side: "RIGHT", start_line: 14, line: 16 }),
    ];
    const positions = [
      pos({ new_line: 13 }),
      pos({ old_line: 15 }),
      pos({ old_line: 14, new_line: 17 }),
      pos({ old_path: "src/util/money.ts", new_path: "src/lib/money.ts", new_line: 2 }),
      pos({ new_line: 16, line_range: { start: { line_code: `${CART}_14_14`, type: "new", new_line: 14 }, end: { line_code: `${CART}_14_16`, type: "new", new_line: 16 } } }),
    ];
    const ip = input(cs);
    const r = replay(
      [
        { url: MR, json: fx("mr.json") },
        diffsRoute,
        ...cs.map((x, i) => ({ method: "POST", url: `${MR}/discussions`, body: { body: x.body, position: positions[i] }, json: fx(`discussion-${i + 1}.json`) })),
        { method: "POST", url: `${MR}/notes`, body: { body: ip.body }, json: fx("note.json") },
      ],
      AUTH,
    );
    use(r);
    expect(await gitlab.post!(ws(), ip)).toEqual({
      url: "https://gitlab.com/acme/shop/api/-/merge_requests/5#note_3200",
      inline: 5,
      failed: 0,
      ids: {
        "k-added": "6a9c1750b37d513a43987b574953fceb50b03ce7",
        "k-removed": "87805b7c09016a7058e91bdbe7b29d1f284a39e6",
        "k-context": "1b8a2f0c4d5e6f708192a3b4c5d6e7f8091a2b3c",
        "k-renamed": "2c9b3e1d5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c",
      },
    });
    r.done();
  });

  test("a refused position falls back to a general thread that says where it belongs", async () => {
    const x = c({ side: "RIGHT", line: 13, key: "k1" });
    const ip = input([x]);
    const r = replay(
      [
        { url: MR, json: fx("mr.json") },
        diffsRoute,
        { method: "POST", url: `${MR}/discussions`, body: { body: x.body, position: pos({ new_line: 13 }) }, status: 400, json: fx("position-refused.json") },
        { method: "POST", url: `${MR}/discussions`, body: { body: `${x.body}\n\n_On \`src/cart.ts\` line 13: GitLab didn't accept it as a line comment._` }, json: fx("discussion-general.json") },
        { method: "POST", url: `${MR}/notes`, body: { body: ip.body }, json: fx("note.json") },
      ],
      AUTH,
    );
    use(r);
    expect(await gitlab.post!(ws(), ip)).toEqual({ url: "https://gitlab.com/acme/shop/api/-/merge_requests/5#note_3200", inline: 0, failed: 1, ids: { k1: "9f8e7d6c5b4a39281706f5e4d3c2b1a098765432" } });
    r.done();
  });

  test("when the general thread fails too, the comment goes into the summary", async () => {
    const x = c({ side: "RIGHT", line: 13 });
    const ip = input([x]);
    const r = replay(
      [
        { url: MR, json: fx("mr.json") },
        diffsRoute,
        { method: "POST", url: `${MR}/discussions`, status: 400, json: fx("position-refused.json") },
        { method: "POST", url: `${MR}/discussions`, status: 500, json: { message: "500 Internal Server Error" } },
        { method: "POST", url: `${MR}/notes`, body: { body: `${ip.body}\n\n**Comments that couldn't be placed on a line:**\n- \`src/cart.ts:13\` 🤖 **Minor · note on line 13**` }, json: fx("note.json") },
      ],
      AUTH,
    );
    use(r);
    expect(await gitlab.post!(ws(), ip)).toMatchObject({ inline: 0, failed: 1 });
    r.done();
  });

  test("a discussion GitLab kept without its position counts as not placed", async () => {
    const x = c({ side: "RIGHT", line: 13, key: "k1" });
    const ip = input([x]);
    const r = replay(
      [
        { url: MR, json: fx("mr.json") },
        diffsRoute,
        { method: "POST", url: `${MR}/discussions`, json: fx("discussion-general.json") },
        { method: "POST", url: `${MR}/notes`, json: fx("note.json") },
      ],
      AUTH,
    );
    use(r);
    expect(await gitlab.post!(ws(), ip)).toMatchObject({ inline: 0, failed: 1, ids: { k1: "9f8e7d6c5b4a39281706f5e4d3c2b1a098765432" } });
    r.done();
  });

  test("a token that can't write stops the post (403), without a fallback note", async () => {
    const r = replay(
      [
        { url: MR, json: fx("mr.json") },
        diffsRoute,
        { method: "POST", url: `${MR}/discussions`, status: 403, json: { message: "403 Forbidden" } },
      ],
      AUTH,
    );
    use(r);
    expect((await rejection(gitlab.post!(ws(), input([c({ side: "RIGHT", line: 13 })])))).status).toBe(403);
    r.done();
  });

  test("personal access tokens go in PRIVATE-TOKEN, not Authorization", async () => {
    const r = replay([{ url: MR, json: fx("mr.json") }, { method: "POST", url: `${MR}/notes`, json: fx("note.json") }], null as unknown as string);
    use(r);
    await gitlab.post!(ws("glpat-abc"), input([]));
    expect(r.calls.map((x) => x.headers.get("private-token"))).toEqual(["glpat-abc", "glpat-abc"]);
    r.done();
  });
});

describe("gitlab: open, comments, reply", () => {
  const OPEN = `${PROJ}/merge_requests?state=opened&order_by=updated_at&sort=desc&per_page=100`;

  test("open MRs with ETag; 304 is notModified", async () => {
    const r = replay(
      [
        { url: OPEN, json: fx("mrs-open.json"), headers: { etag: 'W/"e1"' } },
        { url: OPEN, status: 304, headers: { etag: 'W/"e1"' } },
      ],
      AUTH,
    );
    use(r);
    const first = await gitlab.open!(ws(), "acme/shop/api");
    expect(first.etag).toBe('W/"e1"');
    expect(first.items).toEqual([
      { ref: REF, number: 5, title: "Reject non-positive cart quantities", author: "alice", head_sha: HEAD, labels: ["backend", "corev"], draft: false, updated: "2026-12-10T09:30:00.000Z" },
      { ref: "gitlab.com/acme/shop/api!6", number: 6, title: "Draft: new checkout", author: "bob", head_sha: "abcabcabcabcabcabcabcabcabcabcabcabcabca", labels: [], draft: true, updated: "2026-12-10T08:00:00.000Z" },
    ]);
    expect(await gitlab.open!(ws(), "acme/shop/api", { etag: 'W/"e1"' })).toEqual({ items: [], etag: 'W/"e1"', notModified: true });
    expect(r.calls[1].headers.get("if-none-match")).toBe('W/"e1"');
    r.done();
  });

  test("comments since a time: no system notes, oldest first, paging stops at older notes", async () => {
    const NOTES = `${MR}/notes?sort=desc&order_by=created_at&per_page=100`;
    let r = replay([{ url: NOTES, json: fx("notes.json"), headers: { link: `<${NOTES}&page=2>; rel="next"` } }], AUTH);
    use(r);
    expect(await gitlab.comments!(ws(), REF, "2026-12-10T09:30:00Z")).toEqual([{ id: "3010", body: "@corev review deep", author: "alice", at: "2026-12-10T09:40:00.000Z" }]);
    r.done();

    r = replay(
      [
        { url: NOTES, json: fx("notes.json"), headers: { link: `<${NOTES}&page=2>; rel="next"` } },
        { url: `${NOTES}&page=2`, json: fx("notes-old.json") },
      ],
      AUTH,
    );
    use(r);
    expect((await gitlab.comments!(ws(), REF, "2026-12-10T09:00:00Z")).map((n) => n.id)).toEqual(["3008", "3010"]);
    r.done();
  });

  test("reply goes into the discussion corev started", async () => {
    const r = replay([{ method: "POST", url: `${MR}/discussions/6a9c1750b37d513a43987b574953fceb50b03ce7/notes`, body: { body: "Looks fixed in 5e6f7a8b." }, json: fx("reply.json") }], AUTH);
    use(r);
    expect(await gitlab.reply!(ws(), REF, "6a9c1750b37d513a43987b574953fceb50b03ce7", "Looks fixed in 5e6f7a8b.")).toEqual({ url: "https://gitlab.com/acme/shop/api/-/merge_requests/5#note_3300" });
    expect((await rejection(gitlab.reply!(ws(), REF, "../x", "x"))).status).toBe(400);
    r.done();
  });
});

describe("gitlab: CI", () => {
  test("jobs of the commit's MR pipelines, newest pipeline wins per name, plus external statuses", async () => {
    const r = replay(
      [
        { url: `${MR}/pipelines?per_page=100`, json: fx("mr-pipelines.json") },
        { url: "https://gitlab.com/api/v4/projects/4321/pipelines/7712/jobs?per_page=100", json: fx("jobs-7712.json") },
        { url: "https://gitlab.com/api/v4/projects/4321/pipelines/7700/jobs?per_page=100", json: fx("jobs-7700.json") },
        { url: `${PROJ}/repository/commits/${HEAD}/statuses?per_page=100`, json: fx("statuses.json") },
      ],
      AUTH,
    );
    use(r);
    const checks = await gitlab.checks!(ws(), REF, HEAD);
    expect(checks.map((x) => [x.id, x.name, x.state])).toEqual([
      ["88001", "test", "failed"],
      ["88002", "lint", "passed"],
      ["88003", "audit", "neutral"],
      ["88004", "deploy:review", "skipped"],
      ["87005", "build", "running"],
      ["status:99001", "jenkins/integration", "passed"],
    ]);
    expect(checks[0]).toEqual({ id: "88001", name: "test", state: "failed", url: "https://gitlab.com/acme/shop/api/-/jobs/88001", started: "2026-12-10T09:31:00.000Z", finished: "2026-12-10T09:33:00.000Z" });
    r.done();
  });

  test("job log: tail of the trace without colours or section markers; statuses have none", async () => {
    const r = replay(
      [
        { url: `${PROJ}/jobs/88001/trace`, text: fixture("gitlab", "trace.txt") },
        { url: `${PROJ}/jobs/88009/trace`, status: 404, json: { message: "404 Not Found" } },
      ],
      AUTH,
    );
    use(r);
    expect(await gitlab.checkLog!(ws(), REF, "88001")).toBe('Running with gitlab-runner 17.6.0\nExecuting "step_script" stage of the job script\n$ bun test\n(fail) addItem > rejects zero\nERROR: Job failed: exit code 1\n');
    expect(await gitlab.checkLog!(ws(), REF, "88009")).toBeNull();
    expect(await gitlab.checkLog!(ws(), REF, "status:99001")).toBeNull();
    r.done();
  });

  test("cleanGitLabLog on its own", () => {
    expect(cleanGitLabLog("section_start:1:build[collapsed=true]\r\u001b[0Kok\r\nprogress\rdone\n")).toBe("ok\r\nprogress\ndone\n");
  });

  test("branch checks: the newest pipeline of each base commit", async () => {
    const CAFE = "cafecafecafecafecafecafecafecafecafecafe";
    const r = replay(
      [
        { url: `${PROJ}/repository/commits?ref_name=main&per_page=2`, json: fx("commits-main.json") },
        { url: `${PROJ}/pipelines?sha=${BASE}&ref=main&order_by=id&sort=desc&per_page=5`, json: fx("pipelines-base.json") },
        { url: `${PROJ}/pipelines?sha=${CAFE}&ref=main&order_by=id&sort=desc&per_page=5`, json: fx("pipelines-cafe.json") },
        { url: "https://gitlab.com/api/v4/projects/4321/pipelines/7600/jobs?per_page=100", json: fx("jobs-7600.json") },
        { url: `${PROJ}/repository/commits/${BASE}/statuses?per_page=100`, json: [] },
        { url: `${PROJ}/repository/commits/${CAFE}/statuses?per_page=100`, json: [] },
      ],
      AUTH,
    );
    use(r);
    const out = await gitlab.branchChecks!(ws(), "acme/shop/api", "main", 2);
    expect(out.map((x) => [x.sha, x.checks.map((k) => `${k.name}:${k.state}`)])).toEqual([
      [BASE, ["test:failed", "lint:passed"]],
      [CAFE, []],
    ]);
    r.done();
  });
});

describe("gitlab: base tree", () => {
  test("the base commit's files over keyset pages", async () => {
    const TREE = `${PROJ}/repository/tree?ref=${BASE}&recursive=true&per_page=100&pagination=keyset`;
    const r = replay(
      [
        { url: MR, json: fx("mr.json") },
        { url: `${MR}/diffs?per_page=100&page=1`, json: fx("diffs.json") },
        { url: TREE, json: fx("tree-1.json"), headers: { link: `<${TREE}&page_token=b2>; rel="next"` } },
        { url: `${TREE}&page_token=b2`, json: fx("tree-2.json") },
      ],
      AUTH,
    );
    use(r);
    const ch = await gitlab.fetch(ws(), REF);
    expect(await ch.baseTree!()).toEqual({ files: [".corev/memory/cart.md", "package.json", "src/cart.ts"], truncated: false });
    r.done();
  });
});

describe("gitlab: webhooks", () => {
  const SECRET = "gl-hook-secret";
  const deliver = (event: string, name: string, token: string | null = SECRET) =>
    parseGitLabWebhook({ "X-Gitlab-Event": event, ...(token === null ? {} : { "X-Gitlab-Token": token }) }, fixture("gitlab", name), SECRET);

  test("a draft says so until it's marked ready", () => {
    const send = (attrs: Record<string, unknown>, changes = {}) => {
      const p = JSON.parse(fixture("gitlab", "hook-mr-open.json"));
      return parseGitLabWebhook({ "X-Gitlab-Event": "Merge Request Hook", "X-Gitlab-Token": SECRET }, JSON.stringify({ ...p, object_attributes: { ...p.object_attributes, ...attrs }, changes }), SECRET);
    };
    expect(send({ action: "open", draft: true })).toEqual({ kind: "pr.opened", ref: REF, draft: true });
    expect(send({ action: "update", oldrev: "a1", work_in_progress: true, draft: undefined })).toEqual({ kind: "pr.updated", ref: REF, draft: true });
    expect(send({ action: "update", draft: false }, { draft: { previous: true, current: false } })).toEqual({ kind: "pr.opened", ref: REF });
  });

  test("merge request opened, pushed to, labelled; other updates are ignored", () => {
    expect(deliver("Merge Request Hook", "hook-mr-open.json")).toEqual({ kind: "pr.opened", ref: REF });
    expect(deliver("Merge Request Hook", "hook-mr-push.json")).toEqual({ kind: "pr.updated", ref: REF });
    expect(deliver("Merge Request Hook", "hook-mr-labels.json")).toEqual({ kind: "pr.labeled", ref: REF, label: "corev:review" });
    expect(deliver("Merge Request Hook", "hook-mr-title.json")).toBeNull();
  });

  test("notes on MRs (host from the payload, self-managed too); not on issues", () => {
    expect(deliver("Note Hook", "hook-note.json")).toEqual({ kind: "pr.comment", ref: "gitlab.acme.internal/acme/shop/api!5", comment: { body: "@corev review deep", author: "alice" } });
    expect(deliver("Note Hook", "hook-note-issue.json")).toBeNull();
  });

  test("a finished MR pipeline → ci.finished; a running one is ignored", () => {
    expect(deliver("Pipeline Hook", "hook-pipeline.json")).toEqual({ kind: "ci.finished", ref: REF });
    expect(deliver("Pipeline Hook", "hook-pipeline-running.json")).toBeNull();
  });

  test("a wrong, missing or unset token is refused with 401", () => {
    const status = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as { status: number }).status;
      }
      return 0;
    };
    expect(status(() => deliver("Merge Request Hook", "hook-mr-open.json", "wrong"))).toBe(401);
    expect(status(() => deliver("Merge Request Hook", "hook-mr-open.json", `${SECRET}x`))).toBe(401);
    expect(status(() => deliver("Merge Request Hook", "hook-mr-open.json", null))).toBe(401);
    expect(status(() => parseGitLabWebhook({ "x-gitlab-token": "" }, "{}", ""))).toBe(401);
    expect(status(() => parseGitLabWebhook({ "x-gitlab-token": SECRET }, "not json", SECRET))).toBe(400);
  });

  test("the provider method is the same parser", () => {
    expect(gitlab.parseWebhook!({ "x-gitlab-token": SECRET }, fixture("gitlab", "hook-mr-open.json"), SECRET)).toEqual({ kind: "pr.opened", ref: REF });
  });
});

describe("gitlab: hosts", () => {
  test("the token never goes to a host other than the workspace's GitLab", async () => {
    const r = replay([], AUTH);
    use(r);
    for (const call of [
      gitlab.fetch(ws(), "https://elsewhere.example/acme/widgets/-/merge_requests/1"),
      gitlab.fetch(ws(), "elsewhere.example/acme/widgets!1"),
      gitlab.open!(ws(), "elsewhere.example/acme/widgets"),
    ]) {
      const e = await rejection(call);
      expect(e.status).toBe(400);
      expect(e.message).toContain("isn't this workspace's GitLab");
    }
    r.done();
  });
});
