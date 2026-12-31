import { afterEach, describe, expect, test } from "bun:test";
import { annotateDiff } from "../../src/diff";
import { AZURE_LIMITS, azure, azureAccountFor, parseAzureRef, unifiedHunks } from "../../src/providers/azure";
import { account, AI_LINE, basic, fixture, fixtureJson, postInput, rejection, replay, type Route } from "./replay";

const ORG = "https://dev.azure.com/acme";
const API = "api-version=7.1";
const PR = `${ORG}/Storefront/_apis/git/repositories/widgets/pullrequests/42`;
const BLOBS = `${ORG}/Storefront/_apis/git/repositories/3b9f6c2e-7d1a-4e5b-8c0f-2a4d6e8b0c1f/blobs`;
const HEAD = "9a8b7c6d5e4f30211203f4e5d6c7b8a9f0e1d2c3";
const TARGET = "1f2e3d4c5b6a79881726354453627180a9b8c7d6";
const MERGE_BASE = "0d1c2b3a49586776655443322110ffeeddccbbaa";
const AUTH = basic("", "azdo-pat-test");
const acc = account({ kind: "azure", host: "dev.azure.com", api_base: ORG, auth: { type: "token", token: "azdo-pat-test" } });
const fx = (name: string) => fixtureJson("azure", name);
const ref = parseAzureRef("https://dev.azure.com/acme/Storefront/_git/widgets/pullrequest/42")!;

const BLOB = {
  cartBase: "21918de0082178ee6c7761bed130b4a949ec4f5f",
  cartHead: "53e1811316fd80fb971d495a3160ec751983c6fe",
  legacy: "e844c74e28ecc7b782a43409ec7d30d37f9b3756",
  limits: "58b41fc5b273ac4aeed07177b54a4552d0c28e2e",
  logoBase: "c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00",
  logoHead: "c0ffee00c0ffee00c0ffee00c0ffee00c0ffee01",
};
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const blobRoute = (id: string, text?: string | Uint8Array, headers?: Record<string, string>): Route => ({
  url: `${BLOBS}/${id}?$format=octetstream&${API}`,
  text: text ?? fixture("azure", `blobs/${id}`),
  headers,
});
const prRoutes = (): Route[] => [
  { url: `${PR}?${API}`, json: fx("pr.json") },
  { url: `${PR}/iterations?${API}`, json: fx("iterations.json") },
  { url: `${PR}/iterations/2/changes?$top=1000&$skip=0&$compareTo=0&${API}`, json: fx("changes.json") },
];

