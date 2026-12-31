import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { annotateDiff } from "../../src/diff";
import { bitbucket, isDataCenter, parseBitbucketRef } from "../../src/providers/bitbucket";
import { account, AI_LINE, basic, fixture, fixtureJson, postInput, rejection, replay } from "./replay";

const CLOUD = "https://api.bitbucket.org/2.0";
const DC = "https://git.example.com/rest/api/1.0";
const HEAD = "9a8b7c6d5e4f30211203f4e5d6c7b8a9f0e1d2c3";
const BASE = "1f2e3d4c5b6a79881726354453627180a9b8c7d6";
const cloud = account({ kind: "bitbucket", host: "bitbucket.org", auth: { type: "token", token: "bb_wat_test" } });
const dc = account({ kind: "bitbucket", host: "git.example.com", auth: { type: "token", token: "BBDC-test-token" } });
const CLOUD_AUTH = "Bearer bb_wat_test";
const DC_AUTH = "Bearer BBDC-test-token";
const fx = (name: string) => fixtureJson("bitbucket", name);

describe("bitbucket: refs and flavour", () => {
  test("Cloud links and short refs", () => {
    expect(parseBitbucketRef("https://bitbucket.org/acme/widgets/pull-requests/7")).toEqual({
      kind: "bitbucket",
      host: "bitbucket.org",
      owner: "acme",
      repo: "widgets",
      number: 7,
      ref: "bitbucket.org/acme/widgets#7",
    });
    expect(parseBitbucketRef("https://bitbucket.org/acme/widgets/pull-requests/7/diff#chg-src/cart.ts")?.ref).toBe("bitbucket.org/acme/widgets#7");
    expect(parseBitbucketRef("bitbucket.org/acme/widgets#7")?.ref).toBe("bitbucket.org/acme/widgets#7");
  });

  test("Data Center links, personal repos, context paths and short refs", () => {
    expect(parseBitbucketRef("https://git.example.com/projects/WID/repos/widgets/pull-requests/7/overview")).toEqual({
      kind: "bitbucket",
      host: "git.example.com",
      owner: "WID",
      repo: "widgets",
      number: 7,
      ref: "git.example.com/WID/widgets#7",
    });
    expect(parseBitbucketRef("https://git.example.com/users/alice/repos/sandbox/pull-requests/3")).toMatchObject({ owner: "~alice", repo: "sandbox", ref: "git.example.com/~alice/sandbox#3" });
    expect(parseBitbucketRef("https://corp.example.com:7990/bitbucket/projects/WID/repos/widgets/pull-requests/7")).toMatchObject({ host: "corp.example.com:7990/bitbucket", owner: "WID" });
    expect(parseBitbucketRef("git.example.com/WID/widgets#7", [dc])?.ref).toBe("git.example.com/WID/widgets#7");
    expect(parseBitbucketRef("git.example.com/WID/widgets#7")).toBeNull();
  });

  test("not Bitbucket", () => {
    for (const s of [
      "https://github.com/acme/widgets/pull/7",
      "https://codeberg.org/acme/widgets/pulls/7",
      "https://bitbucket.org/acme/widgets/pull-requests",
      "https://bitbucket.org/acme/widgets/commits/9a8b7c6",
      "https://git.example.com/projects/WID/repos/widgets/browse",
      "https://git.example.com/projects/../repos/widgets/pull-requests/7",
      "acme/widgets#7",
      "gitlab.com/acme/widgets#7",
    ]) {
      expect(parseBitbucketRef(s, [dc])).toBeNull();
    }
  });

  test("Data Center when api_base is set or the host isn't bitbucket.org", () => {
    expect(isDataCenter(cloud)).toBe(false);
    expect(isDataCenter(dc)).toBe(true);
    expect(isDataCenter({ ...cloud, api_base: "https://bb.internal.example/bitbucket" })).toBe(true);
    expect(isDataCenter({ ...cloud, api_base: "https://api.bitbucket.org/2.0" })).toBe(false);
  });
});

