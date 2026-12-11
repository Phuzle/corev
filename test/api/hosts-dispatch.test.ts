import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { newWorkspace } from "../../src/config";
import { resolveHostRepo, setHostTesting } from "../../src/hosts";
import { branchChecks, changeChecks, changeComments, checkLog, fetchChange, openChanges, parseWebhook, providerFor, replyTo, resolveRef } from "../../src/providers";
import { account, fixture, fixtureJson, rejection, replay } from "../providers/replay";

// Ref routing and the M5 dispatch helpers for the v2 hosts: which provider and
// account a link goes to, the workspace's org scope, and that each helper reaches
// the host's method with the right account.

const codeberg = account({ id: "codeberg", kind: "gitea", host: "codeberg.org", auth: { type: "token", token: "cb-token" } });
const forgejo = account({ id: "forgejo", kind: "gitea", host: "git.example.com:3000", api_base: "http://git.example.com:3000", auth: { type: "token", token: "fj-token" } });
const bbCloud = account({ id: "bb", kind: "bitbucket", host: "bitbucket.org", auth: { type: "token", token: "bb-token" } });
const azAcme = account({ id: "az-acme", kind: "azure", host: "dev.azure.com", api_base: "https://dev.azure.com/acme", auth: { type: "token", token: "pat-acme" } });
const azOther = account({ id: "az-other", kind: "azure", host: "dev.azure.com", api_base: "https://dev.azure.com/other", auth: { type: "token", token: "pat-other" } });
const ALL = [codeberg, forgejo, bbCloud, azAcme, azOther];

const ws = (orgs: string[] = []) => ({ ...newWorkspace("t", "t"), orgs });

afterEach(() => setHostTesting({ fetch: null, accounts: null }));

describe("resolveRef with v2 hosts", () => {
  test("links and short forms go to the right host; GitHub and GitLab still win their own", () => {
    setHostTesting({ accounts: ALL });
    const w = ws();
    const cases: [string, string, string][] = [
      ["https://codeberg.org/acme/widgets/pulls/12", "gitea", "acme"],
      ["codeberg.org/acme/widgets#12", "gitea", "acme"],
      ["git.example.com:3000/team/api#5", "gitea", "team"],
      ["https://bitbucket.org/acme/widgets/pull-requests/7", "bitbucket", "acme"],
      ["bitbucket.org/acme/widgets#7", "bitbucket", "acme"],
      ["https://dev.azure.com/acme/Storefront/_git/widgets/pullrequest/42", "azure", "acme/Storefront"],
      ["dev.azure.com/other/Web/site#3", "azure", "other/Web"],
      ["https://github.com/acme/widgets/pull/12", "github", "acme"],
      ["acme/widgets#12", "github", "acme"],
      ["https://gitlab.com/acme/widgets/-/merge_requests/12", "gitlab", "acme/widgets"],
    ];
    for (const [input, id, owner] of cases) expect([input, resolveRef(w, input).provider.id, resolveRef(w, input).owner]).toEqual([input, id, owner]);
  });

  test("a v2 link without an account for its host says which to add", () => {
    setHostTesting({ accounts: [codeberg] });
    expect(() => resolveRef(ws(), "https://bitbucket.org/acme/widgets/pull-requests/7")).toThrow(/Bitbucket account for bitbucket.org/);
    // A self-hosted short form means nothing without an account for its host.
    expect(() => resolveRef(ws(), "git.example.com:3000/team/api#5")).toThrow(/paste a PR or MR link/);
  });

  test("fetchChange applies the org scope before any request", async () => {
    setHostTesting({ accounts: ALL, fetch: replay([], "none").fetch });
    const e = await rejection(fetchChange(ws(["someone"]), "https://codeberg.org/acme/widgets/pulls/12"));
    expect(e.status).toBe(403);
  });

  test("fetchChange uses the account for the host (and for Azure, the organization)", async () => {
    const r = replay(
      [
        { url: "https://dev.azure.com/other/Web/_apis/git/repositories/site/pullrequests/3?api-version=7.1", json: { ...fixtureJson("azure", "pr.json"), pullRequestId: 3 } },
        { url: "https://dev.azure.com/other/Web/_apis/git/repositories/site/pullrequests/3/iterations?api-version=7.1", json: { value: [] } },
      ],
      `Basic ${Buffer.from(":pat-other").toString("base64")}`,
    );
    setHostTesting({ accounts: ALL, fetch: r.fetch });
    // No iterations: the provider stops there; what matters is who was asked, and as whom.
    expect((await rejection(fetchChange(ws(["other"]), "dev.azure.com/other/Web/site#3"))).message).toContain("no iterations");
    r.done();
  });
});