describe("azure: parseRef", () => {
  test("dev.azure.com and visualstudio.com links", () => {
    expect(ref).toEqual({ kind: "azure", host: "dev.azure.com", owner: "acme/Storefront", repo: "widgets", number: 42, ref: "dev.azure.com/acme/Storefront/widgets#42" });
    expect(parseAzureRef("https://acme.visualstudio.com/Storefront/_git/widgets/pullrequest/42?_a=files")).toEqual({
      kind: "azure",
      host: "acme.visualstudio.com",
      owner: "acme/Storefront",
      repo: "widgets",
      number: 42,
      ref: "acme.visualstudio.com/Storefront/widgets#42",
    });
    expect(parseAzureRef("https://acme.visualstudio.com/DefaultCollection/Storefront/_git/widgets/pullrequest/42")?.ref).toBe("acme.visualstudio.com/Storefront/widgets#42");
    // A repo named like its project has links without the project.
    expect(parseAzureRef("https://dev.azure.com/acme/_git/Storefront/pullrequest/9")).toMatchObject({ owner: "acme/Storefront", repo: "Storefront" });
    expect(parseAzureRef("https://acme@dev.azure.com/acme/Storefront/_git/widgets/pullrequest/42")?.ref).toBe(ref.ref);
  });

  test("names with spaces round-trip through the canonical ref", () => {
    const r = parseAzureRef("https://dev.azure.com/acme/My%20Project/_git/web%20app/pullrequest/3")!;
    expect(r).toMatchObject({ owner: "acme/My Project", repo: "web app", ref: "dev.azure.com/acme/My Project/web app#3" });
    expect(parseAzureRef(r.ref)).toEqual(r);
    expect(parseAzureRef(ref.ref)).toEqual(ref);
    expect(parseAzureRef("acme.visualstudio.com/Storefront/widgets#42")?.owner).toBe("acme/Storefront");
  });

  test("Azure DevOps Server collections", () => {
    const server = account({ kind: "azure", host: "tfs.example.com", api_base: "https://tfs.example.com/tfs/DefaultCollection", auth: { type: "token", token: "x" } });
    expect(parseAzureRef("https://tfs.example.com/tfs/DefaultCollection/Storefront/_git/widgets/pullrequest/5")).toMatchObject({
      host: "tfs.example.com",
      owner: "tfs/DefaultCollection/Storefront",
      ref: "tfs.example.com/tfs/DefaultCollection/Storefront/widgets#5",
    });
    // With the account's collection URL, a project-less link still splits right.
    expect(parseAzureRef("https://tfs.example.com/tfs/DefaultCollection/_git/widgets/pullrequest/5", [server])).toMatchObject({ owner: "tfs/DefaultCollection/widgets" });
    expect(parseAzureRef("tfs.example.com/tfs/DefaultCollection/Storefront/widgets#5", [server])?.owner).toBe("tfs/DefaultCollection/Storefront");
    expect(parseAzureRef("tfs.example.com/tfs/DefaultCollection/Storefront/widgets#5")).toBeNull();
  });

  test("not Azure", () => {
    for (const s of [
      "https://github.com/acme/widgets/pull/42",
      "https://bitbucket.org/acme/widgets/pull-requests/42",
      "https://dev.azure.com/acme/Storefront/_git/widgets",
      "https://dev.azure.com/acme/Storefront/_git/widgets/pullrequests",
      "https://dev.azure.com/acme/a/b/_git/widgets/pullrequest/1",
      "https://dev.azure.com/acme/../_git/widgets/pullrequest/1",
      "https://dev.azure.com/acme/Storefront/_git/widgets/pullrequest/0",
      "dev.azure.com/acme/widgets#42",
      "acme/Storefront/widgets#42",
    ]) {
      expect(parseAzureRef(s, [acc])).toBeNull();
    }
  });

  test("azureAccountFor picks the account for the ref's organization", () => {
    const other = { ...acc, id: "other", api_base: "https://dev.azure.com/other" };
    expect(azureAccountFor([other, acc], ref)?.api_base).toBe(ORG);
    expect(azureAccountFor([other], ref)?.id).toBe("other");
  });
});