describe("bitbucket: account calls", () => {
  test("Cloud whoami, with an access token or email + API token", async () => {
    let r = replay([{ url: `${CLOUD}/user`, json: fx("cloud-user.json") }], CLOUD_AUTH);
    expect(await bitbucket.whoami(cloud, r.fetch)).toEqual({ login: "corev-bot", via: "access token" });
    r.done();
    const byEmail = account({ kind: "bitbucket", host: "bitbucket.org", auth: { type: "basic", username: "bot@acme.example", password: "ATATT3x-test" } });
    r = replay([{ url: `${CLOUD}/user`, json: fx("cloud-user.json") }], basic("bot@acme.example", "ATATT3x-test"));
    expect(await bitbucket.whoami(byEmail, r.fetch)).toEqual({ login: "corev-bot", via: "API token" });
    r.done();
  });

  test("Cloud 401 explains which credential goes where", async () => {
    const r = replay([{ url: `${CLOUD}/user`, status: 401, json: { type: "error", error: { message: "Token is invalid, expired, or not supported for this endpoint." } } }], CLOUD_AUTH);
    const e = await rejection(bitbucket.whoami(cloud, r.fetch));
    expect(e.status).toBe(401);
    expect(e.message).toContain("rejected the credentials");
    expect(e.message).toContain("app passwords go in as user name + password");
    expect(e.message).not.toContain("bb_wat_test");
    r.done();
  });

  test("Data Center whoami reads X-AUSERNAME; an anonymous answer is a 401", async () => {
    let r = replay([{ url: `${DC}/application-properties`, json: { version: "9.4.2", buildNumber: "9004002", displayName: "Bitbucket" }, headers: { "X-AUSERNAME": "corev-bot" } }], DC_AUTH);
    expect(await bitbucket.whoami(dc, r.fetch)).toEqual({ login: "corev-bot", via: "HTTP access token" });
    r.done();
    r = replay([{ url: `${DC}/application-properties`, json: { version: "9.4.2" } }], DC_AUTH);
    expect((await rejection(bitbucket.whoami(dc, r.fetch))).status).toBe(401);
    r.done();
  });

  test("lists: Cloud has mine; Data Center has review requested and mine", async () => {
    expect(bitbucket.lists(cloud).map((l) => l.id)).toEqual(["mine"]);
    expect(bitbucket.lists(dc).map((l) => l.id)).toEqual(["requested", "mine"]);

    let r = replay(
      [
        { url: `${CLOUD}/user`, json: fx("cloud-user.json") },
        { url: `${CLOUD}/pullrequests/%7B6b4c2a8e-1f3d-4e5a-9b7c-0d2e4f6a8b1c%7D?state=OPEN&pagelen=50`, json: fx("cloud-pullrequests.json") },
      ],
      CLOUD_AUTH,
    );
    expect(await bitbucket.list(cloud, "mine", r.fetch)).toEqual([
      {
        ref: "bitbucket.org/acme/hooks#9",
        provider: "bitbucket",
        repo: "bitbucket.org/acme/hooks",
        number: 9,
        title: "Draft: retry webhooks",
        author: "corev-bot",
        updated: "2026-12-09T16:03:10.448210+00:00",
        draft: true,
        url: "https://bitbucket.org/acme/hooks/pull-requests/9",
      },
    ]);
    r.done();

    r = replay([{ url: `${DC}/dashboard/pull-requests?role=REVIEWER&state=OPEN&order=NEWEST&limit=50`, json: fx("dc-dashboard.json") }], DC_AUTH);
    expect(await bitbucket.list(dc, "requested", r.fetch)).toEqual([
      {
        ref: "git.example.com/WID/widgets#7",
        provider: "bitbucket",
        repo: "git.example.com/WID/widgets",
        number: 7,
        title: "Validate quantities before checkout",
        author: "alice",
        updated: "2026-12-09T16:03:10.000Z",
        draft: false,
        url: "https://git.example.com/projects/WID/repos/widgets/pull-requests/7",
      },
    ]);
    r.done();
  });
});

