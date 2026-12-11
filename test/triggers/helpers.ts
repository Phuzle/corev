import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HttpError } from "../../src/exec";
import type { ChangeComment, OpenChange, WebhookEvent } from "../../src/providers/types";
import { TRIGGER_DEFAULTS, type RepoTriggers } from "../../src/shared/triggers";
import { TenantStore } from "../../src/store/tenant";
import type { RunChoice } from "../../src/triggers/engine";
import type { PollDeps } from "../../src/triggers/poller";
import { TriggerStore } from "../../src/triggers/store";
import type { WebhookDeps } from "../../src/triggers/webhook";

/** A tenant database in a temp folder, without workers or a vault. */
export function tempStore() {
  const dir = mkdtempSync(join(tmpdir(), "corev-triggers-"));
  const db = new TenantStore("t-trig", randomBytes(32), join(dir, "tenant.db"));
  return {
    db,
    store: new TriggerStore(db),
    done() {
      db.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

export const cfg = (over: Partial<RepoTriggers> = {}): RepoTriggers => ({ ...TRIGGER_DEFAULTS, ...over, run: { ...TRIGGER_DEFAULTS.run, ...(over.run ?? {}) } });

export const pr = (n: number, over: Partial<OpenChange> = {}): OpenChange => ({
  ref: `github.com/acme/app#${n}`,
  number: n,
  title: `PR ${n}`,
  author: "dana",
  head_sha: `head${n}a`,
  labels: [],
  draft: false,
  updated: "2026-12-11T10:00:00Z",
  ...over,
});

/**
 * A fake host: open PRs with an ETag, comments per PR, and HMAC-signed webhooks
 * (`x-fake-signature: sha256=<hex>`, body = the WebhookEvent as JSON).
 */
export function fakeHost(store: TriggerStore) {
  const s = {
    clock: Date.parse("2026-12-11T10:00:00Z"),
    items: [] as OpenChange[],
    etag: "e1",
    fail: null as Error | null,
    comments: {} as Record<string, ChangeComment[]>,
    started: [] as { ref: string; options: RunChoice }[],
    startError: null as Error | null,
    running: new Set<string>(),
    opened: [] as (string | undefined)[],
    ci: [] as [string, string][],
    parseUnsupported: false,
  };
  let n = 0;
  const deps: PollDeps & WebhookDeps = {
    now: () => s.clock,
    async start(ref, options) {
      if (s.startError) throw s.startError;
      if (s.running.has(ref)) return { id: "already", fresh: false };
      s.started.push({ ref, options });
      return { id: `rev${++n}`, fresh: true };
    },
    async open(_p, _repo, opts) {
      s.opened.push(opts?.etag);
      if (s.fail) throw s.fail;
      if (opts?.etag && opts.etag === s.etag) return { items: [], etag: s.etag, notModified: true };
      return { items: s.items.map((i) => ({ ...i })), etag: s.etag };
    },
    async comments(ref, since) {
      return (s.comments[ref] ?? []).filter((c) => c.at >= since);
    },
    self: async () => "corev-bot",
    allow: () => store.allow(),
    parse(_p, headers, body, secret): WebhookEvent | null {
      if (s.parseUnsupported) throw new HttpError(501, "fakehost can't receive webhooks yet");
      const want = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
      const got = Buffer.from(headers["x-fake-signature"] ?? "");
      if (got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, "bad signature");
      const ev = JSON.parse(body);
      return ev.kind ? ev : null;
    },
    ciFinished(ref, sha) {
      s.ci.push([ref, sha]);
    },
  };
  /** A signed delivery for `secret`. */
  const deliver = (ev: unknown, secret: string, id = `d-${Math.random()}`) => {
    const body = JSON.stringify(ev);
    return { provider: "github", headers: { "X-GitHub-Delivery": id, "x-fake-signature": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` }, body };
  };
  return { s, deps, deliver };
}