describe("azure: account calls", () => {
  test("whoami from connectionData, PAT as basic auth with an empty user", async () => {
    const r = replay([{ url: `${ORG}/_apis/connectionData`, json: fx("connection-data.json") }], AUTH);
    expect(await azure.whoami(acc, r.fetch)).toEqual({ login: "corev-bot@acme.example", via: "personal access token" });
    r.done();
  });

  test("whoami without an organization URL uses the profile API", async () => {
    const bare = account({ kind: "azure", host: "dev.azure.com", auth: { type: "token", token: "azdo-pat-test" } });
    const r = replay([{ url: `https://app.vssps.visualstudio.com/_apis/profile/profiles/me?${API}`, json: { displayName: "corev bot", emailAddress: "corev-bot@acme.example", id: "8c3f2a71" } }], AUTH);
    expect(await azure.whoami(bare, r.fetch)).toEqual({ login: "corev-bot@acme.example", via: "personal access token" });
    expect(azure.lists(bare)).toEqual([]);
    expect((await rejection(azure.list(bare, "requested", r.fetch))).status).toBe(400);
    r.done();
  });

  test("a PAT Azure doesn't accept: 401, or its sign-in page", async () => {
    let r = replay([{ url: `${ORG}/_apis/connectionData`, status: 401, text: "" }], AUTH);
    let e = await rejection(azure.whoami(acc, r.fetch));
    expect(e).toMatchObject({ status: 401 });
    expect(e.message).toContain("rejected the personal access token");
    r.done();
    r = replay([{ url: `${ORG}/_apis/connectionData`, status: 203, text: "<html>Sign In</html>", headers: { "content-type": "text/html; charset=utf-8" } }], AUTH);
    e = await rejection(azure.whoami(acc, r.fetch));
    expect(e).toMatchObject({ status: 401 });
    expect(e.message).toContain("sign-in page");
    r.done();
    r = replay([{ url: `${ORG}/_apis/connectionData`, status: 302, text: "", headers: { location: "https://app.vssps.visualstudio.com/_signin?realm=dev.azure.com" } }], AUTH);
    expect((await rejection(azure.whoami(acc, r.fetch))).status).toBe(401);
    r.done();
  });

  test("lists: review requested and mine", async () => {
    expect(azure.lists(acc).map((l) => l.id)).toEqual(["requested", "mine"]);
    const me = "8c3f2a71-4b5d-4e6f-9a0b-1c2d3e4f5a6b";
    const r = replay(
      [
        { url: `${ORG}/_apis/connectionData`, json: fx("connection-data.json"), repeat: true },
        { url: `${ORG}/_apis/git/pullrequests?searchCriteria.status=active&searchCriteria.reviewerId=${me}&$top=50&${API}`, json: fx("pullrequests.json") },
        { url: `${ORG}/_apis/git/pullrequests?searchCriteria.status=active&searchCriteria.creatorId=${me}&$top=50&${API}`, json: { value: [], count: 0 } },
      ],
      AUTH,
    );
    expect(await azure.list(acc, "requested", r.fetch)).toEqual([
      {
        ref: "dev.azure.com/acme/Storefront/widgets#42",
        provider: "azure",
        repo: "dev.azure.com/acme/Storefront/widgets",
        number: 42,
        title: "Validate quantities before checkout",
        author: "alice@acme.example",
        updated: "2026-12-08T09:30:11.4872Z",
        draft: false,
        url: "https://dev.azure.com/acme/Storefront/_git/widgets/pullrequest/42",
      },
      expect.objectContaining({ ref: "dev.azure.com/acme/Mobile/Mobile App#7", draft: true, url: "https://dev.azure.com/acme/Mobile/_git/Mobile%20App/pullrequest/7" }),
    ]);
    expect(await azure.list(acc, "mine", r.fetch)).toEqual([]);
    r.done();
  });
});

