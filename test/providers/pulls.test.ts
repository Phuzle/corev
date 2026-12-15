import { afterEach, describe, expect, test } from "bun:test";
import { newWorkspace } from "../../src/config";
import { azure } from "../../src/providers/azure";
import { bitbucket } from "../../src/providers/bitbucket";
import { gitea } from "../../src/providers/gitea";
import { github } from "../../src/providers/github";
import { gitlab } from "../../src/providers/gitlab";
import { account, basic, replay } from "./replay";

// T-02 PR reads on every host, against fake answers (never the network): review state and
// reviewers, CI from the latest run per check, threads or "the host can't say", conflicts,
// size, branches and avatars. Every request is a GET (or GitHub's GraphQL POST): nothing writes.

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
const use = (r: ReturnType<typeof replay>) => (globalThis.fetch = r.fetch as typeof fetch);
const onlyReads = (r: ReturnType<typeof replay>) => expect(r.calls.filter((c) => c.method !== "GET" && !c.url.endsWith("/graphql"))).toEqual([]);

describe("github", () => {
  const node = {
    number: 12,
    title: "Validate quantities",
    url: "https://github.com/acme/widgets/pull/12",
    isDraft: false,
    state: "OPEN",
    createdAt: "2026-12-10T10:00:00Z",
    updatedAt: "2026-12-14T10:00:00Z",
    mergedAt: null,
    closedAt: null,
    author: { __typename: "User", login: "alice", avatarUrl: "https://avatars.example/alice" },
    repository: { nameWithOwner: "acme/widgets" },
    baseRefName: "main",
    headRefName: "feat/qty",
    headRefOid: "9a8b",
    isCrossRepository: false,
    headRepository: { nameWithOwner: "acme/widgets" },
    additions: 40,
    deletions: 3,
    changedFiles: 2,
    mergeable: "MERGEABLE",
    mergeStateStatus: "BLOCKED",
    reviewDecision: "CHANGES_REQUESTED",
    totalCommentsCount: 5,
    autoMergeRequest: null,
    labels: { nodes: [{ name: "bug" }] },
    reviewRequests: { nodes: [{ requestedReviewer: { __typename: "User", login: "bob", avatarUrl: null } }, { requestedReviewer: { __typename: "Team", slug: "core" } }] },
    latestOpinionatedReviews: { nodes: [{ author: { login: "carol", avatarUrl: null }, state: "CHANGES_REQUESTED" }] },
    reviewThreads: { totalCount: 3, nodes: [{ isResolved: true }, { isResolved: false }, { isResolved: false }] },
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: {
              contexts: {
                nodes: [
                  { __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-12-14T09:00:00Z", checkSuite: { workflowRun: { workflow: { name: "CI" } } } },
                  { __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-12-14T09:30:00Z", checkSuite: { workflowRun: { workflow: { name: "CI" } } } },
                  { __typename: "StatusContext", context: "deploy/preview", state: "PENDING", createdAt: "2026-12-14T09:31:00Z" },
                ],
              },
            },
          },
        },
      ],
    },
  };

  function ws() {
    const w = newWorkspace("t", "t");
    w.github.actor = "token";
    w.github.token = "ghp_test";
    return w;
  }

  test("a repo's PRs through one GraphQL search, the latest run per check", async () => {
    const r = replay([{ method: "POST", url: "https://api.github.com/graphql", json: { data: { search: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [node] } } } }], "Bearer ghp_test");
    use(r);
    const [p] = await github.pulls!(ws(), { repo: "acme/widgets", state: "open", limit: 50 });
    r.done();
    expect((r.calls[0].body as any).variables.q).toBe("is:pr is:open repo:acme/widgets sort:updated-desc");
    expect(p).toMatchObject({
      ref: "github.com/acme/widgets#12",
      key: "github:acme/widgets",
      author: "alice",
      author_avatar: "https://avatars.example/alice",
      mergeable: "yes",
      merge_state: "blocked",
      additions: 40,
      labels: ["bug"],
      threads: { total: 3, unresolved: 2 },
      comments: 5,
    });
    expect(p.review.state).toBe("changes");
    expect(p.review.reviewers).toEqual([
      { login: "carol", avatar: null, state: "changes" },
      { login: "bob", avatar: null, state: "requested" },
      { login: "core", state: "requested", team: true },
    ]);
    expect(p.ci).toMatchObject({ state: "running", superseded: 1 });
    expect(p.ci.checks.map((c) => [c.name, c.state])).toEqual([
      ["deploy/preview", "running"],
      ["CI / test", "passed"],
    ]);
  });

  test("PRs by ref: one query per owner, aliased per repo and number", async () => {
    const r = replay([{ method: "POST", url: "https://api.github.com/graphql", json: { data: { r0: { p12: node } } } }], "Bearer ghp_test");
    use(r);
    const prs = await github.pullsByRef!(ws(), ["github.com/acme/widgets#12"]);
    r.done();
    expect((r.calls[0].body as any).query).toContain('r0: repository(owner: "acme", name: "widgets") { p12: pullRequest(number: 12) { ...F } }');
    expect(prs.map((p) => p.ref)).toEqual(["github.com/acme/widgets#12"]);
  });

  test("across GitHub only as a person: an app has no 'me'", async () => {
    const w = ws();
    w.github.actor = "app";
    expect(await github.pulls!(w, { who: "mine", state: "open", limit: 10 })).toEqual([]);
  });
});

