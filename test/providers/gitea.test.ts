import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { annotateDiff } from "../../src/diff";
import { gitea, parseGiteaRef } from "../../src/providers/gitea";
import type { HostAccount } from "../../src/providers/host";
import { account, AI_LINE, basic, fixture, fixtureJson, postInput, rejection, replay } from "./replay";

const API = "https://codeberg.org/api/v1";
const AUTH = "token gt_test_7f3a";
const HEAD = "9a8b7c6d5e4f30211203f4e5d6c7b8a9f0e1d2c3";
const BASE = "1f2e3d4c5b6a79881726354453627180a9b8c7d6";
const MERGE_BASE = "0d1c2b3a49586776655443322110ffeeddccbbaa";
const acc = account({ kind: "gitea", host: "codeberg.org", auth: { type: "token", token: "gt_test_7f3a" } });
const fx = (name: string) => fixtureJson("gitea", name);
const ref = parseGiteaRef("https://codeberg.org/acme/widgets/pulls/12")!;

describe("gitea: parseRef", () => {
  const self: HostAccount = account({ kind: "gitea", host: "git.example.com:3000", auth: { type: "token", token: "x" } });

  test("PR links on any host", () => {
    expect(parseGiteaRef("https://codeberg.org/acme/widgets/pulls/12")).toEqual({
      kind: "gitea",
      host: "codeberg.org",
      owner: "acme",
      repo: "widgets",
      number: 12,
      ref: "codeberg.org/acme/widgets#12",
    });
    expect(parseGiteaRef("https://Codeberg.org/acme/widgets/pulls/12/files?style=split")?.ref).toBe("codeberg.org/acme/widgets#12");
    expect(parseGiteaRef("  https://codeberg.org/acme/widgets/pulls/12#issuecomment-5  ")?.number).toBe(12);
    // A self-hosted Forgejo under a sub-path keeps the sub-path in its host.
    expect(parseGiteaRef("http://git.example.com:3000/forgejo/team/api/pulls/5")).toMatchObject({ host: "git.example.com:3000/forgejo", owner: "team", repo: "api", number: 5 });
  });

  test("short refs only for Codeberg and account hosts", () => {
    expect(parseGiteaRef("codeberg.org/acme/widgets#12")?.ref).toBe("codeberg.org/acme/widgets#12");
    expect(parseGiteaRef("git.example.com:3000/team/api#5", [self])).toMatchObject({ host: "git.example.com:3000", owner: "team", repo: "api", number: 5 });
    expect(parseGiteaRef("git.example.com:3000/team/api#5")).toBeNull();
    // The canonical ref parses back to itself.
    expect(parseGiteaRef(ref.ref)).toEqual(ref);
  });

  test("not Gitea", () => {
    for (const s of [
      "https://github.com/acme/widgets/pull/12",
      "https://gitlab.com/acme/widgets/-/merge_requests/12",
      "https://bitbucket.org/acme/widgets/pull-requests/12",
      "https://codeberg.org/acme/widgets/issues/12",
      "https://codeberg.org/acme/widgets/pulls",
      "https://codeberg.org/acme/widgets/pulls/0",
      "https://codeberg.org/../widgets/pulls/3",
      "https://codeberg.org/acme/%2e%2e/pulls/3",
      "acme/widgets#12",
      "github.com/acme/widgets#12",
      "",
    ]) {
      expect(parseGiteaRef(s, [self])).toBeNull();
    }
  });
});