describe("azure: fetch builds a unified diff", () => {
  afterEach(() => Object.assign(AZURE_LIMITS, { files: 300, fileBytes: 512 * 1024, diffBytes: 3 * 1024 * 1024 }));

  test("from the last iteration's changes and base/head blobs", async () => {
    const r = replay(
      [
        ...prRoutes(),
        blobRoute(BLOB.cartBase),
        blobRoute(BLOB.cartHead),
        blobRoute(BLOB.legacy),
        blobRoute(BLOB.limits),
        blobRoute(BLOB.logoBase, PNG),
        blobRoute(BLOB.logoHead, PNG.slice().reverse()),
        {
          url: `${ORG}/Storefront/_apis/git/repositories/widgets/items?path=%2Fsrc%2Flimits.ts&versionDescriptor.versionType=commit&versionDescriptor.version=${HEAD}&$format=octetStream&${API}`,
          text: "export const MAX_QTY = 999;\n",
        },
        {
          url: `${ORG}/Storefront/_apis/git/repositories/widgets/items?path=%2F.corev%2Fskills%2Fsql%2FSKILL.md&versionDescriptor.versionType=commit&versionDescriptor.version=${TARGET}&$format=octetStream&${API}`,
          status: 404,
          json: { message: "TF401174: The item '/.corev/skills/sql/SKILL.md' could not be found in the repository 'widgets' at the version specified" },
        },
      ],
      AUTH,
    );
    const c = await azure.fetch(acc, ref, r.fetch);
    expect(c).toMatchObject({
      ref: "dev.azure.com/acme/Storefront/widgets#42",
      provider: "azure",
      owner: "acme/Storefront",
      repo: "dev.azure.com/acme/Storefront/widgets",
      number: 42,
      title: "Validate quantities before checkout",
      body: "Rejects zero and negative quantities.",
      author: "alice@acme.example",
      url: "https://dev.azure.com/acme/Storefront/_git/widgets/pullrequest/42",
      base_label: "main",
      head_label: "validate-qty",
      head_sha: HEAD,
      base_sha: MERGE_BASE,
      can_post: true,
    });
    // Same hunks git itself makes for these blobs (the fixture is git's output, minus index/mode lines).
    expect(c.diff).toBe(fixture("azure", "expected.diff"));
    const a = annotateDiff(c.diff);
    expect(a.files.map((f) => [f.path, f.status, f.additions, f.deletions, f.binary])).toEqual([
      ["src/cart.ts", "modified", 4, 2, false],
      ["src/legacy.ts", "deleted", 0, 1, false],
      ["src/limits.ts", "added", 3, 0, false],
      ["assets/logo.png", "modified", 0, 0, true],
    ]);
    const h = a.anchors["src/cart.ts"].hunks[0];
    expect(h.RIGHT.filter((l) => l.kind === "add").map((l) => l.line)).toEqual([13, 14, 15, 16]);
    expect(h.LEFT.filter((l) => l.kind === "del").map((l) => l.line)).toEqual([13, 14]);
    expect(a.anchors["src/legacy.ts"].hunks[0].LEFT).toEqual([{ line: 1, other: null, kind: "del", text: "export const LEGACY_CHECKOUT = true;" }]);
    expect(await c.readHead("src/limits.ts")).toBe("export const MAX_QTY = 999;\n");
    expect(await c.readBase(".corev/skills/sql/SKILL.md")).toBeNull();
    expect(await c.readHead("../secrets")).toBeNull();
    r.done();
    // The rename's blob is unchanged, so it was never downloaded.
    expect(r.calls.some((x) => x.url.includes("46773177291314a1b2747a62710d9ed36d6338ea"))).toBe(false);
  });

  test("caps the file count and per-file size, with a note in the diff", async () => {
    AZURE_LIMITS.files = 2;
    AZURE_LIMITS.fileBytes = 2048;
    const big = "x\n".repeat(1500);
    const r = replay([...prRoutes(), blobRoute(BLOB.cartBase), blobRoute(BLOB.cartHead, big, { "content-length": String(big.length) })], AUTH);
    const c = await azure.fetch(acc, ref, r.fetch);
    expect(c.diff).toBe(
      [
        "diff --git a/README.md b/docs/README.md",
        "rename from README.md",
        "rename to docs/README.md",
        "diff --git a/src/cart.ts b/src/cart.ts",
        "--- a/src/cart.ts",
        "+++ b/src/cart.ts",
        "# corev: left out of the diff: 3 KB is over the 2 KB per-file limit",
        "# corev: 3 more changed files aren't in this diff (the limit is 2 files)",
        "",
      ].join("\n"),
    );
    expect(annotateDiff(c.diff).files.map((f) => f.path)).toEqual(["src/cart.ts"]);
    r.done();
  });

  test("a PR the token can't see is a 404; a missing scope a 403 naming it", async () => {
    let r = replay([{ url: `${PR}?${API}`, status: 404, json: { message: "TF401180: The requested pull request was not found." } }], AUTH);
    expect(await rejection(azure.fetch(acc, ref, r.fetch))).toMatchObject({
      status: 404,
      message: "Azure DevOps (dev.azure.com): pull request dev.azure.com/acme/Storefront/widgets#42 wasn't found, or the token can't see it (404)",
    });
    r.done();
    r = replay([{ url: `${PR}?${API}`, status: 403, json: { message: "TF400813: The user is not authorized to access this resource." } }], AUTH);
    const e = await rejection(azure.fetch(acc, ref, r.fetch));
    expect(e.status).toBe(403);
    expect(e.message).toContain(`"Code (Read)" scope (vso.code)`);
    r.done();
  });
});

