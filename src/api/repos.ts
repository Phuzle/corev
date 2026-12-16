import { realpathSync } from "node:fs";
import { getWorkspace } from "../config";
import type { RepoState } from "../engine/setup";
import { localRef } from "../providers/local";
import type { RepoListItem, ReposResponse } from "../shared/connections";
import { tenant } from "../worker/context";
import { visible } from "../auth/worker";
import type { ApiArea } from "./types";

// repos: the repo list for the Repositories page. The setup routes themselves
// (GET/PUT repos/setup, detect, accept) still live in src/server.ts.

const PREFIX = "repo_setup:";

/** The list keeps the profile small: dependencies and the read log stay on /repos/setup. */
function slim(s: RepoState): RepoListItem["state"] {
  const { dependencies: _d, read: _r, ...profile } = s.profile;
  return { ...s, profile } as RepoListItem["state"];
}

/**
 * The same local folder can be spelled differently: the workspace keeps the path
 * as added, while a review's setup is keyed by the path its ref resolved to
 * (on Windows: backslashes, drive-letter case, 8.3 short names). Compare real paths.
 */
function sameKey(key: string) {
  if (!key.startsWith("local:")) return key;
  let p = key.slice(6);
  try {
    p = realpathSync.native(p);
  } catch {
    // Gone from disk: compare as written.
  }
  p = p.replace(/\\/g, "/");
  return `local:${process.platform === "win32" ? p.toLowerCase() : p}`;
}

async function listRepos(): Promise<ReposResponse> {
  const t = tenant();
  const w = await getWorkspace(t.id);
  const rows = await t.store.entries<RepoState>(PREFIX);
  const states = new Map<string, RepoState>();
  for (const r of rows) states.set(sameKey(r.key.slice(PREFIX.length)), r.value);
  const out: RepoListItem[] = [];
  const seen = new Set<string>();
  const local = (path: string, listed: boolean): RepoListItem => {
    const key = `local:${path}`;
    seen.add(sameKey(key));
    const s = states.get(sameKey(key));
    return { key, provider: "local", name: path.split(/[\\/]/).filter(Boolean).pop() ?? path, path, ref: localRef(path, "uncommitted"), listed, state: s ? slim(s) : null };
  };
  for (const p of w.local_repos) out.push(local(p, true));
  for (const r of rows) {
    const key = r.key.slice(PREFIX.length);
    const s = states.get(sameKey(key));
    if (!s || seen.has(sameKey(key))) continue;
    const colon = key.indexOf(":");
    const provider = key.slice(0, colon);
    const rest = key.slice(colon + 1);
    if (provider === "local") out.push(local(rest, false));
    else {
      seen.add(sameKey(key));
      out.push({ key, provider, name: rest, path: null, ref: null, listed: false, state: slim(s) });
    }
  }
  // Enterprise: only the repos the member's teams grant.
  return { repos: out.filter((r) => visible(r.key)) };
}

export const repos: ApiArea = {
  routes(app, call) {
    app.get("/api/w/:ws/repos", async (c) => c.json(await call(c, "repos.list")));
  },
  handlers: () => ({
    "repos.list": () => listRepos(),
  }),
};