describe("gitea: account calls", () => {
  test("whoami", async () => {
    const r = replay([{ url: `${API}/user`, json: fx("user.json") }], AUTH);
    expect(await gitea.whoami(acc, r.fetch)).toEqual({ login: "corev-bot", via: "access token" });
    r.done();
  });

  test("a rejected token is a 401 that says so", async () => {
    const r = replay([{ url: `${API}/user`, status: 401, json: { message: "user does not exist [uid: 0, name: ]", url: "https://codeberg.org/api/swagger" } }], AUTH);
    const e = await rejection(gitea.whoami(acc, r.fetch));
    expect(e.status).toBe(401);
    expect(e.message).toContain("rejected the token");
    expect(e.message).not.toContain("gt_test_7f3a");
    r.done();
  });

  test("self-hosted: api_base and basic auth", async () => {
    const own = account({ kind: "gitea", host: "git.example.com:3000", api_base: "http://git.example.com:3000/", auth: { type: "basic", username: "ci", password: "pw" } });
    const r = replay([{ url: "http://git.example.com:3000/api/v1/user", json: { login: "ci" } }], basic("ci", "pw"));
    expect(await gitea.whoami(own, r.fetch)).toEqual({ login: "ci", via: "password" });
    r.done();
  });

  test("lists: review requested and mine", async () => {
    expect(gitea.lists(acc)).toEqual([
      { id: "requested", label: "Review requested" },
      { id: "mine", label: "My open PRs" },
    ]);
    const r = replay(
      [
        { url: `${API}/repos/issues/search?type=pulls&state=open&review_requested=true&limit=50`, json: fx("issues-search.json") },
        { url: `${API}/repos/issues/search?type=pulls&state=open&created=true&limit=50`, json: [] },
      ],
      AUTH,
    );
    const items = await gitea.list(acc, "requested", r.fetch);
    expect(items).toEqual([
      {
        ref: "codeberg.org/acme/widgets#12",
        provider: "gitea",
        repo: "codeberg.org/acme/widgets",
        number: 12,
        title: "Validate quantities before checkout",
        author: "alice",
        updated: "2026-12-09T16:03:10Z",
        draft: false,
        url: "https://codeberg.org/acme/widgets/pulls/12",
      },
      expect.objectContaining({ ref: "codeberg.org/acme/design#3", draft: true }),
    ]);
    expect(await gitea.list(acc, "mine", r.fetch)).toEqual([]);
    expect((await rejection(gitea.list(acc, "assigned", r.fetch))).status).toBe(400);
    r.done();
  });
});

describe("gitea: fetch", () => {
  const routes = () => [
    { url: `${API}/repos/acme/widgets/pulls/12`, json: fx("pr.json") },
    { url: `${API}/repos/acme/widgets/pulls/12.diff`, text: fixture("gitea", "pr.diff") },
  ];

  test("PR metadata and a diff annotateDiff reads with the right line numbers", async () => {
    const r = replay(routes(), AUTH);
    const c = await gitea.fetch(acc, ref, r.fetch);
    expect(c).toMatchObject({
      ref: "codeberg.org/acme/widgets#12",
      provider: "gitea",
      owner: "acme",
      repo: "codeberg.org/acme/widgets",
      number: 12,
      title: "Validate quantities before checkout",
      body: "Rejects zero and negative quantities.",
      author: "alice",
      url: "https://codeberg.org/acme/widgets/pulls/12",
      base_label: "main",
      head_label: "validate-qty",
      head_sha: HEAD,
      base_sha: MERGE_BASE,
      can_post: true,
    });
    const a = annotateDiff(c.diff);
    expect(a.files.map((f) => [f.path, f.status, f.additions, f.deletions])).toEqual([
      ["src/cart.ts", "modified", 4, 2],
      ["src/limits.ts", "added", 3, 0],
    ]);
    const hunk = a.anchors["src/cart.ts"].hunks[0];
    expect(hunk.RIGHT.filter((l) => l.kind === "add").map((l) => l.line)).toEqual([13, 14, 15, 16]);
    expect(hunk.LEFT.filter((l) => l.kind === "del").map((l) => l.line)).toEqual([13, 14]);
    expect(hunk.RIGHT.find((l) => l.text === "  cart.updated = Date.now();")).toMatchObject({ line: 17, other: 15, kind: "ctx" });
    r.done();
  });

  test("readHead / readBase read raw files at the right commits; no path escapes", async () => {
    const r = replay(
      [
        ...routes(),
        { url: `${API}/repos/acme/widgets/raw/src/limits.ts?ref=${HEAD}`, text: "export const MAX_QTY = 999;\n" },
        { url: `${API}/repos/acme/widgets/raw/.corev/skills/style%20guide/SKILL.md?ref=${BASE}`, text: "# style\n" },
        { url: `${API}/repos/acme/widgets/raw/REVIEW.md?ref=${BASE}`, status: 404, json: { message: "not found" } },
      ],
      AUTH,
    );
    const c = await gitea.fetch(acc, ref, r.fetch);
    expect(await c.readHead("src/limits.ts")).toBe("export const MAX_QTY = 999;\n");
    expect(await c.readBase(".corev/skills/style guide/SKILL.md")).toBe("# style\n");
    expect(await c.readBase("REVIEW.md")).toBeNull();
    // A path that would resolve to another API endpoint never leaves corev.
    for (const p of ["../../../user", "src/%2e%2e/%2E%2E/x", "a//b", "./x"]) expect(await c.readHead(p)).toBeNull();
    r.done();
  });

  test("a missing PR is a 404 that names it", async () => {
    const r = replay([{ url: `${API}/repos/acme/widgets/pulls/12`, status: 404, json: { errors: null, message: "not found", url: "https://codeberg.org/api/swagger" } }], AUTH);
    const e = await rejection(gitea.fetch(acc, ref, r.fetch));
    expect(e.status).toBe(404);
    expect(e.message).toBe("Gitea (codeberg.org): pull request codeberg.org/acme/widgets#12 wasn't found, or the token can't see it (404)");
    r.done();
  });

  test("a body over the cap is refused, not read whole", async () => {
    const r = replay([{ url: `${API}/repos/acme/widgets/pulls/12`, json: fx("pr.json") }, { url: `${API}/repos/acme/widgets/pulls/12.diff`, text: "x", headers: { "content-length": String(64 << 20) } }], AUTH);
    expect((await rejection(gitea.fetch(acc, ref, r.fetch))).message).toContain("over 20 MB");
    r.done();
  });
});