describe("bitbucket: fetch", () => {
  const diff = fixture("bitbucket", "pr.diff");
  const checkDiff = (text: string) => {
    const a = annotateDiff(text);
    expect(a.files.map((f) => [f.path, f.status])).toEqual([
      ["src/cart.ts", "modified"],
      ["src/limits.ts", "added"],
    ]);
    const h = a.anchors["src/cart.ts"].hunks[0];
    expect(h.RIGHT.filter((l) => l.kind === "add").map((l) => l.line)).toEqual([13, 14, 15, 16]);
    expect(h.LEFT.filter((l) => l.kind === "del").map((l) => l.line)).toEqual([13, 14]);
  };

  test("Cloud: follows the diff redirect on the same host; fork heads read from the fork", async () => {
    const spec = `${CLOUD}/repositories/acme/widgets/diff/alice/widgets:9a8b7c6d5e4f%0D1f2e3d4c5b6a?from_pullrequest_id=7&topic=true`;
    const r = replay(
      [
        { url: `${CLOUD}/repositories/acme/widgets/pullrequests/7`, json: fx("cloud-pr.json") },
        { url: `${CLOUD}/repositories/acme/widgets/pullrequests/7/diff`, status: 302, text: "", headers: { location: spec } },
        { url: spec, text: diff },
        { url: `${CLOUD}/repositories/alice/widgets/src/9a8b7c6d5e4f/src/limits.ts`, text: "export const MAX_QTY = 999;\n" },
        { url: `${CLOUD}/repositories/acme/widgets/src/1f2e3d4c5b6a/REVIEW.md`, text: "Be brief.\n" },
      ],
      CLOUD_AUTH,
    );
    const c = await bitbucket.fetch(cloud, parseBitbucketRef("bitbucket.org/acme/widgets#7")!, r.fetch);
    expect(c).toMatchObject({
      ref: "bitbucket.org/acme/widgets#7",
      provider: "bitbucket",
      owner: "acme",
      repo: "bitbucket.org/acme/widgets",
      number: 7,
      title: "Validate quantities before checkout",
      body: "Rejects zero and negative quantities.",
      author: "alice",
      url: "https://bitbucket.org/acme/widgets/pull-requests/7",
      base_label: "main",
      head_label: "validate-qty",
      head_sha: "9a8b7c6d5e4f",
      base_sha: "1f2e3d4c5b6a",
      can_post: true,
    });
    checkDiff(c.diff);
    expect(await c.readHead("src/limits.ts")).toBe("export const MAX_QTY = 999;\n");
    expect(await c.readBase("REVIEW.md")).toBe("Be brief.\n");
    expect(await c.readBase("../../../user")).toBeNull();
    r.done();
  });

  test("Cloud: a redirect to another host is refused", async () => {
    const r = replay(
      [
        { url: `${CLOUD}/repositories/acme/widgets/pullrequests/7`, json: fx("cloud-pr.json") },
        { url: `${CLOUD}/repositories/acme/widgets/pullrequests/7/diff`, status: 302, text: "", headers: { location: "https://attacker.example/steal" } },
      ],
      CLOUD_AUTH,
    );
    const e = await rejection(bitbucket.fetch(cloud, parseBitbucketRef("bitbucket.org/acme/widgets#7")!, r.fetch));
    expect(e.message).toContain("only follows redirects on the same host");
    r.done();
  });

  test("Data Center: PR, raw diff, and files from the right repo and commit", async () => {
    const r = replay(
      [
        { url: `${DC}/projects/WID/repos/widgets/pull-requests/7`, json: fx("dc-pr.json") },
        { url: `${DC}/projects/WID/repos/widgets/pull-requests/7.diff`, text: diff },
        { url: `${DC}/projects/~ALICE/repos/widgets/raw/src/limits.ts?at=${HEAD}`, text: "export const MAX_QTY = 999;\n" },
        { url: `${DC}/projects/WID/repos/widgets/raw/AGENTS.md?at=${BASE}`, status: 404, json: { errors: [{ message: "The path \"AGENTS.md\" does not exist at revision" }] } },
      ],
      DC_AUTH,
    );
    const c = await bitbucket.fetch(dc, parseBitbucketRef("https://git.example.com/projects/WID/repos/widgets/pull-requests/7")!, r.fetch);
    expect(c).toMatchObject({
      ref: "git.example.com/WID/widgets#7",
      owner: "WID",
      repo: "git.example.com/WID/widgets",
      author: "alice",
      url: "https://git.example.com/projects/WID/repos/widgets/pull-requests/7",
      base_label: "main",
      head_label: "validate-qty",
      head_sha: HEAD,
      base_sha: BASE,
    });
    checkDiff(c.diff);
    expect(await c.readHead("src/limits.ts")).toBe("export const MAX_QTY = 999;\n");
    expect(await c.readBase("AGENTS.md")).toBeNull();
    r.done();
  });

  test("Data Center 404 names the PR", async () => {
    const r = replay([{ url: `${DC}/projects/WID/repos/widgets/pull-requests/7`, status: 404, json: { errors: [{ message: "Repository WID/widgets does not exist." }] } }], DC_AUTH);
    const e = await rejection(bitbucket.fetch(dc, parseBitbucketRef("git.example.com/WID/widgets#7", [dc])!, r.fetch));
    expect(e).toMatchObject({ status: 404, message: "Bitbucket Data Center (git.example.com): pull request git.example.com/WID/widgets#7 wasn't found, or the token can't see it (404)" });
    r.done();
  });
});

