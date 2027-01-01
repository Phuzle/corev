import { getWorkspace, publicWorkspace, updateWorkspace } from "../config";
import { forgetAccounts } from "../accounts/github";
import { EDITION } from "../edition";
import { enterprise } from "../edition-ext";
import { HttpError } from "../exec";
import type { GhLoginState, GitHubAppInstallsResponse, GitHubInstallation } from "../shared/connections";
import type { Handler } from "../worker/rpc";
import { tenant } from "../worker/context";
import { appInstallations, appManifest, finishAppManifest, forgetAppTokens, installationRepos, PICKED_REPOS_KEY, pickedRepos, webBase } from "./github";
import { cancelGhLogin, ghLoginState, ghLogout, startGhLogin } from "./github-cli";

// The GitHub card's server side, inside a tenant worker: the app's installations and
// the repo picker, and the workspace's own gh login. Routes: server.ts, /api/w/:ws/github/*.

/** At most this many repos per installation are listed in the picker. */
const REPOS_PER_INSTALL = 1000;

export async function listInstallations(): Promise<GitHubAppInstallsResponse> {
  const w = await getWorkspace(tenant().id);
  const app = w.github.app;
  if (!app) return { installations: [], picked: [], install_url: null };
  const installs = await appInstallations(w);
  const installations = await Promise.all(
    installs.map(async (inst): Promise<GitHubInstallation> => {
      const account = inst.account ?? {};
      const base: GitHubInstallation = {
        id: inst.id,
        account: account.login ?? "",
        account_type: account.type === "Organization" ? "Organization" : "User",
        avatar_url: account.avatar_url ?? null,
        repository_selection: inst.repository_selection === "all" ? "all" : "selected",
        manage_url: inst.html_url ?? `${webBase(w.github.host)}/settings/installations/${inst.id}`,
        suspended: !!inst.suspended_at,
        repos: [],
        total_repos: 0,
      };
      if (inst.suspended_at) return base;
      try {
        const { repos, total } = await installationRepos(w, inst.id, REPOS_PER_INSTALL / 100);
        base.repos = repos
          .map((r) => ({ full_name: String(r.full_name), private: !!r.private, url: r.html_url ?? null, pushed_at: r.pushed_at ?? null, default_branch: r.default_branch ?? null }))
          .sort((a, b) => a.full_name.localeCompare(b.full_name));
        base.total_repos = total;
      } catch (e) {
        base.error = (e as Error).message;
      }
      return base;
    }),
  );
  return { installations, picked: await pickedRepos(), install_url: `${webBase(w.github.host)}/apps/${app.slug}/installations/new` };
}

/** Saves the picker. Only repos one of the app's installations can see are kept. */
export async function setPicked(repos: unknown): Promise<{ picked: string[] }> {
  if (!Array.isArray(repos)) throw new HttpError(400, "send repos: an array of owner/repo");
  const names = repos.map((r) => String(r).trim().toLowerCase());
  const bad = names.find((r) => !/^[\w.-]+\/[\w.-]+$/.test(r) || r.split("/").some((part) => /^\.+$/.test(part)));
  if (bad !== undefined) throw new HttpError(400, `not a repo: ${bad.slice(0, 100)} (use owner/repo)`);
  const want = [...new Set(names)];
  if (want.length > 500) throw new HttpError(400, "pick at most 500 repos");
  if (want.length) {
    const { installations } = await listInstallations();
    const seen = new Set(installations.flatMap((i) => i.repos.map((r) => r.full_name.toLowerCase())));
    const missing = want.filter((r) => !seen.has(r));
    if (missing.length) throw new HttpError(400, `the app can't see ${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ` and ${missing.length - 3} more` : ""}: install it there first`);
  }
  await tenant().store.set(PICKED_REPOS_KEY, want);
  return { picked: want };
}

export function githubHandlers(): Record<string, Handler> {
  const ws = () => tenant().id;
  return {
    "github.manifest": async (p) => {
      const w = await getWorkspace(ws());
      if (w.github.app) await enterprise()?.approvals.needsApp("replace the GitHub App");
      return appManifest(w, String(p.origin ?? ""), String(p.org ?? "").trim(), EDITION === "enterprise" && p.enforce === true);
    },
    "github.finish": async (p) => {
      // Again: enforcing can have begun while the person was on GitHub's page.
      if ((await getWorkspace(ws())).github.app) await enterprise()?.approvals.needsApp("replace the GitHub App");
      const out = await finishAppManifest(String(p.code ?? ""), String(p.state ?? ""));
      await forgetAccounts();
      return out;
    },
    "github.remove": async () => {
      await enterprise()?.approvals.needsApp("remove the GitHub App");
      forgetAppTokens();
      await forgetAccounts();
      await tenant().store.set(PICKED_REPOS_KEY, []);
      return publicWorkspace(
        await updateWorkspace(ws(), (w) => {
          w.github.app = undefined;
          if (w.github.actor === "app") w.github.actor = "gh";
        }),
      );
    },
    "github.installations": () => listInstallations(),
    "github.pick": async (p) => {
      const out = await setPicked(p.repos);
      await tenant().store.audit({ actor: String(p.actor || "user"), action: "github_app.repos_picked", detail: { count: out.picked.length } });
      return out;
    },
    "github.login.state": (): GhLoginState => ghLoginState(),
    "github.login.start": async (p): Promise<GhLoginState> => {
      const state = await startGhLogin(await getWorkspace(ws()));
      await tenant().store.audit({ actor: String(p.actor || "user"), action: "github.gh_login.started" });
      return state;
    },
    "github.login.cancel": (): GhLoginState => cancelGhLogin(),
    "github.logout": async (p) => {
      const out = await ghLogout(await getWorkspace(ws()));
      await tenant().store.audit({ actor: String(p.actor || "user"), action: "github.gh_logout" });
      return out;
    },
  };
}
