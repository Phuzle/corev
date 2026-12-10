import { existsSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";

import { HttpError, must, run } from "../exec";
import { userHome } from "../self";
import type { Change, ListItem, Provider } from "./types";

/**
 * Plain git: review a local repo's uncommitted changes, or its branch against
 * the base branch. Works with any host (Bitbucket, Gitea, Azure, self-hosted)
 * because it only needs a clone. Reviews stay in corev; nothing is posted.
 *
 * Refs: local:/path/to/repo::uncommitted   local:/path/to/repo::branch:origin/main
 */

export function expandPath(p: string) {
  const s = p.trim().replace(/^~(?=$|\/|\\)/, userHome());
  return isAbsolute(s) ? resolve(s) : null;
}

export function parseLocalRef(input: string): { path: string; mode: "uncommitted" | "branch"; base?: string } | null {
  let s = input.trim();
  if (s.startsWith("local:")) s = s.slice(6);
  const [p, spec = "uncommitted"] = s.split("::");
  const path = expandPath(p);
  if (!path) return null;
  if (spec === "uncommitted") return { path, mode: "uncommitted" };
  if (spec.startsWith("branch")) return { path, mode: "branch", base: spec.split(":").slice(1).join(":") || undefined };
  return null;
}

export const localRef = (path: string, mode: "uncommitted" | "branch", base?: string) =>
  `local:${path}::${mode === "uncommitted" ? "uncommitted" : `branch:${base ?? ""}`}`;

const git = (repo: string, ...args: string[]) => must(["git", "-C", repo, ...args], { timeoutMs: 60_000 });

export async function repoRoot(path: string): Promise<string> {
  if (!existsSync(path) || !statSync(path).isDirectory()) throw new HttpError(400, `${path} isn't a folder`);
  const r = await run(["git", "-C", path, "rev-parse", "--show-toplevel"]);
  if (r.code === 127) throw new HttpError(501, "git isn't installed");
  if (!r.ok) throw new HttpError(400, `${path} isn't a git repository`);
  return r.stdout.trim();
}

/** The branch to compare against: origin's default branch, else main/master. */
export async function defaultBase(repo: string): Promise<string> {
  const r = await run(["git", "-C", repo, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  if (r.ok && r.stdout.trim()) return r.stdout.trim();
  for (const b of ["origin/main", "origin/master", "main", "master"]) {
    if ((await run(["git", "-C", repo, "rev-parse", "--verify", "--quiet", b])).ok) return b;
  }
  return "HEAD~1";
}

async function untrackedDiff(repo: string): Promise<string> {
  const r = await run(["git", "-C", repo, "ls-files", "--others", "--exclude-standard", "-z"]);
  const files = r.stdout.split("\0").filter(Boolean).slice(0, 100);
  const parts: string[] = [];
  for (const f of files) {
    try {
      if (statSync(join(repo, f)).size > 300_000) continue;
    } catch {
      continue;
    }
    // --no-index exits 1 when the files differ, which is always here.
    const d = await run(["git", "-C", repo, "diff", "--no-color", "--no-ext-diff", "--no-index", "--", "/dev/null", f]);
    parts.push(d.stdout);
  }
  return parts.join("");
}

export const local: Provider = {
  id: "local",

  async whoami() {
    const r = await run(["git", "config", "--global", "user.name"]);
    return r.code === 127 ? null : { login: r.stdout.trim() || "git", via: "local git" };
  },

  lists: () => [{ id: "repos", label: "Local repos" }],

  async list(w) {
    const out: ListItem[] = [];
    for (const p of w.local_repos) {
      let repo: string;
      try {
        repo = await repoRoot(p);
      } catch {
        continue;
      }
      const name = basename(repo);
      const branch = (await run(["git", "-C", repo, "branch", "--show-current"])).stdout.trim() || "HEAD";
      const when = (await run(["git", "-C", repo, "log", "-1", "--format=%cI"])).stdout.trim() || new Date().toISOString();
      const dirty = (await run(["git", "-C", repo, "status", "--porcelain"])).stdout.trim();
      if (dirty) {
        const n = dirty.split("\n").length;
        out.push({ ref: localRef(repo, "uncommitted"), provider: "local", repo: name, number: null, title: `Uncommitted changes on ${branch} (${n} file${n === 1 ? "" : "s"})`, author: "", updated: new Date().toISOString(), draft: false, url: null });
      }
      const base = await defaultBase(repo);
      const ahead = (await run(["git", "-C", repo, "rev-list", "--count", `${base}..HEAD`])).stdout.trim();
      if (Number(ahead) > 0) {
        out.push({ ref: localRef(repo, "branch", base), provider: "local", repo: name, number: null, title: `${branch} vs ${base} (${ahead} commit${ahead === "1" ? "" : "s"})`, author: "", updated: when, draft: false, url: null });
      }
      if (!dirty && !(Number(ahead) > 0)) {
        out.push({ ref: localRef(repo, "uncommitted"), provider: "local", repo: name, number: null, title: `${branch}: nothing to review`, author: "", updated: when, draft: true, url: null });
      }
    }
    return out;
  },

  async fetch(_w, input) {
    const r = parseLocalRef(input);
    if (!r) throw new HttpError(400, "not a local repo path");
    const repo = await repoRoot(r.path);
    const name = basename(repo);
    const branch = (await run(["git", "-C", repo, "branch", "--show-current"])).stdout.trim() || "HEAD";
    const head = (await git(repo, "rev-parse", "HEAD")).trim();
    const fromDisk = async (path: string) => {
      const f = Bun.file(join(repo, path));
      return (await f.exists()) ? f.text() : null;
    };
    const fromRev = (rev: string) => async (path: string) => {
      const x = await run(["git", "-C", repo, "show", `${rev}:${path}`]);
      return x.ok ? x.stdout : null;
    };

    if (r.mode === "uncommitted") {
      const diff = (await git(repo, "diff", "--no-color", "--no-ext-diff", "HEAD")) + (await untrackedDiff(repo));
      return {
        ref: localRef(repo, "uncommitted"),
        provider: "local",
        owner: "",
        repo: name,
        number: null,
        title: `Uncommitted changes in ${name} (${branch})`,
        body: "",
        author: (await run(["git", "-C", repo, "config", "user.name"])).stdout.trim(),
        url: null,
        base_label: "HEAD",
        head_label: "working tree",
        head_sha: head,
        base_sha: head,
        diff,
        can_post: false,
        readHead: fromDisk,
        readBase: fromRev("HEAD"),
      } satisfies Change;
    }

    const base = r.base || (await defaultBase(repo));
    const mergeBase = (await git(repo, "merge-base", base, "HEAD")).trim();
    const log = await git(repo, "log", "--format=- %s%n%w(0,2,2)%b", `${mergeBase}..HEAD`);
    return {
      ref: localRef(repo, "branch", base),
      provider: "local",
      owner: "",
      repo: name,
      number: null,
      title: `${branch} → ${base} in ${name}`,
      body: `Commits:\n${log.trim()}`,
      author: (await run(["git", "-C", repo, "log", "-1", "--format=%an"])).stdout.trim(),
      url: null,
      base_label: base,
      head_label: branch,
      head_sha: head,
      base_sha: mergeBase,
      diff: await git(repo, "diff", "--no-color", "--no-ext-diff", `${mergeBase}...HEAD`),
      can_post: false,
      readHead: fromRev("HEAD"),
      readBase: fromRev(mergeBase),
    } satisfies Change;
  },
};