describe("azure: unifiedHunks", () => {
  test("git's format: context, counts, and a missing final newline", () => {
    expect(unifiedHunks("a\nb\nc\n", "a\nB\nc\n")).toBe("@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n");
    expect(unifiedHunks("", "x\n")).toBe("@@ -0,0 +1 @@\n+x\n");
    expect(unifiedHunks("x\n", "x")).toBe("@@ -1 +1 @@\n-x\n+x\n\\ No newline at end of file\n");
    expect(unifiedHunks("same\n", "same\n")).toBe("");
    const before = Array.from({ length: 20 }, (_, i) => `l${i + 1}`).join("\n") + "\n";
    const after = before.replace("l2\n", "l2!\n").replace("l18\n", "l18!\n");
    expect(unifiedHunks(before, after).match(/^@@.*@@$/gm)).toEqual(["@@ -1,5 +1,5 @@", "@@ -15,6 +15,6 @@"]);
  });
});

describe("azure: post", () => {
  const input = postInput(ref.ref, HEAD, MERGE_BASE);
  const THREADS = `${PR}/threads?${API}`;
  const thread = (content: string, ctx: Record<string, unknown>) => ({ comments: [{ parentCommentId: 0, content, commentType: 1 }], status: 1, threadContext: { filePath: "/src/cart.ts", ...ctx } });

  test("a thread per inline comment (right side for added, left for removed) and a summary thread; no vote", async () => {
    const multi = { ...input, comments: [{ ...input.comments[0], start_line: 11 }, input.comments[1]] };
    const r = replay(
      [
        { method: "POST", url: THREADS, body: thread(input.comments[0].body, { rightFileStart: { line: 11, offset: 1 }, rightFileEnd: { line: 13, offset: 1 } }), json: fx("thread.json") },
        { method: "POST", url: THREADS, body: thread(input.comments[1].body, { leftFileStart: { line: 14, offset: 1 }, leftFileEnd: { line: 14, offset: 1 } }), json: fx("thread.json") },
        { method: "POST", url: THREADS, body: { comments: [{ parentCommentId: 0, content: input.body, commentType: 1 }] }, json: fx("thread.json") },
      ],
      AUTH,
    );
    expect(await azure.post(acc, multi, r.fetch)).toEqual({
      url: "https://dev.azure.com/acme/Storefront/_git/widgets/pullrequest/42?_a=overview&discussionId=1187",
      inline: 2,
      failed: 0,
    });
    r.done();
    const summary = r.calls[2].body as { comments: { content: string }[] };
    expect(summary.comments[0].content.split("\n")[0]).toBe(AI_LINE);
    expect(r.calls.every((c) => c.method === "POST" && c.url === THREADS)).toBe(true);
    expect(JSON.stringify(r.calls.map((c) => c.body))).not.toContain('"vote"');
  });

  test("a refused thread is counted failed and listed in the summary", async () => {
    const r = replay(
      [
        { method: "POST", url: THREADS, status: 400, json: { message: "The thread context is invalid." } },
        { method: "POST", url: THREADS, json: fx("thread.json") },
        {
          method: "POST",
          url: THREADS,
          body: {
            comments: [
              {
                parentCommentId: 0,
                content: `${input.body}\n\n**Comments that couldn't be placed on a line:**\n- \`src/cart.ts:13\` 🤖 **Minor · bug: NaN slips through** \`Number.isInteger(NaN)\` is false, so this is fine; but \`Infinity\` should be rejected too.`,
                commentType: 1,
              },
            ],
          },
          json: fx("thread.json"),
        },
      ],
      AUTH,
    );
    expect(await azure.post(acc, input, r.fetch)).toMatchObject({ inline: 1, failed: 1 });
    r.done();
  });

  test("a token without write access is a 403 naming the scope", async () => {
    const r = replay([{ method: "POST", url: THREADS, status: 403, json: { message: "TF401027: You need the Git 'PullRequestContribute' permission to perform this action." } }], AUTH);
    const e = await rejection(azure.post(acc, input, r.fetch));
    expect(e.status).toBe(403);
    expect(e.message).toContain("vso.code_write");
    r.done();
  });
});