describe("gitea: post", () => {
  const input = postInput(ref.ref, HEAD, BASE);
  const review = (body: string, comments: unknown[]) => ({ event: "COMMENT", body, commit_id: HEAD, comments });

  test("one COMMENT review with inline comments on added and removed lines", async () => {
    const r = replay(
      [
        {
          method: "POST",
          url: `${API}/repos/acme/widgets/pulls/12/reviews`,
          body: review(input.body, [
            { path: "src/cart.ts", body: input.comments[0].body, new_position: 13, old_position: 0 },
            { path: "src/cart.ts", body: input.comments[1].body, old_position: 14, new_position: 0 },
          ]),
          json: fx("review.json"),
        },
      ],
      AUTH,
    );
    expect(await gitea.post(acc, input, r.fetch)).toEqual({ url: "https://codeberg.org/acme/widgets/pulls/12#issuecomment-5512", inline: 2, failed: 0 });
    r.done();
    const sent = r.calls[0].body as { body: string; event: string };
    expect(sent.body.split("\n")[0]).toBe(AI_LINE);
    expect(JSON.stringify(r.calls)).not.toMatch(/APPROVE|REQUEST_CHANGES/);
    expect(r.calls.every((c) => !/\/(merge|requested_reviewers)/.test(c.url))).toBe(true);
  });

  test("refused inline comments: the summary goes alone, lists them, and counts them failed", async () => {
    const r = replay(
      [
        { method: "POST", url: `${API}/repos/acme/widgets/pulls/12/reviews`, status: 422, json: { message: "line not in diff" } },
        {
          method: "POST",
          url: `${API}/repos/acme/widgets/pulls/12/reviews`,
          body: review(
            `${input.body}\n\n**Comments that couldn't be placed on a line:**\n` +
              "- `src/cart.ts:13` 🤖 **Minor · bug: NaN slips through** `Number.isInteger(NaN)` is false, so this is fine; but `Infinity` should be rejected too.\n" +
              "- `src/cart.ts:14` 🤖 **Nit · style: dropped else branch** The new braces change how this reads; keep both branches braced.",
            [],
          ),
          json: fx("review.json"),
        },
      ],
      AUTH,
    );
    expect(await gitea.post(acc, input, r.fetch)).toMatchObject({ inline: 0, failed: 2 });
    r.done();
  });

  test("a token without write access is a 403 naming the scope", async () => {
    const r = replay(
      [{ method: "POST", url: `${API}/repos/acme/widgets/pulls/12/reviews`, status: 403, json: { message: "token does not have at least one of required scope(s): [write:repository]" } }],
      AUTH,
    );
    const e = await rejection(gitea.post(acc, input, r.fetch));
    expect(e.status).toBe(403);
    expect(e.message).toContain(`needs the "write:repository" scope`);
    r.done();
  });
});

