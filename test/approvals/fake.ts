// A small GitHub in memory for approval rules (T-21): an app's tokens with their permissions, pull
// requests with reviews and files, check runs and rulesets. It refuses what a token may not do.
import { generateKeyPairSync } from "node:crypto";
import { type Actor, ROLE_PERMS } from "../../src/auth/rbac";
import { updateWorkspace } from "../../src/config";
import { seed } from "../../src/dev/seed";
import { approvals, approvalsArea } from "../../src/enterprise/approvals";
import { forgetWatching } from "../../src/enterprise/approvals/check";
import { forgetCounts } from "../../src/enterprise/approvals/count";
import { forgetPeople, type People } from "../../src/enterprise/approvals/people";
import { forgetAppTokens } from "../../src/providers/github";
import { withWho } from "../../src/auth/worker";
import { ControlStore } from "../../src/store/control";
import { TenantStore } from "../../src/store/tenant";
import { Vault } from "../../src/vault";
import { clearTenant, setTenant } from "../../src/worker/context";
import { Endpoint } from "../../src/worker/rpc";
import { tempHome } from "../helpers";

export const APP = 777;
export const sha = (c: string) => c.repeat(40);
export const WEB = "github:acme/web";
export const member = (id: string, role: keyof typeof ROLE_PERMS): Actor => ({ kind: "user", id, name: `${id}@acme.dev`, role, perms: [...ROLE_PERMS[role]] });
export const admin = member("u_admin", "admin");

const ACCOUNTS: Record<string, { id: number; permission: string }> = { arjun: { id: 102, permission: "write" }, maya: { id: 101, permission: "write" }, ana: { id: 103, permission: "admin" }, lee: { id: 104, permission: "read" }, zoe: { id: 105, permission: "write" } };
export const idOf = (login: string) => ACCOUNTS[login]!.id;

export interface FakePull {
  number: number;
  base: string;
  head: string;
  author: string;
  files: (string | { filename: string; previous_filename: string })[];
  changed_files?: number;
  reviews: { user: { id: number; login: string; type: string } | null; state: string; commit_id: string; submitted_at?: string }[];
  /** When it was pointed at another branch. */
  moves: string[];
  updated: number;
  state?: "open" | "closed";
  merged?: boolean;
}

export class FakeHub {
  pulls: FakePull[] = [];
  /** Check runs, as "success" or "pending". */
  statuses: { sha: string; state: string; description: string; context: string; conclusion?: string }[] = [];
  rulesets: any[] = [];
  /** What the installation was granted. */
  granted: Record<string, string> = { metadata: "read", contents: "read", pull_requests: "write", checks: "write", statuses: "read", administration: "write" };
  appAsks: Record<string, string> = { ...this.granted };
  tokens = new Map<string, Record<string, string>>();
  seen: { method: string; path: string; body: any; permissions: Record<string, string> | null }[] = [];
  fail = new Map<string, () => Response>();
  /** Every branch, or this one. */
  queue: boolean | string = false;
  /** Runs after a request is answered. */
  then: ((path: string) => void) | null = null;
  private n = 0;
  private clock = 1;

  open(p: Partial<FakePull> & { number: number }): FakePull {
    const pull: FakePull = { base: "main", head: sha("a"), author: "arjun", files: ["src/a.ts"], reviews: [], moves: [], updated: this.clock++, ...p };
    this.pulls.push(pull);
    return pull;
  }
  review(n: number, login: string, state = "APPROVED", commit?: string, type = "User") {
    const p = this.pulls.find((x) => x.number === n)!;
    p.reviews.push({ user: { id: idOf(login), login, type }, state, commit_id: commit ?? p.head, submitted_at: this.time() });
    p.updated = this.clock++;
  }
  private time = () => new Date(1_700_000_000_000 + this.clock++ * 1000).toISOString();
  move(n: number, base: string) {
    const p = this.pulls.find((x) => x.number === n)!;
    Object.assign(p, { base, updated: this.clock++ });
    p.moves.push(this.time());
  }
  push(n: number, head: string) {
    const p = this.pulls.find((x) => x.number === n)!;
    p.head = head;
    p.updated = this.clock++;
  }
  close(n: number, merged = false) {
    Object.assign(this.pulls.find((x) => x.number === n)!, { state: "closed", merged, updated: this.clock++ });
  }
  /** The check for a branch pattern on a commit as GitHub shows it: the latest one. */
  check = (s: string, branch = "main") => this.statuses.findLast((x) => x.sha === s && x.context === `corev/approvals (${branch})`)?.state;
  writes = () => this.seen.filter((s) => s.method !== "GET" && !/access_tokens$|installation\/token$/.test(s.path));

  fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const res = this.answer(input, init);
    this.then?.(new URL(String(input)).pathname);
    return res;
  }) as typeof fetch;

  private answer(input: string | URL | Request, init: RequestInit): Response {
    const u = new URL(String(input));
    const headers = new Headers(init.headers);
    const auth = (headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const method = init.method ?? "GET";
    const may = this.tokens.get(auth) ?? null;
    this.seen.push({ method, path: u.pathname, body, permissions: may });
    // A check run can fail for one commit: "POST …/check-runs <sha>".
    const f = this.fail.get(`${method} ${u.pathname}`) ?? this.fail.get(`${method} ${u.pathname} ${body?.head_sha}`);
    if (f) return f();
    const json = (x: unknown, status = 200, h: Record<string, string> = {}) => Response.json(x, { status, headers: h });
    const no = (status: number, message: string) => json({ message }, status);
    // ---- as the app
    if (u.pathname === "/app") return json({ slug: "corev-acme", owner: { login: "acme", type: "Organization" }, permissions: this.appAsks });
    if (u.pathname === "/app/installations") return json([{ id: 4501, account: { login: "acme", type: "Organization" }, permissions: this.granted, repository_selection: "all", html_url: "https://github.com/organizations/acme/settings/installations/4501", suspended_at: null }]);
    if (u.pathname === "/repos/acme/web/installation") return json({ id: 4501, permissions: this.granted });
    if (u.pathname === "/app/installations/4501/access_tokens") {
      const want: Record<string, string> = body?.permissions ?? this.granted;
      for (const [k, v] of Object.entries(want)) if (!this.granted[k] || (v === "write" && this.granted[k] !== "write")) return no(422, "The permissions requested are not granted to this installation.");
      const token = ["ghs", "fake", ++this.n].join("_");
      this.tokens.set(token, want);
      return json({ token, expires_at: new Date(Date.now() + 3_600_000).toISOString(), permissions: want }, 201);
    }
    if (!may) return no(401, "Bad credentials");
    if (u.pathname === "/installation/token") {
      this.tokens.delete(auth);
      return new Response(null, { status: 204 });
    }
    if (u.pathname === "/installation/repositories") return json({ total_count: 1, repositories: [{ full_name: "acme/web" }] });
    const at = u.pathname.replace(/^\/repos\/acme\/web/, "");
    if (at === u.pathname) return no(404, "Not Found");
    const pull = (p: FakePull) => ({ number: p.number, state: p.state ?? "open", merged_at: p.merged ? "2026-12-31T00:00:00Z" : null, updated_at: String(p.updated), user: { id: idOf(p.author), login: p.author }, base: { ref: p.base, sha: sha("0") }, head: { sha: p.head }, changed_files: p.changed_files ?? p.files.length });
    if (at === "/pulls") {
      const list = this.pulls.filter((p) => u.searchParams.get("state") === "all" || p.state !== "closed");
      const etag = `"${list.map((p) => `${p.number}:${p.updated}`).join()}"`;
      if (headers.get("if-none-match") === etag) return new Response(null, { status: 304 });
      const by = (p: FakePull) => (u.searchParams.get("sort") === "created" ? p.number : p.updated) * (u.searchParams.get("direction") === "asc" ? 1 : -1);
      const [page, per] = [Number(u.searchParams.get("page") ?? 1), Number(u.searchParams.get("per_page") ?? 30)];
      const next = new URL(u);
      next.searchParams.set("page", String(page + 1));
      const more: Record<string, string> = list.length > page * per ? { link: `<${next}>; rel="next"` } : {};
      return json(list.sort((a, b) => by(a) - by(b)).slice((page - 1) * per, page * per).map(pull), 200, { etag, ...more });
    }
    const one = /^\/pulls\/(\d+)(\/reviews|\/files)?$/.exec(at);
    if (one) {
      const p = this.pulls.find((x) => x.number === Number(one[1]));
      if (!p) return no(404, "Not Found");
      if (one[2] === "/reviews") return json(p.reviews);
      if (one[2] === "/files") return json(p.files.map((x) => (typeof x === "string" ? { filename: x } : x)));
      return json(pull(p));
    }
    const on = /^\/commits\/(\w+)\/pulls$/.exec(at);
    if (on) return json(this.pulls.filter((p) => p.head === on[1]).map(pull));
    if (at === "") return json({ full_name: "acme/web", default_branch: "main" });
    const who = /^\/collaborators\/([^/]+)\/permission$/.exec(at);
    if (who) {
      const a = ACCOUNTS[who[1]!];
      return a ? json({ permission: a.permission, user: { id: a.id, login: who[1] } }) : no(404, "Not Found");
    }
    const ev = /^\/issues\/(\d+)\/events$/.exec(at);
    if (ev) return json([{ event: "labeled", created_at: "2030-01-01T00:00:00Z" }, ...(this.pulls.find((p) => p.number === Number(ev[1]))?.moves ?? []).map((created_at) => ({ event: "base_ref_changed", created_at }))]);
    if (at === "/check-runs") {
      if (may.checks !== "write") return no(403, "Resource not accessible by integration");
      if (!body.output?.title || !body.output.summary || (body.status === "completed") !== !!body.conclusion) return no(422, "Invalid request");
      const green = body.conclusion === "success";
      this.statuses.push({ sha: body.head_sha, context: body.name, state: green ? "success" : "pending", description: body.output.title, ...(body.conclusion ? { conclusion: body.conclusion } : {}) });
      return json({ id: this.statuses.length }, 201);
    }
    if (/^\/rules\/branches\//.test(at)) return json(this.queue && (this.queue === true || at.endsWith(encodeURIComponent(this.queue))) ? [{ type: "merge_queue" }] : []);
    if (at === "/rulesets" && method === "GET") {
      const page = Number(u.searchParams.get("page") ?? 1);
      const next = new URL(u);
      next.searchParams.set("page", String(page + 1));
      const list = this.rulesets.slice((page - 1) * 100, page * 100).map(({ id, name, enforcement, source_type }) => ({ id, name, enforcement, source_type }));
      return json(list, 200, this.rulesets.length > page * 100 ? { link: `<${next}>; rel="next"` } : {});
    }
    if (at.startsWith("/rulesets")) {
      const id = Number(at.split("/")[2]);
      const live = this.rulesets.find((r) => r.id === id);
      if (method !== "GET" && may.administration !== "write") return no(403, "Resource not accessible by integration");
      if (method === "POST") {
        if (this.rulesets.some((r) => r.name === body.name)) return no(422, "Validation Failed: Name must be unique");
        const r = { id: 900 + ++this.n, source_type: "Repository", updated_at: String(this.clock++), ...body };
        this.rulesets.push(r);
        return json(r, 201);
      }
      if (!live) return no(404, "Not Found");
      if (method === "PUT") return json(Object.assign(live, body, { updated_at: String(this.clock++) }));
      if (method === "DELETE") {
        this.rulesets = this.rulesets.filter((r) => r !== live);
        return new Response(null, { status: 204 });
      }
      return json(live);
    }
    return no(404, "Not Found");
  }
}

const { privateKey: pem } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });

/** Who is in the org: Maya and Ana in Platform, Zoe in no team. Lee's GitHub account only reads. */
export const everyone = (): People => ({
  people: [
    { id: "u_maya", name: "Maya", github: [101] },
    { id: "u_arjun", name: "Arjun", github: [102] },
    { id: "u_ana", name: "Ana", github: [103] },
    { id: "u_lee", name: "Lee", github: [104] },
    { id: "u_zoe", name: "Zoe", github: [] },
  ],
  teams: [
    { id: "t_platform", name: "Platform", repos: ["github:acme/*"], members: ["u_maya", "u_ana"] },
    { id: "t_bare", name: "Bare", repos: [], members: ["u_lee"] },
  ],
});

/** A tenant with the app installed on acme/web, and the approvals API as its worker serves it. */
export async function approvalsTest() {
  const home = tempHome("corev-approvals-");
  const control = await ControlStore.open();
  const vault = await Vault.open(control);
  const id = await seed(control, vault);
  const store = await TenantStore.open(id, await vault.tenantKey(id));
  const t = { hub: new FakeHub(), org: everyone(), store };
  const main: Endpoint = new Endpoint((m) => {
    if (m.t === "req") queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result: m.method === "approvals.people" ? t.org : m.method === "policy.upper" || m.method === "members.hosts" ? [] : null }));
  }, id);
  setTenant({ id, store, hostCredentials: false, main, emit() {}, setBusy() {} });
  const realFetch = globalThis.fetch;
  const h = withWho(approvalsArea.handlers()) as Record<string, (p: any) => any>;
  return Object.assign(t, {
    async reset() {
      t.hub = new FakeHub();
      t.org = everyone();
      globalThis.fetch = t.hub.fetch;
      forgetAppTokens();
      forgetWatching();
      forgetCounts();
      forgetPeople();
      for (const k of await store.keys("approvals.")) await store.delete(k);
      await store.delete("prs.fixture");
      await store.set("repo_setup:github:acme/web", {});
      await updateWorkspace(id, (w) => {
        w.orgs = [];
        w.github.actor = "app";
        w.github.host = "github.com";
        w.github.app = { host: "github.com", id: APP, slug: "corev-acme", name: "corev acme", owner: "acme", client_id: "Iv1.abc", pem, webhook_secret: "w", html_url: "https://github.com/apps/corev-acme" };
      });
    },
    as: (who: Actor, m: string, p: Record<string, unknown> = {}) => Promise.resolve().then(() => h[m]!({ ...p, who, actor: who.name })),
    /** Saves a rule as the admin. */
    async rule(r: Record<string, unknown> = {}): Promise<string> {
      return (await h["approvals.rule.save"]!({ who: admin, rule: { name: "Every change", layer: "org", need: 1, who: { kind: "anyone" }, branches: ["main"], paths: [], ...r } })).id;
    },
    async progress(n = 7) {
      const p = await approvals.progress({ ref: `github.com/acme/web#${n}`, key: WEB }, true);
      if (p && p.part.state !== "ok") throw new Error(JSON.stringify(p.part));
      return p && p.part.state === "ok" ? { rules: p.part.data, own_counts: p.own_counts } : null;
    },
    done() {
      globalThis.fetch = realFetch;
      forgetWatching();
      clearTenant();
      store.close();
      control.close();
      home.done();
    },
  });
}
