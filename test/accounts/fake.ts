// A small GitHub in memory for people acting as themselves (T-21): the app's sign-in, one pull
// request with threads, and what was written to it. Answers only the calls corev makes there.
import { createHash } from "node:crypto";

export const sha = (c: string) => c.repeat(40);
const made = (...p: (string | number)[]) => p.join("_");

export interface Person {
  id: number;
  login: string;
  /** Can see the repo. */
  access?: boolean;
}

export class FakeGitHub {
  secret = ["client", "secret", "fake"].join("-");
  seen: { method: string; path: string; auth: string; body: any }[] = [];
  people: Record<string, Person> = { maya: { id: 101, login: "maya-chen", access: true }, arjun: { id: 102, login: "arjun", access: true } };
  /** Codes GitHub handed out: who agreed, and the PKCE challenge the page was opened with. */
  codes = new Map<string, { who: string; challenge: string }>();
  access = new Map<string, string>();
  refresh = new Map<string, string>();
  revoked: { what: string; token: string }[] = [];
  pr = { author: "arjun", head: sha("a"), state: "open" };
  threads = [{ id: "PRRT_1", comment: 9001, resolved: false }, { id: "PRRT_2", comment: 9002, resolved: true }];
  reviews: any[] = [];
  replies: any[] = [];
  /** "METHOD /path" → an answer instead of the usual one. */
  fail = new Map<string, () => Response | Promise<Response>>();
  seconds = 28_800;
  private n = 0;

  /** The person agreed on GitHub's page, opened at `url`. */
  consent(url: string, who: string): { state: string; code: string } {
    const q = new URL(url).searchParams;
    const code = made("code", ++this.n);
    this.codes.set(code, { who, challenge: q.get("code_challenge")! });
    return { state: q.get("state")!, code };
  }

  private grant(who: string): Response {
    const a = made("ghu", "fake", ++this.n);
    const r = made("ghr", "fake", this.n);
    this.access.set(a, who);
    this.refresh.set(r, who);
    return Response.json({ access_token: a, expires_in: this.seconds, refresh_token: r, refresh_token_expires_in: 15_897_600, token_type: "bearer" });
  }

  writes = () => this.seen.filter((s) => s.method !== "GET" && !/graphql|access_token$/.test(s.path));

  fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const u = new URL(String(input));
    const auth = new Headers(init.headers).get("authorization") ?? "";
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const method = init.method ?? "GET";
    this.seen.push({ method, path: u.pathname, auth, body });
    const f = this.fail.get(`${method} ${u.pathname}`);
    if (f) return f();
    if (u.pathname === "/login/oauth/access_token") {
      if (body.client_secret !== this.secret) return Response.json({ error: "incorrect_client_credentials" });
      if (body.grant_type === "refresh_token") {
        const who = this.refresh.get(body.refresh_token);
        if (!who) return Response.json({ error: "bad_refresh_token" });
        this.refresh.delete(body.refresh_token);
        return this.grant(who);
      }
      const c = this.codes.get(body.code);
      this.codes.delete(body.code);
      if (!c || createHash("sha256").update(body.code_verifier).digest("base64url") !== c.challenge) return Response.json({ error: "bad_verification_code" });
      return this.grant(c.who);
    }
    const gone = /^\/applications\/[^/]+\/(token|grant)$/.exec(u.pathname);
    if (gone) {
      this.revoked.push({ what: gone[1]!, token: body.access_token });
      this.access.delete(body.access_token);
      return new Response(null, { status: 204 });
    }
    const key = this.access.get(auth.replace(/^Bearer /, ""));
    if (!key) return Response.json({ message: "Bad credentials" }, { status: 401 });
    const me = this.people[key]!;
    if (u.pathname === "/user") return Response.json({ id: me.id, login: me.login, type: "User" });
    if (!me.access) return Response.json({ message: "Not Found" }, { status: 404 });
    if (u.pathname === "/graphql") return Response.json(this.graphql(body));
    const author = this.people[this.pr.author]!;
    if (u.pathname === "/repos/acme/web/pulls/7") return Response.json({ number: 7, state: this.pr.state, head: { sha: this.pr.head }, base: { ref: "main" }, user: { id: author.id, login: author.login } });
    if (u.pathname === "/repos/acme/web/pulls/7/reviews" && method === "POST") {
      this.reviews.push({ ...body, by: me.login });
      return Response.json({ id: this.reviews.length, html_url: `https://github.com/acme/web/pull/7#pullrequestreview-${this.reviews.length}` });
    }
    const re = /^\/repos\/acme\/web\/pulls\/7\/comments\/(\d+)\/replies$/.exec(u.pathname);
    if (re) {
      this.replies.push({ to: Number(re[1]), ...body, by: me.login });
      return Response.json({ id: 1, html_url: "https://github.com/acme/web/pull/7#discussion_r9100" }, { status: 201 });
    }
    return Response.json({ message: "Not Found" }, { status: 404 });
  }) as typeof fetch;

  private graphql(b: any) {
    const change = /\b(un)?resolveReviewThread\(/.exec(b.query);
    if (change) {
      const t = this.threads.find((x) => x.id === b.variables.id)!;
      t.resolved = !change[1];
      return { data: { [change[1] ? "unresolveReviewThread" : "resolveReviewThread"]: { thread: { isResolved: t.resolved } } } };
    }
    if (/reviewThreads/.test(b.query) && !/latestReviews/.test(b.query)) {
      // One thread to a page, so looking a thread up follows the pages.
      const at = Number(b.variables.after ?? 0);
      const t = this.threads[at];
      const nodes = t ? [{ id: t.id, comments: { nodes: [{ url: `https://github.com/acme/web/pull/7#discussion_r${t.comment}` }] } }] : [];
      return { data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: at + 1 < this.threads.length, endCursor: String(at + 1) }, nodes } } } } };
    }
    return { data: {} };
  }
}