describe("gitea: webhooks", () => {
  const SECRET = "whsec-gitea-test";
  const sign = (body: string, secret = SECRET) => createHmac("sha256", secret).update(body).digest("hex");
  const opened = fixture("gitea", "hook-pull_request.json");

  test("a draft says so until its title says it's ready", () => {
    const send = (action: string, title: string, from?: string) => {
      const p = JSON.parse(opened);
      const body = JSON.stringify({ ...p, action, pull_request: { ...p.pull_request, title }, ...(from ? { changes: { title: { from } } } : {}) });
      return gitea.parseWebhook!({ "X-Gitea-Event": "pull_request", "X-Gitea-Signature": sign(body) }, body, SECRET);
    };
    const ref = "codeberg.org/acme/widgets#12";
    expect(send("opened", "WIP: later")).toEqual({ kind: "pr.opened", ref, draft: true });
    expect(send("edited", "Later", "WIP: later")).toEqual({ kind: "pr.opened", ref });
    expect(send("edited", "WIP: much later", "WIP: later")).toBeNull();
    expect(send("edited", "Later", "Latr")).toBeNull();
  });

  test("signed pull_request events (Gitea and Forgejo headers)", () => {
    expect(gitea.parseWebhook!({ "X-Gitea-Event": "pull_request", "X-Gitea-Event-Type": "pull_request", "X-Gitea-Signature": sign(opened) }, opened, SECRET)).toEqual({
      kind: "pr.opened",
      ref: "codeberg.org/acme/widgets#12",
    });
    expect(gitea.parseWebhook!({ "x-forgejo-event": "pull_request", "x-forgejo-signature": sign(opened).toUpperCase() }, opened, SECRET)?.kind).toBe("pr.opened");
    const sync = JSON.stringify({ ...JSON.parse(opened), action: "synchronized" });
    expect(gitea.parseWebhook!({ "X-Gitea-Event-Type": "pull_request_sync", "X-Gitea-Signature": sign(sync) }, sync, SECRET)?.kind).toBe("pr.updated");
    const label = JSON.stringify({ ...JSON.parse(opened), action: "label_updated" });
    expect(gitea.parseWebhook!({ "X-Gitea-Event-Type": "pull_request_label", "X-Gitea-Signature": sign(label) }, label, SECRET)).toEqual({
      kind: "pr.labeled",
      ref: "codeberg.org/acme/widgets#12",
      label: "corev",
    });
    const closed = JSON.stringify({ ...JSON.parse(opened), action: "closed" });
    expect(gitea.parseWebhook!({ "X-Gitea-Signature": sign(closed) }, closed, SECRET)).toBeNull();
  });

  test("PR comments carry the text and author", () => {
    const body = fixture("gitea", "hook-issue_comment.json");
    expect(gitea.parseWebhook!({ "X-Gitea-Event": "issue_comment", "X-Gitea-Event-Type": "pull_request_comment", "X-Gitea-Signature": sign(body) }, body, SECRET)).toEqual({
      kind: "pr.comment",
      ref: "codeberg.org/acme/widgets#12",
      comment: { body: "@corev review deep", author: "alice", at: "2026-12-10T09:58:03.000Z" },
    });
  });

  test("bad, missing or unset signatures are rejected before parsing", () => {
    const cases: [Record<string, string>, string, string][] = [
      [{ "X-Gitea-Signature": sign(opened, "other-secret") }, opened, SECRET],
      [{ "X-Gitea-Signature": sign(opened) }, opened.replace("opened", "closed"), SECRET],
      [{}, opened, SECRET],
      [{ "X-Gitea-Signature": sign(opened, "") }, opened, ""],
      [{ "X-Gitea-Signature": "not json either" }, "{", SECRET],
    ];
    for (const [h, b, s] of cases) {
      let status = 0;
      try {
        gitea.parseWebhook!(h, b, s);
      } catch (e) {
        status = (e as { status: number }).status;
      }
      expect(status).toBe(401);
    }
  });
});
