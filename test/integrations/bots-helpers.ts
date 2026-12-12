import { createSign, generateKeyPairSync, type KeyObject, randomBytes } from "node:crypto";
import { type Actor, can, ROLE_PERMS } from "../../src/auth/rbac";
import { HttpError } from "../../src/exec";
import type { ChatDeps } from "../../src/integrations/chat/run";
import type { IntegrationKind, IntegrationRecord } from "../../src/integrations/types";
import type { Job } from "../../src/review";
export { until } from "./slack-fake";

// Shared by the Teams, Discord, Google Chat and Mattermost tests: a corev with reviews in
// memory behind the chat runtime, integration records, and RSA keys made at runtime to
// sign fake platform tokens. Nothing secret-looking is committed: every key and token is
// generated when the tests run.

export const member = (id: string, role: keyof typeof ROLE_PERMS, repos?: string[]): Actor => ({ kind: "user", id, name: `${id}@acme.dev`, role, perms: [...ROLE_PERMS[role]], ...(repos ? { repos } : {}) });

export const record = (kind: IntegrationKind, config: Record<string, unknown> = {}): IntegrationRecord => ({
  id: `${kind}-${randomBytes(4).toString("hex")}`,
  kind,
  name: kind,
  enabled: true,
  config,
  secrets: [],
  status: { state: "off", at: 0 },
  created_at: 0,
  updated_at: 0,
});

/** A corev with reviews in memory: start() queues one; the test moves it along with set(). */
export function fakeCorev(edition: "personal" | "enterprise", members: Record<string, Actor> = {}) {
  const jobs = new Map<string, Job>();
  const started: { who: Actor; refs: string[]; options: { group?: string } }[] = [];
  const posted: { who: string; id: string }[] = [];
  const asked: { id: string; email?: string; verified?: boolean }[] = [];
  let n = 0;
  const f = {
    jobs,
    started,
    posted,
    asked,
    deps: null as unknown as ChatDeps,
    set(rt: { changed(id: string): void }, id: string, patch: Partial<Job>) {
      Object.assign(jobs.get(id)!, patch);
      rt.changed(id);
    },
    /** Finishes a review with findings. */
    finish(rt: { changed(id: string): void }, id: string) {
      f.set(rt, id, {
        state: "done",
        summary: "Two problems. **Fix** the [cart](https://example.com/x) first. @everyone <script>",
        findings: [
          { id: "f1", severity: "critical", state: "open", change: 0, body: "SQL injection" },
          { id: "f2", severity: "minor", state: "open", change: 0, body: "naming" },
        ] as never,
        usage: { input_tokens: 9000, output_tokens: 3400 } as never,
      });
    },
  };
  const keyOf = (c: Job["changes"][number]) => `github:${c.repo}`;
  f.deps = {
    edition,
    member: async (u) => {
      asked.push({ id: u.id, email: u.email, verified: u.emailVerified });
      return members[u.id] ?? (u.email && u.emailVerified ? (members[`email:${u.email.toLowerCase()}`] ?? null) : null);
    },
    async start(who, refs, options) {
      for (const r of refs) if (edition === "enterprise" && !can(who, "review.run", `github:${r.replace(/#\d+$/, "")}`)) throw new HttpError(403, "you need the review.run permission");
      started.push({ who, refs, options });
      const id = `rev-${++n}`;
      const job = {
        id,
        ws: "acme",
        title: `Fix the *cart* @here (${refs[0]})`,
        state: "queued",
        created: Date.now(),
        progress: 0,
        model: "mock/mock",
        notes: [],
        error: null,
        summary: "",
        findings: [],
        runs: [],
        changes: refs.map((r) => ({ ref: r, provider: "github", repo: r.replace(/#\d+$/, ""), can_post: true, summary: "" })),
      } as unknown as Job;
      jobs.set(id, job);
      return job;
    },
    review: (id) => jobs.get(id),
    running: () => [...jobs.values()].filter((j) => j.state !== "done").map((j) => ({ id: j.id, title: j.title, state: j.state })),
    mayPost: (who, job) => edition !== "enterprise" || job.changes.every((c) => can(who, "review.post", keyOf(c))),
    async postBlocked(who, job) {
      return edition === "enterprise" && !job.changes.every((c) => can(who, "review.post", keyOf(c))) ? "you need the review.post permission" : null;
    },
    async post(who, id) {
      const j = jobs.get(id)!;
      if (edition === "enterprise" && !j.changes.every((c) => can(who, "review.post", keyOf(c)))) throw new HttpError(403, "you need the review.post permission");
      if (j.changes.every((c) => c.posted)) throw new Error("nothing left to post");
      for (const c of j.changes) c.posted = { url: `https://github.com/${c.repo}/pull/1#review`, at: Date.now(), inline: 1, failed: 0, by: who.name };
      posted.push({ who: who.id, id });
      return j.changes.map((c) => c.posted!.url!);
    },
    async link(u) {
      return { url: `http://corev.localhost:4985/w/acme/link/chat/tok-${u.id}`, expires_at: Date.now() + 900_000 };
    },
    unlink: async () => 1,
    url: (p) => `http://corev.localhost:4985${p}`,
    ws: () => "acme",
    audit() {},
  };
  return f;
}

// ---------------------------------------------------------------- signing keys

export interface TestKey {
  kid: string;
  privateKey: KeyObject;
  /** PEM, for a service account JSON. */
  pem: string;
  jwk: Record<string, unknown>;
}

export function testKey(kid = `k-${randomBytes(4).toString("hex")}`, extra: Record<string, unknown> = {}): TestKey {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { kid, privateKey, pem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), jwk: { ...publicKey.export({ format: "jwk" }), kid, use: "sig", alg: "RS256", ...extra } };
}

const b64u = (s: string | Buffer) => Buffer.from(s).toString("base64url");

/** An RS256 JWT signed with `key`; exp defaults to an hour from now. */
export function signJwt(key: TestKey, claims: Record<string, unknown>, header: Record<string, unknown> = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u(JSON.stringify({ alg: "RS256", typ: "JWT", kid: key.kid, ...header }));
  const p = b64u(JSON.stringify({ iat: now, nbf: now - 5, exp: now + 3600, ...claims }));
  const sig = createSign("RSA-SHA256").update(`${h}.${p}`).sign(key.privateKey);
  return `${h}.${p}.${b64u(sig)}`;
}
