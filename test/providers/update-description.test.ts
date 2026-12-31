// Contract tests for "Apply to PR" (updateDescription) on every host: the right method and
// endpoint, and a body that carries only the title and description (plus what the host
// needs to keep everything else as it is).

import { afterEach, describe, expect, test } from "bun:test";
import { newWorkspace } from "../../src/config";
import { azure } from "../../src/providers/azure";
import { bitbucket } from "../../src/providers/bitbucket";
import { gitea } from "../../src/providers/gitea";
import { github } from "../../src/providers/github";
import { gitlab } from "../../src/providers/gitlab";
import { account, basic, fixtureJson, rejection, replay } from "./replay";

const BODY = "## What and why\n\n`addItem` rejects quantities that aren't positive integers.\n\nFixes #41";
const TITLE = "Reject non-positive cart quantities";

/** Keys a description update may send: nothing about reviewers, votes, state or labels. */
const ONLY = (body: unknown, allowed: string[]) => expect(Object.keys(body as object).filter((k) => !allowed.includes(k))).toEqual([]);

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("github", () => {
  const w = newWorkspace("t", "t");
  w.github.actor = "token";
  w.github.token = "ghp_test";
  const PR = "https://api.github.com/repos/acme/widgets/pulls/12";

  test("PATCH pulls with title and body", async () => {
    const r = replay([{ method: "PATCH", url: PR, body: { title: TITLE, body: BODY }, json: { number: 12, html_url: "https://github.com/acme/widgets/pull/12" } }], "Bearer ghp_test");
    globalThis.fetch = r.fetch as typeof fetch;
    expect(await github.updateDescription!(w, "https://github.com/acme/widgets/pull/12", { title: TITLE, body: BODY })).toEqual({ url: "https://github.com/acme/widgets/pull/12" });
    r.done();
  });

  test("without a title, sends only the body; over 65,536 characters is refused before any request", async () => {
    const r = replay([{ method: "PATCH", url: PR, body: { body: BODY }, json: { html_url: "https://github.com/acme/widgets/pull/12" } }], "Bearer ghp_test");
    globalThis.fetch = r.fetch as typeof fetch;
    await github.updateDescription!(w, "acme/widgets#12", { body: BODY });
    expect((await rejection(github.updateDescription!(w, "acme/widgets#12", { body: "x".repeat(65_537) }))).status).toBe(400);
    r.done();
  });

  test("a token that can't write is a 403", async () => {
    const r = replay([{ method: "PATCH", url: PR, status: 403, json: { message: "Resource not accessible by integration" } }], "Bearer ghp_test");
    globalThis.fetch = r.fetch as typeof fetch;
    const e = await rejection(github.updateDescription!(w, "acme/widgets#12", { body: BODY }));
    expect(e.status).toBe(403);
    expect(e.message).toContain("Resource not accessible");
    r.done();
  });
});

describe("gitlab", () => {
  const w = newWorkspace("t", "t");
  w.gitlab.actor = "token";
  w.gitlab.token = "oauth-test";
  const MR = "https://gitlab.com/api/v4/projects/acme%2Fshop%2Fapi/merge_requests/5";

  test("PUT merge_requests with title and description", async () => {
    const r = replay(
      [
        { method: "PUT", url: MR, body: { title: TITLE, description: BODY }, json: { iid: 5, web_url: "https://gitlab.com/acme/shop/api/-/merge_requests/5" } },
        { method: "PUT", url: MR, body: { description: BODY }, json: { iid: 5, web_url: "https://gitlab.com/acme/shop/api/-/merge_requests/5" } },
      ],
      "Bearer oauth-test",
    );
    globalThis.fetch = r.fetch as typeof fetch;
    expect(await gitlab.updateDescription!(w, "https://gitlab.com/acme/shop/api/-/merge_requests/5", { title: TITLE, body: BODY })).toEqual({
      url: "https://gitlab.com/acme/shop/api/-/merge_requests/5",
    });
    await gitlab.updateDescription!(w, "acme/shop/api!5", { body: BODY });
    r.done();
  });

  test("text goes as it is; only a line GitLab would run as a command changes", async () => {
    const ok = { iid: 5, web_url: "https://gitlab.com/acme/shop/api/-/merge_requests/5" };
    const r = replay(
      [
        { method: "PUT", url: MR, body: { description: "Two  \r\nlines\r\n" }, json: ok },
        { method: "PUT", url: MR, body: { description: "Two\n /merge" }, json: ok },
      ],
      "Bearer oauth-test",
    );
    globalThis.fetch = r.fetch as typeof fetch;
    await gitlab.updateDescription!(w, "acme/shop/api!5", { body: "Two  \r\nlines\r\n" });
    await gitlab.updateDescription!(w, "acme/shop/api!5", { body: "Two\r\n/merge" });
    r.done();
  });
});