describe("gitlab", () => {
  const API = "https://gitlab.com/api/v4/projects/acme%2Fwidgets";
  const mr = {
    iid: 7,
    project_id: 1,
    title: "Draft: Validate",
    state: "opened",
    draft: true,
    references: { full: "acme/widgets!7" },
    web_url: "https://gitlab.com/acme/widgets/-/merge_requests/7",
    author: { username: "alice", avatar_url: "https://gitlab.example/a.png" },
    created_at: "2026-12-10T10:00:00Z",
    updated_at: "2026-12-14T10:00:00Z",
    target_branch: "main",
    source_branch: "feat/qty",
    source_project_id: 1,
    target_project_id: 1,
    sha: "9a8b",
    labels: ["bug"],
    has_conflicts: true,
    detailed_merge_status: "conflict",
    user_notes_count: 4,
    reviewers: [{ username: "bob", avatar_url: null }, { username: "carol", avatar_url: null }],
  };

  test("an open MR: approvals, unresolved discussions and the latest pipeline's jobs", async () => {
    const w = newWorkspace("t", "t");
    w.gitlab.actor = "token";
    w.gitlab.token = "oauth-test";
    const r = replay(
      [
        { url: `${API}/merge_requests?state=opened&order_by=updated_at&sort=desc&per_page=50`, json: [mr] },
        { url: `${API}/merge_requests/7`, json: { ...mr, changes_count: "3" } },
        { url: `${API}/merge_requests/7/approvals`, json: { approved_by: [{ user: { username: "carol", avatar_url: null } }], approvals_left: 1 } },
        {
          url: `${API}/merge_requests/7/discussions?per_page=100`,
          json: [{ notes: [{ resolvable: true, resolved: false }] }, { notes: [{ resolvable: true, resolved: true }] }, { notes: [{ resolvable: false }] }],
        },
        { url: `${API}/merge_requests/7/pipelines?per_page=5`, json: [{ id: 90, sha: "9a8b" }] },
        { url: `${API}/pipelines/90/jobs?per_page=100`, json: [{ id: 1, name: "test", status: "failed", allow_failure: false }, { id: 2, name: "lint", status: "failed", allow_failure: true }] },
        { url: `${API}/repository/commits/9a8b/statuses?per_page=100`, json: [] },
      ],
      "Bearer oauth-test",
    );
    use(r);
    const [p] = await gitlab.pulls!(w, { repo: "acme/widgets", state: "open", limit: 50 });
    r.done();
    onlyReads(r);
    expect(p).toMatchObject({ ref: "gitlab.com/acme/widgets!7", key: "gitlab:acme/widgets", draft: true, mergeable: "conflicts", files: 3, additions: null, threads: { total: 2, unresolved: 1 }, comments: 4, author_avatar: "https://gitlab.example/a.png" });
    expect(p.review).toEqual({ state: "required", reviewers: [{ login: "carol", avatar: null, state: "approved" }, { login: "bob", avatar: null, state: "requested" }] });
    expect(p.ci.state).toBe("failed");
    expect(p.ci.checks.find((c) => c.name === "lint")?.state).toBe("neutral");
  });
});