describe("bitbucket: post", () => {
  test("Cloud: inline comments (to / from), then the summary; nothing else", async () => {
    const input = postInput("bitbucket.org/acme/widgets#7", "9a8b7c6d5e4f", "1f2e3d4c5b6a");
    const url = `${CLOUD}/repositories/acme/widgets/pullrequests/7/comments`;
    const r = replay(
      [
        { method: "POST", url, body: { content: { raw: input.comments[0].body }, inline: { path: "src/cart.ts", to: 13 } }, json: fx("cloud-comment.json") },
        { method: "POST", url, body: { content: { raw: input.comments[1].body }, inline: { path: "src/cart.ts", from: 14 } }, json: fx("cloud-comment.json") },
        { method: "POST", url, body: { content: { raw: input.body } }, json: fx("cloud-comment.json") },
      ],
      CLOUD_AUTH,
    );
    expect(await bitbucket.post(cloud, input, r.fetch)).toEqual({ url: "https://bitbucket.org/acme/widgets/pull-requests/7/_/diff#comment-512340987", inline: 2, failed: 0 });
    r.done();
    expect((r.calls[2].body as any).content.raw.split("\n")[0]).toBe(AI_LINE);
    expect(r.calls.every((c) => c.url === url)).toBe(true);
    // Comments only: no /approve, /request-changes or participant-status calls, no extra fields.
    expect(r.calls.map((c) => Object.keys(c.body as object).sort())).toEqual([["content", "inline"], ["content", "inline"], ["content"]]);
  });

  test("Data Center: anchors with line, lineType and fileType; untagged bodies get the AI tag", async () => {
    const input = postInput("git.example.com/WID/widgets#7", HEAD, BASE);
    input.comments[1] = { ...input.comments[1], body: "Keep both branches braced." };
    input.comments.push({ path: "src/cart.ts", old_path: "src/cart.ts", side: "RIGHT", line: 17, start_line: 0, line_pair: { old: 15, new: 17 }, body: "🤖 **Nit · docs: context line**" });
    const url = `${DC}/projects/WID/repos/widgets/pull-requests/7/comments`;
    const anchor = (line: number, lineType: string, fileType: string) => ({ path: "src/cart.ts", line, lineType, fileType, diffType: "EFFECTIVE" });
    const r = replay(
      [
        { method: "POST", url, body: { text: input.comments[0].body, anchor: anchor(13, "ADDED", "TO") }, json: fx("dc-comment.json") },
        { method: "POST", url, body: { text: "🤖 _AI agent comment (corev)_\n\nKeep both branches braced.", anchor: anchor(14, "REMOVED", "FROM") }, json: fx("dc-comment.json") },
        { method: "POST", url, body: { text: input.comments[2].body, anchor: anchor(17, "CONTEXT", "TO") }, json: fx("dc-comment.json") },
        { method: "POST", url, body: { text: input.body }, json: fx("dc-comment.json") },
      ],
      DC_AUTH,
    );
    expect(await bitbucket.post(dc, input, r.fetch)).toEqual({
      url: "https://git.example.com/projects/WID/repos/widgets/pull-requests/7/overview?commentId=2209",
      inline: 3,
      failed: 0,
    });
    r.done();
    expect(r.calls.every((c) => c.method === "POST" && c.url === url)).toBe(true);
  });

  test("a comment the host refuses is counted failed and listed in the summary", async () => {
    const input = postInput("git.example.com/WID/widgets#7", HEAD, BASE);
    const url = `${DC}/projects/WID/repos/widgets/pull-requests/7/comments`;
    const r = replay(
      [
        { method: "POST", url, json: fx("dc-comment.json") },
        { method: "POST", url, status: 400, json: { errors: [{ message: "The line is not part of the diff." }] } },
        {
          method: "POST",
          url,
          body: { text: `${input.body}\n\n**Comments that couldn't be placed on a line:**\n- \`src/cart.ts:14\` 🤖 **Nit · style: dropped else branch** The new braces change how this reads; keep both branches braced.` },
          json: fx("dc-comment.json"),
        },
      ],
      DC_AUTH,
    );
    expect(await bitbucket.post(dc, input, r.fetch)).toMatchObject({ inline: 1, failed: 1 });
    r.done();
  });

  test("a token without write access stops at once with a 403 naming the scope", async () => {
    const input = postInput("bitbucket.org/acme/widgets#7", "9a8b7c6d5e4f", "1f2e3d4c5b6a");
    const r = replay(
      [{ method: "POST", url: `${CLOUD}/repositories/acme/widgets/pullrequests/7/comments`, status: 403, json: { type: "error", error: { message: "Your credentials lack one or more required privilege scopes." } } }],
      CLOUD_AUTH,
    );
    const e = await rejection(bitbucket.post(cloud, input, r.fetch));
    expect(e.status).toBe(403);
    expect(e.message).toContain("pullrequest:write");
    expect(r.calls).toHaveLength(1);
    r.done();
  });
});

