// A GitHub that lives in memory, for publishing a skill (test/skills/publish.test.ts). Run it as a
// server to click through the flow in a source checkout, with nothing leaving this computer:
//
//   PORT=4919 bun test/skills/fake-github.ts <folder with a corev-skills checkout>
//   COREV_SKILLS_REPO=http://localhost:4919/phuzle/corev-skills bun run dev
//
// Any token whose text holds "octo" is the user octocat; see `account`.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const sha = (s: string) => createHash("sha1").update(s).digest("hex");
const blobSha = (s: string) => sha(`blob ${Buffer.byteLength(s)}\0${s}`);
type Tree = Record<string, string>;

export interface FakePr {
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  merged: boolean;
  login: string;
  repo: string;
  ref: string;
}

export interface Seen {
  method: string;
  path: string;
  auth: string | null;
  body: any;
}

const UP = "phuzle/corev-skills";

export class FakeGitHub {
  seen: Seen[] = [];
  blobs = new Map<string, string>();
  trees = new Map<string, Tree>();
  commits = new Map<string, { tree: string; parents: string[]; message: string; author?: any }>();
  repos = new Map<string, { parent: string | null; refs: Map<string, string> }>();
  prs: FakePr[] = [];
  /** Requests to answer with an error: "POST /repos/…/pulls" → status. */
  fail = new Map<string, { status: number; message: string; headers?: Record<string, string> }>();
  scopes: string | null = "public_repo";
  userType = "User";
  orgs: string[] = ["octo-org"];
  /** Name GitHub gives this person's fork, when "corev-skills" is taken in their account or they renamed it. */
  forkName = "corev-skills";
  /** Old names that answer with a redirect. */
  moved = new Set<string>();
  /** Reads of the new fork that still say it isn't there. */
  forkDelay = 0;

  constructor(files: Tree) {
    this.repos.set(UP, { parent: null, refs: new Map([["main", this.commitOf(files, [], "start")]]) });
  }

  private commitOf(files: Tree, parents: string[], message: string, author?: any): string {
    const tree = this.treeOf(files);
    const id = sha(JSON.stringify([tree, parents, message, this.commits.size]));
    this.commits.set(id, { tree, parents, message, author });
    return id;
  }

  private treeOf(files: Tree): string {
    const id = sha(JSON.stringify(Object.entries(files).sort()));
    this.trees.set(id, files);
    return id;
  }

  files(repo: string, ref: string): Tree {
    return this.trees.get(this.commits.get(this.repos.get(repo)!.refs.get(ref)!)!.tree)!;
  }

  private tree = (commit: string): Tree => this.trees.get(this.commits.get(commit)!.tree)!;

  /** A commit and everything before it, newest first. */
  private history(commit: string): string[] {
    const out: string[] = [];
    const next = this.commits.has(commit) ? [commit] : [];
    for (let c = next.shift(); c; c = next.shift()) {
      if (out.includes(c)) continue;
      out.push(c);
      next.push(...this.commits.get(c)!.parents);
    }
    return out;
  }

  /** Someone else's commit on a branch. */
  push(repo: string, ref: string, change: Tree) {
    const r = this.repos.get(repo)!;
    r.refs.set(ref, this.commitOf({ ...this.files(repo, ref), ...change }, [r.refs.get(ref)!], "someone else"));
  }

  writes = () => this.seen.filter((s) => s.method !== "GET");

  account(auth: string | null) {
    const t = auth?.replace(/^Bearer /, "") ?? "";
    if (t.includes("octo")) return { id: 583231, login: "octocat" };
    if (t.includes("hub")) return { id: 777, login: "hubot-person" };
    return null;
  }

  fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const u = new URL(String(input));
    const headers = new Headers(init.headers);
    const path = u.pathname.replace(/^\/api\/v3/, "") + u.search;
    const seen: Seen = { method: init.method ?? "GET", path, auth: headers.get("authorization"), body: init.body ? JSON.parse(String(init.body)) : undefined };
    this.seen.push(seen);
    const f = this.fail.get(`${seen.method} ${path.split("?")[0]}`);
    if (f) return Response.json({ message: f.message }, { status: f.status, headers: f.headers });
    const [status, body, extra] = this.answer(seen, u.searchParams, headers.get("accept") ?? "");
    return typeof body === "string" ? new Response(body, { status }) : Response.json(body, { status, headers: extra });
  }) as typeof fetch;

  private answer(s: Seen, q: URLSearchParams, accept: string): [number, any, Record<string, string>?] {
    const path = decodeURIComponent(s.path.split("?")[0]);
    const me = this.account(s.auth);
    if (!me) return [401, { message: "Bad credentials" }];
    const no: [number, any] = [404, { message: "Not Found" }];
    if (path === "/user") return [200, { ...me, type: this.userType }, this.scopes === null ? {} : { "x-oauth-scopes": this.scopes }];
    if (/^\/users\/[^/]+\/orgs$/.test(path)) return [200, this.orgs.map((login) => ({ login }))];
    const m = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(path);
    if (!m) return no;
    const key = [...this.repos.keys()].find((k) => k.toLowerCase() === m[1].toLowerCase());
    if (this.moved.has(m[1].toLowerCase())) return [301, { message: "Moved Permanently" }, { location: "https://api.github.com/repositories/1" }];
    if (!key) return no;
    const repo = this.repos.get(key)!;
    const rest = m[2] ?? "";
    const mine = key.split("/")[0] === me.login;
    if (rest === "") return [200, { full_name: key, default_branch: "main", fork: !!repo.parent, parent: repo.parent ? { full_name: repo.parent } : undefined, owner: { login: key.split("/")[0] } }];
    if (rest.startsWith("/git/ref/heads/")) {
      if (repo.parent && this.forkDelay > 0) return this.forkDelay--, no;
      const id = repo.refs.get(rest.slice("/git/ref/heads/".length));
      return id ? [200, { object: { sha: id } }] : no;
    }
    let x = /^\/git\/commits\/(\w+)$/.exec(rest);
    if (x && s.method === "GET") return this.commits.has(x[1]) ? [200, { sha: x[1], tree: { sha: this.commits.get(x[1])!.tree } }] : no;
    x = /^\/git\/trees\/(\w+)$/.exec(rest);
    if (x && s.method === "GET") {
      const t = this.trees.get(x[1]);
      if (!t) return no;
      return [200, { sha: x[1], truncated: false, tree: Object.entries(t).map(([p, text]) => (this.blobs.set(blobSha(text), text), { path: p, mode: "100644", type: "blob", sha: blobSha(text) })) }];
    }
    x = /^\/git\/blobs\/(\w+)$/.exec(rest);
    if (x) return this.blobs.has(x[1]) ? [200, { encoding: "base64", content: Buffer.from(this.blobs.get(x[1])!).toString("base64") }] : no;
    if (rest === "/contents/index.json") return accept.includes("raw") ? [200, this.files(key, q.get("ref") ?? "main")["index.json"]] : no;
    if (rest === "/forks" && s.method === "GET") return [200, [...this.repos].filter(([, r]) => r.parent === key).map(([full_name]) => ({ full_name, owner: { login: full_name.split("/")[0] } }))];
    x = /^\/compare\/(\w+)\.\.\.(\w+)$/.exec(rest);
    if (x) {
      const [main, head] = [this.history(x[1]), this.history(x[2])];
      if (!main.length || !head.length) return no;
      const base = this.tree(head.find((c) => main.includes(c))!);
      const now = this.tree(x[2]);
      const files = [...new Set([...Object.keys(base), ...Object.keys(now)])].filter((p) => base[p] !== now[p]).map((filename) => ({ filename }));
      return [200, { behind_by: main.filter((c) => !head.includes(c)).length, files }];
    }
    if (rest === "/pulls" && s.method === "GET") return [200, this.prs.filter((p) => p.state === "open").map((p) => this.prJson(p))];
    x = /^\/pulls\/(\d+)$/.exec(rest);
    if (x) {
      const p = this.prs.find((y) => y.number === Number(x![1]));
      if (!p) return no;
      if (s.method === "PATCH") {
        if (p.login !== me.login) return [403, { message: "Must have admin rights to Repository." }];
        Object.assign(p, s.body);
      }
      return [200, this.prJson(p)];
    }
    if (/^\/commits\/\w+\/check-runs$/.test(rest)) return [200, { check_runs: [{ status: "in_progress", conclusion: null }] }];
    if (s.method === "GET") return no;

    if (rest === "/forks") {
      const name = `${me.login}/${this.forkName}`;
      if (!this.repos.has(name)) this.repos.set(name, { parent: UP, refs: new Map([["main", repo.refs.get("main")!]]) });
      return [202, { full_name: name, owner: { login: me.login }, fork: true }];
    }
    if (rest === "/pulls") {
      const [login, ref] = String(s.body.head).split(":");
      const from = `${login}/${this.forkName}`;
      if (login !== me.login || !this.repos.get(from)?.refs.has(ref)) return [422, { message: "Validation Failed", errors: [{ message: "head is invalid" }] }];
      const p: FakePr = { number: this.prs.length + 41, title: s.body.title, body: s.body.body, state: "open", merged: false, login, repo: from, ref };
      this.prs.push(p);
      return [201, this.prJson(p)];
    }
    if (!mine) return [403, { message: "Resource not accessible" }];
    if (rest === "/merge-upstream") return repo.refs.set("main", this.repos.get(UP)!.refs.get("main")!), [200, { merge_type: "fast-forward" }];
    if (rest === "/git/trees") {
      const t = { ...this.trees.get(s.body.base_tree)! };
      for (const e of s.body.tree) e.sha === null ? delete t[e.path] : (t[e.path] = e.content);
      return [201, { sha: this.treeOf(t) }];
    }
    if (rest === "/git/commits") return [201, { sha: this.commitOf(this.trees.get(s.body.tree)!, s.body.parents, s.body.message, s.body.author) }];
    if (rest === "/git/refs") {
      const ref = String(s.body.ref).replace("refs/heads/", "");
      if (repo.refs.has(ref)) return [422, { message: "Reference already exists" }];
      return repo.refs.set(ref, s.body.sha), [201, {}];
    }
    if (rest.startsWith("/git/refs/heads/")) {
      const ref = rest.slice("/git/refs/heads/".length);
      if (this.commits.get(s.body.sha)!.parents[0] !== repo.refs.get(ref) && !s.body.force) return [422, { message: "Update is not a fast forward" }];
      return repo.refs.set(ref, s.body.sha), [200, {}];
    }
    return no;
  }

  private prJson(p: FakePr) {
    const url = `https://github.com/${UP}/pull/${p.number}`;
    return { number: p.number, html_url: url, title: p.title, body: p.body, state: p.state, merged: p.merged, user: { login: p.login }, head: { ref: p.ref, sha: this.repos.get(p.repo)!.refs.get(p.ref), repo: { full_name: p.repo, owner: { login: p.login } } } };
  }
}

if (import.meta.main) {
  const root = process.argv[2];
  const files: Tree = {};
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      if (n === ".git" || n === "node_modules") continue;
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else files[relative(root, p)] = readFileSync(p, "utf8");
    }
  };
  walk(root);
  const gh = new FakeGitHub(files);
  const server = Bun.serve({
    port: Number(process.env.PORT ?? 4919),
    hostname: "127.0.0.1",
    fetch: async (req) => {
      const body = req.method === "GET" ? undefined : await req.text();
      const res = await gh.fetch(req.url, { method: req.method, headers: req.headers, body: body || undefined });
      console.log(req.method, new URL(req.url).pathname, res.status);
      return res;
    },
  });
  console.log(`fake GitHub on ${server.url}`);
}