describe("gitea", () => {
  const API = "https://codeberg.org/api/v1/repos/acme/widgets";
  const acc = account({ kind: "gitea", host: "codeberg.org", auth: { type: "token", token: "gt_test" } });

  test("merged ones are sorted out of the closed list; open ones read reviews and statuses; threads unknown", async () => {
    const pulls = [
      { number: 3, state: "closed", merged: true, title: "Merged", user: { login: "alice" }, head: { ref: "a", sha: "s3" }, base: { ref: "main" }, merged_at: "2026-12-13T00:00:00Z" },
      { number: 2, state: "closed", merged: false, title: "Declined", user: { login: "alice" }, head: { ref: "b", sha: "s2" }, base: { ref: "main" } },
    ];
    const r = replay([{ url: `${API}/pulls?state=closed&sort=recentupdate&limit=50&page=1`, json: pulls }], "token gt_test");
    const merged = await gitea.pulls!(acc, { repo: "codeberg.org/acme/widgets", state: "merged", limit: 30 }, r.fetch);
    r.done();
    expect(merged.map((p) => [p.number, p.state])).toEqual([[3, "merged"]]);

    const open = { number: 5, state: "open", title: "Open", user: { login: "alice", avatar_url: "https://codeberg.org/a.png" }, head: { ref: "feat", sha: "s5", repo: { full_name: "alice/widgets" } }, base: { ref: "main" }, mergeable: false, additions: 9, deletions: 1, changed_files: 2, comments: 3, requested_reviewers: [{ login: "bob" }] };
    const r2 = replay(
      [
        { url: `${API}/pulls/5`, json: open },
        { url: `${API}/pulls/5/reviews?limit=50`, json: [{ state: "APPROVED", user: { login: "carol" } }, { state: "REQUEST_CHANGES", user: { login: "dan" }, dismissed: true }] },
        { url: `${API}/commits/s5/status?limit=100`, json: { statuses: [{ id: 1, context: "ci/build", status: "success" }] } },
      ],
      "token gt_test",
    );
    const [p] = await gitea.pullsByRef!(acc, ["codeberg.org/acme/widgets#5"], r2.fetch);
    r2.done();
    expect(p).toMatchObject({ key: "gitea:codeberg.org/acme/widgets", mergeable: "conflicts", head_repo: "alice/widgets", threads: null, additions: 9, author_avatar: "https://codeberg.org/a.png" });
    expect(p.review.state).toBe("approved");
    expect(p.review.reviewers.map((v) => [v.login, v.state])).toEqual([["carol", "approved"], ["bob", "requested"]]);
    expect(p.ci.state).toBe("passed");
    expect(gitea.prGaps).toContain("unresolved review threads");
  });
});

describe("bitbucket", () => {
  const CLOUD = "https://api.bitbucket.org/2.0/repositories/acme/widgets";
  const acc = account({ kind: "bitbucket", host: "bitbucket.org", auth: { type: "token", token: "bb_test" } });

  test("Cloud: participants, diffstat (size and conflicts) and build statuses", async () => {
    const pr = { id: 7, title: "Validate", state: "OPEN", author: { nickname: "alice", links: { avatar: { href: "https://bb.example/a.png" } } }, source: { branch: { name: "feat" }, commit: { hash: "c7" }, repository: { full_name: "acme/widgets" } }, destination: { branch: { name: "main" } }, comment_count: 2, created_on: "2026-12-10T00:00:00Z", updated_on: "2026-12-14T00:00:00Z", links: { html: { href: "https://bitbucket.org/acme/widgets/pull-requests/7" } } };
    const r = replay(
      [
        { url: `${CLOUD}/pullrequests?state=OPEN&pagelen=50&sort=-updated_on`, json: { values: [pr] } },
        { url: `${CLOUD}/pullrequests/7`, json: { ...pr, participants: [{ user: { nickname: "bob" }, role: "REVIEWER", approved: false, state: "changes_requested" }, { user: { nickname: "carol" }, role: "REVIEWER", approved: true }] } },
        { url: `${CLOUD}/pullrequests/7/diffstat?pagelen=500`, json: { values: [{ lines_added: 10, lines_removed: 2, status: "modified" }, { lines_added: 1, lines_removed: 0, status: "merge conflict" }] } },
        { url: `${CLOUD}/commit/c7/statuses?pagelen=100`, json: { values: [{ key: "build", name: "build", state: "INPROGRESS" }] } },
      ],
      "Bearer bb_test",
    );
    const [p] = await bitbucket.pulls!(acc, { repo: "bitbucket.org/acme/widgets", state: "open", limit: 50 }, r.fetch);
    r.done();
    onlyReads(r);
    expect(p).toMatchObject({ ref: "bitbucket.org/acme/widgets#7", key: "bitbucket:bitbucket.org/acme/widgets", additions: 11, deletions: 2, files: 2, mergeable: "conflicts", threads: null, comments: 2, author_avatar: "https://bb.example/a.png" });
    expect(p.review.state).toBe("changes");
    expect(p.ci.state).toBe("running");
  });
});