describe("azure: service hooks", () => {
  const SECRET = "hook-secret-test";
  const auth = (user: string, pass: string) => ({ Authorization: basic(user, pass) });
  const created = fixture("azure", "hook-created.json");

  test("a draft says so", () => {
    const p = JSON.parse(created);
    const body = JSON.stringify({ ...p, resource: { ...p.resource, isDraft: true } });
    expect(azure.parseWebhook!(auth("corev", SECRET), body, SECRET)).toMatchObject({ kind: "pr.opened", ref: "dev.azure.com/acme/Storefront/widgets#42", draft: true });
  });

  test("PR created / updated / commented", () => {
    expect(azure.parseWebhook!(auth("corev", SECRET), created, SECRET)).toMatchObject({ kind: "pr.opened", ref: "dev.azure.com/acme/Storefront/widgets#42" });
    const updated = JSON.stringify({ ...JSON.parse(created), eventType: "git.pullrequest.updated" });
    expect(azure.parseWebhook!(auth("corev", SECRET), updated, SECRET)?.kind).toBe("pr.updated");
    // The commit tells a new title from a push; when the message says it was a push, that settles it.
    const say = (text: string) => azure.parseWebhook!(auth("corev", SECRET), JSON.stringify({ ...JSON.parse(updated), message: { text }, resource: { ...JSON.parse(updated).resource, lastMergeSourceCommit: { commitId: "c".repeat(40) } } }), SECRET)?.head;
    expect(say("Lee changed the title of pull request 42")).toBe("c".repeat(40));
    expect(say("Lee updated the source branch of pull request 42")).toBeUndefined();
    const done = JSON.parse(updated);
    done.resource.status = "completed";
    expect(azure.parseWebhook!(auth("corev", SECRET), JSON.stringify(done), SECRET)).toBeNull();
    // The comment payload has no web link: the ref comes from the repo's remote URL.
    const comment = fixture("azure", "hook-comment.json");
    expect(azure.parseWebhook!({ authorization: basic("", SECRET) }, comment, SECRET)).toEqual({
      kind: "pr.comment",
      ref: "dev.azure.com/acme/Storefront/widgets#42",
      comment: { body: "@corev review deep", author: "alice@acme.example", at: "2026-12-10T10:05:00.143Z" },
    });
  });

  test("a secret with a colon is the whole user:password pair", () => {
    expect(azure.parseWebhook!(auth("hooks", "pw"), created, "hooks:pw")?.kind).toBe("pr.opened");
    expect(() => azure.parseWebhook!(auth("other", "pw"), created, "hooks:pw")).toThrow();
  });

  test("wrong, missing or unset credentials are rejected", () => {
    for (const [h, s] of [
      [auth("corev", "wrong"), SECRET],
      [{ Authorization: `Bearer ${SECRET}` }, SECRET],
      [{}, SECRET],
      [auth("corev", ""), ""],
    ] as [Record<string, string>, string][]) {
      let status = 0;
      try {
        azure.parseWebhook!(h, created, s);
      } catch (e) {
        status = (e as { status: number }).status;
      }
      expect(status).toBe(401);
    }
  });
});