describe("gitea", () => {
  const acc = account({ kind: "gitea", host: "codeberg.org", auth: { type: "token", token: "gt_test_7f3a" } });
  const PR = "https://codeberg.org/api/v1/repos/acme/widgets/pulls/12";

  test("PATCH pulls with title and body", async () => {
    const r = replay([{ method: "PATCH", url: PR, body: { title: TITLE, body: BODY }, json: fixtureJson("gitea", "pr.json") }], "token gt_test_7f3a");
    expect(await gitea.updateDescription!(acc, "https://codeberg.org/acme/widgets/pulls/12", { title: TITLE, body: BODY }, r.fetch)).toEqual({
      url: "https://codeberg.org/acme/widgets/pulls/12",
    });
    r.done();
    ONLY(r.calls[0].body, ["title", "body"]);
  });

  test("a token without write:repository is a 403 naming the scope", async () => {
    const r = replay([{ method: "PATCH", url: PR, status: 403, json: { message: "token does not have at least one of required scope(s)" } }], "token gt_test_7f3a");
    const e = await rejection(gitea.updateDescription!(acc, "codeberg.org/acme/widgets#12", { body: BODY }, r.fetch));
    expect(e.status).toBe(403);
    expect(e.message).toContain("write:repository");
    r.done();
  });
});

describe("bitbucket", () => {
  test("Cloud: PUT pullrequests with title and description; the current title when none is given", async () => {
    const acc = account({ kind: "bitbucket", host: "bitbucket.org", auth: { type: "token", token: "bb_wat_test" } });
    const PR = "https://api.bitbucket.org/2.0/repositories/acme/widgets/pullrequests/7";
    const pr = fixtureJson("bitbucket", "cloud-pr.json");
    const r = replay(
      [
        { method: "PUT", url: PR, body: { title: TITLE, description: BODY }, json: pr },
        { url: PR, json: pr },
        { method: "PUT", url: PR, body: { title: pr.title, description: BODY }, json: pr },
      ],
      "Bearer bb_wat_test",
    );
    expect(await bitbucket.updateDescription!(acc, "bitbucket.org/acme/widgets#7", { title: TITLE, body: BODY }, r.fetch)).toEqual({ url: pr.links.html.href });
    await bitbucket.updateDescription!(acc, "https://bitbucket.org/acme/widgets/pull-requests/7", { body: BODY }, r.fetch);
    r.done();
  });

  test("Data Center: PUT with the PR's version and its reviewers sent back unchanged", async () => {
    const acc = account({ kind: "bitbucket", host: "git.example.com", auth: { type: "token", token: "BBDC-test-token" } });
    const PR = "https://git.example.com/rest/api/1.0/projects/WID/repos/widgets/pull-requests/7";
    const pr = fixtureJson("bitbucket", "dc-pr.json");
    const r = replay(
      [
        { url: PR, json: pr },
        { method: "PUT", url: PR, body: { version: 3, title: TITLE, description: BODY, reviewers: [{ user: { name: "corev-bot" } }] }, json: { ...pr, version: 4 } },
      ],
      "Bearer BBDC-test-token",
    );
    const out = await bitbucket.updateDescription!(acc, "https://git.example.com/projects/WID/repos/widgets/pull-requests/7", { title: TITLE, body: BODY }, r.fetch);
    expect(out.url).toBe(pr.links.self[0].href);
    r.done();
    ONLY(r.calls[1].body, ["version", "title", "description", "reviewers"]);
  });
});

describe("azure", () => {
  const ORG = "https://dev.azure.com/acme";
  const acc = account({ kind: "azure", host: "dev.azure.com", api_base: ORG, auth: { type: "token", token: "azdo-pat-test" } });
  const PR = `${ORG}/Storefront/_apis/git/repositories/widgets/pullrequests/42?api-version=7.1`;
  const ref = "https://dev.azure.com/acme/Storefront/_git/widgets/pullrequest/42";

  test("PATCH pullrequests with title and description only", async () => {
    const r = replay([{ method: "PATCH", url: PR, body: { title: TITLE, description: BODY }, json: fixtureJson("azure", "pr.json") }], basic("", "azdo-pat-test"));
    expect(await azure.updateDescription!(acc, ref, { title: TITLE, body: BODY }, r.fetch)).toEqual({ url: "https://dev.azure.com/acme/Storefront/_git/widgets/pullrequest/42" });
    r.done();
    ONLY(r.calls[0].body, ["title", "description"]);
  });

  test("over 4,000 characters is refused before any request", async () => {
    const r = replay([], basic("", "azdo-pat-test"));
    const e = await rejection(azure.updateDescription!(acc, ref, { body: "x".repeat(4001) }, r.fetch));
    expect(e.status).toBe(400);
    expect(e.message).toContain("4000");
    r.done();
  });
});
