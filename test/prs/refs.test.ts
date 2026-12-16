import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { newWorkspace } from "../../src/config";
import { setHostTesting } from "../../src/hosts";
import type { HostAccount } from "../../src/providers/host";
import { canonicalRef, parseRefs } from "../../src/prs/source";

// canonicalRef: the ref and repo key a typed PR is stored under. The repo key is what
// Enterprise team scopes match, so a PR must keep its real host: a ref on a host with no
// connection is refused, never filed under github: or gitlab:.

const auth = { type: "token" as const, token: ["tok", "1", "fake"].join("-") };
const ACCOUNTS: HostAccount[] = [
  { id: "infra", kind: "gitea", host: "git.acme.test", auth },
  { id: "codeberg", kind: "gitea", host: "codeberg.org", auth },
  { id: "bb", kind: "bitbucket", host: "bitbucket.org", auth },
  { id: "az", kind: "azure", host: "dev.azure.com", auth },
];
const w = newWorkspace("Acme", "acme");
const ref = (input: string) => canonicalRef(w, input);

afterEach(() => setHostTesting({ accounts: [] }));
afterAll(() => setHostTesting({ accounts: null }));

describe("canonicalRef: each host kind", () => {
  test("GitHub: short form, link and host form give one ref and a github: key", () => {
    const want = { ref: "github.com/acme/api#1", repo_key: "github:acme/api" };
    expect(ref("acme/api#1")).toEqual(want);
    expect(ref("https://github.com/acme/api/pull/1")).toEqual(want);
    expect(ref("github.com/acme/api#1")).toEqual(want);
    expect(ref("GitHub.com/acme/api#1").repo_key).toBe("github:acme/api");
  });

  test("GitLab: short form, link and host form give one ref and a gitlab: key", () => {
    expect(ref("acme/docs!7")).toEqual({ ref: "gitlab.com/acme/docs!7", repo_key: "gitlab:acme/docs" });
    expect(ref("gitlab.com/acme/docs!7")).toEqual({ ref: "gitlab.com/acme/docs!7", repo_key: "gitlab:acme/docs" });
    expect(ref("https://gitlab.com/acme/sub/docs/-/merge_requests/7")).toEqual({ ref: "gitlab.com/acme/sub/docs!7", repo_key: "gitlab:acme/sub/docs" });
  });

  test("GitHub Enterprise Server and self-managed GitLab: the workspace's own hosts", () => {
    const own = { ...w, github: { ...w.github, host: "ghe.acme.test" }, gitlab: { ...w.gitlab, host: "gitlab.acme.test" } };
    expect(canonicalRef(own, "acme/api#1")).toEqual({ ref: "ghe.acme.test/acme/api#1", repo_key: "github:acme/api" });
    expect(canonicalRef(own, "https://ghe.acme.test/acme/api/pull/1")).toEqual({ ref: "ghe.acme.test/acme/api#1", repo_key: "github:acme/api" });
    expect(canonicalRef(own, "gitlab.acme.test/acme/docs!7")).toEqual({ ref: "gitlab.acme.test/acme/docs!7", repo_key: "gitlab:acme/docs" });
    // github.com is another host for this workspace now.
    expect(() => canonicalRef(own, "https://github.com/acme/api/pull/1")).toThrow("github.com isn't a git host this workspace reads");
  });

  test("Gitea / Forgejo, Bitbucket and Azure DevOps keep their host in the key", () => {
    setHostTesting({ accounts: ACCOUNTS });
    expect(ref("git.acme.test/acme/infra#56")).toEqual({ ref: "git.acme.test/acme/infra#56", repo_key: "gitea:git.acme.test/acme/infra" });
    expect(ref("https://git.acme.test/acme/infra/pulls/56")).toEqual({ ref: "git.acme.test/acme/infra#56", repo_key: "gitea:git.acme.test/acme/infra" });
    expect(ref("codeberg.org/acme/widgets#3")).toEqual({ ref: "codeberg.org/acme/widgets#3", repo_key: "gitea:codeberg.org/acme/widgets" });
    expect(ref("https://bitbucket.org/acme/mobile/pull-requests/318")).toEqual({ ref: "bitbucket.org/acme/mobile#318", repo_key: "bitbucket:bitbucket.org/acme/mobile" });
    expect(ref("https://dev.azure.com/acme/shop/_git/web/pullrequest/12")).toEqual({ ref: "dev.azure.com/acme/shop/web#12", repo_key: "azure:dev.azure.com/acme/shop/web" });
  });

  test("a local repository isn't a pull request", () => {
    expect(() => ref("/tmp/some-repo")).toThrow("local repository");
  });
});

describe("canonicalRef: hosts with no connection", () => {
  test("a self-hosted Gitea ref without an account is refused, not filed as github", () => {
    for (const input of ["git.acme.test/acme/infra#56", "https://git.acme.test/acme/infra/pull/56"]) {
      expect(() => ref(input)).toThrow("git.acme.test isn't a git host this workspace reads");
      expect(() => ref(input)).toThrow("add an account for git.acme.test in Connectors → Git hosts");
    }
    // A Gitea link (/pulls/) names its kind: the error says which account is missing.
    expect(() => ref("https://git.acme.test/acme/infra/pulls/56")).toThrow("no Gitea / Forgejo account for git.acme.test");
  });

  test("known hosts without an account are refused by name", () => {
    expect(() => ref("codeberg.org/acme/widgets#3")).toThrow("no Gitea / Forgejo account for codeberg.org");
    expect(() => ref("https://bitbucket.org/acme/mobile/pull-requests/318")).toThrow("no Bitbucket account for bitbucket.org");
    expect(() => ref("https://dev.azure.com/acme/shop/_git/web/pullrequest/12")).toThrow("no Azure DevOps account");
  });

  test("a GitLab-shaped ref on another GitLab, or a GitHub-shaped one on the GitLab host, is refused", () => {
    expect(() => ref("gitlab.acme.test/acme/docs!7")).toThrow("gitlab.acme.test isn't a git host this workspace reads");
    expect(() => ref("https://gitlab.acme.test/acme/docs/-/merge_requests/7")).toThrow("gitlab.acme.test isn't a git host this workspace reads");
    expect(() => ref("gitlab.com/acme/docs#7")).toThrow("gitlab.com is this workspace's GitLab: write a merge request as group/project!12");
  });

  test("adding the account makes the same ref a gitea: one", () => {
    expect(() => ref("git.acme.test/acme/infra#56")).toThrow();
    setHostTesting({ accounts: ACCOUNTS });
    expect(ref("git.acme.test/acme/infra#56").repo_key).toBe("gitea:git.acme.test/acme/infra");
  });

  test("parseRefs names every refused ref", () => {
    expect(() => parseRefs(w, ["acme/api#1", "git.acme.test/acme/infra#56"])).toThrow("not pull requests corev can read: git.acme.test/acme/infra#56 (git.acme.test isn't a git host");
  });
});