describe("bitbucket: webhooks", () => {
  const SECRET = "whsec-bb-test";
  const sig = (body: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

  test("Cloud: pullrequest:created / updated / comment_created", () => {
    const created = fixture("bitbucket", "cloud-hook-created.json");
    expect(bitbucket.parseWebhook!({ "X-Event-Key": "pullrequest:created", "X-Hub-Signature": sig(created) }, created, SECRET)).toMatchObject({ kind: "pr.opened", ref: "bitbucket.org/acme/widgets#7", head: JSON.parse(created).pullrequest.source.commit.hash });
    expect(bitbucket.parseWebhook!({ "X-Event-Key": "pullrequest:updated", "X-Hub-Signature": sig(created) }, created, SECRET)?.kind).toBe("pr.updated");
    expect(bitbucket.parseWebhook!({ "X-Event-Key": "pullrequest:fulfilled", "X-Hub-Signature": sig(created) }, created, SECRET)).toBeNull();
    const comment = fixture("bitbucket", "cloud-hook-comment.json");
    expect(bitbucket.parseWebhook!({ "x-event-key": "pullrequest:comment_created", "x-hub-signature": sig(comment) }, comment, SECRET)).toEqual({
      kind: "pr.comment",
      ref: "bitbucket.org/acme/widgets#7",
      comment: { body: "@corev review quick", author: "alice", at: "2026-12-10T10:05:00.000Z" },
    });
  });

  test("drafts say so, on Cloud and Data Center", () => {
    const cloud = JSON.parse(fixture("bitbucket", "cloud-hook-created.json"));
    const c = JSON.stringify({ ...cloud, pullrequest: { ...cloud.pullrequest, draft: true } });
    expect(bitbucket.parseWebhook!({ "X-Event-Key": "pullrequest:created", "X-Hub-Signature": sig(c) }, c, SECRET)).toMatchObject({ kind: "pr.opened", ref: "bitbucket.org/acme/widgets#7", draft: true });
    const dc = JSON.parse(fixture("bitbucket", "dc-hook-opened.json"));
    const d = JSON.stringify({ ...dc, pullRequest: { ...dc.pullRequest, draft: true } });
    expect(bitbucket.parseWebhook!({ "X-Event-Key": "pr:from_ref_updated", "X-Hub-Signature": sig(d) }, d, SECRET)).toEqual({ kind: "pr.updated", ref: "git.example.com/WID/widgets#7", draft: true });
  });

  test("Data Center: pr:opened, pr:from_ref_updated, pr:comment:added", () => {
    const opened = fixture("bitbucket", "dc-hook-opened.json");
    expect(bitbucket.parseWebhook!({ "X-Event-Key": "pr:opened", "X-Hub-Signature": sig(opened) }, opened, SECRET)).toMatchObject({ kind: "pr.opened", ref: "git.example.com/WID/widgets#7" });
    // A new title, description or draft state: never new commits.
    expect(bitbucket.parseWebhook!({ "X-Event-Key": "pr:modified", "X-Hub-Signature": sig(opened) }, opened, SECRET)).toMatchObject({ kind: "pr.updated", edited: true, head: JSON.parse(opened).pullRequest.fromRef.latestCommit });
    expect(bitbucket.parseWebhook!({ "X-Event-Key": "pr:from_ref_updated", "X-Hub-Signature": sig(opened) }, opened, SECRET)?.kind).toBe("pr.updated");
    // No PR link in this payload: the ref comes from the repo's browse link.
    const comment = fixture("bitbucket", "dc-hook-comment.json");
    expect(bitbucket.parseWebhook!({ "X-Event-Key": "pr:comment:added", "X-Hub-Signature": sig(comment) }, comment, SECRET)).toEqual({
      kind: "pr.comment",
      ref: "git.example.com/WID/widgets#7",
      comment: { body: "@corev review", author: "alice", at: "2026-12-10T10:15:02.000Z" },
    });
    const ping = JSON.stringify({ test: true });
    expect(bitbucket.parseWebhook!({ "X-Event-Key": "diagnostics:ping", "X-Hub-Signature": sig(ping) }, ping, SECRET)).toBeNull();
  });

  test("bad, missing or unset signatures are rejected", () => {
    const body = fixture("bitbucket", "cloud-hook-created.json");
    for (const [h, s] of [
      [{ "X-Event-Key": "pullrequest:created", "X-Hub-Signature": sig(body, "nope") }, SECRET],
      [{ "X-Event-Key": "pullrequest:created", "X-Hub-Signature": sig(body).replace("sha256=", "sha1=") }, SECRET],
      [{ "X-Event-Key": "pullrequest:created" }, SECRET],
      [{ "X-Event-Key": "pullrequest:created", "X-Hub-Signature": sig(body, "") }, ""],
    ] as [Record<string, string>, string][]) {
      let status = 0;
      try {
        bitbucket.parseWebhook!(h, body, s);
      } catch (e) {
        status = (e as { status: number }).status;
      }
      expect(status).toBe(401);
    }
  });
});