describe("providerFor", () => {
  test("v1 by id; v2 bound to the account for the ref", async () => {
    setHostTesting({ accounts: ALL, fetch: replay([{ url: "http://git.example.com:3000/api/v1/user", json: { login: "fj-bot" } }], "token fj-token").fetch });
    expect(providerFor("github", "acme/widgets#1")?.id).toBe("github");
    const p = providerFor("gitea", "git.example.com:3000/team/api#5")!;
    expect(p.id).toBe("gitea");
    expect(await p.whoami(ws())).toEqual({ login: "fj-bot", via: "access token" });
    expect(p.post).toBeDefined();
    expect(p.updateDescription).toBeDefined();
  });
});

describe("M5 dispatch helpers reach v2 hosts", () => {
  test("openChanges and branchChecks take host/owner/repo and check the org scope", async () => {
    const r = replay(
      [
        { url: "https://codeberg.org/api/v1/repos/acme/widgets/pulls?state=open&sort=recentupdate&limit=50&page=1", json: [] },
        { url: "https://codeberg.org/api/v1/repos/acme/widgets/commits?sha=main&limit=1&stat=false&verification=false&files=false", json: [] },
      ],
      "token cb-token",
    );
    setHostTesting({ accounts: ALL, fetch: r.fetch });
    expect(await openChanges(ws(), "gitea", "codeberg.org/acme/widgets")).toEqual({ items: [] });
    expect(await branchChecks(ws(), "gitea", "codeberg.org/acme/widgets", "main", 1)).toEqual([]);
    r.done();
    expect(() => openChanges(ws(["other"]), "gitea", "codeberg.org/acme/widgets")).toThrow(/outside/);
    expect(() => resolveHostRepo("bitbucket", "codeberg.org/acme/widgets")).toThrow(/Bitbucket/);
  });

  test("comments, replies, checks and logs by ref", async () => {
    const ref = "https://bitbucket.org/acme/widgets/pull-requests/7";
    const PR = "https://api.bitbucket.org/2.0/repositories/acme/widgets/pullrequests/7";
    const since = "2026-12-10T00:00:00Z";
    const r = replay(
      [
        { url: `${PR}/comments?pagelen=100&sort=created_on&q=${encodeURIComponent(`created_on > ${since}`)}`, json: { values: [] } },
        { method: "POST", url: `${PR}/comments`, json: { id: 9, links: { html: { href: "https://bitbucket.org/x" } } } },
        { url: "https://api.bitbucket.org/2.0/repositories/acme/widgets/commit/abc/statuses?pagelen=100", json: { values: [] } },
      ],
      "Bearer bb-token",
    );
    setHostTesting({ accounts: ALL, fetch: r.fetch });
    const w = ws();
    expect(await changeComments(w, ref, since)).toEqual([]);
    expect(await replyTo(w, ref, "5", "fixed")).toEqual({ url: "https://bitbucket.org/x" });
    expect(await changeChecks(w, ref, "abc")).toEqual([]);
    expect(await checkLog(w, ref, "status:x")).toBeNull();
    r.done();
  });

  test("parseWebhook checks each host's signature and maps the event", () => {
    const g = fixture("gitea", "hook-pull_request.json");
    const sig = createHmac("sha256", "s3cret").update(g).digest("hex");
    expect(parseWebhook("gitea", { "x-gitea-signature": sig, "x-gitea-event": "pull_request" }, g, "s3cret")?.ref).toBe("codeberg.org/acme/widgets#12");
    expect(() => parseWebhook("gitea", { "x-gitea-signature": sig }, g, "wrong")).toThrow(/doesn't match/);
    const b = fixture("bitbucket", "cloud-hook-created.json");
    expect(() => parseWebhook("bitbucket", { "x-event-key": "pullrequest:created" }, b, "s3cret")).toThrow(/X-Hub-Signature/);
    const a = fixture("azure", "hook-created.json");
    expect(() => parseWebhook("azure", { authorization: `Basic ${Buffer.from("hook:nope").toString("base64")}` }, a, "s3cret")).toThrow(/don't match/);
    expect(() => parseWebhook("azure", {}, a, "s3cret")).toThrow(/basic-auth/);
    expect(parseWebhook("azure", { authorization: `Basic ${Buffer.from("hook:s3cret").toString("base64")}` }, a, "s3cret")?.kind).toBe("pr.opened");
  });
});