describe("azure", () => {
  const ORG = "https://dev.azure.com/acme";
  const API = "api-version=7.1";
  const REPO = `${ORG}/Storefront/_apis/git/repositories/widgets`;
  const acc = account({ kind: "azure", host: "dev.azure.com", api_base: ORG, auth: { type: "token", token: "azdo-test" } });

  test("votes, active text threads, merge conflicts; the last comment stands in for 'updated'", async () => {
    const pr = {
      pullRequestId: 42,
      status: "active",
      title: "Validate",
      isDraft: false,
      createdBy: { uniqueName: "alice@acme.test", imageUrl: "https://az.example/a.png" },
      creationDate: "2026-12-10T00:00:00Z",
      sourceRefName: "refs/heads/feat/qty",
      targetRefName: "refs/heads/main",
      mergeStatus: "conflicts",
      lastMergeSourceCommit: { commitId: "h42" },
      repository: { id: "repo-id" },
      reviewers: [
        { uniqueName: "bob@acme.test", vote: 10 },
        { uniqueName: "carol@acme.test", vote: 0, isRequired: true },
      ],
      labels: [{ name: "bug", active: true }],
    };
    const r = replay(
      [
        { url: `${REPO}/pullrequests?searchCriteria.status=active&$top=100&$skip=0&${API}`, json: { value: [pr] } },
        {
          url: `${REPO}/pullrequests/42/threads?${API}`,
          json: {
            value: [
              { id: 1, status: "active", comments: [{ commentType: "text", publishedDate: "2026-12-13T00:00:00Z" }] },
              { id: 2, status: "fixed", comments: [{ commentType: "text", publishedDate: "2026-12-12T00:00:00Z" }] },
              { id: 3, status: "active", comments: [{ commentType: "system", publishedDate: "2026-12-14T00:00:00Z" }] },
            ],
          },
        },
        { url: `${REPO}/pullrequests/42?${API}`, json: pr },
        { url: `${REPO}/pullrequests/42/iterations?${API}`, json: { value: [{ id: 1, sourceRefCommit: { commitId: "h42" } }] } },
        { url: `${REPO}/pullrequests/42/statuses?${API}`, json: { value: [{ id: 1, iterationId: 1, state: "failed", context: { genre: "ci", name: "build" } }] } },
        { url: `${ORG}/Storefront/_apis/build/builds?repositoryId=repo-id&repositoryType=TfsGit&branchName=refs%2Fpull%2F42%2Fmerge&queryOrder=queueTimeDescending&$top=100&${API}`, json: { value: [] } },
      ],
      basic("", "azdo-test"),
    );
    const [p] = await azure.pulls!(acc, { repo: "dev.azure.com/acme/Storefront/widgets", state: "open", limit: 50 }, r.fetch);
    r.done();
    onlyReads(r);
    expect(p).toMatchObject({ ref: "dev.azure.com/acme/Storefront/widgets#42", key: "azure:dev.azure.com/acme/Storefront/widgets", head: "feat/qty", base: "main", mergeable: "conflicts", labels: ["bug"], threads: { total: 2, unresolved: 1 }, comments: 2, updated: "2026-12-13T00:00:00Z", additions: null });
    expect(p.review.state).toBe("required");
    expect(p.ci.state).toBe("failed");
  });
});
